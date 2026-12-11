// Screen 08: the account, Premium, the player, theme and language, the account's
// devices, signing out. Player, theme and language are the account's own
// preferences (src/settings/cloud.js), so a change here reaches the desktop too,
// and the other way round. The desktop's counterparts: SettingsModal in
// src/App.jsx, src/auth/AccountModal.jsx, src/auth/PremiumModal.jsx.
import { useEffect, useState } from "react";
import { App as CapApp } from "@capacitor/app";
import { t, tf, authError, setLocale, useLocalePref } from "../../src/i18n";
import { LANGUAGES, SYSTEM } from "../../src/locales";
import { useAuth } from "../../src/auth/AuthContext";
import { formatDate, subscriptionLabel, PREMIUM_FEATURES } from "../../src/auth/plan";
import { useSetting } from "../../src/settings/cloud";
import { useTheme } from "../../src/theme";
import BrandMark from "../../src/ui/BrandMark";
import { Icon, Sheet } from "./ui";

const REPO = "https://github.com/Tehslx/FiksaMobile";
// GitHub nicknames and names, not translated.
const AUTHORS = [["wardensu", "Михайлов Дэниз Ахметович"], ["Tehslx", "Тюменцев Иван Александрович"]];

export default function Profile({ locale, toast, onAdmin }) {
  const auth = useAuth();
  // The plan is on this screen: the account is re-checked often while it is open,
  // so a key redeemed or a plan granted on the desktop shows up without signing in again.
  useEffect(() => auth.watchSubscription(), [auth.watchSubscription]);

  const [about, setAbout] = useState(false);
  const user = auth.user || {};
  const name = user.name || user.displayName || user.email || "";
  return (
    <>
    <div className="topbar" />
    <div className="body scroll">
      <h1 className="h-xl" style={{ marginBottom: 16 }}>{t("mProfile", locale)}</h1>
      <div className="hero">
        <div className="avatar" aria-hidden="true">{name.slice(0, 1)}</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="hero-name">{name}</div>
          {user.email && user.email !== name && <div className="hero-mail">{user.email}</div>}
          <div className="hero-chips">
            <span className={`pchip${auth.premium ? " strong" : ""}`}>{subscriptionLabel(user, auth.premium, locale)}</span>
            {user.uid != null && <span className="pchip">UID {user.uid}</span>}
            {user.createdAt && <span className="pchip">{tf("memberSince", locale, { date: formatDate(user.createdAt, locale) })}</span>}
          </div>
        </div>
      </div>

      {/* The server checks the role on every call: this row is a shortcut, not the lock. */}
      {user.role === "admin" && (
        <>
          <div className="gap20" />
          <div className="box">
            <button className="row" onClick={onAdmin}>
              <Icon name="shield" className="ic-s" />
              <span className="row-main row-title">{t("adminPanel", locale)}</span>
              <Icon name="chevron-right" className="ic-s go" />
            </button>
          </div>
        </>
      )}

      <div className="gap20" />
      <div className="lbl">{t("premium", locale)}</div>
      <Premium locale={locale} toast={toast} />

      <div className="gap20" />
      <div className="lbl">{t("mPlayer", locale)}</div>
      <div className="box">
        <Toggle k="rounded" on="on" off="off" label={t("roundedCorners", locale)} />
        <Toggle k="autohide" on="on" off="off" label={t("autoHideControls", locale)} />
        <Toggle k="timemode" on="remaining" off="elapsed" label={t("mTimeRemaining", locale)} />
        <Toggle k="playerShot" on="on" off="off" label={t("mShotButton", locale)} />
      </div>

      <div className="gap20" />
      <div className="lbl">{t("appearanceGroup", locale)}</div>
      <div className="box"><ThemePicker locale={locale} /></div>

      <div className="gap20" />
      <div className="lbl">{t("language", locale)}</div>
      <div className="box"><LanguageRows locale={locale} /></div>

      <div className="gap20" />
      <div className="lbl">{t("myDevices", locale)}</div>
      <Devices locale={locale} />

      <div className="gap20" />
      <div className="box">
        <button className="row" onClick={() => setAbout(true)}>
          <Icon name="info" className="ic-s" />
          <span className="row-main row-title">{t("mAbout", locale)}</span>
          <Icon name="chevron-right" className="ic-s go" />
        </button>
        <button className="row" onClick={() => auth.logout()}>
          <Icon name="logout" className="ic-s" />
          <span className="row-main row-title">{t("signOut", locale)}</span>
        </button>
      </div>
      <div className="gap24" />
    </div>
    {about && <About locale={locale} onClose={() => setAbout(false)} />}
    </>
  );
}

