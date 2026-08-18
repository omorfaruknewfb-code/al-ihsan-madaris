import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettierConfig from "eslint-config-prettier";
import reactCompiler from "eslint-plugin-react-compiler";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // React Compiler — নিয়ম ভাঙলে (impure render, mutation ইত্যাদি) compiler
    // silently optimize করা বন্ধ করে দেয়, তাই lint-এ ধরা জরুরি।
    plugins: { "react-compiler": reactCompiler },
    rules: {
      "react-compiler/react-compiler": "error",
    },
  },
  prettierConfig, // Prettier-conflicting stylistic ESLint rules বন্ধ করে — formatting শুধু Prettier হ্যান্ডেল করবে
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
  {
    // scripts/**/*.js — standalone Node CommonJS admin/migration scripts, run
    // directly via `node scripts/x.js` (not part of the Next.js app bundle,
    // no "type": "module" in package.json). require() is intentional here.
    files: ["scripts/**/*.js"],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },
]);

export default eslintConfig;
