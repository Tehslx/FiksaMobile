// Screens 01–03 of the prototype: welcome, the address, the code from the e-mail.
// The state machine behind them is the desktop's own (src/auth/AuthContext.jsx);
// these call the same useAuth() actions the desktop sign-in card does.
import { useEffect, useState } from "react";
import { t, tf, authError, authErrorKey } from "../../src/i18n";
import { useAuth } from "../../src/auth/AuthContext";
import { emailProblem } from "../../src/auth/email";
import useCodeCells from "../../src/auth/useCodeCells";
import FieldError from "../../src/auth/FieldError";
import BrandMark from "../../src/ui/BrandMark";
import GoogleIcon from "../../src/ui/GoogleIcon";
import DiscordIcon from "../../src/ui/DiscordIcon";
import { useTheme } from "../../src/theme";
import { Icon, Sheet, fmtTime, useBack } from "./ui";
import { LanguageRows } from "./Profile";

const RESEND_AFTER_S = 60;
// Wrong code, expired code, too many tries: about the cells, so said under them.
const CODE_FIELD_ERRORS = new Set(["code_invalid", "code_expired", "too_many_attempts", "rate_limited"]);

export default function AuthFlow({ locale }) {
  const [step, setStep] = useState("welcome");
  const [email, setEmail] = useState("");
  const [sentAt, setSentAt] = useState(0);

  if (step === "welcome") return <Welcome locale={locale} onStart={() => setStep("email")} />;
  if (step === "email") {
    return (
      <EmailStep locale={locale} email={email} setEmail={setEmail} onBack={() => setStep("welcome")}
        onSent={() => { setSentAt(Date.now()); setStep("code"); }} />
    );
  }
  return <CodeStep locale={locale} email={email} sentAt={sentAt} onResent={() => setSentAt(Date.now())} onBack={() => setStep("email")} />;
}

// ── 01 Welcome ───────────────────────────────────────────────────────────────
function Welcome({ locale, onStart }) {
  const { resolved, setPref } = useTheme();
  const [langOpen, setLangOpen] = useState(false);
  return (
    <section className="screen no-tabs">
      <div className="topbar">
        <button className="iconbtn" aria-label={t("language", locale)} onClick={() => setLangOpen(true)}><Icon name="globe" className="ic-s" /></button>
        <button className="iconbtn" aria-label={t("theme", locale)} onClick={() => setPref(resolved === "dark" ? "light" : "dark")}>
          <Icon name="moon" className="ic-s" />
        </button>
      </div>
      <div className="body" style={{ alignItems: "center", justifyContent: "center", paddingBottom: 60, color: "var(--fg)" }}>
        <BrandMark size={72} />
        <div style={{ marginTop: 28, fontSize: 34, fontWeight: 600, letterSpacing: ".5px" }}>FIKSA</div>
        <p style={{ marginTop: 12, maxWidth: 300, fontSize: 16, lineHeight: 1.5, color: "var(--text2)", textAlign: "center" }}>
          {t("welcomeSub", locale)}
        </p>
      </div>
      <div style={{ flex: "none", padding: "0 16px 26px" }}>
        <button className="btn cta" onClick={onStart}>{t("getStarted", locale)}</button>
      </div>
      {langOpen && (
        <Sheet onClose={() => setLangOpen(false)}>
          <h2 className="h-md" style={{ marginBottom: 16 }}>{t("language", locale)}</h2>
          <div className="box"><LanguageRows locale={locale} onPicked={() => setLangOpen(false)} /></div>
        </Sheet>
      )}
    </section>
  );
}

// ── 02 Address ───────────────────────────────────────────────────────────────
function EmailStep({ locale, email, setEmail, onBack, onSent }) {
  const auth = useAuth();
  const [hint, setHint] = useState(null);     // i18n key of the field's problem
  const [error, setError] = useState(null);   // anything else, already in words
  const [busy, setBusy] = useState(false);
  const [browser, setBrowser] = useState(null);   // "google" | "discord" while its tab is open
  useBack(onBack);

  // A Custom Tab over the app (bridge.js → oauth); coming back without finishing is a cancel.
  async function withBrowser(provider) {
    if (busy || browser) return;
    setBrowser(provider);
    setError(null);
    const result = await (provider === "discord" ? auth.loginWithDiscord() : auth.loginWithGoogle());
    setBrowser(null);
    // Closing the tab is a decision, not a failure.
    if (result && !result.ok && result.error !== "oauth_cancelled") setError(authError(result.error, locale));
  }
  const doors = [auth.providers?.google && "google", auth.providers?.discord && "discord"].filter(Boolean);

  async function send(e) {
    e.preventDefault();
    if (busy || browser) return;
    const problem = emailProblem(email);
    if (problem) { setHint(problem); return; }
    setHint(null);
    setError(null);
    setBusy(true);
    const result = await auth.startEmail(email.trim());
    setBusy(false);
    if (result.ok) onSent();
    else setError(authError(result.error, locale));
  }

  return (
    <section className="screen no-tabs">
      <div className="topbar"><button className="iconbtn" aria-label={t("back", locale)} onClick={onBack}><Icon name="chevron-left" /></button></div>
      <form className="body" style={{ padding: "0 24px" }} onSubmit={send} noValidate>
        <div className="gap24" />
        <div style={{ margin: "0 auto 20px", color: "var(--fg)" }}><BrandMark size={44} /></div>
        <h1 className="h-lg">{t("signInTitle", locale)}</h1>
        <p className="sub" style={{ margin: "8px 0 24px" }}>{t("mSignInSub", locale)}</p>
        <input className={`field${hint ? " bad" : ""}`} type="email" inputMode="email" autoComplete="email" autoCapitalize="none"
          spellCheck={false} placeholder={t("phEmail", locale)} value={email} autoFocus
          aria-invalid={!!hint} aria-describedby={hint ? "email-err" : undefined}
          onChange={(e) => { setEmail(e.target.value); setHint(null); }} />
        {hint && <FieldError id="email-err" text={t(hint, locale)} />}
        <div className="gap12" />
        <button className="btn" type="submit" disabled={busy || !!browser}>{busy ? <span className="spin" /> : t("continueBtn", locale)}</button>
        {error && <p className="form-error" role="alert">{error}</p>}
        {doors.length > 0 && <div className="or"><span>{t("passkeyOr", locale)}</span></div>}
        {doors.map((p) => (
          <button key={p} type="button" className="btn alt door" onClick={() => withBrowser(p)} disabled={busy || !!browser}>
            {browser === p
              ? <><span className="spin" />{t("googleWaiting", locale)}</>
              : <>{p === "google" ? <GoogleIcon size={18} /> : <DiscordIcon size={18} />}{t(p === "google" ? "googleSignIn" : "discordSignIn", locale)}</>}
          </button>
        ))}
        <div style={{ flex: 1 }} />
        <p className="fine" style={{ marginBottom: 20 }}>
          {t("fineBefore", locale)} <a href="https://fiksa.app/terms">{t("fineTerms", locale)}</a>
        </p>
      </form>
    </section>
  );
}

