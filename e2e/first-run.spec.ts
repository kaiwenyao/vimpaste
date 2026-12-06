import { expect, test } from '@playwright/test'
import { getDoc, isNarrow, nav } from './helpers'

/**
 * 新用户首开（没有任何已保存偏好）的两条验收：
 * - 触屏（pointer: coarse）默认「普通编辑器」：点进正文直接打字，内容就是打的内容；
 * - 桌面默认 Vim：空态第一行写明「按 i 开始输入」，并能一键切到普通编辑器。
 *
 * 移动端的两套项目默认带一份「已存 Vim 偏好」的 storageState（老用户），
 * 这里用空的 storageState 覆盖掉，回到真正的新用户首开。
 */
test.use({ storageState: { cookies: [], origins: [] } })

test.describe('新用户首开：第一次输入不被 Vim 吞掉', () => {
  test('触屏新用户点击正文输入 echo hi，正文得到 echo hi', async ({ page }) => {
    test.skip(!isNarrow(page), '桌面新用户默认 Vim，见下一条用例')
    await page.goto('/')

    // 触屏新用户：默认普通编辑器，状态栏徽标不是 NORMAL
    await expect(page.getByRole('button', { name: '编辑器模式：—' })).toBeVisible()
    await expect(page.getByText(/Vim 键位 · 按/)).toHaveCount(0)

    await page.locator('.editor-view .cm-content').click()
    await page.keyboard.type('echo hi')
    expect(await getDoc(page)).toBe('echo hi')

    // 偏好已经落到本机：刷新后仍是普通编辑器
    await page.reload()
    await expect(page.getByRole('button', { name: '编辑器模式：—' })).toBeVisible()
  })

  test('桌面新用户看到「按 i 开始输入」，并能一键切换键位', async ({ page }) => {
    test.skip(isNarrow(page), '触屏新用户默认普通编辑器，见上一条用例')
    await page.goto('/')

    // 空态第一行说明当前是 Vim 键位
    const line = page.getByText(/Vim 键位 · 按/)
    await expect(line).toBeVisible()
    await expect(line).toContainText('开始输入')
    // 不能教「按 p 粘贴」：Vim 的 p 贴的是 Vim 寄存器，空文档里什么都没有
    await expect(line).not.toContainText('按 p')
    await expect(page.locator('.empty-paste-tip')).toContainText('Ctrl/Cmd+V')

    await page.getByRole('button', { name: '切换到普通编辑器' }).click()
    // 立即切换：提示消失，徽标不再是 NORMAL，焦点回到正文
    await expect(page.getByText(/Vim 键位 · 按/)).toHaveCount(0)
    await expect(page.getByRole('button', { name: '编辑器模式：—' })).toBeVisible()
    await expect(page.locator('.editor-view .cm-content')).toBeFocused()

    // 接着就能正常打字
    await page.keyboard.type('echo hi')
    expect(await getDoc(page)).toBe('echo hi')
  })

  test('状态栏的模式徽标是按钮：点开就是三种键位的单选菜单', async ({ page }) => {
    await page.goto('/')
    const badge = page.locator('.mode-badge')
    await expect(badge).toBeVisible()
    await badge.click()
    const menu = page.getByRole('menu', { name: '编辑器键位' })
    await expect(menu.getByRole('menuitemradio', { name: '普通编辑器' })).toBeVisible()
    await expect(menu.getByRole('menuitemradio', { name: 'Vim' })).toBeVisible()
    await expect(menu.getByRole('menuitemradio', { name: 'Emacs' })).toBeVisible()

    await menu.getByRole('menuitemradio', { name: 'Emacs' }).click()
    await expect(badge).toHaveText('EMACS')
  })

  test('窄屏全局导航的入口是 ☰，「⋯」只留给当前页面的操作', async ({ page }) => {
    test.skip(!isNarrow(page), '桌面导航上没有「更多」菜单')
    await page.goto('/')
    // 全局入口：☰ 图标（名称仍是「更多」）
    const more = nav(page).getByRole('button', { name: '更多', exact: true })
    await expect(more.locator('svg path')).toHaveAttribute('d', 'M4 7h16M4 12h16M4 17h16')
    // 当前页面的操作：编辑器上下文行的「⋯」
    await expect(page.getByRole('button', { name: '更多操作', exact: true })).toBeVisible()
  })
})
