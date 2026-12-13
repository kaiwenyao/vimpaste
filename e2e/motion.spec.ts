import { expect, test, type Page } from './fixtures'
import { openDetail, openEditorView, openLibrary } from './helpers'

/**
 * 视图切换：正常模式下每次 hash 路由切换都应该走 startViewTransition；
 * reduced motion 下直接更新 DOM，不启动转场。
 */

interface VtEntry {
  vt: string | null
  dir: string | null
  /** 转场 ready 时视图过渡伪元素上的动画：「伪元素 动画名」 */
  anims: string[]
  ready: boolean
  skipped: boolean
}

declare global {
  interface Window {
    __vtCount?: number
    __vtLog?: VtEntry[]
  }
}

test.use({ contextOptions: { reducedMotion: 'no-preference' } })

/**
 * 记录每一次视图过渡：启动时 <html> 上的 data-vt / data-vt-dir，以及 ready 之后
 * 视图过渡伪元素上实际在跑的动画。重名的 view-transition-name 会让转场被跳过（ready 拒绝），
 * 这里记成 skipped，断言能直接看出来。
 */
function recordTransitions() {
  const original = document.startViewTransition?.bind(document)
  if (!original) return
  window.__vtLog = []
  document.startViewTransition = ((callback: () => void) => {
    const root = document.documentElement
    const entry: VtEntry = {
      vt: root.getAttribute('data-vt'),
      dir: root.getAttribute('data-vt-dir'),
      anims: [],
      ready: false,
      skipped: false,
    }
    window.__vtLog?.push(entry)
    const transition = original(callback)
    transition.ready.then(
      () => {
        entry.anims = document
          .getAnimations()
          .filter((a) => {
            const pseudo = (a.effect as KeyframeEffect | null)?.pseudoElement ?? ''
            return pseudo.startsWith('::view-transition')
          })
          .map((a) => {
            const pseudo = (a.effect as KeyframeEffect).pseudoElement
            return `${pseudo} ${(a as CSSAnimation).animationName ?? ''}`
          })
        entry.ready = true
      },
      () => {
        entry.skipped = true
      },
    )
    return transition
  }) as typeof document.startViewTransition
}

/** 在已有偏好（移动端带着 Vim 偏好）上叠加 P5R 主题 */
function useP5rTheme() {
  const key = 'vimpaste.prefs.v1'
  const prefs = JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, unknown>
  localStorage.setItem(key, JSON.stringify({ ...prefs, theme: 'p5r' }))
}

/** 目前为止记录了几次转场：动作之前取一次，动作触发的就是这个下标 */
function vtCount(page: Page): Promise<number> {
  return page.evaluate(() => window.__vtLog?.length ?? 0)
}

/** 等第 n 次转场跑起来（或被跳过），返回它的记录 */
async function transitionAt(page: Page, index: number): Promise<VtEntry> {
  await expect
    .poll(() =>
      page.evaluate((i) => {
        const entry = window.__vtLog?.[i]
        return entry ? entry.ready || entry.skipped : false
      }, index),
    )
    .toBe(true)
  return page.evaluate((i) => window.__vtLog![i], index)
}

test('导航使用 View Transitions（不支持时仍能切换）', async ({ page }) => {
  await page.addInitScript(() => {
    const original = document.startViewTransition?.bind(document)
    if (!original) return
    window.__vtCount = 0
    document.startViewTransition = ((callback: () => void) => {
      window.__vtCount = (window.__vtCount ?? 0) + 1
      return original(callback)
    }) as typeof document.startViewTransition
  })

  await page.goto('/')
  const supported = await page.evaluate(() => typeof document.startViewTransition === 'function')
  await openLibrary(page)
  if (supported) {
    await expect.poll(() => page.evaluate(() => window.__vtCount ?? 0)).toBeGreaterThan(0)
  } else {
    await expect(page.locator('.library')).toBeVisible()
  }
})

