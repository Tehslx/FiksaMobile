// The phone's stand-in for the Electron main process: window.fiksaAuth and
// window.fiksaSettings with the same shape preload.cjs gives the desktop, so
// src/auth/AuthContext.jsx and src/settings/cloud.js run here unchanged.
//
// What the e-mail and Google / Discord sign-in, restoring a session, signing out,
// the profile (activation key) and the admin panel need. The
// desktop's counterparts: electron-auth.cjs and electron-settings.cjs.
//
// Imported before anything else (main.jsx): cloud.js subscribes to
// fiksaSettings.onChanged the moment it is evaluated.
import { CapacitorHttp } from "@capacitor/core";
import { API_URL, Fiksa, vault } from "./native";

const TOKEN_KEY = "fiksa.refresh";
const TIMEOUT_MS = 15000;

// ─── API client ──────────────────────────────────────────────────────────────
// Native HTTP, not fetch: the API admits no browser origin but the website, and a
// request from the native side carries none.

let session = { accessToken: null, refreshToken: null, user: null };
// Bumped on every sign-out: an answer that arrives after one is about nobody.
let signOuts = 0;

async function request(method, endpoint, body, { auth = false } = {}) {
  let res;
  try {
    res = await CapacitorHttp.request({
      url: API_URL + endpoint,
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(auth && session.accessToken ? { Authorization: `Bearer ${session.accessToken}` } : {}),
      },
      data: body,
      responseType: "json",
      connectTimeout: TIMEOUT_MS,
      readTimeout: TIMEOUT_MS,
    });
  } catch {
    return { ok: false, error: "network" };
  }
  const json = res.data && typeof res.data === "object" ? res.data : {};
  if (res.status >= 200 && res.status < 300) return { ok: true, data: json };
  return { ok: false, error: json.error || (res.status === 404 ? "route_missing" : "server_error"), details: json.details };
}

/** Authenticated call that refreshes a stale access token once. */
async function authed(method, endpoint, body) {
  const before = signOuts;
  let result = await request(method, endpoint, body, { auth: true });
  if (before !== signOuts) return { ok: false, error: "unauthorized" };
  if (result.ok || result.error !== "unauthorized") return result;
  if (!(await refreshSession()).ok) return result;
  result = await request(method, endpoint, body, { auth: true });
  return before === signOuts ? result : { ok: false, error: "unauthorized" };
}

// ─── session ─────────────────────────────────────────────────────────────────

/**
 * This phone as the server sees it: ANDROID_ID in its own namespace, the model as the label.
 * No ANDROID_ID, no machineGuid: "android:" alone would be one shared identity for every such
 * phone. With nothing to identify it by, the server refuses the sign-in instead.
 */
let devicePromise = null;
const hwid = () =>
  (devicePromise ||= Fiksa.device().then(
    ({ id, model }) => ({ ...(id ? { machineGuid: `android:${id}` } : {}), hostname: model, kind: "android" }),
    () => ({ kind: "android" }),
  ));

async function adopt(data) {
  session = { accessToken: data.accessToken, refreshToken: data.refreshToken, user: data.user };
  // Awaited: refresh tokens rotate, and a launch that finds the spent one is read
  // by the server as theft, which ends the session.
  await vault.set(TOKEN_KEY, data.refreshToken);
  return { ok: true, data: { user: data.user } };
}

let sessionEnded = () => {};
const SESSION_OVER = new Set(["unauthorized", "banned", "hwid_mismatch"]);

// One refresh in flight: two would present the same single-use token.
let refreshing = null;
function refreshSession() {
  return (refreshing ||= doRefresh().finally(() => { refreshing = null; }));
}

async function doRefresh() {
  const before = signOuts;
  if (!session.refreshToken) return { ok: false, error: "unauthorized" };
  const result = await request("POST", "/auth/refresh", { refreshToken: session.refreshToken });
  if (before !== signOuts) {
    if (result.ok) revoke(result.data.refreshToken);
    return { ok: false, error: "unauthorized" };
  }
  if (!result.ok) {
    if (SESSION_OVER.has(result.error)) {
      const wasIn = !!session.user;
      await signOutLocal();
      if (wasIn) sessionEnded({ error: result.error, details: result.details });
    }
    return result;
  }
  return adopt(result.data);
}

const revoke = (refreshToken) => { request("POST", "/auth/logout", { refreshToken }).catch(() => {}); };

async function signOutLocal() {
  signOuts += 1;
  session = { accessToken: null, refreshToken: null, user: null };
  settings.reset();
  await vault.remove(TOKEN_KEY);
}

// ─── Google and Discord ──────────────────────────────────────────────────────
// The desktop's flow (electron-auth.cjs → oauthSignIn), RFC 8252: the provider's page
// in a Custom Tab, never the WebView (Google refuses embedded views), and the redirect
// caught on a 127.0.0.1 port the app listens on (FiksaPlugin.kt → oauthListen). So the
// server and the provider consoles need nothing new: it is the same loopback redirect
// the desktop sends. The code is useless without the PKCE verifier, which stays on the API.

