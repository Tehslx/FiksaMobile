// Preferences: one store per window, and the only code that touches them.
//
//   read(key)            the value now — synchronous, always valid (see schema.js)
//   write(key, value)    applies at once; persistence happens behind it
//   useSetting(key)      [value, setValue] for components, re-rendered on any change
//
// Where a value comes from:
//   account   the signed-in account's document, held by the main process
//             (electron-settings.cjs) — on disk for a fast launch, synced to the server
//   device    this PC's file (electron-device.cjs): theme and language, so the first
//             frame and the sign-in screen are right before any account is known;
//             and the window layout, which is never synced at all
//   default   schema.js
//
// Reads are synchronous on purpose: the player initialises its state from
// preferences in a dozen places. The account document is fetched once — by
// hydrate(), before the player mounts — and every read after that is memory.
//
// Writes never wait on the network. The window changes now; main keeps the edit
// on disk until the server has confirmed it, so neither a slow connection nor
// closing the app a second later loses it.
import { useCallback, useSyncExternalStore } from "react";
import { DEFAULTS, DEVICE_KEYS, LOCAL_ONLY_KEYS, isKnown, isValid, normalize } from "./schema";

export { DEFAULTS };

const bridge = () => (typeof window !== "undefined" ? window.fiksaSettings : null);
const deviceBridge = () => (typeof window !== "undefined" ? window.fiksaDevice : null);

let account = null;          // the account's settings; null = signed out or not loaded yet
const unacked = new Map();   // edits sent to main that it has not answered yet (see onChanged)
const listeners = new Set();

function emit() { for (const fn of listeners) { try { fn(); } catch {} } }

export function subscribe(fn) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

// ─── this PC's copy ──────────────────────────────────────────────────────────
// In Electron: the device file, read once through the preload (synchronously, it
// has to be there for the first render). In the browser preview, with no main
// process: localStorage under the same names.

let deviceCache = null;

function readDevice(key) {
  try {
    if (deviceBridge()) {
      deviceCache ||= deviceBridge().get() || {};
      return deviceCache[key] ?? null;
    }
    return localStorage.getItem(`kw-${key}`);
  } catch {
    return null;
  }
}

function writeDevice(key, value) {
  const text = String(value);
  try {
    if (deviceBridge()) {
      deviceCache ||= deviceBridge().get() || {};
      if (deviceCache[key] === text) return;
      deviceCache[key] = text;
      deviceBridge().set(key, text);
    } else {
      localStorage.setItem(`kw-${key}`, text);
    }
  } catch {}
}

// Theme/language changed here while nobody was signed in. Remembered in the
// device file, not in memory: "pick dark on the sign-in screen, close, reopen,
// sign in" must still end in dark — it is the latest choice anybody made.
function unsyncedKeys() {
  return (readDevice("unsynced") || "").split(",").filter((k) => DEVICE_KEYS.has(k));
}
function markUnsynced(key) {
  const keys = new Set(unsyncedKeys());
  if (keys.has(key)) return;
  keys.add(key);
  writeDevice("unsynced", [...keys].join(","));
}

/** The account's theme/language become this PC's, for the next launch's first frame. */
function mirrorToDevice() {
  for (const key of DEVICE_KEYS) {
    if (isValid(key, account?.[key])) writeDevice(key, account[key]);
  }
}

// ─── account ─────────────────────────────────────────────────────────────────

function send(changes) {
  const api = bridge();
  if (!api) return;
  for (const [key, value] of Object.entries(changes)) unacked.set(key, value);
  const settle = () => {
    for (const [key, value] of Object.entries(changes)) {
      if (unacked.get(key) === value) unacked.delete(key);
    }
  };
  api.set(changes).then(settle, settle);
}

/**
 * Load the signed-in account's preferences. Call once after sign-in, before
 * rendering anything that reads a preference.
 */
export async function hydrate() {
  let doc = {};
  try {
    const result = await bridge()?.load();
    if (result?.ok) doc = result.data.settings || {};
  } catch {}
  account = { ...doc };

  // Theme and language: the account's own choice wins (it may have been made on
  // another device) — with two exceptions, both of which carry this PC's value up:
  //   · it was changed here while signed out — that is the newer choice;
  //   · the account has none yet — the person keeps what they were looking at.
  // A value this build does not know (a language added in a newer one) is not "none":
  // it stays on the account, and this PC simply keeps showing its own.
  const pendingHere = new Set(unsyncedKeys());
  const changes = {};
  for (const key of DEVICE_KEYS) {
    const here = readDevice(key);
    if (!isValid(key, here)) continue;
    if (pendingHere.has(key) || account[key] == null) changes[key] = here;
  }
  if (Object.keys(changes).length) {
    Object.assign(account, changes);
    send(changes);
  }
  if (pendingHere.size) writeDevice("unsynced", "");

  mirrorToDevice();
  emit();
}

/** Sign-out: back to this PC's copy, so the next account starts clean. */
export function clear() {
  account = null;
  unacked.clear();
  emit();
}

// The document changed outside this window — the server answered, or another
// device edited it. Edits this window made that main has not processed yet are
// laid back over it: IPC is ordered, so they are not in this document, and
// dropping them would flip a just-clicked theme back for a moment.
bridge()?.onChanged?.((doc) => {
  if (!account || !doc || typeof doc !== "object") return;
  account = { ...doc, ...Object.fromEntries(unacked) };
  mirrorToDevice();
  emit();
});

// ─── public API ──────────────────────────────────────────────────────────────

/** Valid value for `key`: account → this PC (theme/language, layout) → default. */
export function read(key) {
  if (LOCAL_ONLY_KEYS.has(key)) return normalize(key, readDevice(key));
  if (account && isValid(key, account[key])) return account[key];
  if (DEVICE_KEYS.has(key)) return normalize(key, readDevice(key));
  return DEFAULTS[key];
}

export function write(key, value) {
  if (!isKnown(key) || !isValid(key, value)) {
    console.warn(`[settings] refused ${key}=${JSON.stringify(value)}`);
    return;
  }
  if (read(key) === value) return;

  if (LOCAL_ONLY_KEYS.has(key)) {
    writeDevice(key, value);
  } else {
    if (DEVICE_KEYS.has(key)) writeDevice(key, value);
    if (account) {
      account[key] = value;
      send({ [key]: value });
    } else if (DEVICE_KEYS.has(key)) {
      markUnsynced(key);
    }
  }
  emit();
}

/** [value, setValue] — the component re-renders whenever the value changes. */
export function useSetting(key) {
  const value = useSyncExternalStore(subscribe, () => read(key));
  const set = useCallback((next) => write(key, next), [key]);
  return [value, set];
}

// Another device may have changed something while the window was in the
// background. Main decides whether it is worth a request (at most once a minute).
if (typeof window !== "undefined") {
  window.addEventListener("focus", () => {
    if (account) bridge()?.refresh?.().catch(() => {});
  });
  // A change made in the last second before the window closes would otherwise
  // wait for the next launch: send it now. Whatever does not make it is on disk.
  window.addEventListener("beforeunload", () => {
    try { bridge()?.flush?.(); } catch {}
  });
}