/** The app's name, version (from the installed package, not typed by hand), authors and the repository. */
function About({ locale, onClose }) {
  const [version, setVersion] = useState("");
  useEffect(() => { CapApp.getInfo().then((i) => setVersion(i.version)).catch(() => {}); }, []);
  return (
    <Sheet onClose={onClose}>
      <div style={{ display: "flex", justifyContent: "center", color: "var(--fg)" }}><BrandMark size={56} /></div>
      <h2 className="h-md" style={{ textAlign: "center", marginTop: 12 }}>FIKSA</h2>
      {version && <div className="note" style={{ textAlign: "center" }}>{tf("mAboutVersion", locale, { v: version })}</div>}
      <div className="gap16" />
      <div className="note" style={{ paddingTop: 0 }}>{t("mAboutText", locale)}</div>
      <div className="gap16" />
      <div className="lbl">{t("mAboutAuthors", locale)}</div>
      <div className="box">
        {AUTHORS.map(([nick, full]) => (
          <div key={nick} className="row">
            <span className="row-main">
              <span className="row-title">{full}</span>
              <span className="row-desc">GitHub: {nick}</span>
            </span>
          </div>
        ))}
      </div>
      <div className="gap16" />
      <div className="box">
        <a className="row" href={REPO} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "none", color: "inherit" }}>
          <span className="row-main row-title">{t("mAboutRepo", locale)}</span>
          <Icon name="chevron-right" className="ic-s go" />
        </a>
      </div>
      <div className="gap16" />
      <div className="note" style={{ textAlign: "center" }}>© 2026 FIKSA</div>
      <div className="gap16" />
      <button className="btn alt" onClick={onClose}>{t("close", locale)}</button>
    </Sheet>
  );
}

// What Premium gives on the phone: no per-app mute here, and a screenshot is a frame
// saved from the player, not a hotkey over the whole screen.
const PHONE_FEATURES = PREMIUM_FEATURES
  .filter(([icon]) => icon !== "mute")
  .map(([icon, name, desc]) => (icon === "shot" ? [icon, name, "mPremiumFeatShotDesc"] : [icon, name, desc]));

/** What the account is on (a tap shows what Premium gives) and the activation key field. An admin's access comes from the role, not a key. */
function Premium({ locale, toast }) {
  const auth = useAuth();
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const isAdmin = auth.user?.role === "admin";
  const title = t(auth.premium ? "premiumActive" : "premiumFree", locale);
  const sub = !auth.premium ? t("pmFreeSub", locale)
    : isAdmin ? t("roleAdmin", locale)
    : tf("premiumActiveUntil", locale, { date: formatDate(auth.user?.subscriptionExpiresAt, locale) });

  async function activate(e) {
    e.preventDefault();
    if (busy || key.length < 4) return;
    setBusy(true);
    const result = await auth.redeemKey(key);
    setBusy(false);
    if (result.ok) { setKey(""); toast(t("keyActivated", locale)); }
    else toast(authError(result.error, locale), true);
  }

  return (
    <>
      <div className="box">
        <button className="row" onClick={() => setOpen(true)}>
          <Icon name="crown" className="ic-s" />
          <span className="row-main">
            <span className="row-title">{title}</span>
            <span className="row-desc">{sub}</span>
          </span>
          <Icon name="chevron-right" className="ic-s go" />
        </button>
        {!isAdmin && (
          <form className="row keyform" onSubmit={activate}>
            {/* Keys are stored upper-case: a pasted lower-case one just works. */}
            <input className="field mono" value={key} placeholder={t("enterKeyPlaceholder", locale)} aria-label={t("haveKey", locale)}
              spellCheck={false} autoCapitalize="characters" autoComplete="off" enterKeyHint="done"
              onChange={(e) => setKey(e.target.value.toUpperCase().slice(0, 19))} />
            <button className="btn" type="submit" disabled={busy || key.length < 4}>{t("activateKey", locale)}</button>
          </form>
        )}
      </div>
      {!isAdmin && <div className="note">{t("premiumKeyHint", locale)}</div>}
      {open && (
        // The desktop's PremiumModal: the plan, then what Premium gives, ticked once it is unlocked.
        <Sheet onClose={() => setOpen(false)}>
          <h2 className="h-md">{t("premiumTitle", locale)}</h2>
          <div className="gap16" />
          <div className={`box plan${auth.premium ? " on" : ""}`}>
            <div className="row">
              <Icon name="crown" className="ic-s" />
              <span className="row-main">
                <span className="row-title">{title}</span>
                <span className="row-desc">{sub}</span>
              </span>
            </div>
          </div>
          <div className="feats">
            {PHONE_FEATURES.map(([, name, desc]) => (
              <div key={name} className="row">
                <Icon name={auth.premium ? "check" : "lock"} className="ic-s" strokeWidth={auth.premium ? 2.4 : 2} />
                <span className="row-main">
                  <span className="row-title">{t(name, locale)}</span>
                  <span className="row-desc">{t(desc, locale)}</span>
                </span>
              </div>
            ))}
          </div>
          <div className="gap16" />
          <button className="btn alt" onClick={() => setOpen(false)}>{t("close", locale)}</button>
        </Sheet>
      )}
    </>
  );
}