async function oauth(provider) {
  let port;
  try { ({ port } = await Fiksa.oauthListen()); } catch { return { ok: false, error: "oauth_failed" }; }
  const started = await request("POST", `/auth/oauth/${provider}/start`, { redirectUri: `http://127.0.0.1:${port}/callback` });
  if (!started.ok) { Fiksa.oauthCancel().catch(() => {}); return started; }
  let back;
  try { back = await Fiksa.oauthOpen({ url: started.data.authUrl }); } catch { return { ok: false, error: "oauth_failed" }; }
  // Back in the app with nothing delivered: the tab was closed.
  if (back.error) return { ok: false, error: back.error === "cancelled" || back.error === "access_denied" ? "oauth_cancelled" : "oauth_failed" };
  if (back.state !== started.data.state) return { ok: false, error: "oauth_failed" };
  const result = await request("POST", `/auth/oauth/${provider}/callback`, { code: back.code, state: back.state, hwid: await hwid() });
  if (result.ok) return adopt(result.data);
  // invalid_credentials is a code the server could not redeem, not a wrong password.
  return result.error === "invalid_credentials" ? { ...result, error: "oauth_failed" } : result;
}

let restoring = null;

window.fiksaAuth = {
  restore() {
    if (session.user && session.accessToken) return Promise.resolve({ ok: true, data: { user: session.user } });
    return (restoring ||= (async () => {
      session.refreshToken ||= await vault.get(TOKEN_KEY);
      if (!session.refreshToken) return { ok: false, error: "no_session" };
      return refreshSession();
    })().finally(() => { restoring = null; }));
  },
  providers: () => request("GET", "/auth/providers"),
  googleLogin: () => oauth("google"),
  discordLogin: () => oauth("discord"),
  cancelOAuth: () => Fiksa.oauthCancel().then(() => ({ ok: true }), () => ({ ok: true })),
  emailStart: ({ email }) => request("POST", "/auth/email/start", { email }),
  async emailVerify({ email, code }) {
    const result = await request("POST", "/auth/email/verify", { email, code, hwid: await hwid() });
    return result.ok ? adopt(result.data) : result;
  },
  async logout() {
    const { refreshToken } = session;
    await signOutLocal();
    if (refreshToken) revoke(refreshToken);
    return { ok: true };
  },
  onSessionEnded(cb) {
    sessionEnded = cb;
    return () => { if (sessionEnded === cb) sessionEnded = () => {}; };
  },
  me: () => authed("GET", "/auth/me"),
  async redeemKey({ code }) {
    const result = await authed("POST", "/auth/keys/redeem", { code });
    if (result.ok) session.user = result.data.user;
    return result;
  },
  // The admin panel's passthrough, confined to /admin/* as on the desktop (auth:admin),
  // so a bug in the panel cannot call any other endpoint with the user's token.
  admin(method, endpoint, body) {
    if (typeof endpoint !== "string" || !endpoint.startsWith("/admin/")) return Promise.resolve({ ok: false, error: "forbidden" });
    if (!["GET", "POST", "PATCH", "DELETE"].includes(method)) return Promise.resolve({ ok: false, error: "invalid_input" });
    return authed(method, endpoint, body);
  },
};

// ─── account preferences ─────────────────────────────────────────────────────
// What electron-settings.cjs does for the desktop, without its disk copy: the
// server's document, the edits it has not confirmed, and the traffic between.
// cloud.js keeps theme and language on the phone too (localStorage), so a launch
// never waits for this.

const settings = (() => {
  let confirmed = { settings: {}, revision: 0 };
  let pending = {};
  let timer = null;
  let inflight = null;
  const listeners = new Set();

  const effective = () => ({ ...confirmed.settings, ...pending });
  const notify = () => { const doc = effective(); listeners.forEach((fn) => fn(doc)); };
  const take = (data) => {
    if (!data?.settings || !(Number(data.revision) >= confirmed.revision)) return false;
    confirmed = { settings: data.settings, revision: Number(data.revision) };
    return true;
  };

  async function push() {
    clearTimeout(timer);
    timer = null;
    if (inflight || !session.user || !Object.keys(pending).length) return inflight;
    const sending = { ...pending };
    inflight = authed("PATCH", "/settings", { changes: sending });
    const result = await inflight;
    inflight = null;
    // Confirmed, or refused as invalid (a retry would not change that): the edit
    // leaves `pending` unless a newer one for the same key came in meanwhile.
    if (result.ok || result.error === "invalid_input") {
      for (const [k, v] of Object.entries(sending)) if (pending[k] === v) delete pending[k];
    }
    if (result.ok) take(result.data);
    // ponytail: flat 10 s retry; electron-settings.cjs backs off and honours 429 if this ever hammers.
    if (Object.keys(pending).length) timer = setTimeout(push, result.ok ? 800 : 10_000);
    notify();
    return result;
  }

  return {
    reset() {
      clearTimeout(timer);
      confirmed = { settings: {}, revision: 0 };
      pending = {};
      timer = inflight = null;
    },
    api: {
      async load() {
        if (!session.user) return { ok: false, error: "signed_out" };
        const result = await authed("GET", "/settings");
        if (result.ok) take(result.data);
        return { ok: true, data: { settings: effective(), revision: confirmed.revision } };
      },
      async set(patch) {
        if (!session.user) return { ok: false, error: "signed_out" };
        Object.assign(pending, patch);
        clearTimeout(timer);
        timer = setTimeout(push, 800);   // a burst of taps is one request
        return { ok: true };
      },
      async refresh() {
        if (!session.user) return { ok: true };
        const result = await authed("GET", "/settings");
        if (result.ok && take(result.data)) notify();
        return { ok: true };
      },
      flush: () => push(),
      onChanged(cb) {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
    },
  };
})();

window.fiksaSettings = settings.api;
