import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

// API tests run inside workerd with a fresh in-memory D1 per test file (migrations applied in test/server/setup.ts).
export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      miniflare: {
        compatibilityDate: '2026-10-01',
        d1Databases: ['DB'],
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations('./migrations'),
          MENU_API_BASE: 'https://menu.test',
          ENVIRONMENT: 'dev',
        },
      },
    })),
  ],
  test: { include: ['test/server/**/*.test.ts'], setupFiles: ['./test/server/setup.ts'] },
});
