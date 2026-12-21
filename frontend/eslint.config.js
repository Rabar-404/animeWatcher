import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";

const appFiles = ["**/*.{js,jsx}"];

export default [
  {
    ignores: ["dist", "coverage", "test-results", "playwright-report"],
  },
  {
    ...js.configs.recommended,
    files: appFiles,
  },
  {
    ...reactHooks.configs.flat.recommended,
    files: appFiles,
  },
  {
    ...reactRefresh.configs.vite,
    files: appFiles,
  },
  {
    files: appFiles,
    languageOptions: {
      ecmaVersion: "latest",
      globals: {
        ...globals.browser,
        ...globals.node,
      },
      parserOptions: {
        ecmaVersion: "latest",
        ecmaFeatures: { jsx: true },
        sourceType: "module",
      },
    },
    rules: {
      "no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^[A-Z_]" },
      ],
    },
  },
];
