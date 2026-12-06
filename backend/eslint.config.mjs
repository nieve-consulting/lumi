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
    // cheerio and turndown must stay off the handlers' init path: load htmlPage with await import() where a page is read
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/utils/htmlPage", "**/htmlPage"],
              allowTypeImports: true,
              message: 'Load htmlPage lazily with await import("@/utils/htmlPage"), so cheerio and turndown are not evaluated at init.',
            },
          ],
        },
      ],
    },
  },
])
