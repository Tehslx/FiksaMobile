// What the app says, in the language it is set to. The languages themselves and
// their translations live in locales/ (see locales/index.js for how to add one).
import { read, write, useSetting } from "./settings/cloud";
import { SYSTEM, language, matchLanguage } from "./locales";

/** The language Windows is set to (English when the app does not speak it). */
export const systemLocale = () => matchLanguage(navigator.language);

/** The chosen language, or the OS one while nothing is chosen ("system"). */
const resolveLocale = (pref) => (pref && pref !== SYSTEM ? language(pref).code : systemLocale());

/** Language right now, for code outside React (other windows, one-off reads). */
export function getLocale() {
  return resolveLocale(read("locale"));
}

/** Language for components: re-renders on any change, whoever made it. */
export function useLocale() {
  const [saved] = useSetting("locale");
  return resolveLocale(saved);
}

/** The stored preference itself: a language code or "system". For the picker. */
export const useLocalePref = () => useSetting("locale")[0];

/** @param pref  a code from LANGUAGES, or SYSTEM to follow Windows */
export function setLocale(pref) {
  write("locale", pref);
}

/** The tag dates and numbers are formatted with: localeTag("ru") → "ru-RU". */
export const localeTag = (locale) => language(locale).region;

// A language may be a step behind: whatever it has no word for yet is said in English.
const english = language("en").strings;

export function t(key, locale) {
  return language(locale).strings[key] || english[key] || key;
}

/** "recording" / "recordings" for a count, in however many forms the language has
 *  (1 запись, 2 записи, 5 записей). */
export function recWord(n, locale) {
  const form = `recWord_${new Intl.PluralRules(locale).select(n)}`;
  return t(form in language(locale).strings ? form : "recWord_other", locale);
}

/** t() with {placeholder} substitution: tf("subscriptionLeft", locale, { n: 12 }). */
export function tf(key, locale, vars = {}) {
  return t(key, locale).replace(/\{(\w+)\}/g, (whole, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : whole
  );
}

/**
 * Maps an API error code to a localised message. Unknown codes fall back to the
 * generic server error rather than surfacing a raw identifier — the server may
 * grow codes this build has never heard of.
 */
/**
 * The i18n KEY a server error code maps to — `code_invalid` → `errCodeInvalid`,
 * falling back to `errServer` for anything this build has no wording for.
 *
 * Split out of authError() because the field-level messages under a form
 * (SignInScreen's FieldError) hold a key rather than a sentence: the language
 * can change while a message is on screen, and a stored sentence would stay in
 * the old one. Existence is checked against `en`, which is the complete table —
 * a key present there is present everywhere.
 */
export function authErrorKey(code) {
  const key = "err" + String(code || "server_error").replace(/(^|_)(\w)/g, (_m, _s, ch) => ch.toUpperCase());
  return t(key, "en") === key ? "errServer" : key;
}

export function authError(code, locale) {
  return t(authErrorKey(code), locale);
}
