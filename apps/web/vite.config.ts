import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { searchForWorkspaceRoot } from "vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  build: {
    manifest: true,
    rolldownOptions: {
      onwarn(warning, warn) {
        // @mantine/schedule reads rrule's default export only when it exists ("default" in rruleAll), so this
        // warning about it is harmless; other warnings still show.
        if (warning.code === "IMPORT_IS_UNDEFINED" && warning.id?.includes("@mantine/schedule")) return;
        warn(warning);
      },
    },
  },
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
