// Small shared pieces: icons, the bottom sheet, the toast, Android's back button,
// and how times, sizes and dates are written.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { App as CapApp } from "@capacitor/app";
import { t, tf, localeTag } from "../../src/i18n";

// ── Icons: stroke 2, round caps — the prototype's set (design/mobile/index.html) ──
const ICONS = {
  "chevron-left": <path d="m15 18-6-6 6-6" />,
  "chevron-down": <path d="m6 9 6 6 6-6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  merge: <><path d="m8 6 4-4 4 4" /><path d="M12 2v10.3a4 4 0 0 1-1.172 2.872L4 22" /><path d="m20 22-5-5" /></>,
  x: <path d="M18 6 6 18M6 6l12 12" />,
  folder: <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />,
  globe: <><circle cx="12" cy="12" r="10" /><path d="M2 12h20" /><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" /></>,
  moon: <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" /></>,
  more: <><circle cx="5" cy="12" r="1.2" fill="currentColor" /><circle cx="12" cy="12" r="1.2" fill="currentColor" /><circle cx="19" cy="12" r="1.2" fill="currentColor" /></>,
  pause: <><rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none" /><rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none" /></>,
  play: <path d="M7 4.5v15l12.5-7.5z" fill="currentColor" stroke="none" />,
  volume: <><path d="M11 5 6 9H2v6h4l5 4V5z" fill="currentColor" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M19 5a10 10 0 0 1 0 14" /></>,
  mute: <><path d="M11 5 6 9H2v6h4l5 4V5z" fill="currentColor" /><path d="m22 9-6 6M16 9l6 6" /></>,
  expand: <><path d="M8 3H5a2 2 0 0 0-2 2v3" /><path d="M21 8V5a2 2 0 0 0-2-2h-3" /><path d="M3 16v3a2 2 0 0 0 2 2h3" /><path d="M16 21h3a2 2 0 0 0 2-2v-3" /></>,
  shrink: <><path d="M8 3v3a2 2 0 0 1-2 2H3" /><path d="M21 8h-3a2 2 0 0 1-2-2V3" /><path d="M3 16h3a2 2 0 0 1 2 2v3" /><path d="M16 21v-3a2 2 0 0 1 2-2h3" /></>,
  scissors: <><circle cx="6" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M20 4 8.12 15.88" /><path d="M14.47 14.48 20 20" /><path d="M8.12 8.12 12 12" /></>,
  camera: <><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" /><circle cx="12" cy="13" r="3" /></>,
  gauge: <><path d="m12 14 4-4" /><path d="M3.34 19a10 10 0 1 1 17.32 0" /></>,
  mail: <><rect x="2" y="4" width="20" height="16" rx="2" /><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" /></>,
  trash: <><path d="M3 6h18" /><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" /><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" /></>,
  check: <path d="M20 6 9 17l-5-5" />,
  records: <><rect x="3" y="3" width="18" height="18" rx="3" /><path d="M10 8.5v7l5.5-3.5z" fill="currentColor" /></>,
  user: <><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>,
  logout: <><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="m16 17 5-5-5-5" /><path d="M21 12H9" /></>,
  film: <><rect x="2" y="3" width="20" height="18" rx="2" /><path d="M7 3v18M17 3v18M2 8h5M2 16h5M17 8h5M17 16h5" /></>,
  lock: <><rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></>,
  "chevron-right": <path d="m9 18 6-6-6-6" />,
  shield: <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />,
  crown: <path d="M3 8l4.5 3L12 4.5 16.5 11 21 8l-1.8 10.5a1 1 0 0 1-1 .8H5.8a1 1 0 0 1-1-.8z" />,
  monitor: <><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></>,
  phone: <><rect x="6" y="2" width="12" height="20" rx="2.5" /><path d="M11 18h2" /></>,
  info: <><circle cx="12" cy="12" r="10" /><path d="M12 16v-4M12 8h.01" /></>,
  copy: <><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" /></>,
  // The editor's tools (lucide, as the rest).
  undo: <><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></>,
  redo: <><path d="m15 14 5-5-5-5" /><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" /></>,
  type: <><path d="M4 7V4h16v3" /><path d="M9 20h6" /><path d="M12 4v16" /></>,
  music: <><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></>,
  mic: <><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" /><path d="M19 10v2a7 7 0 0 1-14 0v-2" /><path d="M12 19v3" /></>,
  stop: <rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none" />,
  droplet: <path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z" />,
  rotate: <><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" /></>,
  flip: <><path d="m3 7 5 5-5 5V7" /><path d="m21 7-5 5 5 5V7" /><path d="M12 2v2M12 8v2M12 14v2M12 20v2" /></>,
  crop: <><path d="M6 2v14a2 2 0 0 0 2 2h14" /><path d="M18 22V8a2 2 0 0 0-2-2H2" /></>,
  split: <><path d="M8 19H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h3" /><path d="M16 5h3a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-3" /><path d="M12 4v16" /></>,
  snowflake: <><path d="M2 12h20M12 2v20" /><path d="m20 16-4-4 4-4M4 8l4 4-4 4M16 4l-4 4-4-4M8 20l4-4 4 4" /></>,
  pip: <><path d="M21 9V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h4" /><rect x="12" y="13" width="10" height="7" rx="2" /></>,
  image: <><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="9" cy="9" r="2" /><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21" /></>,
  ratio: <><rect x="2" y="4" width="20" height="16" rx="2" /><path d="M12 9v11" /><path d="M2 9h13a2 2 0 0 1 2 2v9" /></>,
  blend: <><circle cx="9" cy="9" r="6" /><circle cx="15" cy="15" r="6" /></>,
  diamond: <path d="M12 3 21 12 12 21 3 12z" />,
  "diamond-on": <path d="M12 3 21 12 12 21 3 12z" fill="currentColor" />,
  smile: <><circle cx="12" cy="12" r="10" /><path d="M8 14s1.5 2 4 2 4-2 4-2" /><path d="M9 9h.01M15 9h.01" /></>,
  shapes: <><circle cx="8" cy="8" r="5" /><rect x="11" y="11" width="10" height="10" rx="1.5" /></>,
  layers: <><path d="m12 2 10 5-10 5L2 7z" /><path d="m2 17 10 5 10-5" /><path d="m2 12 10 5 10-5" /></>,
  move: <><path d="M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20" /></>,
  unlink: <><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /><path d="M3 3l18 18" /></>,
  sparkles: <path d="M9.94 15.5A2 2 0 0 0 8.5 14.06l-6.14-1.58a.5.5 0 0 1 0-.96L8.5 9.94A2 2 0 0 0 9.94 8.5l1.58-6.14a.5.5 0 0 1 .96 0l1.58 6.14a2 2 0 0 0 1.44 1.44l6.14 1.58a.5.5 0 0 1 0 .96l-6.14 1.58a2 2 0 0 0-1.44 1.44l-1.58 6.14a.5.5 0 0 1-.96 0z" />,
  upload: <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="m17 8-5-5-5 5" /><path d="M12 3v12" /></>,
  share: <><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="m8.59 13.51 6.83 3.98M15.41 6.51l-6.82 3.98" /></>,
  clock: <><circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" /></>,
};

