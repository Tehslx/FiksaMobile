// Session state for the whole app.
//
// This holds no tokens — they live in the Electron main process (see
// electron-auth.cjs). What lives here is the *result*: who is signed in, and
// whether they may use the player. Every call goes over IPC and comes back as
// { ok, data } or { ok: false, error }.
import { createContext, useContext, useEffect, useRef, useState, useCallback } from "react";

const AuthContext = createContext(null);

// How often a visible window re-checks the account. Slow on purpose: a
// subscription or a ban changes rarely, and the focus listener already covers
// the case where someone was away while it happened.
const RECHECK_MS = 120_000;

// …except while a screen that SHOWS the subscription is open. There the answer
// is the whole point of what the user is looking at — a key redeemed or a plan
// granted from another machine has to appear without them closing and reopening
// the dialog. Components ask for this with `watchSubscription()`.
const WATCH_MS = 5_000;

/** Cheap deep-equality for the small objects the API returns. */
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// status:
//   loading  — restoring a saved session, nothing decided yet
//   anon     — no session; show the welcome / sign-in screens
//   locked   — the account exists but this machine may not use it (ban, or the
//              account is bound to another computer)
//   ready    — signed in; the player is open
//
// A missing or expired subscription is NOT a lock: the player is free to every
// registered account and the subscription only unlocks the premium features
// (see `premium` below). Locked is reserved for the two states the user cannot
// simply keep using the app through.
export function AuthProvider({ children }) {
  const [status, setStatus] = useState("loading");
  const [user, setUser] = useState(null);
  const [devices, setDevices] = useState([]);
  // Passkeys enrolled on the account, from /me alongside the devices.
  const [passkeys, setPasskeys] = useState([]);
  // What this MACHINE can do, which is a different question from what the
  // account has. Null until the engine has answered; the sign-in screen shows
  // no passkey button until then rather than one that might not work.
  const [passkeySupport, setPasskeySupport] = useState(null);
  // What the SERVER can offer. Same reasoning, different half of the answer.
  const [providers, setProviders] = useState({ google: false, discord: false });
  // The user pressed "Set up Windows Hello" on the sign-in screen rather than
  // "Sign in with" it. That flow is e-mail FIRST — a passkey proves you are the
  // same person as last time and can never say WHO, so an address still has to
  // anchor the account — and the intent therefore has to outlive the sign-in
  // that happens in the middle of it. Hence here, and not in the sign-in screen,
  // which is unmounted by the time the key can be created.
  const [passkeySetup, setPasskeySetup] = useState(false);
  // A key was already made before sign-in and is only waiting to be bound to the account.
  // While it is, there is nothing to show: the binding happens in the background.
  const [passkeyPending, setPasskeyPending] = useState(false);
  // Carries hwid_mismatch details from a failed sign-in so the locked screen can
  // name the machine the account is bound to.
  const [lockReason, setLockReason] = useState(null);
  // Why a saved session could not be resumed, when the reason is worth showing
  // (currently: no connection). Cleared the moment a sign-in is attempted.
  const [startupError, setStartupError] = useState(null);
  // How many mounted components are currently SHOWING the subscription, which
  // is what switches the re-check to its fast interval. A count rather than a
  // flag: the account dialog and the premium dialog can both be open.
  const [watchers, setWatchers] = useState(0);

  const api = window.fiksaAuth;

  // A session that came back at all means the account may use the player: the
  // server refuses banned accounts outright, and every other refusal (a HWID
  // mismatch) arrives as an error, not as a user. `access` is re-checked as
  // belt-and-braces — but only from a server that also sends `premium`, i.e.
  // one that knows access no longer means "has a subscription". Against an
  // older deploy, access:false still means exactly that, and honouring it would
  // shut every free account out of the player.
  const settle = useCallback((nextUser) => {
    // Keep the SAME object when nothing changed. This is polled (see the
    // re-check effect below), and handing down a fresh user object every time
    // would re-render the whole player — timeline canvas included — on a timer,
    // for an answer that is usually identical.
    setUser(prev => (sameJson(prev, nextUser) ? prev : nextUser));
    if (!nextUser) { setStatus("anon"); return; }
    const knowsPremium = nextUser.premium !== undefined;
    setStatus(knowsPremium && nextUser.access === false ? "locked" : "ready");
  }, []);

  // React 18 StrictMode mounts effects twice in development. Without this guard
  // the restore would fire two concurrent refreshes, and rotation means the
  // second one presents an already-consumed token — which the server correctly
  // treats as theft and revokes the whole chain, logging the user out on every
  // dev reload.
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;

    if (!api) { setStatus("anon"); return; }   // browser preview, no Electron
    (async () => {
      const result = await api.restore();
      if (result.ok) {
        settle(result.data.user);
      } else if (result.error === "banned") {
        setLockReason({ code: "banned", details: result.details });
        setStatus("locked");
      } else {
        // A saved session that failed only because the server was unreachable is
        // not the same as being signed out, and dropping someone on a blank
        // login form reads as "your account is gone". Say what actually
        // happened; the sign-in screen shows it above the fields.
        if (result.error === "network") setStartupError("network");
        setStatus("anon");
      }
    })();
  }, [api, settle]);

  // Which sign-in providers this deploy can offer. Asked before the screen is
  // drawn so a Google button never appears on a server with no credentials for
  // it — the alternative is a button that opens a browser onto an error page.
  useEffect(() => {
    if (!api?.providers) return;
    let alive = true;
    api.providers().then((result) => {
      if (alive && result.ok) setProviders(result.data);
    });
    return () => { alive = false; };
  }, [api]);

  const readPasskeySupport = useCallback(async () => {
    if (!api?.passkeyCapabilities) return { available: false };
    const result = await api.passkeyCapabilities();
    return result.ok ? result.data : { available: false };
  }, [api]);

  // Asked once per launch: whether webauthn.dll is there, whether Windows Hello
  // is actually set up, and whether a key was ever enrolled on this machine.
  // Deliberately NOT gated on being signed in — the sign-in screen is the first
  // thing that needs the answer.
  useEffect(() => {
    let alive = true;
    readPasskeySupport().then((data) => { if (alive) setPasskeySupport(data); });
    return () => { alive = false; };
  }, [readPasskeySupport]);

  // …and again whenever the answer can have moved. `enrolledHere` flips when a
  // key is enrolled or the last one is removed, and the sign-in screen picks its
  // label off it — read only once per launch, the button would go on offering to
  // set up a key that was added a minute earlier.
  const refreshPasskeySupport = useCallback(async () => {
    setPasskeySupport(await readPasskeySupport());
  }, [readPasskeySupport]);

  /** Nobody is signed in any more: back to the sign-in screen. */
  const signedOut = useCallback(() => {
    setLockReason(null);
    setDevices([]);
    setPasskeys([]);
    setUser(null);
    setStatus("anon");
  }, []);

  // The session can end without anybody pressing anything: banned, or the device
  // unbound from another machine. The main process has signed out by the time
  // this arrives, so staying on the player would be showing an account that is gone.
  useEffect(() => api?.onSessionEnded?.(({ error, details } = {}) => {
    signedOut();
    if (error === "banned") {
      setLockReason({ code: "banned", details });
      setStatus("locked");
    }
  }), [api, signedOut]);

  const refreshMe = useCallback(async () => {
    const result = await api.me();
    if (result.ok) {
      settle(result.data.user);
      setDevices(prev => (sameJson(prev, result.data.devices ?? []) ? prev : result.data.devices ?? []));
      setPasskeys(prev => (sameJson(prev, result.data.passkeys ?? []) ? prev : result.data.passkeys ?? []));
    }
    // A failed re-check is left alone on purpose: the session is still valid,
    // the network merely blinked. Signing someone out over that would be worse
    // than showing a slightly stale subscription.
    return result;
  }, [api, settle]);

  const watchSubscription = useCallback(() => {
    setWatchers(n => n + 1);
    // Also ask right now: the dialog opening is itself the moment the answer
    // matters most, and waiting a tick for the interval would show a stale plan.
    refreshMe().catch(() => {});
    return () => setWatchers(n => Math.max(0, n - 1));
  }, [refreshMe]);

  // Re-check the account while the app is open.
  //
  // Nothing pushes a server-side change to the client: a subscription granted
  // from the admin panel, a key redeemed on another machine, or a ban all
  // happen without this window hearing about it. Until this existed the verdict
  // fetched at startup stood until the next restart — which is exactly what made
  // a just-granted subscription look like it had not applied.
  //
  // Focus is the case that matters in practice: whatever changed it, the person
  // comes back to the window to look. The interval is the fallback for someone
  // sitting in front of an app they never leave, and it is deliberately slow and
  // gated on visibility — this app makes a point of doing no work in the
  // background (see HANDOFF), so a hidden window polls nothing.
  useEffect(() => {
    if (status !== "ready" || !api) return;
    const recheck = () => {
      if (document.visibilityState === "visible") refreshMe().catch(() => {});
    };
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", recheck);
    const timer = setInterval(recheck, watchers > 0 ? WATCH_MS : RECHECK_MS);
    return () => {
      window.removeEventListener("focus", recheck);
      document.removeEventListener("visibilitychange", recheck);
      clearInterval(timer);
    };
  }, [status, api, refreshMe, watchers]);

  // The key made before sign-in is bound to the account HERE, in the background, the moment
  // there is one — so nothing but the app is ever on screen for it. If it cannot be bound
  // (the server's challenge expired, say) the pending flag drops, the enrolment screen takes
  // over and makes a fresh key instead.
  const attachingRef = useRef(false);
  useEffect(() => {
    if (status !== "ready" || !passkeySetup || !passkeyPending || attachingRef.current) return;
    attachingRef.current = true;
    (async () => {
      try {
        const info = await api.hwidInfo?.().catch(() => null);
        const result = await api.passkeyRegister({
          label: info?.ok ? info.data?.hostname ?? null : null,
          attachOnly: true,
        });
        if (result?.ok || result?.error === "passkey_exists") {
          setPasskeySetup(false);
          setPasskeyPending(false);
          await refreshMe();
          await refreshPasskeySupport();
        } else {
          setPasskeyPending(false);
        }
      } catch {
        setPasskeyPending(false);
      } finally {
        attachingRef.current = false;
      }
    })();
  }, [status, passkeySetup, passkeyPending, refreshMe, refreshPasskeySupport]);

  // Google and Discord: one browser round trip in the main process, then the
  // same landing states as the e-mail code.
  async function loginWithBrowser(start) {
    setStartupError(null);
    const result = await start();
    if (result.ok) {
      setLockReason(null);
      settle(result.data.user);
    } else if (result.error === "hwid_mismatch" || result.error === "banned") {
      setLockReason({ code: result.error, details: result.details });
      setStatus("locked");
    }
    return result;
  }

  const actions = {
    // ── Passwordless sign-in ─────────────────────────────────────────────────
    // Asking for the code, then spending it. The account is created on the way
    // in if it did not exist; the server does not say which happened, and
    // nothing here needs to know.
    startEmail: (email) => api.emailStart({ email }),

    // Addresses that have signed in on this machine. Optional chaining all the
    // way down because both the browser preview and an older build have no such
    // method, and the sign-in screen must simply show no list rather than break.
    recentEmails: () => api?.recentEmails?.() ?? Promise.resolve([]),
    forgetEmail: (email) => api?.forgetEmail?.(email) ?? Promise.resolve([]),

    async verifyEmail(email, code) {
      setStartupError(null);
      const result = await api.emailVerify({ email, code });
      if (result.ok) {
        setLockReason(null);
        settle(result.data.user);
      } else if (result.error === "hwid_mismatch" || result.error === "banned") {
        setLockReason({ code: result.error, details: result.details });
        setStatus("locked");
      }
      return result;
    },

    /** Fills in the display name on the screen after a first sign-in. */
    async setName(name) {
      const result = await api.setName({ name });
      if (result.ok) settle(result.data.user);
      return result;
    },

    /**
     * The other button on that screen. The account keeps no name of its own —
     * the server fills the field with the address it is already keyed on, which
     * is what displayName was showing anyway. The visible difference is that
     * the screen stops coming back on every launch.
     */
    async skipName() {
      const result = await api.skipName();
      if (result.ok) settle(result.data.user);
      return result;
    },

    // The paths that open a browser, because an OAuth provider will only show
    // consent on its own domain. Land in the same three states as every other
    // door.
    loginWithGoogle: () => loginWithBrowser(() => api.googleLogin()),
    loginWithDiscord: () => loginWithBrowser(() => api.discordLogin()),

    // Sign in with Windows Hello. Same landing states as `login`: the password
    // was never the thing being checked, so a ban or a device mismatch has to
    // be handled identically here or the two doors behave differently.
    // Make a key before signing in; it is bound to the account once the person has (see
    // passkeyRegister in the main process). Never throws: a failure is an answer.
    async createFirstPasskey() {
      const result = await api.passkeyCreateFirst?.().catch((err) => {
        console.error("[passkey] create first:", err);
        return { ok: false, error: "passkey_failed" };
      }) ?? { ok: false, error: "passkey_failed" };
      if (result.ok) setPasskeyPending(true);
      return result;
    },

    async loginWithPasskey() {
      setStartupError(null);
      const result = await api.passkeyLogin();
      if (result.ok) {
        setLockReason(null);
        // A key just signed somebody in, so there is nothing left to set up —
        // reachable when the setup flow was started on a machine whose key the
        // local record did not know about, and the "I already have a key" way
        // out of it was taken. Without this the enrolment screen would still
        // appear and offer to create the key that just worked.
        setPasskeySetup(false);
        settle(result.data.user);
      } else if (result.error === "hwid_mismatch" || result.error === "banned") {
        setLockReason({ code: result.error, details: result.details });
        setStatus("locked");
      }
      return result;
    },

    /**
     * Dismiss the system prompt when the user backs out inside the app.
     *
     * Guarded on `api` itself, not just the method: this is called from an
     * effect cleanup, so unlike every other action here it runs whether or not
     * anyone clicked anything — and in the browser preview (no Electron, no
     * window.fiksaAuth) that made leaving the sign-in screen throw.
     */
    cancelPasskey: () => api?.passkeyCancel?.() ?? Promise.resolve({ ok: true }),
    // Calls off whichever browser round trip is in flight, Google or Discord.
    cancelOAuth: () => api?.cancelOAuth?.() ?? Promise.resolve({ ok: true }),

    // ── Windows Hello setup, started from the sign-in screen ─────────────────
    // The button there says "Set up" instead of "Sign in" when this machine has
    // no key. Pressing it does not open a prompt — there would be nothing in it
    // — it raises this flag and lets the ordinary e-mail flow run. Shell.jsx
    // picks the flag up on the other side of that sign-in and shows the enrolment
    // screen, by which time there is an account for a credential to belong to.
    // The sign-in screen is up: let the main process do its slow preparation (device
    // id, a Hello challenge) while the person is still reading it.
    prewarm: () => { try { api.prewarm?.(); } catch {} },
    openHelloSettings: () => api.openHelloSettings?.(),
    passkeyHere: () => api.passkeyHere?.().catch(() => null),
    beginPasskeySetup: () => setPasskeySetup(true),
    endPasskeySetup: () => { setPasskeySetup(false); setPasskeyPending(false); },

    async addPasskey(label) {
      // An exception in the main process reaches here as a rejection; it must become an
      // answer, or whatever is waiting on it (the enrolment screen) waits for ever.
      const result = await api.passkeyRegister({ label }).catch((err) => {
        console.error("[passkey] register:", err);
        return { ok: false, error: "passkey_failed" };
      });
      // The new key is only visible after /me is re-read; asking straight away
      // is what makes it appear in the list without closing the dialog.
      if (result.ok) await refreshMe();
      // Both outcomes move `enrolledHere`: a success enrols one, and
      // passkey_exists means the main process has just learned from Windows that
      // there was one here all along. Either way the sign-in button has to stop
      // offering to set up what exists.
      if (result.ok || result.error === "passkey_exists") await refreshPasskeySupport();
      return result;
    },

    async removePasskey(id) {
      const result = await api.passkeyDelete({ id });
      if (!result.ok) return result;
      const left = passkeys.filter(p => p.id !== id);
      setPasskeys(left);
      // Nothing left on the account means nothing left on this machine either —
      // the one case the main process cannot work out for itself, because a
      // delete is account-wide and names no machine (see auth:passkeyForgetLocal).
      // While keys remain, the local record is left alone: it may be about another
      // computer, and being wrong in that direction costs one empty prompt.
      if (left.length === 0) await api.passkeyForgetLocal?.();
      // Ask Windows again either way: the main process has just removed the key from
      // this PC as well when it was here, and the sign-in button must reflect that.
      await refreshPasskeySupport();
      return result;
    },

    async redeemKey(code) {
      const result = await api.redeemKey({ code });
      if (result.ok) settle(result.data.user);
      return result;
    },

    async resetHwid() {
      const result = await api.resetHwid();
      // The reset revoked this very session — there is nothing to stay signed
      // in to. Drop to the sign-in screen so the next login binds this machine.
      if (result.ok) signedOut();
      return result;
    },

    async logout() {
      await api.logout();
      signedOut();
    },

    refreshMe,
    /**
     * Call from a screen that displays the subscription; the returned function
     * releases the claim. Written to be used straight as an effect body:
     *
     *   useEffect(() => auth.watchSubscription(), []);
     */
    watchSubscription,
    hwidInfo: () => api.hwidInfo(),
    admin: (method, path, body) => api.admin(method, path, body),
  };

  // Whether the paid features are unlocked. The server decides (publicUser), but
  // the same verdict is derivable from the subscription date it already sends —
  // so a build talking to a deploy that predates the field still gates
  // correctly instead of treating everyone as a subscriber.
  const premium = user
    ? user.premium ?? (user.role === "admin" ||
        (!!user.subscriptionExpiresAt && new Date(user.subscriptionExpiresAt) > new Date()))
    : false;

  return (
    <AuthContext.Provider value={{ status, user, devices, passkeys, passkeySupport, passkeySetup, passkeyPending, providers, lockReason, startupError, premium, ...actions }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth used outside AuthProvider");
  return ctx;
}
