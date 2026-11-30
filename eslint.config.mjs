// Lint with Obsidian's review rules. Run from the project root: npm run lint
import { defineConfig, globalIgnores } from "eslint/config";
import tseslint from "typescript-eslint";
import obsidianmd from "eslint-plugin-obsidianmd";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig([
  // Build output (version folders), backups and old source copies are not plugin source.
  globalIgnores(["node_modules", "dist", "main.js", "[0-9]*.[0-9]*.[0-9]*/**", "backups", "src.bak-*", "esbuild.config.mjs"]),
  ...obsidianmd.configs.recommended,
  {
    // Type-aware rules for src/, through the lint-only project in scripts/ (see the note there).
    files: ["src/**/*.js"],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: { parserOptions: { project: path.join(here, "scripts", "tsconfig.lint.json"), tsconfigRootDir: here } },
    rules: {
      ...obsidianmd.ruleConfigs.recommendedTypeChecked,
      // Replaced by obsidianmd/no-misused-promises, from recommendedTypeChecked above
      "@typescript-eslint/no-misused-promises": "off",
      // Plain JavaScript has no type annotations, so every value is `any` and these fire on nearly every line.
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/no-unsafe-return": "off",
      // Off in the recommended config and in the review scanner. Reviewed 2026-11-29: the wording was fixed;
      // what it still flags is a literal marker, a placeholder and search syntax. Turn on to review new wording.
      "obsidianmd/ui/sentence-case": ["off", { brands: ["Calibre Shelf", "Calibre", "Finally A Reader", "Obsidian"], enforceCamelCaseLower: true }],
    },
  },
]);
