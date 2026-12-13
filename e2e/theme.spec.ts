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

    await dialog.getByRole('radio', { name: '浅色', exact: true }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    // 背景色确实变化（CSS 变量驱动）：深色 → 浅色
    const darkBg = 'rgb(0, 0, 0)'
    // 样式重算是异步的：轮询到背景真的变化为止
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor))
      .not.toBe(darkBg)
    // 浅色对齐 T3 Code 默认浅色：#fcfcfc 底
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor))
      .toBe('rgb(252, 252, 252)')

    // 首帧就应用主题：入口页同步加载 public/theme-init.js，不依赖应用脚本
    const earlyTheme = await page.evaluate(async () => {
      const res = await fetch(new URL('theme-init.js', document.baseURI))
      return { ok: res.ok, type: res.headers.get('content-type') ?? '' }
    })
    expect(earlyTheme.ok).toBe(true)

    await dialog.getByRole('radio', { name: '高对比' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'contrast')

    await dialog.getByRole('radio', { name: 'Grove 深色' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'grove')
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#1b2821')
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor))
      .toBe('rgb(27, 40, 33)')

    // T3 Code 的 Grove 默认浅色版
    await dialog.getByRole('radio', { name: 'Grove 浅色' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'grove-light')
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#f3f7f4')
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor))
      .toBe('rgb(243, 247, 244)')

    await dialog.getByRole('radio', { name: 'Grove 深色' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'grove')

    // 刷新后新主题保留（首帧由 theme-init.js 应用，不等应用脚本）
    await closeSettings(page)
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'grove')
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#1b2821')

    // P5R 红黑：画布是预告信红 #c8102e，地址栏色与首帧白名单同步
    dialog = await openSettings(page)
    await dialog.getByRole('radio', { name: 'P5R 红黑', exact: true }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'p5r')
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#c8102e')
    await expect
      .poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor))
      .toBe('rgb(200, 16, 46)')
    await closeSettings(page)
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'p5r')
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#c8102e')

    // 十二个主题用同一套骨架：导航、上下文栏与状态栏高度不随主题变化
    const heights = await page.evaluate(() => ({
      nav: document.querySelector('.app-nav')?.getBoundingClientRect().height,
      bar: document.querySelector('.context-bar')?.getBoundingClientRect().height,
      status: document.querySelector('.statusbar')?.getBoundingClientRect().height,
    }))
    const themeLabels = {
      light: '浅色',
      dark: '深色',
      contrast: '高对比',
      grove: 'Grove 深色',
      ocean: 'Ocean 深色',
      ember: 'Ember 深色',
      iris: 'Iris 深色',
      'grove-light': 'Grove 浅色',
      'ocean-light': 'Ocean 浅色',
      'ember-light': 'Ember 浅色',
      'iris-light': 'Iris 浅色',
      p5r: 'P5R 红黑',
    } as const
    for (const theme of Object.keys(themeLabels) as (keyof typeof themeLabels)[]) {
      dialog = await openSettings(page)
      await dialog.getByRole('radio', { name: themeLabels[theme], exact: true }).click()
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
