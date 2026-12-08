import { defineConfig } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Mêmes règles que les applications (apps/app/eslint.config.mjs), sans leurs règles propres. rootDir : les règles de
// Next qui cherchent un dossier de pages regardent l'application.
export default defineConfig([
  ...nextVitals,
  ...nextTs,
  { settings: { next: { rootDir: "../../apps/app" } } },
]);
