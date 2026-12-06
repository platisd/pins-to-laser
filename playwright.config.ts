import { defineConfig } from "@playwright/test";

const PORT = 7862;

export default defineConfig({
  testDir: "tests/ui",
  timeout: 60000,
  use: {
    baseURL: `http://localhost:${PORT}/`,
    channel: process.env.PLAYWRIGHT_CHANNEL ?? "chrome",
    acceptDownloads: true,
  },
  webServer: {
    command: `npm run build && npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: true,
    timeout: 120000,
  },
});
