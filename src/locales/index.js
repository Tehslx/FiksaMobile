// The languages FIKSA speaks. This list is the ONLY place a language is declared:
// the picker (ui/LanguagePicker.jsx), the translations (i18n.js), which values the
// preference may hold (settings/schema.js) and the choice made from the OS language
// are all read from it.
//
// To add a language: put its translations next to this file (copy en.js) and add one
// record below. Nothing else changes, the server included (it accepts any language
// code, see api/src/services/settings.js). A key not translated yet is shown in
// English, so a file may be filled in gradually.
//
//   code    BCP 47 tag, and what is stored: "de", "pt-BR", "zh-Hans"
//   name    the language's name in ITSELF, as it should read in a list. Somebody who
//           cannot read the current language still has to find their own. No flags:
//           a flag is a country, and neither Spanish nor English nor Arabic is one.
//   region  BCP 47 tag for dates and numbers (en-GB: day before month, 24 hours)
//
// The order here is the order in the list.
import en from "./en";
import ru from "./ru";

export const LANGUAGES = [
  { code: "ru", name: "Русский", region: "ru-RU", strings: ru },
  { code: "en", name: "English", region: "en-GB", strings: en },
];

/** Stored instead of a code: follow the language of Windows. */
export const SYSTEM = "system";

const BY_CODE = new Map(LANGUAGES.map((l) => [l.code, l]));
const FALLBACK = BY_CODE.get("en");

/** The record for a code; English for anything this build does not speak. */
export const language = (code) => BY_CODE.get(code) || FALLBACK;

/** The code to use for an OS language tag: exact ("pt-BR"), then by language ("pt-PT" → "pt-BR"). */
export function matchLanguage(tag) {
  const wanted = String(tag || "").toLowerCase();
  const base = wanted.split("-")[0];
  const found =
    LANGUAGES.find((l) => l.code.toLowerCase() === wanted) ||
    LANGUAGES.find((l) => l.code.toLowerCase() === base) ||
    LANGUAGES.find((l) => l.code.toLowerCase().split("-")[0] === base);
  return (found || FALLBACK).code;
}
