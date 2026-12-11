// The admin panel on the phone: the desktop's users, activation keys and audit log
// (src/auth/AdminPanel.jsx) with the same calls and wording (src/auth/adminShared.js).
// Opened from the profile for role "admin" only; the server checks the role on every
// call, so that is convenience, not the lock. "This computer" stays on the desktop.
import { useCallback, useEffect, useState } from "react";
import { t, tf } from "../../src/i18n";
import { useAuth } from "../../src/auth/AuthContext";
import { fmtDate, useAdminCall, subscriptionState, extendedUntil, loginVia, actionLabel, summarise } from "../../src/auth/adminShared";
import { Icon, Sheet, useBack, useLeave } from "./ui";

const TABS = [["users", "admUsers"], ["keys", "admKeys"], ["audit", "admAudit"]];

export default function Admin({ locale, onBack, toast }) {
  const auth = useAuth();
  const [tab, setTab] = useState("users");
  const [open, setOpen] = useState(null);       // the user whose card is on top
  const [version, setVersion] = useState(0);    // bumped after a change: the list reloads
  const { call, busy, error } = useAdminCall(locale);
  useBack(onBack);
  useEffect(() => { if (error) toast(error, true); }, [error]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [card, cardOut] = useLeave(open);

  return (
    <>
    <div className={`screen no-tabs${open ? " under" : ""}`} aria-hidden={!!open || undefined}>
      <div className="topbar">
        <button className="iconbtn" aria-label={t("back", locale)} onClick={onBack}><Icon name="chevron-left" /></button>
        <div className="topbar-title">{t("adminPanel", locale)}</div>
        <span className="iconbtn" aria-hidden="true" />
      </div>
      <div className="adm-head">
        <div className="segtrack" role="tablist">
          {TABS.map(([id, label]) => (
            <button key={id} className={`seg${tab === id ? " on" : ""}`} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
              {t(label, locale)}
            </button>
          ))}
        </div>
      </div>

      {tab === "users" && <Users call={call} locale={locale} meId={auth.user?.uid} version={version} onOpen={setOpen} />}
      {tab === "keys" && <Keys call={call} busy={busy} locale={locale} toast={toast} />}
      {tab === "audit" && <Audit call={call} locale={locale} />}

    </div>
    {/* On top of the list, which keeps its search, filter and scroll underneath. */}
    {card && (
      <div className={`over${cardOut ? " out" : ""}`}>
        <UserCard key={card.uid} user={card} call={call} busy={busy} locale={locale} isSelf={card.uid === auth.user?.uid}
          onBack={() => setOpen(null)}
          onChanged={() => setVersion((n) => n + 1)}
          onGone={() => { setOpen(null); setVersion((n) => n + 1); }} />
      </div>
    )}
    </>
  );
}

const Empty = ({ text }) => <div className="row"><span className="row-main row-desc">{text}</span></div>;

// ─── users ───────────────────────────────────────────────────────────────────
const FILTERS = [["all", "admFilterAll"], ["active", "admFilterActive"], ["expired", "admFilterExpired"], ["banned", "admFilterBanned"], ["admin", "admFilterAdmins"]];

function Users({ call, locale, meId, version, onOpen }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [data, setData] = useState(null);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ status, limit: "100" });
    if (query.trim()) params.set("q", query.trim());
    const result = await call("GET", `/admin/users?${params}`);
    if (result.ok) setData(result.data);
  }, [call, query, status]);

  // Debounced: typing a name is one request, not one per letter.
  useEffect(() => {
    const id = setTimeout(load, 250);
    return () => clearTimeout(id);
  }, [load, version]);

  return (
    <>
      <div className="adm-head">
        <input className="field" type="search" value={query} placeholder={t("admSearch", locale)} aria-label={t("admSearch", locale)}
          spellCheck={false} autoComplete="off" enterKeyHint="search" onChange={(e) => setQuery(e.target.value)} />
      </div>
      <div className="chips" role="radiogroup" aria-label={t("admUsers", locale)}>
        {FILTERS.map(([id, label]) => (
          <button key={id} className={`chip${status === id ? " on" : ""}`} role="radio" aria-checked={status === id} onClick={() => setStatus(id)}>
            {t(label, locale)}
          </button>
        ))}
      </div>
      <div className="body scroll">
        {data && (
          <div className="box">
            {data.users.map((u) => {
              const state = subscriptionState(u, locale);
              return (
                <button key={u.uid} className="row" onClick={() => onOpen(u)}>
                  <span className="avatar sm" aria-hidden="true">{(u.name || u.email || "").slice(0, 1)}</span>
                  <span className="row-main">
                    <span className="row-title">{u.name || "—"}{u.uid === meId && <span className="you"> · {t("admYou", locale)}</span>}</span>
                    <span className="row-desc ell">#{u.uid} · {u.email}</span>
                  </span>
                  <span className={`pchip ${state.cls}`}>{state.label}</span>
                </button>
              );
            })}
            {!data.users.length && <Empty text={t("admNoUsers", locale)} />}
          </div>
        )}
        <div className="gap24" />
      </div>
    </>
  );
}

