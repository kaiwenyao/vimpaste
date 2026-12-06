import { expect, test } from '@playwright/test'
import {
  HISTORY_KEY,
  closePanel,
  copyButton,
  getDoc,
  openVarsPanel,
  setDoc,
  startNew,
} from './helpers'

/**
 * 「填充并复制」在命令与 Prompt 上的端到端（docs/ui-ux-optimization.md 第 4、5 项）：
 *   - 命令：识别出的占位符生成表单，相同的占位文本合并成一个字段，复制出去的是替换后的文本，
 *     编辑器原文与片段库都不变；主按钮仍是「复制全部」。
 *   - Prompt：允许部分填写，未填的字段按「保留原占位符 / 留空」处理，选择记进偏好。
 * 桌面与窄屏各跑一遍（入口不同：编辑条开关 / 上下文行的「⋯」菜单）。
 */

const CMD = [
  "curl -sfL https://get.k3s.io | K3S_TOKEN='YOUR_TOKEN' sh -s - server \\",
  '  --server https://<HOST>:6443 \\',
  '  --token YOUR_TOKEN',
].join('\n')

const CMD_FILLED = [
  "curl -sfL https://get.k3s.io | K3S_TOKEN='abc123' sh -s - server \\",
  '  --server https://10.10.0.11:6443 \\',
  '  --token abc123',
].join('\n')

const PROMPT = '请根据 {{受众}} 写一份 {{目标}} 方案，目标是 {{目标}}。背景：[请填写背景]'
const VARFILL_KEY = 'vimpaste.varfill.v1'
const PREFS_KEY = 'vimpaste.prefs.v1'

test.describe('填充并复制（命令与 Prompt）', () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] })

  test('命令：填一次替换全部相同占位符，原文与片段库都不变', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, CMD)

    // 命令的主按钮仍是「复制全部」；]v 原地替换流程不受影响
    await expect(copyButton(page)).toBeVisible()

    const vars = await openVarsPanel(page)
    // 相同占位文本合并成一个字段
    await expect(vars.getByText('已填写 0/2')).toBeVisible()
    await expect(vars.getByText('出现 2 次')).toBeVisible()

    await vars.getByRole('textbox', { name: '变量 YOUR_TOKEN 的值' }).fill('abc123')
    await vars.getByRole('textbox', { name: '变量 <HOST> 的值' }).fill('10.10.0.11')

    await page.evaluate((t) => navigator.clipboard.writeText(t), 'sentinel')
    await vars.getByRole('button', { name: '填充并复制' }).click()
    await expect(page.getByRole('status')).toHaveText('已复制填充后的内容')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(CMD_FILLED)

    // 原文不动；没点保存就不入库；填写的值默认不落盘
    expect(await getDoc(page)).toBe(CMD)
    expect(await page.evaluate((k) => localStorage.getItem(k), HISTORY_KEY)).toBeNull()
    expect(await page.evaluate((k) => localStorage.getItem(k), VARFILL_KEY)).toBeNull()
  })

  test('命令：聚焦字段时正文高亮它的所有出现位置；关闭面板后恢复', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, CMD)
    const vars = await openVarsPanel(page)

    await vars.getByRole('textbox', { name: '变量 YOUR_TOKEN 的值' }).click()
    await expect(page.locator('.cm-vp-placeholder.cm-vp-focused')).toHaveCount(2)
    expect(await getDoc(page)).toBe(CMD)

    await closePanel(page)
    await expect(page.locator('.cm-vp-placeholder.cm-vp-focused')).toHaveCount(0)
  })

  test('Prompt：只填一部分也能复制，未填的默认保留原占位符', async ({ page }) => {
    await page.goto('/')
    await startNew(page, 'Prompt')
    await setDoc(page, PROMPT)

    const vars = await openVarsPanel(page)
    await vars.getByRole('textbox', { name: '变量 受众 的值' }).fill('运维')
    await expect(vars.getByText('已填写 1/3')).toBeVisible()

    await page.evaluate((t) => navigator.clipboard.writeText(t), 'sentinel')
    await vars.getByRole('button', { name: '填充并复制' }).click()
    await expect(page.getByRole('status')).toHaveText('已复制填充后的内容')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      '请根据 运维 写一份 {{目标}} 方案，目标是 {{目标}}。背景：[请填写背景]',
    )
    expect(await getDoc(page)).toBe(PROMPT)
  })

  test('Prompt：未填的字段选择「留空」，选择记进偏好', async ({ page }) => {
    await page.goto('/')
    await startNew(page, 'Prompt')
    await setDoc(page, PROMPT)

    const vars = await openVarsPanel(page)
    await vars.getByRole('textbox', { name: '变量 受众 的值' }).fill('运维')
    await vars.getByRole('radio', { name: /留空/ }).check()

    await page.evaluate((t) => navigator.clipboard.writeText(t), 'sentinel')
    await vars.getByRole('button', { name: '填充并复制' }).click()
    await expect(page.getByRole('status')).toHaveText('已复制填充后的内容')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      '请根据 运维 写一份  方案，目标是 。背景：',
    )
    expect(await getDoc(page)).toBe(PROMPT)

    const prefs = await page.evaluate(
      (k) => JSON.parse(localStorage.getItem(k) ?? '{}') as Record<string, unknown>,
      PREFS_KEY,
    )
    expect(prefs.unfilledStrategy).toBe('blank')
    // 选择的只是策略：填写的值不落盘
    expect(await page.evaluate((k) => localStorage.getItem(k), VARFILL_KEY)).toBeNull()
  })

  test('Prompt：桌面上下文栏的主按钮是「填充并复制 · x/y」，全部填完时直接复制', async ({
    page,
  }) => {
    test.skip(
      (page.viewportSize()?.width ?? 0) < 1024,
      '窄屏的主按钮在底部动作条，结构不同（行为一致，另由上面的用例覆盖）',
    )
    await page.goto('/')
    await startNew(page, 'Prompt')
    await setDoc(page, PROMPT)

    const primary = page.getByRole('button', { name: /^填充并复制（已填写/ })
    await expect(primary).toContainText('填充并复制 · 0/3')
    // 「复制原模板」是次要按钮
    await expect(page.getByRole('button', { name: '复制原模板', exact: true })).toBeVisible()

    // 没填完：点主按钮打开面板并聚焦第一个未填字段
    await primary.click()
    const panel = page.locator('.side-panel')
    await expect(panel).toBeVisible()
    await expect(panel.getByRole('textbox', { name: '变量 受众 的值' })).toBeFocused()

    await panel.getByRole('textbox', { name: '变量 受众 的值' }).fill('运维')
    await panel.getByRole('textbox', { name: '变量 目标 的值' }).fill('容量规划')
    await panel.getByRole('textbox', { name: '变量 [请填写背景] 的值' }).fill('双十一')
    await closePanel(page)

    await page.evaluate((t) => navigator.clipboard.writeText(t), 'sentinel')
    await page.getByRole('button', { name: /^填充并复制（已填写 3\/3/ }).click()
    await expect(page.getByRole('status')).toHaveText('已复制填充后的内容')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      '请根据 运维 写一份 容量规划 方案，目标是 容量规划。背景：双十一',
    )
    expect(await getDoc(page)).toBe(PROMPT)
  })
})
