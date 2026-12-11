// Theme: the user's preference, the colour it resolves to, and putting that
// colour on the window.
//
// applyTheme is called from ONE place — Shell, which is mounted for the whole
// life of the window and wraps the player — so a click is one switch, not two.
// It still keeps module-level state: a theme is a property of the WINDOW, and the
// first call (nothing to fade from) and a preference-only change ("dark" →
// "system" on a dark desktop, same colour) both need to know what is on screen.
import { useSyncExternalStore } from "react";
import { useSetting } from "./settings/cloud";

// The crossfade length, shared by all three layers of the switch:
//   · CSS      — pushed into --kw-theme-fade, which .kw-theme-anim transitions on
//   · native   — sent to main, which ramps the caption strip over the same span
//   · cleanup  — when the temporary override comes back off
// One number, so the halves of the window can't drift apart.
export const THEME_FADE_MS = 90;

export function detectSystemTheme() {
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

/**
 * Preference ("system" | "light" | "dark") → the colour actually shown.
 * Anything else — including a value left in localStorage by an older build —
 * follows the OS rather than landing on the page as an unknown data-theme with
 * no palette behind it.
 */
export function resolveTheme(pref) {
  return pref === "light" || pref === "dark" ? pref : detectSystemTheme();
}

function subscribeSystemTheme(onChange) {
  const mq = window.matchMedia("(prefers-color-scheme: light)");
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

/** The OS theme, re-rendering when Windows switches (e.g. at sunset). */
export function useSystemTheme() {
  return useSyncExternalStore(subscribeSystemTheme, detectSystemTheme);
}

/**
 * The theme for components: the stored preference, the colour it means right
 * now, and the setter. Every component that shows or changes the theme uses
 * this, so there is one value and nothing to keep in step by hand.
 */
export function useTheme() {
  const [pref, setPref] = useSetting("theme");
  const system = useSystemTheme();
  const resolved = pref === "light" || pref === "dark" ? pref : system;
  return { pref, resolved, setPref };
}

let current = null;   // resolved theme on screen right now (null = nothing applied yet)
let fadeTimer = 0;

function toNative(theme, pref) {
  try { window.electronWindow?.setTheme?.(theme, pref); } catch {}
}

/**
 * Put `resolved` on the window, crossfading from whatever is there now.
 *
 * @param resolved  "light" | "dark" — the colour, already resolved
 * @param pref      "system" | "light" | "dark" — what the user chose; main needs
 *                  it to decide whether to pin nativeTheme or keep following the OS
 */
export function applyTheme(resolved, pref) {
  const root = document.documentElement;

  if (resolved === current) {
    // Same colour, preference-only change (dark → system on a dark desktop).
    // Main still has to hear the preference, so that it hands tracking of the OS
    // back to Chromium.
    toNative(resolved, pref);
    return;
  }

  const first = current === null;   // the very first paint has nothing to fade FROM
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  const animate = !first && !reduce;
  current = resolved;

  clearTimeout(fadeTimer);
  root.classList.remove("kw-theme-anim", "kw-theme-swap");
  root.style.setProperty("--kw-theme-fade", `${THEME_FADE_MS}ms`);
  root.classList.add(animate ? "kw-theme-anim" : "kw-theme-swap");
  // Arm the transition BEFORE the values change: a property that gains its
  // transition in the same style recalc as its new value doesn't animate at all.
  // Reading a layout property forces that recalc to happen now.
  void root.offsetHeight;

  root.setAttribute("data-theme", resolved);
  // The native side has nothing left to fade — the titlebar is part of the page
  // now — so this only updates Chromium's prefers-color-scheme and the colour
  // behind the resize gutter.
  toNative(resolved, pref);

  // Fade + slack, so the override is gone before the user can hover anything and
  // get the shared timing instead of the element's own.
  fadeTimer = setTimeout(
    () => root.classList.remove("kw-theme-anim", "kw-theme-swap"),
    animate ? THEME_FADE_MS + 60 : 0,
  );
}
