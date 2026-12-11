// What the phone has that a web page does not: the app's own plugin
// (android/app/src/main/java/app/fiksa/mobile/FiksaPlugin.kt), the Keystore-backed
// vault for the refresh token, and file paths the WebView can load.
import { Capacitor, registerPlugin } from "@capacitor/core";
import { SecureStoragePlugin } from "capacitor-secure-storage-plugin";

export const Fiksa = registerPlugin("Fiksa");

/** A native file path or content:// URI → a URL the WebView can load (<img>, <video>). */
export const fileSrc = (path) => Capacitor.convertFileSrc(path);

// The production API unless the build says otherwise: VITE_FIKSA_API_URL=http://10.0.2.2:8080
// is a local API seen from the emulator (README.md).
export const API_URL = (import.meta.env.VITE_FIKSA_API_URL || "https://api.fiksa.app").replace(/\/+$/, "");

/** Android Keystore (RSA key in the keystore, ciphertext in private prefs). Never localStorage. */
export const vault = {
  get: (key) => SecureStoragePlugin.get({ key }).then((r) => r.value, () => null),
  set: (key, value) => SecureStoragePlugin.set({ key, value }).catch(() => {}),
  remove: (key) => SecureStoragePlugin.remove({ key }).catch(() => {}),
};
