import { defineConfig } from '@playwright/test';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const dataDir = resolve(root, 'test-results/e2e-data-' + Date.now());

export default defineConfig({
  testDir: './e2e',
  timeout: 180_000,
  use: {
    baseURL: 'http://localhost:18081',
    // Android tablet in landscape
    viewport: { width: 1280, height: 800 },
    hasTouch: true,
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
  },
  webServer: {
    command: 'go run ./cmd/server',
    cwd: resolve(root, 'server'),
    url: 'http://localhost:18081/api/me',
    timeout: 180_000,
    reuseExistingServer: false,
    env: { PORT: '18081', DATA_DIR: dataDir, CONTENT_DIR: resolve(root, 'content'), WEB_DIR: resolve(root, 'web/app/dist') },
  },
});
