import { expect, test, type Page } from './fixtures'
import {
  clearEditor,
  closeSettings,
  getDoc,
  HISTORY_KEY,
  nav,
  openLibrary,
  openSettings,
  row,
  saveViaToolbar,
  setDoc,
  setSel,
} from './helpers'

/** 两条都不含占位符的命令：y / Enter 走的是直接复制 */
const DOCKER_RUN = 'docker run -d -p 80:80 nginx'
const DOCKER_COMPOSE = 'docker compose up -d'

/** 入库两条：列表按更新时间倒序，compose 在第一行、run 在第二行 */
async function seedTwoCommands(page: Page) {
  await page.goto('/')
  await setDoc(page, DOCKER_RUN)
  await saveViaToolbar(page)
  await clearEditor(page)
  await setDoc(page, DOCKER_COMPOSE)
  await saveViaToolbar(page)
}

test.describe('键盘操作：片段库 / 全局帮助 / 快速取用', () => {
  test('片段库只用键盘：/ 搜索 → j 选择 → y 复制', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await seedTwoCommands(page)
    await openLibrary(page)
    const rows = page.locator('.row-list .row')
    await expect(rows).toHaveCount(2)

    // / 聚焦搜索框
    await page.keyboard.press('/')
    const search = page.getByRole('searchbox', { name: '搜索片段' })
    await expect(search).toBeFocused()
    // 搜索框里 j 是文字：不会被当成「移动选中项」
    await page.keyboard.type('docker')
    await expect(search).toHaveValue('docker')
    await expect(rows).toHaveCount(2)

    // Esc 先清空搜索（不跳走），再按一次才回到列表：焦点落在当前选中项（第一行）
    await page.keyboard.press('Escape')
    await expect(search).toHaveValue('')
    await page.keyboard.press('Escape')
    await expect(row(page, /^docker compose up/)).toBeFocused()

    // j / k 与 ↓ / ↑ 移动选中项
    await page.keyboard.press('j')
    await expect(row(page, /^docker run/)).toBeFocused()
    await page.keyboard.press('k')
    await expect(row(page, /^docker compose up/)).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(row(page, /^docker run/)).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(row(page, /^docker compose up/)).toBeFocused()
    await page.keyboard.press('j')

    // 列表只有一个 Tab 停靠点（roving tabindex），读屏靠焦点播报当前选中项
    await expect(row(page, /^docker run/)).toHaveAttribute('aria-current', 'true')
    await expect(row(page, /^docker compose up/)).toHaveAttribute('tabindex', '-1')

    // y 复制选中项
    await page.keyboard.press('y')
    await expect(page.getByRole('status')).toContainText('已复制「')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(DOCKER_RUN)
  })

  test('有占位符的片段按 y 进入「填充并复制」；e 在编辑器中打开', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.goto('/')
    await setDoc(page, 'ssh user@<HOST> -p <PORT>')
    await saveViaToolbar(page)
    await openLibrary(page)

    await page.keyboard.press('j')
    await expect(row(page, /^ssh/)).toBeFocused()
    await page.keyboard.press('y')

    // 有占位符：不是直接复制，而是打开填充对话框
    const dialog = page.getByRole('dialog', { name: /^填充并复制「/ })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('textbox', { name: '变量 <HOST> 的值' }).fill('10.0.0.1')
    await dialog.getByRole('textbox', { name: '变量 <PORT> 的值' }).fill('2222')
    await dialog.getByRole('button', { name: '填充并复制' }).click()
    await expect(page.getByRole('status')).toHaveText('已复制填充后的内容')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      'ssh user@10.0.0.1 -p 2222',
    )
    // 模板原文没有被改写
    const history = await page.evaluate((key) => localStorage.getItem(key) ?? '', HISTORY_KEY)
    expect(history).toContain('<HOST>')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()

    // e：在编辑器中打开这一条
    await page.keyboard.press('e')
    await expect(page.locator('.editor-view')).toBeVisible()
    expect(await getDoc(page)).toBe('ssh user@<HOST> -p <PORT>')
  })

  test('全局按 ? 打开帮助；焦点在正文或输入框里时不触发', async ({ page }) => {
    await page.goto('/')
    const help = page.getByRole('dialog', { name: /使用帮助$/ })
    await expect(help).toHaveCount(0)

    // 焦点在正文里：? 属于内容，不打开帮助（Vim 模式下它是反向搜索）
    await page.locator('.editor-view .cm-content').click()
    await page.keyboard.press('?')
    await expect(help).toHaveCount(0)
    await page.keyboard.press('Escape')

    // 焦点离开正文：? 打开帮助（只移焦点，不重新进入编辑器）
    await nav(page).getByRole('button', { name: 'VimPaste' }).focus()
    await page.keyboard.press('?')
    await expect(help).toBeVisible()
    await expect(help.getByRole('heading', { name: '片段库' })).toBeVisible()
    await expect(help.getByRole('heading', { name: '快速取用' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(help).toBeHidden()

    // 焦点在输入框里：? 仍然是文字
    await openLibrary(page)
    await page.keyboard.press('/')
    const search = page.getByRole('searchbox', { name: '搜索片段' })
    await page.keyboard.type('?')
    await expect(search).toHaveValue('?')
    await expect(help).toHaveCount(0)
  })

  test('Ctrl/Cmd+K 打开快速取用：搜索后回车复制', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await seedTwoCommands(page)

    // 焦点在编辑器正文里也能打开
    await page.locator('.editor-view .cm-content').click()
    await page.keyboard.press('ControlOrMeta+k')
    const dialog = page.getByRole('dialog', { name: '快速取用' })
    await expect(dialog).toBeVisible()
    const input = dialog.getByRole('combobox', { name: '搜索片段' })
    await expect(input).toBeFocused()

    // 第一行固定为「新建命令」「新建 Prompt」
    await expect(dialog.getByRole('option', { name: '新建命令' })).toBeVisible()
    await expect(dialog.getByRole('option', { name: '新建 Prompt' })).toBeVisible()

    // 关键词按标题、正文、备注过滤；输了关键词后选中项落到第一条匹配结果
    await page.keyboard.type('compose')
    await expect(dialog.getByRole('option', { name: /docker compose/ })).toHaveCount(1)
    await expect(dialog.getByRole('option', { name: /docker run/ })).toHaveCount(0)
    await expect(dialog.getByRole('option', { name: '新建命令' })).toBeVisible()
    await expect(dialog.getByRole('option', { name: /docker compose/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )

    // 回车复制选中项
    await page.keyboard.press('Enter')
    await expect(dialog).toBeHidden()
    await expect(page.getByRole('status')).toContainText('已复制「')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(DOCKER_COMPOSE)
  })

  test('快速取用：有占位符时 Enter 进入「填充并复制」', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.goto('/')
    await setDoc(page, 'ssh user@<HOST> -p <PORT>')
    await saveViaToolbar(page)

    await page.keyboard.press('ControlOrMeta+k')
    const quick = page.getByRole('dialog', { name: '快速取用' })
    const quickInput = quick.getByRole('combobox', { name: '搜索片段' })
    await expect(quickInput).toBeFocused()
    await page.keyboard.type('ssh')
    await expect(quickInput).toHaveValue('ssh')
    await page.keyboard.press('Enter')
    await expect(quick).toBeHidden()

    const fill = page.getByRole('dialog', { name: /^填充并复制「/ })
    await expect(fill).toBeVisible()
    await fill.getByRole('textbox', { name: '变量 <HOST> 的值' }).fill('10.0.0.1')
    await fill.getByRole('textbox', { name: '变量 <PORT> 的值' }).fill('2222')
    await fill.getByRole('button', { name: '填充并复制' }).click()
    await expect(page.getByRole('status')).toHaveText('已复制填充后的内容')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      'ssh user@10.0.0.1 -p 2222',
    )
    const history = await page.evaluate((key) => localStorage.getItem(key) ?? '', HISTORY_KEY)
    expect(history).toContain('<HOST>')
    expect(history).not.toContain('10.0.0.1')
  })

  test('快速取用：Shift+Enter 在编辑器中打开；↑ / ↓ 在结果间移动', async ({ page }) => {
    await seedTwoCommands(page)
    await page.keyboard.press('ControlOrMeta+k')
    const dialog = page.getByRole('dialog', { name: '快速取用' })
    await expect(dialog).toBeVisible()

    // 空关键词：默认停在第一行的「新建命令」，↓ 走到「新建 Prompt」，再往下是两条片段
    await expect(dialog.getByRole('option', { name: '新建命令' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await page.keyboard.press('ArrowDown')
    await expect(dialog.getByRole('option', { name: '新建 Prompt' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect(dialog.getByRole('option', { name: /docker run/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )

    // Shift+Enter：在编辑器中打开这一条
    await page.keyboard.press('Shift+Enter')
    await expect(dialog).toBeHidden()
    await expect(page.locator('.editor-view')).toBeVisible()
    expect(await getDoc(page)).toBe(DOCKER_RUN)
  })

  test('Emacs 模式：Ctrl+K 仍然是「删除到行尾」，Ctrl+Shift+K 仍是「删除整行」，快速取用不抢', async ({
    page,
  }) => {
    await page.goto('/')
    const settings = await openSettings(page)
    await settings.getByRole('radio', { name: /Emacs/ }).check()
    await closeSettings(page)

    const quick = page.getByRole('dialog', { name: '快速取用' })
    await setDoc(page, 'hello world')
    await setSel(page, 5)

    // Ctrl+K 归 CodeMirror：删除光标到行尾，不打开面板
    await page.keyboard.press('Control+k')
    await expect(quick).toHaveCount(0)
    expect(await getDoc(page)).toBe('hello')

    // Ctrl/Cmd+Shift+K 归 CodeMirror 的「删除整行」：不打开面板
    await setDoc(page, 'one\ntwo')
    await setSel(page, 0)
    await page.keyboard.press('ControlOrMeta+Shift+K')
    await expect(quick).toHaveCount(0)
    expect(await getDoc(page)).toBe('two')

    // 快速取用：macOS 是 Cmd+K，Windows / Linux 的 Emacs 键位下是 Alt+K
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Alt+k')
    await expect(quick).toBeVisible()
    await expect(quick.getByRole('heading', { name: '快速取用' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(quick).toBeHidden()
  })
})
