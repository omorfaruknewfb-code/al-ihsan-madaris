/* eslint-disable @typescript-eslint/no-require-imports */
const nextJest = require('next/jest');

const createJestConfig = nextJest({
  // next.config.ts এবং .env ফাইলগুলো load করার জন্য Next.js app-এর path
  dir: './',
});

/** @type {import('jest').Config} */
const customJestConfig = {
  setupFilesAfterEnv: ['<rootDir>/jest.setup.ts'],
  testEnvironment: 'jest-environment-jsdom',
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  testPathIgnorePatterns: ['<rootDir>/node_modules/', '<rootDir>/.next/', '<rootDir>/functions/'],
  collectCoverageFrom: [
    'src/lib/**/*.ts',
    '!src/lib/firebase.ts', // Firebase init — I/O, unit test না
    '!src/lib/db.ts', // Dexie schema শুধু — logic নেই
  ],
};

// next/jest এসিঙ্ক্রোনাসভাবে Next.js config load করে config তৈরি করে
module.exports = createJestConfig(customJestConfig);
