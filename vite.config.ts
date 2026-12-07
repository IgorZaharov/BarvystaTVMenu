import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

// Two apps from one build: /admin (editor, sign-in through Telegram) and /s (the TV display).
// The API lives in functions/ (Cloudflare Pages Functions), not in this bundle.
export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      input: {
        admin: resolve(import.meta.dirname, 'admin/index.html'),
        display: resolve(import.meta.dirname, 's/index.html'),
      },
    },
  },
  test: { include: ['test/**/*.test.ts'] },
});
