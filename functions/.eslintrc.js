/**
 * functions/-এর নিজস্ব ESLint config — আগে এই ফাইলটা ছিল না, ফলে `npx eslint`
 * চালালে এটা root project-এর ESLint 9 flat config (`eslint.config.mjs`) খুঁজে
 * পেত কিন্তু functions/node_modules-এর locally-installed ESLint 8 বাইনারি
 * দিয়ে সেটা লোড করার চেষ্টা করত — ESLint 8 ও 9-এর plugin API ভিন্ন হওয়ায়
 * crash করত ("Cannot read properties of undefined (reading 'allowShortCircuit')")।
 *
 * root: true দিয়ে নিশ্চিত করা হয়েছে এই config-ই চূড়ান্ত — উপরের দিকে আর
 * কিছু খুঁজবে না (root-এর flat config-এর সাথে কোনো সংঘর্ষ হবে না)।
 */
module.exports = {
  root: true,
  env: {
    es2020: true,
    node: true,
  },
  parser: '@typescript-eslint/parser',
  parserOptions: {
    project: ['tsconfig.json'],
    sourceType: 'module',
  },
  plugins: ['@typescript-eslint'],
  extends: [
    'eslint:recommended',
    'plugin:@typescript-eslint/recommended',
    'google',
  ],
  ignorePatterns: [
    'lib/**/*', // কম্পাইল হওয়া output — lint করার দরকার নেই
    '.eslintrc.js',
    'node_modules/**/*',
  ],
  rules: {
    // Google style guide কিছু নিয়ম এই প্রজেক্টের বাংলা কমেন্ট/৮০ কলাম সীমার
    // সাথে বেশি কড়া — প্রজেক্টের বিদ্যমান কোড-স্টাইলের সাথে সামঞ্জস্যপূর্ণ
    // করতে কিছু নিয়ম শিথিল করা হয়েছে (কঠোরতা কমানো, নিরাপত্তা/সঠিকতা নয়)
    'require-jsdoc': 'off',
    'valid-jsdoc': 'off',
    'max-len': ['warn', { code: 140, ignoreUrls: true, ignoreStrings: true, ignoreTemplateLiterals: true, ignoreComments: true }],
    'object-curly-spacing': 'off',
    'indent': 'off', // Prettier দিয়ে formatting হ্যান্ডেল হয় (functions/.prettierrc দেখুন)
    '@typescript-eslint/no-explicit-any': 'warn',
    '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
  },
};
