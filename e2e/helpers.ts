/** 与验收样例逐字一致的核心命令 */
export const K3S = [
  "curl -sfL https://get.k3s.io | K3S_TOKEN='YOUR_TOKEN' sh -s - server \\",
  '  --server https://10.10.0.11:6443 \\',
  '  --node-ip 10.10.0.12 \\',
  '  --advertise-address 10.10.0.12 \\',
  '  --flannel-iface eth1',
].join('\n')

export const K3S_REPLACED = K3S.replace('YOUR_TOKEN', 'MY_TOKEN')

/** K3S 命令入库后的自动标题（建议标题：程序名 · 第一个 URL 的主机名 | 管道里的 shell） */
export const K3S_TITLE = 'curl · get.k3s.io | sh'
/** 定位 K3S 这一条：行、⋯ 菜单、删除 / 恢复确认框的名称都以它开头 */
export const K3S_ROW = /^curl · get\.k3s\.io/

declare global {
  interface Window {
    __vimpaste?: {
      getDoc(): string
      setDoc(text: string): void
      getSelection(): { anchor: number; head: number; from: number; to: number }
      setSel(pos: number): void
    }
  }
}

import { expect, type Locator, type Page } from '@playwright/test'

/**
 * 保存按钮的无障碍名称随去向变化：新片段 =「保存到片段库」，编辑中 =「保存修改到「<标题>」」，
 * 已保存 = 「当前内容已保存到片段库」。用它定位「这次保存会发生什么」的那个按钮。
 * 已保存时可见文字仍是「保存」并禁用：状态只在上下文栏显示一次。
 */
export const SAVE_BTN = /^保存(到片段库|修改)/
export const SAVED_BTN = /当前内容已保存到片段库/
/** 保存后的播报也跟去向走：新片段「已保存到本机」，编辑中「已保存对「标题」的修改」 */
export const SAVE_TOAST = /^已保存(到本机|对「.+」的修改)$/

export async function getDoc(page: Page): Promise<string> {
  await page.waitForFunction(() => window.__vimpaste !== undefined)
  return page.evaluate(() => window.__vimpaste?.getDoc() ?? '')
}

export async function setDoc(page: Page, text: string): Promise<void> {
  // CloudGate 先异步恢复会话；等工作区编辑器接管后再写，避免可选链静默丢输入。
  await page.waitForFunction(() => window.__vimpaste !== undefined)
  await page.evaluate((t) => window.__vimpaste?.setDoc(t), text)
}

/** 确定性地把光标放到指定偏移（Normal 模式） */
export async function setSel(page: Page, pos: number): Promise<void> {
  await page.waitForFunction(() => window.__vimpaste !== undefined)
  await page.evaluate((p) => window.__vimpaste?.setSel(p), pos)
}

export async function getSelection(page: Page) {
  await page.waitForFunction(() => window.__vimpaste !== undefined)
  return page.evaluate(() => window.__vimpaste?.getSelection() ?? null)
}

/**
 * 桌面布局从 1024 px 起。窄屏是另一套结构：保存 / 复制在底部动作条，
 * 设置、清空、属性与变量收在菜单和贴底面板里。下面的入口在两种布局下都能用。
 */
export function isNarrow(page: Page): boolean {
  return (page.viewportSize()?.width ?? 1280) < 1024
}

/** 全局导航 */
export function nav(page: Page): Locator {
  return page.getByRole('navigation', { name: '全局导航' })
}

/** 上下文栏（窄屏为上下文行）：当前片段与它的保存状态——「存没存」只在这里显示一次 */
export function contextBar(page: Page): Locator {
  return page.locator('.context-bar')
}

/** 状态栏：只有模式、光标、计数与隐私徽标，不再重复保存状态 */
export function statusBar(page: Page): Locator {
  return page.locator('.statusbar')
}

export function saveButton(page: Page): Locator {
  return page.getByRole('button', { name: SAVE_BTN })
}

export function savedButton(page: Page): Locator {
  return page.getByRole('button', { name: SAVED_BTN })
}

/** 「复制」：名称不随「已复制 / 复制失败」的可见文案变化 */
export function copyButton(page: Page): Locator {
  return page.getByRole('button', { name: '复制', exact: true })
}

/**
 * 复制原模板（不替换变量）。
 * - Prompt：桌面上下文栏的次要按钮「复制原模板」；窄屏在「⋯」菜单里。
 * - 命令：主按钮就是「复制全部」，没有单独的入口。
 */
export async function copyRawTemplate(page: Page): Promise<void> {
  const raw = page.getByRole('button', { name: '复制原模板', exact: true }).first()
  if (await raw.isVisible()) return raw.click()
  const direct = copyButton(page)
  if (await direct.isVisible()) return direct.click()
  await editorMenuTrigger(page).click()
  await page.getByRole('menuitem', { name: '复制原模板' }).click()
}