test.describe('P5R 主题：平行四边形与移动轨迹', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(useP5rTheme)
    await page.addInitScript(recordTransitions)
  })

  test('换页：导航光标飞到新链接，斜杠按导航方向扫屏，结束后清掉标记', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'p5r')
    const supported = await page.evaluate(() => typeof document.startViewTransition === 'function')
    test.skip(!supported, '浏览器不支持 View Transitions：即时切换由上面的用例覆盖')

    const editorLink = page.locator('.nav-link').filter({ hasText: '编辑器' })
    const libraryLink = page.locator('.nav-link').filter({ hasText: '片段库' })
    await expect(editorLink.locator('.nav-mark')).toBeVisible()

    const toLibrary = await vtCount(page)
    await openLibrary(page)
    const forward = await transitionAt(page, toLibrary)
    expect(forward).toMatchObject({ vt: 'page', dir: 'next', skipped: false })
    expect(forward.anims).toContain('::view-transition-new(root) p5r-wipe-new-next')
    expect(forward.anims).toContain('::view-transition-old(root) p5r-wipe-old-next')
    expect(forward.anims).toContain('::view-transition-image-pair(p5r-nav-mark) p5r-smear')
    expect(forward.anims.some((a) => a.startsWith('::view-transition-group(p5r-nav-mark) '))).toBe(
      true,
    )
    // 标记只有一块，跟着当前页走
    await expect(libraryLink.locator('.nav-mark')).toBeVisible()
    await expect(page.locator('.nav-mark')).toHaveCount(1)

    const toEditor = await vtCount(page)
    await openEditorView(page)
    const back = await transitionAt(page, toEditor)
    expect(back).toMatchObject({ vt: 'page', dir: 'prev', skipped: false })
    expect(back.anims).toContain('::view-transition-new(root) p5r-wipe-new-prev')
    expect(back.anims).toContain('::view-transition-old(root) p5r-wipe-old-prev')
    await expect(editorLink.locator('.nav-mark')).toBeVisible()

    // 转场结束后 <html> 上不留转场标记
    await expect
      .poll(() => page.evaluate(() => document.documentElement.dataset.vt))
      .toBe(undefined)
  })

  test('同页换条目：行光标沿列表滑过去，不扫屏', async ({ page, server }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', '窄屏点开条目是整页详情，列表不在同一屏')
    server.seed([
      { id: 'a', title: '第一条命令', content: 'echo a', updatedAt: 200 },
      { id: 'b', title: '第二条命令', content: 'echo b', updatedAt: 100 },
    ])
    await page.goto('/')
    const supported = await page.evaluate(() => typeof document.startViewTransition === 'function')
    test.skip(!supported, '浏览器不支持 View Transitions')

    await openLibrary(page)
    await openDetail(page, '第一条命令')
    await expect(page.locator('.row.selected')).toContainText('第一条命令')
    const toSecond = await vtCount(page)
    await openDetail(page, '第二条命令')
    await expect(page.locator('.row.selected')).toContainText('第二条命令')
    const last = await transitionAt(page, toSecond)
    expect(last).toMatchObject({ vt: 'item', skipped: false })
    expect(last.anims.some((a) => a.startsWith('::view-transition-group(p5r-row-mark) '))).toBe(
      true,
    )
    expect(last.anims).toContain('::view-transition-image-pair(p5r-row-mark) p5r-stretch')
    expect(last.anims.some((a) => a.includes('p5r-wipe'))).toBe(false)
    // 导航光标原地不动：不拉拖影
    expect(last.anims.some((a) => a.includes('p5r-smear'))).toBe(false)
    await expect(page.locator('.row.selected .row-mark')).toHaveCount(1)
    await expect(page.locator('.row-mark')).toHaveCount(1)
  })
})

test('其它主题不受影响：没有任何 P5R 动画，导航标记不显示', async ({ page }) => {
  await page.addInitScript(recordTransitions)
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  const supported = await page.evaluate(() => typeof document.startViewTransition === 'function')
  test.skip(!supported, '浏览器不支持 View Transitions')

  await expect(page.locator('.nav-mark')).toBeHidden()
  const toLibrary = await vtCount(page)
  await openLibrary(page)
  const entry = await transitionAt(page, toLibrary)
  expect(entry.skipped).toBe(false)
  expect(entry.anims.some((a) => a.includes('p5r'))).toBe(false)
  expect(entry.anims).toContain('::view-transition-new(root) vt-in')
})

test.describe('reduced motion', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } })

  test('不启动视图过渡，导航仍然正常', async ({ page }) => {
    await page.addInitScript(() => {
      const original = document.startViewTransition?.bind(document)
      if (!original) return
      window.__vtCount = 0
      document.startViewTransition = ((callback: () => void) => {
        window.__vtCount = (window.__vtCount ?? 0) + 1
        return original(callback)
      }) as typeof document.startViewTransition
    })

    await page.goto('/')
    await openLibrary(page)
    await expect(page.locator('.library')).toBeVisible()
    expect(await page.evaluate(() => window.__vtCount ?? 0)).toBe(0)
  })

  test('P5R：不启动转场，光标直接停在当前页', async ({ page }) => {
    await page.addInitScript(useP5rTheme)
    await page.addInitScript(recordTransitions)
    await page.goto('/')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'p5r')
    await openLibrary(page)
    await expect(
      page.locator('.nav-link').filter({ hasText: '片段库' }).locator('.nav-mark'),
    ).toBeVisible()
    expect(await page.evaluate(() => window.__vtLog?.length ?? 0)).toBe(0)
    expect(await page.evaluate(() => document.documentElement.dataset.vt)).toBeUndefined()
  })
})
