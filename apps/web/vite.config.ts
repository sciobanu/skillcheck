import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { searchForWorkspaceRoot } from "vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  define: { __BUILD_YEAR__: JSON.stringify(new Date().getFullYear()) },
  server: {
    proxy: { "/api": "http://localhost:3000" },
    // The PDF report fetches the Noto fonts from the repo's fonts/ folder.
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), resolve(import.meta.dirname, "../../fonts")] },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./test/setup.ts"],
  },
});
