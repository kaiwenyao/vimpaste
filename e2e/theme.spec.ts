import { expect, test } from '@playwright/test'
import { closeSettings, openSettings, setDoc } from './helpers'

test.describe('颜色主题切换', () => {
  test('切换主题即时生效，刷新后保留，编辑内容仍不持久化', async ({ page }) => {
    await page.goto('/')

    let dialog = await openSettings(page)
    const select = dialog.getByRole('combobox', { name: '颜色主题' })
    await expect(select).toHaveValue('dark')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

    await select.selectOption('light')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    // 背景色确实变化（CSS 变量驱动）：石墨深色 → 雾灰浅色
    const darkBg = 'rgb(17, 22, 27)'
    const lightBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
    expect(lightBg).not.toBe(darkBg)

    // 首帧就应用主题：入口页同步加载 public/theme-init.js，不依赖应用脚本
    const earlyTheme = await page.evaluate(async () => {
      const res = await fetch(new URL('theme-init.js', document.baseURI))
      return { ok: res.ok, type: res.headers.get('content-type') ?? '' }
    })
    expect(earlyTheme.ok).toBe(true)

    await select.selectOption('contrast')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'contrast')

    // 刷新后主题保留（首帧由 theme-init.js 应用，不等应用脚本）
    await closeSettings(page)
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'contrast')

    // 三个主题用同一套骨架：导航、上下文栏与状态栏高度不随主题变化
    const heights = await page.evaluate(() => ({
      nav: document.querySelector('.app-nav')?.getBoundingClientRect().height,
      bar: document.querySelector('.context-bar')?.getBoundingClientRect().height,
      status: document.querySelector('.statusbar')?.getBoundingClientRect().height,
    }))
    for (const theme of ['light', 'dark', 'contrast'] as const) {
      dialog = await openSettings(page)
      await dialog.getByRole('combobox', { name: '颜色主题' }).selectOption(theme)
      await closeSettings(page)
      const next = await page.evaluate(() => ({
        nav: document.querySelector('.app-nav')?.getBoundingClientRect().height,
        bar: document.querySelector('.context-bar')?.getBoundingClientRect().height,
        status: document.querySelector('.statusbar')?.getBoundingClientRect().height,
      }))
      expect(next).toEqual(heights)
    }

    // 编辑内容不因切换主题而持久化
    await setDoc(page, 'echo theme-check')
    await page.reload()
    expect(await page.evaluate(() => window.__vimpaste?.getDoc() ?? '')).toBe('')
  })
})
