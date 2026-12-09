import { defineConfig } from "vitest/config";

// Most test files start a Postgres Testcontainer in beforeAll, which can take a while on a cold CI runner.
export default defineConfig({ test: { hookTimeout: 120_000, testTimeout: 30_000 } });
