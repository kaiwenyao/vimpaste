import { expect, test } from '@playwright/test'
import { openLibrary } from './helpers'

/**
 * 视图切换：正常模式下每次 hash 路由切换都应该走 startViewTransition；
 * reduced motion 下直接更新 DOM，不启动转场。
 */

declare global {
  interface Window {
    __vtCount?: number
  }
}

test.use({ contextOptions: { reducedMotion: 'no-preference' } })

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
})
