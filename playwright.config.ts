import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  timeout: 45_000,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  workers: 4,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: 'http://localhost:4173',
    // 默认主题是石墨深色；浅色 / 高对比由测试自己切换
    colorScheme: 'dark',
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      // Vite 8 的 preview 不自动应用 build.base，需要显式 --base 与 GitHub Pages 子路径一致
      command: 'npm run preview -- --port 4173 --strictPort --base /vimpaste/',
      url: 'http://localhost:4173/vimpaste/',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      // 自托管登录版（npm run build:cloud → dist-cloud，根路径托管）：cloud.spec 用模拟 API 跑在它上面
      command: 'npm run preview -- --outDir dist-cloud --port 4174 --strictPort --base /',
      url: 'http://localhost:4174/',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
  projects: [
    {
      name: 'desktop',
      testIgnore: /cloud\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
    {
      name: 'mobile',
      testIgnore: /cloud\.spec\.ts/,
      use: { ...devices['Pixel 7'] },
    },
    {
      name: 'cloud-desktop',
      testMatch: /cloud\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 800 },
        baseURL: 'http://localhost:4174/',
      },
    },
    {
      name: 'cloud-mobile',
      testMatch: /cloud\.spec\.ts/,
      use: { ...devices['Pixel 7'], baseURL: 'http://localhost:4174/' },
    },
  ],
})
