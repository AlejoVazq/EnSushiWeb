import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Local Claude Code skills and settings (third-party scripts)
    ".claude/**",
    // The shop's desktop app has its own package and checks (desktop/package.json)
    "desktop/**",
    // Its browser version, bundled from desktop/
    "public/local/**",
    ".data/**",
  ]),
]);

export default eslintConfig;
