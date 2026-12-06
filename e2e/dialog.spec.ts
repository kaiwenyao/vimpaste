import { expect, test, type Page } from '@playwright/test'
import {
  K3S,
  K3S_ROW,
  HISTORY_KEY,
  isNarrow,
  nav,
  openDetail,
  openLibrary,
  readHistory,
  rowMenu,
  saveViaToolbar,
  setDoc,
} from './helpers'

const ITEM = K3S_ROW

/** 焦点是否在对话框里 */
function focusInsideDialog(page: Page): Promise<boolean> {
  return page.evaluate(() => document.activeElement?.closest('[role="dialog"]') !== null)
}

/** 连按 n 次 Tab（或 Shift+Tab），每一次焦点都应留在对话框里 */
async function tabAround(page: Page, times: number, shift = false) {
  for (let i = 0; i < times; i++) {
    await page.keyboard.press(shift ? 'Shift+Tab' : 'Tab')
    expect(await focusInsideDialog(page), `Tab 第 ${i + 1} 次后焦点跑出了对话框`).toBe(true)
  }
}

test.describe('对话框的键盘与焦点（真实浏览器）', () => {
  test('设置：用键盘打开 → 焦点进入弹窗、背景不可交互 → Tab 循环 → Esc 关闭回到「设置」', async ({
    page,
  }) => {
    test.skip(isNarrow(page), '窄屏的设置入口在「更多」菜单里，见下一条用例')
    await page.goto('/')
    const trigger = nav(page).getByRole('button', { name: '设置', exact: true })
    await trigger.focus()
    await page.keyboard.press('Enter')

    const dialog = page.getByRole('dialog', { name: '设置' })
    await expect(dialog).toBeVisible()
    // 焦点进得去：落在弹窗里的第一个控件（主题下拉）
    expect(await focusInsideDialog(page)).toBe(true)
    await expect(dialog.getByRole('combobox', { name: '颜色主题' })).toBeFocused()
    // 背景不可交互：应用根节点被打上 inert
    expect(await page.evaluate(() => document.getElementById('root')?.hasAttribute('inert'))).toBe(
      true,
    )
    // Tab / Shift+Tab 多圈都留在弹窗里
    await tabAround(page, 12)
    await tabAround(page, 12, true)

    // Esc 关闭：焦点回到触发按钮，背景恢复可交互
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(trigger).toBeFocused()
    expect(await page.evaluate(() => document.getElementById('root')?.hasAttribute('inert'))).toBe(
      false,
    )
  })

  test('窄屏「更多」菜单：键盘打开、方向键移动、Esc 收起并把焦点还给触发按钮', async ({ page }) => {
    test.skip(!isNarrow(page), '桌面导航上没有「更多」菜单')
    await page.goto('/')
    const trigger = nav(page).getByRole('button', { name: '更多', exact: true })
    await trigger.focus()
    await page.keyboard.press('ArrowDown')
    const menu = page.getByRole('menu', { name: '更多' })
    await expect(menu).toBeVisible()
    // 打开后焦点交给第一项
    await expect(menu.getByRole('menuitem', { name: '新建命令' })).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(menu.getByRole('menuitem', { name: '新建 Prompt' })).toBeFocused()
    await page.keyboard.press('End')
    expect(
      await page.evaluate(() =>
        document.activeElement?.getAttribute('role')?.startsWith('menuitem'),
      ),
    ).toBe(true)

    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
    await expect(trigger).toBeFocused()

    // 从菜单进入设置：方向键走到「编辑器设置」按 Enter
    await page.keyboard.press('ArrowDown')
    await menu.getByRole('menuitem', { name: '编辑器设置' }).focus()
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog', { name: '设置' })
    await expect(dialog).toBeVisible()
    await tabAround(page, 10)
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })

  test('删除确认：焦点在「取消」上，Tab 留在框内，Esc / 回车都不会误删', async ({ page }) => {
    test.skip(isNarrow(page), '窄屏行尾没有「⋯」：其余操作改长按；删除确认的焦点由回收站用例覆盖')
    await page.goto('/')
    await setDoc(page, K3S)
    await saveViaToolbar(page)
    await openLibrary(page)
    await rowMenu(page, K3S_ROW).click()
    await page.getByRole('menuitem', { name: '删除', exact: true }).click()

    const dialog = page.getByRole('dialog', { name: /^删除「curl · get\.k3s\.io/ })
    await expect(dialog).toBeVisible()
    // 危险确认默认聚焦取消
    await expect(dialog.getByRole('button', { name: '取消' })).toBeFocused()
    await tabAround(page, 6)
    await tabAround(page, 6, true)

    // 回车落在「取消」上：不删
    await dialog.getByRole('button', { name: '取消' }).focus()
    await page.keyboard.press('Enter')
    await expect(dialog).toBeHidden()
    expect((await readHistory(page))[0].deletedAt).toBeFalsy()
    // 焦点回到触发它的「⋯」
    await expect(rowMenu(page, K3S_ROW)).toBeFocused()

    // 只用键盘完成一次删除：⋯ → Enter → End（最后一项是删除）→ Enter → Tab 到确认 → Enter
    await rowMenu(page, K3S_ROW).focus()
    await page.keyboard.press('Enter')
    await page.keyboard.press('End')
    await expect(page.getByRole('menuitem', { name: '删除', exact: true })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button', { name: '取消' })).toBeFocused()
    // 确认按钮是框里的第一个停靠点：Shift+Tab 从「取消」绕到它
    await page.keyboard.press('Shift+Tab')
    await expect(
      dialog.getByRole('button', { name: /^确认删除「curl · get\.k3s\.io/ }),
    ).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(dialog).toBeHidden()
    expect((await readHistory(page))[0].deletedAt).not.toBeNull()
    expect(await page.evaluate((k) => localStorage.getItem(k) !== null, HISTORY_KEY)).toBe(true)
  })

  test('未保存修改确认：焦点在「继续编辑」，Tab 在三个按钮间循环', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    await saveViaToolbar(page)
    await setDoc(page, `${K3S}\n# 未保存的改动`)
    await openLibrary(page)
    // 窄屏没有常驻预览：先从列表进入这条的详情
    if (isNarrow(page)) await openDetail(page, ITEM)
    await page.getByRole('article').getByRole('button', { name: '在编辑器中打开' }).click()
    const dialog = page.getByRole('dialog', { name: '有未保存的修改' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button', { name: '继续编辑' })).toBeFocused()
    await tabAround(page, 6)
    await tabAround(page, 6, true)
    // 回车 = 继续编辑：什么都不发生
    await page.keyboard.press('Enter')
    await expect(dialog).toBeHidden()
    expect(
      (await page.evaluate(() => window.__vimpaste?.getDoc() ?? '')).endsWith('未保存的改动'),
    ).toBe(true)
  })
})