// ── 03 Code ──────────────────────────────────────────────────────────────────
// Six real boxes, the desktop's own (src/auth/useCodeCells.js): tap any box to
// fix that digit, Backspace steps back, a pasted or suggested code fills them all.
function CodeStep({ locale, email, sentAt, onResent, onBack }) {
  const auth = useAuth();
  const [hint, setHint] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const otp = useCodeCells({ onEdit: () => setHint(null) });
  const { code } = otp;
  useBack(onBack);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const wait = Math.max(0, RESEND_AFTER_S - Math.floor((now - sentAt) / 1000));

  async function verify(value = code) {
    if (busy || value.length !== 6) return;
    setHint(null);
    setError(null);
    setBusy(true);
    const result = await auth.verifyEmail(email.trim(), value);
    setBusy(false);
    // Success unmounts this screen (AuthContext moves to "ready" or "locked").
    if (result && !result.ok) {
      otp.unsettle();
      if (CODE_FIELD_ERRORS.has(result.error)) setHint(authErrorKey(result.error));
      else setError(authError(result.error, locale));
    }
  }
  // The sixth digit sends it, and so does changing any digit of a full code.
  useEffect(() => { if (code.length === 6) verify(code); }, [code]);   // eslint-disable-line react-hooks/exhaustive-deps

  async function resend() {
    if (wait > 0 || busy) return;
    setError(null);
    const result = await auth.startEmail(email.trim());
    if (result.ok) { onResent(); otp.reset(); setHint(null); otp.focusCell(0); }
    else setError(authError(result.error, locale));
  }

  return (
    <section className="screen no-tabs">
      <div className="topbar"><button className="iconbtn" aria-label={t("back", locale)} onClick={onBack}><Icon name="chevron-left" /></button></div>
      <div className="body" style={{ padding: "0 24px" }}>
        <div className="gap24" />
        <div className="badge plain"><Icon name="mail" /></div>
        <h1 className="h-lg">{t("mCodeTitle", locale)}</h1>
        <p className="sub" style={{ margin: "8px 0 24px" }}>{t("mCodeSent", locale)} <b>{email.trim()}</b></p>
        <div {...otp.groupProps} className={`otp${hint ? " bad" : ""}`} role="group" aria-label={t("mCodeAria", locale)}>
          {otp.digits.map((_, i) => (
            <input key={i} {...otp.cellProps(i)}
              className={`cell${i === otp.litCell ? " next" : ""}${i >= otp.selFrom && i <= otp.selTo ? " sel" : ""}`}
              autoFocus={i === 0} autoComplete={i === 0 ? "one-time-code" : "off"} enterKeyHint="done"
              aria-label={`${t("fieldCode", locale)} ${i + 1}`}
              aria-invalid={!!hint} aria-describedby={hint ? "code-err" : undefined} />
          ))}
        </div>
        {hint && <FieldError id="code-err" text={t(hint, locale)} />}
        <div className="gap16" />
        <button className="resend" onClick={resend} disabled={wait > 0}>
          {wait > 0
            ? <>{tf("mResendIn", locale, { time: "" })}<b>{fmtTime(wait)}</b></>
            : t("resendCode", locale)}
        </button>
        <div className="gap12" />
        <button className="btn" onClick={() => verify()} disabled={busy || code.length !== 6}>
          {busy ? <span className="spin" /> : t("signIn", locale)}
        </button>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="link" style={{ margin: "8px auto 0" }} onClick={onBack}>{t("changeEmail", locale)}</button>
      </div>
    </section>
  );
}

// ── The account may not be used here ────────────────────────────────────────
export function Locked({ locale }) {
  const auth = useAuth();
  const why = auth.lockReason;
  const text = why?.code === "hwid_mismatch"
    ? tf("mHwidMismatch", locale, { label: why.details?.boundLabel ?? "—" })
    : t("errBanned", locale) + (why?.details?.reason ? `: ${why.details.reason}` : "");
  return (
    <section className="screen no-tabs">
      <div className="topbar" />
      <div className="body" style={{ padding: "0 24px", justifyContent: "center", paddingBottom: 80 }}>
        <div className="badge plain"><Icon name="lock" /></div>
        <h1 className="h-lg">{t("mLockedTitle", locale)}</h1>
        <p className="sub" style={{ margin: "8px 0 24px" }}>{text}</p>
        <button className="btn alt" onClick={() => auth.logout()}>{t("back", locale)}</button>
      </div>
    </section>
  );
}
