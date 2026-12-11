// What the admin panel knows besides how it looks: the server calls, a user's
// state as a tag, dates, and the audit log in words. One copy for the desktop
// (AdminPanel.jsx) and the phone (mobile/src/Admin.jsx).
import { useCallback, useState } from "react";
import { t, tf, authError, localeTag } from "../i18n";
import { useAuth } from "./AuthContext";

/** 08.12.26, or 08.12.26 14:22 */
export function fmtDate(value, locale, withTime = false) {
  if (!value) return "—";
  const d = new Date(value);
  const date = d.toLocaleDateString(localeTag(locale), { day: "2-digit", month: "2-digit", year: "2-digit" });
  return withTime ? `${date} ${d.toLocaleTimeString(localeTag(locale), { hour: "2-digit", minute: "2-digit" })}` : date;
}

/**
 * auth.admin() with the panel's busy flag and last error. Only /admin/* gets
 * through: the desktop's main process and the phone's bridge both refuse the rest.
 */
export function useAdminCall(locale) {
  const auth = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const call = useCallback(
    async (method, path, body) => {
      setBusy(true);
      setError(null);
      try {
        const result = await auth.admin(method, path, body);
        if (!result.ok) setError(authError(result.error, locale));
        return result;
      } finally {
        setBusy(false);
      }
    },
    [auth, locale]
  );
  return { call, busy, error, setError };
}

export function subscriptionState(user, locale) {
  if (user.banned_at) return { label: t("admTagBanned", locale), cls: "adm-tag-banned" };
  if (user.role === "admin") return { label: t("admTagAdmin", locale), cls: "adm-tag-admin" };
  if (!user.subscription_expires_at) return { label: "—", cls: "adm-tag-none" };
  const days = Math.ceil((new Date(user.subscription_expires_at) - Date.now()) / 86400000);
  return days > 0
    ? { label: tf("admDaysLeft", locale, { n: days }), cls: "adm-tag-active" }
    : { label: t("admTagExpired", locale), cls: "adm-tag-none" };
}

/**
 * The new end of the subscription after "+N days". From max(current, now), as the
 * server does for keys, so the number shown is the number that lands in the database.
 */
export function extendedUntil(user, days) {
  const base = user.subscription_expires_at && new Date(user.subscription_expires_at) > new Date()
    ? new Date(user.subscription_expires_at)
    : new Date();
  return new Date(base.getTime() + days * 86400000).toISOString();
}

// How a sign-in went, as the server records it (api/src/routes/auth.js).
// A provider name is shown as is; an unknown code too, rather than nothing.
const LOGIN_VIA = { email_code: "admViaEmail", passkey: "admViaPasskey", banned: "admViaBanned", hwid_mismatch: "admViaHwid" };
const PROVIDER_NAME = { google: "Google", discord: "Discord" };
export function loginVia(reason, locale) {
  return LOGIN_VIA[reason] ? t(LOGIN_VIA[reason], locale) : PROVIDER_NAME[reason] || reason;
}

// What the server writes to the log (api/src/routes/admin.js), in words. An
// action or a field this list does not know is shown as is.
const ACTIONS = {
  "user.update": "admActUpdate", "user.hwid_reset": "admActHwid", "user.delete": "admActDelete",
  "keys.generate": "admActKeys", "keys.delete": "admActKeyDel",
};
export const actionLabel = (action, locale) => (ACTIONS[action] ? t(ACTIONS[action], locale) : action);

/** The details of one log entry as one readable line. */
export function summarise(action, details, locale) {
  if (!details || typeof details !== "object") return "";
  if (action === "keys.generate") {
    const line = tf("admDetKeys", locale, { count: details.count, days: details.days });
    return details.note ? `${line} · ${details.note}` : line;
  }
  if (action === "keys.delete") return details.code || "";
  if (action === "user.hwid_reset") return (details.unbound || []).join(", ");
  if (action === "user.delete") return details.email || "";
  const role = (r) => (r === "admin" ? t("admTagAdmin", locale) : t("admDetUser", locale));
  const date = (v) => (v ? fmtDate(v, locale) : t("admDetNone", locale));
  const field = {
    subscriptionExpiresAt: ["admDetSub", date],
    role: ["admDetRole", role],
    hwidResetsLeft: ["admDetResets", (v) => v ?? "—"],
  };
  return Object.entries(details)
    // The server logs a field that was sent even when it did not change.
    .filter(([, v]) => !(v && typeof v === "object" && "from" in v && v.from === v.to))
    .map(([key, value]) => {
      if (key === "banned" && value && typeof value === "object") {
        return `${t("admDetBan", locale)}: ${t(value.to ? "admDetBanOn" : "admDetBanOff", locale)}`;
      }
      if (value && typeof value === "object" && "from" in value && "to" in value) {
        const [label, show] = field[key] || [null, (v) => v ?? "—"];
        return `${label ? t(label, locale) : key}: ${show(value.from)} → ${show(value.to)}`;
      }
      return `${key}: ${Array.isArray(value) ? value.join("/") : value}`;
    })
    .join(" · ");
}