/** 窄屏上下文行的「⋯」：属性 / 填充变量 / 复制原模板 / 折行 / 清空编辑器 */
function editorMenuTrigger(page: Page): Locator {
  return page.getByRole('button', { name: '更多操作', exact: true })
}

/** 占位符导航（数量为零时整组收起） */
export function placeholderNav(page: Page): Locator {
  return page.getByRole('group', { name: '占位符导航' })
}

/**
 * 保存入口之后的收尾：
 * 1. 疑似凭据确认（内容命中检测时）→ 选「仍然保存」；
 * 2. 首次保存的命名框 → 回车即保存（预填的是建议标题）。
 * 编辑已有片段时两步都不会出现。
 */
export async function finishSave(page: Page): Promise<void> {
  const risk = page.getByRole('dialog', { name: '保存前确认' })
  if (await risk.isVisible()) await risk.getByRole('button', { name: '仍然保存' }).click()
  const popover = page.locator('.save-name-popover')
  if (await popover.isVisible()) {
    const localOnly = popover.getByRole('radio', { name: /^仅本机/ })
    if (await localOnly.isVisible()) {
      await localOnly.check()
      await popover.getByRole('button', { name: '仅保存在本机' }).click()
    } else {
      await popover.getByRole('textbox', { name: '片段标题' }).press('Enter')
    }
    await expect(popover).toHaveCount(0)
  }
}

/** 点保存并等到「已保存」的播报（新片段与编辑中两态通用） */
export async function saveViaToolbar(page: Page): Promise<void> {
  const button = saveButton(page)
  await expect(button).toBeEnabled()
  await button.click()
  await finishSave(page)
  await expect(page.getByRole('status')).toHaveText(SAVE_TOAST)
}

/** 打开设置：桌面在导航上，窄屏在「更多」（☰）菜单里 */
export async function openSettings(page: Page): Promise<Locator> {
  if (isNarrow(page)) {
    await nav(page).getByRole('button', { name: '更多', exact: true }).click()
    await page.getByRole('menuitem', { name: '编辑器设置' }).click()
  } else {
    await nav(page).getByRole('button', { name: '设置', exact: true }).click()
  }
  const dialog = page.getByRole('dialog', { name: '设置' })
  await expect(dialog).toBeVisible()
  return dialog
}

export async function closeSettings(page: Page): Promise<void> {
  await page.getByRole('button', { name: '关闭设置' }).click()
  await expect(page.getByRole('dialog', { name: '设置' })).toBeHidden()
}

/** 「新建命令 / 新建 Prompt」：全局导航上的入口（片段库页头不再重复一个） */
export async function startNew(page: Page, kind: '命令' | 'Prompt'): Promise<void> {
  const label = kind === 'Prompt' ? '新建 Prompt' : '新建命令'
  if (isNarrow(page)) await nav(page).getByRole('button', { name: '更多', exact: true }).click()
  else await nav(page).getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: label, exact: true }).click()
  await expect(page.locator('.editor-view')).toBeVisible()
  await expect(page.locator('.editor-view .cm-content')).toBeVisible()
  await expect(contextBar(page)).toContainText(label)
}

/** 清空编辑器（显式的「开始新片段」）：桌面在全局「新建 ▾」菜单里，窄屏在编辑器「⋯」里 */
export async function clearEditor(page: Page): Promise<void> {
  if (isNarrow(page)) await editorMenuTrigger(page).click()
  else await nav(page).getByRole('button', { name: '新建', exact: true }).click()
  await page.getByRole('menuitem', { name: '清空编辑器' }).click()
  const dialog = page.getByRole('dialog', { name: '清空编辑器？' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '确认清空全部内容' }).click()
  await expect(dialog).toBeHidden()
  expect(await getDoc(page)).toBe('')
}

/**
 * 语言下拉：桌面上在编辑条里；窄屏上在属性面板里（会先把面板打开）。
 * Prompt 没有窄屏语言入口（固定 Markdown / 纯文本，放在桌面编辑条上）。
 */
export async function languageSelect(page: Page): Promise<Locator> {
  if (isNarrow(page)) {
    const panel = await openPropsPanel(page)
    return panel.getByRole('combobox', { name: '语言' })
  }
  return page.locator('.editor-strip').getByRole('combobox', { name: '语言' })
}

/** 属性面板：桌面停靠在右侧，窄屏是贴底面板。返回面板容器（已打开时直接返回它） */
export async function openPropsPanel(page: Page): Promise<Locator> {
  if (isNarrow(page)) {
    const open = page.getByRole('dialog', { name: '属性' })
    if (await open.isVisible()) return open
    await editorMenuTrigger(page).click()
    await page.getByRole('menuitem', { name: '属性', exact: true }).click()
    await expect(open).toBeVisible()
    return open
  }
  const toggle = page.getByRole('button', { name: '属性', exact: true })
  if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click()
  const panel = page.locator('.side-panel')
  await expect(panel).toBeVisible()
  return panel
}

