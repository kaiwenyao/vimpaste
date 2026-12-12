/**
 * 保存前的两道提醒（docs/ui-ux-optimization.md §4、§8）：
 *   1. 编辑已保存的命令、把占位符填成真实 token 后保存 → 先弹疑似凭据确认；
 *   2. 新片段第一次保存 → 按钮旁弹出轻量命名框（预填建议标题，回车保存、Esc 取消）。
 *
 * 两个项目（desktop / mobile）都会跑：窄屏的保存按钮在底部动作条，命名框从上方弹出。
 */
import { expect, test } from './fixtures'
import {
  K3S,
  K3S_ROW,
  K3S_TITLE,
  backToList,
  contextBar,
  getDoc,
  isNarrow,
  openDetail,
  openLibrary,
  openRowMenu,
  readHistory,
  row,
  saveButton,
  saveViaToolbar,
  setDoc,
} from './helpers'

const FILLED = K3S.replace('YOUR_TOKEN', 'K10f8a7c-real-token')
const SECRET = K3S.replace('YOUR_TOKEN', 'sk-abcdefghijklmnopqrstuvwxyz012345')

test.describe('编辑已保存命令：填入 token 后保存会出现提醒', () => {
  test('只填了占位符：上下文栏提示一次性填写，可「放弃修改」', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    await saveViaToolbar(page)

    await setDoc(page, FILLED)
    await expect(contextBar(page)).toContainText('看起来是一次性填写：复制后可以放弃修改')
    // 「保存修改」降为次要样式
    await expect(saveButton(page)).toHaveClass(/ghost/)

    await page.getByRole('button', { name: '放弃修改' }).click()
    await expect.poll(() => getDoc(page)).toBe(K3S)
    const history = await readHistory(page)
    expect(history).toHaveLength(1)
    expect(history[0].content).toBe(K3S)
  })

  test('填入疑似密钥后保存：确认框默认聚焦「取消」，说明会写进片段库', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    await saveViaToolbar(page)

    await setDoc(page, SECRET)
    await saveButton(page).click()

    const dialog = page.getByRole('dialog', { name: '保存前确认' })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('保存会把这些值上传到你的服务器')
    await expect(dialog).toContainText('原占位符的位置被填进了值')
    await expect(dialog).toContainText('疑似密钥')
    // 危险动作不抢焦点
    await expect(dialog.getByRole('button', { name: '取消' })).toBeFocused()

    // 取消：片段库里仍然是模板
    await dialog.getByRole('button', { name: '取消' }).click()
    await expect(dialog).toBeHidden()
    expect((await readHistory(page))[0].content).toBe(K3S)
  })

  test('「保存为模板（还原占位符）」：写回模板，正文同步还原', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    await saveViaToolbar(page)

    await setDoc(page, SECRET)
    await saveButton(page).click()
    await page
      .getByRole('dialog', { name: '保存前确认' })
      .getByRole('button', { name: '保存为模板（还原占位符）' })
      .click()

    await expect(page.getByRole('status')).toHaveText(`已保存对「${K3S_TITLE}」的修改`)
    const history = await readHistory(page)
    expect(history[0].content).toBe(K3S)
    expect(JSON.stringify(history)).not.toContain('sk-abcdefghijklmnopqrstuvwxyz')
    expect(await getDoc(page)).toBe(K3S)
  })

  test('「仍然保存」：真实 token 写进片段库', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    await saveViaToolbar(page)

    await setDoc(page, SECRET)
    await saveButton(page).click()
    await page
      .getByRole('dialog', { name: '保存前确认' })
      .getByRole('button', { name: '仍然保存' })
      .click()

    await expect(page.getByRole('status')).toHaveText(`已保存对「${K3S_TITLE}」的修改`)
    expect((await readHistory(page))[0].content).toBe(SECRET)
  })

  test('新片段里的疑似密钥：没有可对照的已保存版本，只有「仍然保存」与「取消」', async ({
    page,
  }) => {
    await page.goto('/')
    await setDoc(page, 'export OPENAI_API_KEY=sk-abcdefghijklmnopqrstuvwxyz012345')
    await saveButton(page).click()

    const dialog = page.getByRole('dialog', { name: '保存前确认' })
    await expect(dialog.getByRole('button', { name: '保存为模板（还原占位符）' })).toHaveCount(0)
    await dialog.getByRole('button', { name: '仍然保存' }).click()
    // 过了确认才到命名框
    await expect(page.locator('.save-name-popover')).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('status')).toHaveText('已保存')
  })
})