// The actions that cannot be taken back with one tap ask first, as delete does on the desktop.
const ASK = {
  demote: ["admDemote", "admRoleHint", "admDemoteBtn"],
  ban: ["admBan", "admBanHint", "admBanBtn"],
  remove: ["admDelete", "admDeleteSure", "admDeleteConfirm"],
};

function UserCard({ user: first, call, busy, locale, isSelf, onBack, onChanged, onGone }) {
  const [user, setUser] = useState(first);
  const [detail, setDetail] = useState(null);
  const [asking, setAsking] = useState(null);   // a key of ASK
  useBack(onBack);

  useEffect(() => {
    call("GET", `/admin/users/${user.uid}`).then((r) => r.ok && setDetail(r.data));
  }, [call, user.uid]);

  async function patch(body) {
    const result = await call("PATCH", `/admin/users/${user.uid}`, body);
    if (result.ok) { setUser(result.data.user); onChanged(); }
    return result;
  }

  async function confirm() {
    const result = asking === "remove"
      ? await call("DELETE", `/admin/users/${user.uid}`)
      : await patch(asking === "ban" ? { banned: true, banReason: "" } : { role: "user" });
    setAsking(null);
    if (result.ok && asking === "remove") onGone();
  }

  const state = subscriptionState(user, locale);
  const isAdmin = user.role === "admin";

  return (
    <div className="screen no-tabs">
      <div className="topbar">
        <button className="iconbtn" aria-label={t("back", locale)} onClick={onBack}><Icon name="chevron-left" /></button>
        <div className="topbar-title">{t("admUsers", locale)}</div>
        <span className="iconbtn" aria-hidden="true" />
      </div>
      <div className="body scroll">
        <div className="hero">
          <div className="avatar" aria-hidden="true">{(user.name || user.email || "").slice(0, 1)}</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="hero-name">{user.name || "—"}</div>
            <div className="hero-mail">{user.email}</div>
            <div className="hero-chips">
              <span className="pchip">UID {user.uid}</span>
              <span className={`pchip ${state.cls}`}>{state.label}</span>
              {isSelf && <span className="pchip strong">{t("admYou", locale)}</span>}
            </div>
          </div>
        </div>

        <div className="gap20" />
        <div className="lbl">{t("admSubscription", locale)}</div>
        <div className="box">
          <div className="row">
            <span className="row-main">
              <span className="row-title">
                {user.subscription_expires_at ? tf("admUntil", locale, { date: fmtDate(user.subscription_expires_at, locale) }) : t("admNoSub", locale)}
              </span>
              <span className="row-desc">{t("admExtendHint", locale)}</span>
            </span>
          </div>
          <div className="row btns">
            {[7, 30, 90, 365].map((d) => (
              <button key={d} className="btn neutral sm" disabled={busy} onClick={() => patch({ subscriptionExpiresAt: extendedUntil(user, d) })}>
                {tf("admPlusDays", locale, { n: d })}
              </button>
            ))}
            <button className="btn neutral sm" disabled={busy || !user.subscription_expires_at} onClick={() => patch({ subscriptionExpiresAt: null })}>
              {t("admClear", locale)}
            </button>
          </div>
        </div>

        <div className="gap20" />
        <div className="lbl">{t("admDeviceGroup", locale)}</div>
        <div className="box">
          <div className="row">
            <span className="row-main">
              <span className="row-title">{tf("resetsLeft", locale, { n: user.hwid_resets_left })}</span>
              <span className="row-desc">
                {detail
                  ? (detail.devices.length
                    ? detail.devices.map((d) => `${d.label}${d.active ? "" : ` (${t("admRevoked", locale)})`}`).join(", ")
                    : t("admNoDevices", locale))
                  : "…"}
              </span>
            </span>
          </div>
          <div className="row btns">
            <button className="btn neutral sm" disabled={busy} onClick={() => patch({ hwidResetsLeft: user.hwid_resets_left + 1 })}>
              {t("admAddReset", locale)}
            </button>
            <button className="btn neutral sm" disabled={busy} onClick={async () => {
              const r = await call("POST", `/admin/users/${user.uid}/hwid/reset`, {});
              if (r.ok) onGone();
            }}>
              {t("admUnbind", locale)}
            </button>
          </div>
        </div>

        <div className="gap20" />
        <div className="lbl">{t("admActivity", locale)}</div>
        <div className="box">
          <div className="row">
            <span className="row-main row-title">{t("admRegistered", locale)}</span>
            <span className="n">{fmtDate(user.created_at, locale)}</span>
          </div>
          <div className="row">
            <span className="row-main row-title">{t("admLastSeen", locale)}</span>
            <span className="n">{fmtDate(user.last_login_at, locale, true)}</span>
          </div>
          {detail?.logins.length > 0 && (
            <div className="row">
              <span className="row-main">
                <span className="row-title">{t("admLogins", locale)}</span>
                {detail.logins.slice(0, 6).map((l, i) => (
                  <span key={i} className={`row-desc${l.success ? "" : " bad"}`}>
                    {fmtDate(l.created_at, locale, true)}{l.reason ? ` · ${loginVia(l.reason, locale)}` : ""}
                  </span>
                ))}
              </span>
            </div>
          )}
        </div>

        {/* Not offered on yourself: the server refuses it, and a button that always fails is a trap. */}
        {!isSelf && (
          <>
            <div className="gap20" />
            <div className="lbl">{t("admManage", locale)}</div>
            <div className="box">
              <button className="row" disabled={busy} onClick={() => (isAdmin ? setAsking("demote") : patch({ role: "admin" }))}>
                <span className="row-main">
                  <span className="row-title">{t(isAdmin ? "admDemote" : "admMakeAdmin", locale)}</span>
                  <span className="row-desc">{t("admRoleHint", locale)}</span>
                </span>
              </button>
              <button className={`row${user.banned_at ? "" : " danger"}`} disabled={busy}
                onClick={() => (user.banned_at ? patch({ banned: false, banReason: null }) : setAsking("ban"))}>
                <span className="row-main">
                  <span className="row-title">{t(user.banned_at ? "admUnban" : "admBan", locale)}</span>
                  <span className="row-desc">{t("admBanHint", locale)}</span>
                </span>
              </button>
              <button className="row danger" disabled={busy} onClick={() => setAsking("remove")}>
                <span className="row-main">
                  <span className="row-title">{t("admDelete", locale)}</span>
                  <span className="row-desc">{t("admDeleteHint", locale)}</span>
                </span>
              </button>
            </div>
          </>
        )}
        <div className="gap24" />
      </div>

      {asking && (
        <Sheet onClose={() => !busy && setAsking(null)}>
          <h2 className="h-md">{t(ASK[asking][0], locale)}</h2>
          <div className="gap8" />
          <p className="sub">{user.name || user.email} · #{user.uid}</p>
          <div className="gap8" />
          <p className="sub">{t(ASK[asking][1], locale)}</p>
          <div className="gap20" />
          <button className="btn danger" disabled={busy} onClick={confirm}>{busy ? <span className="spin" /> : t(ASK[asking][2], locale)}</button>
          <div className="gap8" />
          <button className="btn alt" disabled={busy} onClick={() => setAsking(null)}>{t("cancel", locale)}</button>
        </Sheet>
      )}
    </div>
  );
}

