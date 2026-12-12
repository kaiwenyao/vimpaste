import { expect, test } from './fixtures'
import { closeSettings, openSettings, setDoc } from './helpers'

test.describe('颜色主题切换', () => {
  test('切换主题即时生效，刷新后保留，编辑内容仍不持久化', async ({ page }) => {
    await page.goto('/')

    let dialog = await openSettings(page)
    const systemRadio = dialog.getByRole('radio', { name: '跟随系统' })
    // 没选过主题：默认「跟随系统」（Playwright 默认 colorScheme: dark）
    await expect(systemRadio).toBeChecked()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

    await dialog.getByRole('radio', { name: '雾灰浅色' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    // 背景色确实变化（CSS 变量驱动）：石墨深色 → 雾灰浅色
    const darkBg = 'rgb(17, 22, 27)'
    // 样式重算是异步的：轮询到背景真的变化为止
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor))
      .not.toBe(darkBg)

    // 首帧就应用主题：入口页同步加载 public/theme-init.js，不依赖应用脚本
    const earlyTheme = await page.evaluate(async () => {
      const res = await fetch(new URL('theme-init.js', document.baseURI))
      return { ok: res.ok, type: res.headers.get('content-type') ?? '' }
    })
    expect(earlyTheme.ok).toBe(true)

    await dialog.getByRole('radio', { name: '高对比' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'contrast')

    await dialog.getByRole('radio', { name: 'Grove 翠绿' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'grove')
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#1b2821')
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor))
      .toBe('rgb(27, 40, 33)')

    // 刷新后新主题保留（首帧由 theme-init.js 应用，不等应用脚本）
    await closeSettings(page)
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'grove')
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#1b2821')

    // 七个主题用同一套骨架：导航、上下文栏与状态栏高度不随主题变化
    const heights = await page.evaluate(() => ({
      nav: document.querySelector('.app-nav')?.getBoundingClientRect().height,
      bar: document.querySelector('.context-bar')?.getBoundingClientRect().height,
      status: document.querySelector('.statusbar')?.getBoundingClientRect().height,
    }))
    const themeLabels = {
      light: '雾灰浅色',
      dark: '石墨深色',
      contrast: '高对比',
      grove: 'Grove 翠绿',
      ocean: 'Ocean 海蓝',
      ember: 'Ember 暖橙',
      iris: 'Iris 鸢尾紫',
    } as const
    for (const theme of ['light', 'dark', 'contrast', 'grove', 'ocean', 'ember', 'iris'] as const) {
      dialog = await openSettings(page)
      await dialog.getByRole('radio', { name: themeLabels[theme] }).click()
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

test.describe('「跟随系统」主题', () => {
  test('没有保存过主题时默认跟随系统；系统明暗一变就实时切换', async ({ page }) => {
    await page.goto('/')

    // 首帧就按系统明暗上色（theme-init.js 在应用脚本之前同步执行）
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

    const dialog = await openSettings(page)
    await expect(dialog.getByRole('radio', { name: '跟随系统' })).toBeChecked()

    // 系统切到浅色：不必重开应用，界面立刻跟着变
    await page.emulateMedia({ colorScheme: 'light' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

    // 刷新后仍然跟随系统（偏好里存的是 system，不是具体配色）
    await closeSettings(page)
    await page.emulateMedia({ colorScheme: 'light' })
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    const stored = await page.evaluate(() => localStorage.getItem('vimpaste.prefs.v1') ?? '')
    expect(JSON.parse(stored).theme).toBe('system')
  })

  test('选了具体主题之后不再跟随系统', async ({ page }) => {
    await page.goto('/')
    const dialog = await openSettings(page)
    await dialog.getByRole('radio', { name: '高对比' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'contrast')

    await page.emulateMedia({ colorScheme: 'light' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'contrast')
  })
})