test.describe('首次保存的命名流程', () => {
  test('预填建议标题：回车按输入框保存；取消不保存', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    await saveButton(page).click()

    // 轻量命名框：不是阻塞式弹窗，没有遮罩
    const popover = page.locator('.save-name-popover')
    await expect(popover).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const input = popover.getByRole('textbox', { name: '片段标题' })
    await expect(input).toHaveValue(K3S_TITLE)
    await expect(input).toBeFocused()
    // 位置贴着保存按钮：桌面在它下方，窄屏在动作条上方
    const saveBox = await saveButton(page).boundingBox()
    const popoverBox = await popover.boundingBox()
    expect(popoverBox).not.toBeNull()
    if (isNarrow(page)) expect(popoverBox!.y).toBeLessThan(saveBox!.y)
    else expect(popoverBox!.y).toBeGreaterThan(saveBox!.y)

    // 取消：不保存，继续编辑
    await popover.getByRole('button', { name: '取消' }).click()
    await expect(popover).toHaveCount(0)
    expect(await readHistory(page)).toHaveLength(0)

    // 再存一次：改成自定义标题后回车
    await saveButton(page).click()
    await input.fill('重装 k3s')
    await page.keyboard.press('Enter')

    await expect(page.getByRole('status')).toHaveText('已保存')
    const history = await readHistory(page)
    expect(history).toHaveLength(1)
    expect(history[0].title).toBe('重装 k3s')
    expect(history[0].titleAuto).toBe(false)
  })

  test('Esc 取消命名：不生成片段，内容留在编辑器里', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    await saveButton(page).click()
    await page.keyboard.press('Escape')

    await expect(page.locator('.save-name-popover')).toHaveCount(0)
    await expect.poll(async () => (await readHistory(page)).length).toBe(0)
    expect(await getDoc(page)).toBe(K3S)
    await expect(saveButton(page)).toBeEnabled()

    // 回车仍然按建议标题直接保存
    await saveButton(page).click()
    await page
      .locator('.save-name-popover')
      .getByRole('textbox', { name: '片段标题' })
      .press('Enter')
    await expect(page.getByRole('status')).toHaveText('已保存')
    const history = await readHistory(page)
    expect(history[0].title).toBe(K3S_TITLE)
    expect(history[0].titleAuto).toBe(true)
  })

  test('片段库列表里自动标题用次要色，悬停提示「点击补一个标题」；详情里可补标题', async ({
    page,
  }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    await saveViaToolbar(page)
    await openLibrary(page)

    const rowTitle = row(page, K3S_ROW).locator('.row-title')
    await expect(rowTitle).toHaveClass(/auto/)
    await expect(rowTitle).toHaveAttribute('title', '点击补一个标题')

    const detail = await openDetail(page, K3S_ROW)
    await detail.getByRole('button', { name: `点击补一个标题：${K3S_TITLE}` }).click()
    const input = detail.getByRole('textbox', { name: '片段标题' })
    await input.fill('重装 k3s')
    await input.press('Enter')
    if (isNarrow(page)) await backToList(page)

    await expect(row(page, /^重装 k3s/)).toBeVisible()
    await expect(row(page, /^重装 k3s/).locator('.row-title')).not.toHaveClass(/auto/)
    expect((await readHistory(page))[0].titleAuto).toBe(false)
  })

  test('已命名的片段仍可改名：点详情标题，或行菜单「重命名」', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    await saveViaToolbar(page)
    await openLibrary(page)

    const detail = await openDetail(page, K3S_ROW)
    await detail.getByRole('button', { name: `点击补一个标题：${K3S_TITLE}` }).click()
    let input = detail.getByRole('textbox', { name: '片段标题' })
    await input.fill('重装 k3s')
    await input.press('Enter')
    await expect.poll(async () => (await readHistory(page))[0].title).toBe('重装 k3s')

    // 已命名的标题：点击仍可改
    await detail.getByRole('button', { name: '点击修改标题：重装 k3s' }).click()
    input = detail.getByRole('textbox', { name: '片段标题' })
    await expect(input).toBeFocused()
    await input.fill('安装 k3s')
    await input.press('Enter')
    await expect.poll(async () => (await readHistory(page))[0].title).toBe('安装 k3s')
    if (isNarrow(page)) await backToList(page)

    // 行菜单「重命名」：打开详情并直接进入标题编辑
    const menu = await openRowMenu(page, /^安装 k3s/)
    await menu.getByRole('menuitem', { name: '重命名' }).click()
    input = page.getByRole('article').getByRole('textbox', { name: '片段标题' })
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('安装 k3s')
    await input.fill('k3s 集群安装')
    await input.press('Enter')
    await expect.poll(async () => (await readHistory(page))[0].title).toBe('k3s 集群安装')
    expect((await readHistory(page))[0].titleAuto).toBe(false)
    if (isNarrow(page)) await backToList(page)
    await expect(row(page, /^k3s 集群安装/)).toBeVisible()
  })
})
