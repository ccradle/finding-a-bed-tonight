import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

const RAW_HTML = {
  selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
  message: 'dangerouslySetInnerHTML is forbidden: render text nodes, never raw HTML.',
}
// A hex colour that is the whole string or sits where a CSS value does (after a space, colon,
// comma or bracket), or any rgb()/hsl() call. "#106" in prose and "#main-content" do not match.
const RAW_COLOUR = String.raw`/(^|[\s:,(])#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b|^#[0-9a-fA-F]{3}$|\b(rgb|hsl)a?\(/`
const RAW_COLOUR_MESSAGE = 'Raw colour value: use a token from src/theme/colors.ts (add one to global.css if none fits).'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    rules: {
      // Raw HTML injection is forbidden everywhere in the app (backup codes, chat echoes and
      // shelter text are all rendered as text nodes). This is the regression guard.
      'no-restricted-syntax': ['error', RAW_HTML],
    },
  },
  {
    // Colours come from tokens (OpenSpec color-system; brand-refresh D5). A raw colour in a
    // component does not follow dark mode and is not covered by the contrast test. The theme
    // folder defines the tokens, and tests may quote values, so both are left out.
    // ESLint replaces a rule's options per block, so the raw-HTML guard is repeated here.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/theme/**', 'src/**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': ['error', RAW_HTML,
        { selector: `Literal[value=${RAW_COLOUR}]`, message: RAW_COLOUR_MESSAGE },
        { selector: `TemplateElement[value.raw=${RAW_COLOUR}]`, message: RAW_COLOUR_MESSAGE },
      ],
    },
  },
])