export async function closePanel(page: Page): Promise<void> {
  if (isNarrow(page)) {
    await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click()
    return
  }
  // 桌面上没开着面板就什么都不做（语言下拉在编辑条上，不经过面板）
  const close = page.getByRole('button', { name: '关闭面板' })
  if ((await close.count()) === 0) return
  await close.click()
  await expect(page.locator('.side-panel')).toHaveCount(0)
}

/**
 * 「填充变量」面板：命令有占位符、Prompt 有变量时都可用。
 * 桌面在编辑条上（「填充变量 n/m」开关）；窄屏 Prompt 用上下文行的完成度，命令收在「⋯」菜单里。
 */
export async function openVarsPanel(page: Page): Promise<Locator> {
  if (isNarrow(page)) {
    const chip = page.getByRole('button', { name: /^填充变量，已填写/ })
    if (await chip.isVisible()) {
      await chip.click()
    } else {
      await editorMenuTrigger(page).click()
      await page.getByRole('menuitem', { name: '填充变量', exact: true }).click()
    }
    const sheet = page.getByRole('dialog', { name: '填充变量' })
    await expect(sheet).toBeVisible()
    return sheet
  }
  const toggle = page.getByRole('button', { name: '填充变量', exact: true })
  await expect(toggle).toBeVisible()
  if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click()
  const panel = page.locator('.side-panel')
  await expect(panel).toBeVisible()
  return panel
}

/** 打开片段库并等待页面出现 */
export async function openLibrary(page: Page): Promise<Locator> {
  await nav(page)
    .getByRole('button', { name: /^片段库/ })
    .click()
  const library = page.locator('.library')
  await expect(library).toBeVisible()
  if (!isNarrow(page)) await expect(page.getByRole('heading', { name: '片段库' })).toBeVisible()
  return library
}

/** 回到编辑器（全局导航；编辑器常驻挂载，内容保持） */
export async function openEditorView(page: Page): Promise<void> {
  await nav(page).getByRole('button', { name: '编辑器', exact: true }).click()
  await expect(page.locator('.editor-view')).toBeVisible()
}

/** 片段库里的一条（行主按钮；名称以标题开头） */
export function row(page: Page, title: string | RegExp): Locator {
  return page.locator('.row-list .row-main').filter({ hasText: title }).first()
}

/**
 * 点某一条：桌面选中并在右侧预览，窄屏进入详情页。返回详情 / 预览区。
 * 窄屏上从详情返回用 backToList()。
 */
export async function openDetail(page: Page, title: string | RegExp): Promise<Locator> {
  await row(page, title).click()
  const article = page.getByRole('article')
  await expect(article).toBeVisible()
  return article
}

/** 窄屏：从详情页返回片段列表（桌面上没有这一步，直接返回） */
export async function backToList(page: Page): Promise<void> {
  if (!isNarrow(page)) return
  await page.getByRole('button', { name: '返回片段列表' }).click()
  await expect(page.getByRole('button', { name: '返回片段列表' })).toHaveCount(0)
}

/** 行内「⋯」菜单（复制、置顶、移到收藏夹、删除都收在这里） */
export function rowMenu(page: Page, title: string | RegExp): Locator {
  return page
    .locator('.row')
    .filter({ hasText: title })
    .first()
    .getByRole('button', { name: /^更多操作：/ })
}

/**
 * 打开某条目的「更多操作」菜单：桌面点行尾的「⋯」，
 * 窄屏长按这一行（行尾是复制按钮，其余操作不再放一个看得见的「⋯」）。
 */
export async function openRowMenu(page: Page, title: string | RegExp): Promise<Locator> {
  const rowEl = page.locator('.row').filter({ hasText: title }).first()
  if (isNarrow(page)) {
    const main = rowEl.locator('.row-main')
    await main.dispatchEvent('pointerdown', { pointerType: 'touch' })
    await page.waitForTimeout(600)
    await main.dispatchEvent('pointerup', { pointerType: 'touch' })
  } else {
    await rowEl.getByRole('button', { name: /^更多操作：/ }).click()
  }
  const menu = page.getByRole('menu', { name: /^更多操作：/ }).last()
  await expect(menu).toBeVisible()
  return menu
}

/** 打开回收站（片段库标题行的入口，名称带条数） */
export async function openTrash(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^回收站（/ }).click()
  await expect(page.getByRole('heading', { name: '回收站' })).toBeVisible()
}

// Phase 2 普通用例仍在工作区的本机缓存里验证编辑器行为；生产入口始终已登录。
export const HISTORY_KEY = 'vimpaste.snippets.v2.7'

export function readHistory(page: Page): Promise<Record<string, unknown>[]> {
  return page.evaluate(
    (k) => JSON.parse(localStorage.getItem(k) ?? '[]') as Record<string, unknown>[],
    HISTORY_KEY,
  )
}

/** 页面级横向溢出的像素数（0 = 没有） */
export function pageOverflow(page: Page): Promise<number> {
  return page.evaluate(() => {
    const el = document.documentElement
    return el.scrollWidth - el.clientWidth
  })
}
