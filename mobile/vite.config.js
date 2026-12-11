import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The phone build. Its own entry (index.html here), the shared code imported
// straight from ../src: palette, i18n, locales, settings, auth state, brand mark.
export default defineConfig({
  plugins: [react()],
  base: "./",
  // ../src imports "react" too: one copy for both, or hooks break.
  resolve: { dedupe: ["react", "react-dom"] },
  server: { fs: { allow: [".."] } },
  build: { outDir: "dist", emptyOutDir: true },
});