/** One account preference as a switch row; the two values it flips between. */
function Toggle({ k, on, off, label }) {
  const [value, set] = useSetting(k);
  return (
    <button className="row" role="switch" aria-checked={value === on} onClick={() => set(value === on ? off : on)}>
      <span className="row-main row-title">{label}</span>
      <span className={`switch${value === on ? " on" : ""}`} aria-hidden="true" />
    </button>
  );
}

/**
 * Every device bound to the account: one PC and one phone at most (api/src/services/devices.js).
 * Unbinding is for admins only for now (the admin panel's "Unbind"), so there is no reset here.
 */
function Devices({ locale }) {
  const auth = useAuth();
  const devices = auth.devices.filter((d) => d.active);
  return (
    <div className="box">
      {devices.map((d) => (
        <div key={d.id} className="row">
          <Icon name={d.kind === "android" ? "phone" : "monitor"} className="ic-s" />
          <span className="row-main">
            <span className="row-title">{d.label || "—"}</span>
            <span className="row-desc">{tf("boundSince", locale, { date: formatDate(d.firstSeenAt, locale) })}</span>
          </span>
          {/* The account's one active phone is the one signed in here. */}
          {d.kind === "android" && <span className="pchip">{t("mThisPhone", locale)}</span>}
        </div>
      ))}
      {!devices.length && <div className="row"><span className="row-main row-desc">—</span></div>}
    </div>
  );
}

const SKETCH = {
  light: <span className="sk" data-theme="light"><span className="sk-side"><span className="sk-dot" /><span className="sk-line" /><span className="sk-line" /></span><span className="sk-main"><span className="sk-title" /><span className="sk-line" /><span className="sk-line" style={{ width: "60%" }} /></span></span>,
  dark: <span className="sk" data-theme="dark"><span className="sk-side"><span className="sk-dot" /><span className="sk-line" /><span className="sk-line" /></span><span className="sk-main"><span className="sk-title" /><span className="sk-line" /><span className="sk-line" style={{ width: "60%" }} /></span></span>,
  // Half and half: whichever the phone is set to.
  system: <><span className="sk" data-theme="light"><span className="sk-side"><span className="sk-dot" /><span className="sk-line" /><span className="sk-line" /></span><span className="sk-main"><span className="sk-title" /><span className="sk-line" /></span></span><span className="sk" data-theme="dark"><span className="sk-main"><span className="sk-title" /><span className="sk-line" /></span></span></>,
};

function ThemePicker({ locale }) {
  const { pref, setPref } = useTheme();
  const options = [["system", "themeSystem"], ["light", "themeLight"], ["dark", "themeDark"]];
  return (
    <div className="themes" role="radiogroup" aria-label={t("theme", locale)}>
      {options.map(([value, label]) => (
        <button key={value} className={`tp${pref === value ? " on" : ""}`} role="radio" aria-checked={pref === value} onClick={() => setPref(value)}>
          <span className="tp-ring"><span className="tp-pic">{SKETCH[value]}</span></span>
          {t(label, locale)}
        </button>
      ))}
    </div>
  );
}

/** "As the phone" and every language the app speaks, each in its own name. */
export function LanguageRows({ locale, onPicked }) {
  const pref = useLocalePref();
  const options = [{ code: SYSTEM, name: t("mLanguageSystem", locale) }, ...LANGUAGES];
  return (
    <div role="radiogroup" aria-label={t("language", locale)}>
      {options.map((l) => (
        <button key={l.code} className="row" role="radio" aria-checked={pref === l.code}
          onClick={() => { setLocale(l.code); onPicked?.(); }}>
          <span className="row-main row-title">{l.name}</span>
          {pref === l.code && <Icon name="check" className="ic-s tick" strokeWidth={2.4} />}
        </button>
      ))}
    </div>
  );
}
