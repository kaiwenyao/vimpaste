import { expect, test, type Page } from '@playwright/test'
import {
  K3S,
  contextBar,
  copyButton,
  finishSave,
  getDoc,
  readHistory,
  saveButton,
  setDoc,
} from './helpers'

/**
 * 保存与复制的「失败契约」在真实浏览器里再验一遍：
 * 保存结果以实际落盘为准（超限 / 存储写满都不显示成功、不丢草稿），
 * 复制结果以实际写入剪贴板为准（失败时不说「已复制」）。
 */

const HISTORY_KEY = 'vimpaste.history.v1'

/** 把 localStorage 写满：从大到小逐级塞，直到连一个字符都放不下 */
function fillStorage(page: Page) {
  return page.evaluate(() => {
    let i = 0
    for (const size of [200_000, 10_000, 1000, 100, 10, 1]) {
      for (;;) {
        try {
          localStorage.setItem(`filler-${i++}`, 'x'.repeat(size))
        } catch {
          break
        }
      }
    }
    return i
  })
}

function emptyStorage(page: Page) {
  return page.evaluate(() => {
    const fillers = Object.keys(localStorage).filter((k) => k.startsWith('filler-'))
    for (const k of fillers) localStorage.removeItem(k)
    return fillers.length
  })
}

test.describe('保存失败不显示成功', () => {
  test('超过单条上限：保存被拒并说明原因，内容留在编辑器里', async ({ page }) => {
    await page.goto('/')
    const huge = 'a'.repeat(100_001)
    await setDoc(page, huge)
    await expect(contextBar(page)).toContainText('超过保存上限')

    // 按钮仍可点：点了会得到带出路的说明
    await saveButton(page).click()
    await finishSave(page)
    const alert = page.getByRole('alert')
    await expect(alert).toContainText('没能保存到片段库')
    await expect(alert).toContainText('100,001 字符，超过单条上限 100,000 字符')
    await expect(alert).toContainText('内容还在编辑器里，没有丢')
    await expect(alert.getByRole('button', { name: '复制内容' })).toBeVisible()
    await expect(alert.getByRole('button', { name: '下载为文件' })).toBeVisible()
    // 没有任何「已保存」的播报，存储也没有变化
    await expect(page.getByRole('status')).toHaveCount(0)
    expect(await getDoc(page)).toBe(huge)
    expect(await page.evaluate((k) => localStorage.getItem(k), HISTORY_KEY)).toBeNull()

    // 改回上限以内：失败说明随之收起
    await setDoc(page, 'echo ok')
    await expect(alert).toHaveCount(0)
  })

  test('本机存储写满：不显示成功、草稿不丢；腾出空间后「重试保存」即可入库', async ({ page }) => {
    await page.goto('/')
    expect(await fillStorage(page)).toBeGreaterThan(0)
    await setDoc(page, K3S)

    await saveButton(page).click()
    await finishSave(page)
    const alert = page.getByRole('alert')
    await expect(alert).toContainText('本机浏览器存储写入失败')
    await expect(alert).toContainText('内容还在编辑器里，没有丢')
    await expect(page.getByRole('status')).toHaveCount(0)
    expect(await getDoc(page)).toBe(K3S)
    expect(await page.evaluate((k) => localStorage.getItem(k), HISTORY_KEY)).toBeNull()
    // 保存按钮仍是「保存到片段库」：这份内容还没有入库
    // 窄屏动作条上只写「保存」：去向在无障碍名称里
    await expect(saveButton(page)).toHaveAttribute('aria-label', '保存到片段库')

    expect(await emptyStorage(page)).toBeGreaterThan(0)
    await alert.getByRole('button', { name: '重试保存' }).click()
    await finishSave(page)
    await expect(page.getByRole('status')).toHaveText('已保存到本机')
    await expect(alert).toHaveCount(0)
    expect((await readHistory(page))[0].content).toBe(K3S)
  })
})

test.describe('复制失败不说已复制', () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] })

  test('Clipboard API 与降级复制都失败：如实提示，提供重试与全选正文', async ({ page }) => {
    await page.addInitScript(() => {
      const real = navigator.clipboard?.writeText?.bind(navigator.clipboard)
      Object.defineProperty(window, '__realWriteText', { value: real })
      const broken = () => Promise.reject(new Error('NotAllowedError'))
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: broken, readText: broken },
      })
      document.execCommand = () => false
    })
    await page.goto('/')
    await setDoc(page, K3S)

    await copyButton(page).click()
    await expect(page.getByRole('status')).toHaveText('复制失败，内容没有写入剪贴板')
    await expect(copyButton(page)).toContainText('复制失败，重试')
    expect(await page.evaluate(() => document.body.textContent?.includes('已复制全部内容'))).toBe(
      false,
    )
    expect(await getDoc(page)).toBe(K3S)

    // 「全选正文」：焦点与选区交给编辑器，供手动 Ctrl/Cmd+C
    await page.getByRole('button', { name: '全选正文' }).click()
    const selection = await page.evaluate(() => window.__vimpaste?.getSelection())
    expect(selection?.from).toBe(0)
    expect(selection?.to).toBe(K3S.length)

    // 再复制一次仍然失败（提示条上的动作执行后会收起，这里重新触发）
    await copyButton(page).click()
    await expect(page.getByRole('status')).toHaveText('复制失败，内容没有写入剪贴板')

    // 剪贴板恢复后点「重试」：这次真的复制成功
    await page.evaluate(() => {
      const writeText = (window as unknown as { __realWriteText?: (t: string) => Promise<void> })
        .__realWriteText
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText, readText: () => Promise.resolve('') },
      })
    })
    await page.getByRole('button', { name: '重试', exact: true }).click()
    await expect(page.getByRole('status')).toHaveText('已复制全部内容')
    await expect(copyButton(page)).toContainText('已复制')
  })
})
