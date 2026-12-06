import pluginJs from "@eslint/js"
import { defineConfig, globalIgnores } from "eslint/config"
import globals from "globals"
import tseslint from "typescript-eslint"

export default defineConfig([
  globalIgnores(["dist/", "src/generated/"]),
  { languageOptions: { globals: globals.node } },
  pluginJs.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // cheerio and turndown must stay off the handlers' init path: load htmlPage with await import() where a page is read, and
    // import cheerio and turndown nowhere else
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/utils/htmlPage", "@/utils/htmlPage.*", "**/htmlPage", "**/htmlPage.*"],
              allowTypeImports: true,
              message: 'Load htmlPage lazily with await import("@/utils/htmlPage"), so cheerio and turndown are not evaluated at init.',
            },
            {
              group: ["cheerio", "cheerio/*", "turndown", "turndown/*"],
              allowTypeImports: true,
              message: 'Parse HTML through htmlPage, loaded with await import("@/utils/htmlPage"), so cheerio and turndown are not evaluated at init.',
            },
          ],
        },
      ],
    },
  },
  {
    // The one module that loads cheerio and turndown, itself only loaded with await import()
    files: ["src/utils/htmlPage.ts"],
    rules: { "@typescript-eslint/no-restricted-imports": "off" },
  },
])
