import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { searchForWorkspaceRoot } from "vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  build: { manifest: true },
  define: {
    __BUILD_YEAR__: JSON.stringify(new Date().getFullYear()),
    // The region named on the legal pages; the Docker build passes it, other builds use the default.
    "import.meta.env.VITE_DATA_REGION": JSON.stringify(process.env.VITE_DATA_REGION || "europe-west1"),
  },
  server: {
    proxy: { "/api": "http://localhost:3000" },
    // The PDF report fetches the Noto fonts from the repo's fonts/ folder.
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), resolve(import.meta.dirname, "../../fonts")] },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./test/setup.ts"],
    testTimeout: 15000,
  },
});