export function Icon({ name, className = "", strokeWidth = 2 }) {
  return (
    <svg className={`ic ${className}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}

// ── Android's back button ────────────────────────────────────────────────────
// The innermost open thing handles it: a sheet before the player, the player
// before the tabs. Nothing open → the app goes to the background, as Android apps do.
const backStack = [];
CapApp.addListener("backButton", () => {
  const top = backStack[backStack.length - 1];
  if (top) top.current();
  else CapApp.minimizeApp();
}).catch(() => {});

export function useBack(handler, active = true) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!active) return;
    backStack.push(ref);
    return () => { backStack.splice(backStack.indexOf(ref), 1); };
  }, [active]);
}

/**
 * Keeps a value on screen for `ms` after it goes, so it can animate out:
 * [what to render, whether it is on its way out].
 */
export function useLeave(value, ms = 250) {
  const [last, setLast] = useState(value);
  useEffect(() => {
    if (value) { setLast(value); return; }
    const id = setTimeout(() => setLast(null), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return [value || last, !value && !!last];
}

/** The .kw-dlg dialog as a bottom sheet: scrim, grab handle, closes on back and on the scrim. */
export function Sheet({ onClose, children }) {
  useBack(onClose);
  const scrim = useRef(null);
  const sheet = useRef(null);
  // However it closes (back, the scrim, a button, its screen going), React takes it away
  // at once; a copy slides down in its place, so no caller has to wait for the animation.
  useLayoutEffect(() => {
    const els = [scrim.current, sheet.current];
    return () => els.forEach((el) => {
      const ghost = el.cloneNode(true);
      ghost.classList.add("out");
      ghost.inert = true;
      document.body.append(ghost);
      ghost.scrollTop = el.scrollTop;
      // Still on the page a frame later: not closed after all (StrictMode runs effects twice).
      requestAnimationFrame(() => el.isConnected && ghost.remove());
      setTimeout(() => ghost.remove(), 300);
    });
  }, []);
  return (
    <>
      <div ref={scrim} className="scrim" onClick={onClose} />
      <div ref={sheet} className="sheet" role="dialog" aria-modal="true">
        <div className="grab" />
        {children}
      </div>
    </>
  );
}

/** One message at a time at the bottom; an error gets the red edge. */
export function useToast() {
  const [toast, setToast] = useState(null);
  const timer = useRef(0);
  const show = (text, err = false) => {
    clearTimeout(timer.current);
    setToast({ text, err, key: Date.now() });
    timer.current = setTimeout(() => {
      setToast((x) => x && { ...x, out: true });
      timer.current = setTimeout(() => setToast(null), 200);
    }, 2600);
  };
  const node = toast && (
    <div key={toast.key} className={`toast${toast.err ? " err" : ""}${toast.out ? " out" : ""}`} role="status">{toast.text}</div>
  );
  return [node, show];
}

// ── Formatting ───────────────────────────────────────────────────────────────

// A fresh Intl formatter per call (toLocaleString & co.) made 393 cards cost ~170 ms on
// a phone, on every re-render of the list; one per format and language costs ~2.
const formats = new Map();
function intl(Ctor, tag, opts) {
  const key = `${Ctor.name} ${tag} ${JSON.stringify(opts)}`;
  if (!formats.has(key)) formats.set(key, new Ctor(tag, opts));
  return formats.get(key);
}

/** 0:42, 24:48, 1:01:52 */
export function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

/** 700 МБ, 1,72 ГБ — in the language's own units and decimal mark. */
export function fmtSize(bytes, locale) {
  const units = t("admUnits", locale).split(",");
  let i = 0;
  let n = bytes || 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  const digits = i >= 3 ? 2 : 0;
  return `${intl(Intl.NumberFormat, localeTag(locale), { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(n)} ${units[i]}`;
}

/** Сегодня, 14:22 · Вчера, 21:05 · 8 дек, 19:40 · 8 дек 2025, 19:40 */
export function fmtDate(ms, locale) {
  const tag = localeTag(locale);
  const d = new Date(ms);
  const time = intl(Intl.DateTimeFormat, tag, { hour: "2-digit", minute: "2-digit" }).format(d);
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(new Date()) - day(d)) / 86_400_000);
  if (days === 0) return tf("mToday", locale, { time });
  if (days === 1) return tf("mYesterday", locale, { time });
  const opts = { day: "numeric", month: "short", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) };
  return `${intl(Intl.DateTimeFormat, tag, opts).format(d).replace(/\.(?=\s|$)/g, "")}, ${time}`;
}
