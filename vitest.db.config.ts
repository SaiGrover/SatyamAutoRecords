import { defineConfig } from 'vitest/config';

// Database tests: run the real migrations on a throwaway PostgreSQL server.
export default defineConfig({
  test: {
    include: ['tests/db/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['tests/db/globalSetup.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