// ─── keys ────────────────────────────────────────────────────────────────────
const KEY_FILTERS = [["unused", "admKeysUnused"], ["used", "admKeysUsed"], ["all", "admFilterAll"]];

/** A key is made to be handed to somebody: navigator.clipboard where the WebView allows it, the old way where not. */
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  const el = document.createElement("textarea");
  el.value = text;
  el.style.cssText = "position:fixed;opacity:0;user-select:text;-webkit-user-select:text";
  document.body.appendChild(el);
  el.select();
  const ok = document.execCommand("copy");
  el.remove();
  return ok;
}

function Keys({ call, busy, locale, toast }) {
  const [keys, setKeys] = useState(null);
  const [days, setDays] = useState("30");
  const [count, setCount] = useState("1");
  const [note, setNote] = useState("");
  const [filter, setFilter] = useState("unused");

  const load = useCallback(async () => {
    const result = await call("GET", `/admin/keys?status=${filter}`);
    if (result.ok) setKeys(result.data.keys);
  }, [call, filter]);
  useEffect(() => { load(); }, [load]);

  const nDays = Number(days);
  const nCount = Number(count);
  const valid = Number.isInteger(nDays) && nDays >= 1 && Number.isInteger(nCount) && nCount >= 1;

  async function generate(e) {
    e.preventDefault();
    if (busy || !valid) return;
    const result = await call("POST", "/admin/keys", { days: nDays, count: nCount, note: note.trim() || undefined });
    if (!result.ok) return;
    setNote("");
    if (filter === "unused") load(); else setFilter("unused");
  }

  return (
    <div className="body scroll">
      <div className="lbl">{t("admNewKeys", locale)}</div>
      <form className="box keygen" onSubmit={generate}>
        <div className="pair">
          <label className="kg-field">
            <span className="kg-l">{t("admDays", locale)}</span>
            <input className="field" type="number" inputMode="numeric" min="1" max="3650" value={days} onChange={(e) => setDays(e.target.value)} />
          </label>
          <label className="kg-field">
            <span className="kg-l">{t("admCount", locale)}</span>
            <input className="field" type="number" inputMode="numeric" min="1" max="200" value={count} onChange={(e) => setCount(e.target.value)} />
          </label>
        </div>
        <label className="kg-field">
          <span className="kg-l">{t("admNote", locale)}</span>
          <input className="field" value={note} maxLength={200} placeholder={t("admNoteHint", locale)} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button className="btn" type="submit" disabled={busy || !valid}>{t("admGenerate", locale)}</button>
      </form>

      <div className="gap20" />
      <div className="lbl">{t("admKeyList", locale)}</div>
      <div className="chips flush" role="radiogroup" aria-label={t("admKeys", locale)}>
        {KEY_FILTERS.map(([id, label]) => (
          <button key={id} className={`chip${filter === id ? " on" : ""}`} role="radio" aria-checked={filter === id} onClick={() => setFilter(id)}>
            {t(label, locale)}
          </button>
        ))}
      </div>
      {keys && (
        <div className="box">
          {keys.map((k) => (
            <div key={k.id} className="row k">
              <span className="row-main">
                <span className="row-title mono">{k.code}</span>
                <span className="row-desc">
                  {tf("admDaysShort", locale, { n: k.days })}
                  {k.note ? ` · ${k.note}` : ""}
                  {k.redeemed_at ? ` · ${k.redeemed_by ?? t("admKeyUsed", locale)}` : ""}
                </span>
              </span>
              <button className="iconbtn" aria-label={t("admCopy", locale)}
                onClick={() => copyText(k.code).then((ok) => ok && toast(t("admCopied", locale)))}>
                <Icon name="copy" className="ic-s" />
              </button>
              {!k.redeemed_at && (
                <button className="iconbtn" aria-label={t("delete", locale)} disabled={busy} onClick={async () => {
                  const r = await call("DELETE", `/admin/keys/${k.id}`);
                  if (r.ok) load();
                }}>
                  <Icon name="trash" className="ic-s" />
                </button>
              )}
            </div>
          ))}
          {!keys.length && <Empty text={t("admNoKeys", locale)} />}
        </div>
      )}
      <div className="gap24" />
    </div>
  );
}

// ─── audit ───────────────────────────────────────────────────────────────────
function Audit({ call, locale }) {
  const [entries, setEntries] = useState(null);

  useEffect(() => {
    call("GET", "/admin/audit?limit=200").then((r) => setEntries(r.ok ? r.data.entries : []));
  }, [call]);

  return (
    <div className="body scroll">
      {entries && (
        <div className="box">
          {entries.map((e) => {
            const details = summarise(e.action, e.details, locale);
            return (
              <div key={e.id} className="row">
                <span className="row-main">
                  <span className="row-desc">{fmtDate(e.created_at, locale, true)}</span>
                  <span className="audit">
                    <b>{e.actor_name ?? "—"}</b> {actionLabel(e.action, locale)}{e.target_name ? <> → <b>{e.target_name}</b></> : null}
                  </span>
                  {details && <span className="row-desc">{details}</span>}
                </span>
              </div>
            );
          })}
          {!entries.length && <Empty text={t("admNoAudit", locale)} />}
        </div>
      )}
      <div className="gap24" />
    </div>
  );
}
