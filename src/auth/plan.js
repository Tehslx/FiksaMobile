// The account's plan in words, the same on the desktop (App.jsx, the settings'
// Account and Premium sections) and on the phone (mobile/src/Profile.jsx).
import { t, tf, localeTag } from "../i18n";

/** 08 дек. 2026 */
export function formatDate(value, locale) {
  if (!value) return "—";
  return new Date(value).toLocaleDateString(localeTag(locale), {
    day: "2-digit", month: "short", year: "numeric",
  });
}

/** One line under the name: what the account IS right now. A free account is a fact, not a missing subscription. */
export function subscriptionLabel(user, premium, locale) {
  if (user?.role === "admin") return t("roleAdmin", locale);
  if (!premium) return t("premiumFree", locale);
  const days = Math.ceil((new Date(user?.subscriptionExpiresAt) - Date.now()) / 86400000);
  return days === 1 ? t("subscriptionExpiresToday", locale) : tf("subscriptionLeft", locale, { n: days });
}

/** The paid features, in the order they appear in the app: [icon, title, description]. */
export const PREMIUM_FEATURES = [
  ["clips", "premiumFeatClips", "premiumFeatClipsDesc"],
  ["youtube", "premiumFeatYoutube", "premiumFeatYoutubeDesc"],
  // Форумы идут сразу за YouTube: в настройках они соседи, и порядок здесь
  // повторяет порядок в приложении.
  ["forum", "premiumFeatForum", "premiumFeatForumDesc"],
  ["speed", "premiumFeatSpeed", "premiumFeatSpeedDesc"],
  ["shot", "premiumFeatShot", "premiumFeatShotDesc"],
  ["mute", "premiumFeatMute", "premiumFeatMuteDesc"],
];
