import cloudflare from "@cloudflare/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  extends: [cloudflare],
  env: cloudflare.env,
  jsPlugins: [{ name: "duplicate-logic", specifier: "./skills/install-no-duplicate-logic/assets/index.ts" }],
  rules: { "duplicate-logic/no-duplicate-logic": "warn" },
  ignorePatterns: [...(cloudflare.ignorePatterns ?? []), ".agents/**", ".pnpm-store/**"],
});
