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
    // Android: Gradle outputs and the web export Capacitor copies into the app.
    "android/**/build/**",
    "android/app/src/main/assets/**",
    "android/capacitor-cordova-android-plugins/**",
  ]),
]);

export default eslintConfig;
