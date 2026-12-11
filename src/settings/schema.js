// Every preference the app has: its default, and which values are valid.
//
// The server holds the same whitelist (api/src/services/settings.js) and refuses
// anything else, so the two must agree: a key added here has to be added there
// first, or the server hands it back as rejected and it never syncs. Reading
// goes through this table too, so a value that is somehow wrong (left by an
// older build, edited by hand) falls back to the default instead of reaching the
// UI as an unknown theme or a garbage hotkey.

import { LANGUAGES, SYSTEM } from "../locales";

const oneOf = (...values) => (v) => values.includes(v);
const onOff = oneOf("on", "off");
// "PrintScreen", "Ctrl+Shift+KeyM", "Mouse4"; empty = unbound.
const hotkey = (v) => typeof v === "string" && /^[A-Za-z0-9+]{0,64}$/.test(v);
// An executable name, never a path.
const exeName = (v) => typeof v === "string" && /^[^\\/:*?"<>|\u0000-\u001f]{1,260}$/.test(v);
const MAX_MUTE_TARGETS = 64;

export const SCHEMA = {
  // Account preferences — synced to every device the account signs in on.
  //
  // theme "system": resolved against each device's OS at render time, so the app
  //                 follows Windows going dark at sunset until the user picks a side.
  // locale "system": the language of Windows on each device (see i18n.js).
  theme: { default: "system", valid: oneOf("system", "light", "dark") },
  locale: { default: SYSTEM, valid: oneOf(SYSTEM, ...LANGUAGES.map((l) => l.code)) },
  preview: { default: "on", valid: onOff },        // timeline hover preview
  rounded: { default: "on", valid: onOff },        // rounded video corners
  autohide: { default: "off", valid: onOff },      // auto-hiding controls
  timemode: { default: "elapsed", valid: oneOf("elapsed", "remaining") },
  playerShot: { default: "on", valid: onOff },     // phone player: the button that saves the frame
  // Screenshots. The hotkey syncs because muscle memory travels with a person;
  // the FOLDER shots are saved to does not — it is a path, so it lives in the
  // engine's machine-local settings.json next to the video folder.
  screenshot: { default: "off", valid: onOff },
  screenshotKey: { default: "PrintScreen", valid: hotkey },
  screenshotAdvanced: { default: "off", valid: onOff },   // crop + annotate before copying
  // Per-application mute. Targets are executable NAMES, so unlike a folder they
  // mean the same thing on every machine.
  mute: { default: "off", valid: onOff },
  muteKey: { default: "Ctrl+Shift+KeyM", valid: hotkey },
  // FIKSA in the person's Discord profile (electron-discord.cjs). Off unless
  // they turn it on, because it is shown to other people. Synced: whoever
  // wants their friends to see it wants that on every PC they use.
  discordActivity: { default: "off", valid: onOff },
  // What goes into it besides "FIKSA", each added by the person with its "+"
  // (discord/ActivityCard.jsx): what they are doing, how long they have been
  // in the app, a button to the site. None until added.
  discordShowDoing: { default: "off", valid: onOff },
  discordShowTime: { default: "off", valid: onOff },
  discordShowButton: { default: "off", valid: onOff },
  muteProcess: { default: "GTA5.exe", valid: exeName },   // single target of older builds
  muteProcesses: {
    default: "[\"GTA5.exe\"]",
    valid: (v) => {
      if (typeof v !== "string") return false;
      try {
        const list = JSON.parse(v);
        return Array.isArray(list) && list.length <= MAX_MUTE_TARGETS && list.every(exeName);
      } catch {
        return false;
      }
    },
  },

  // This PC only — never sent to the account.
  //
  // The window's layout depends on this screen and on how the person works on
  // it: a sidebar hidden on a laptop must not arrive hidden on a desktop.
  sidebar: { default: "shown", valid: oneOf("shown", "hidden"), local: true },
  sidebarW: { default: "", valid: (v) => v === "" || (/^\d{1,4}(\.\d+)?$/.test(v) && v.length <= 24), local: true },  // "" = follow the window size
};

// Not synced, and intentionally not preferences at all: volume (100% every
// launch), playback speed (normal), repeat (off), fullscreen (always windowed).
// Per-viewing choices; carrying them across sessions would surprise more often
// than help.

export const DEFAULTS = Object.fromEntries(Object.entries(SCHEMA).map(([k, d]) => [k, d.default]));

export const LOCAL_ONLY_KEYS = new Set(Object.keys(SCHEMA).filter((k) => SCHEMA[k].local));

// Account preferences the first frame depends on. Mirrored into this PC's device
// file so the window — sign-in screen included — opens in them before any account
// is known or any network has answered.
export const DEVICE_KEYS = new Set(["theme", "locale"]);

export const isKnown = (key) => Object.prototype.hasOwnProperty.call(SCHEMA, key);

export const isValid = (key, value) => isKnown(key) && SCHEMA[key].valid(value);

/** The value if it is valid for `key`, otherwise the default. */
export const normalize = (key, value) => (isValid(key, value) ? value : DEFAULTS[key]);
