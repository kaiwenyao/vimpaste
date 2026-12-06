import { expect, test, type Page } from '@playwright/test'
import {
  HISTORY_KEY,
  K3S,
  K3S_ROW,
  K3S_TITLE,
  SAVE_BTN,
  backToList,
  clearEditor,
  closePanel,
  contextBar,
  copyButton,
  getDoc,
  isNarrow,
  languageSelect,
  nav,
  openDetail,
  openEditorView,
  openLibrary,
  openPropsPanel,
  pageOverflow,
  readHistory,
  row,
  rowMenu,
  saveButton,
  saveViaToolbar,
  savedButton,
  setDoc,
  startNew,
  statusBar,
} from './helpers'

const ITEM = K3S_ROW

/** 详情 / 预览里的逐字正文（行号不进正文） */
async function detailText(page: Page): Promise<string> {
  return page
    .getByRole('article')
    .locator('.detail-text')
    .evaluateAll((els) => els.map((el) => el.textContent ?? '').join('\n'))
}

test.describe('手动保存与片段库', () => {
  test('默认不自动保存：编辑后存储为空，点保存才入库，刷新后可从库中恢复', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    // 语言识别有防抖：等到识别结果出来再保存（窄屏入口在属性面板里，看完关掉）
    await expect(await languageSelect(page)).toHaveValue('shell', { timeout: 5000 })
    await closePanel(page)

    // 没有任何自动保存：编辑内容不落盘
    await page.waitForTimeout(1500)
    expect(await page.evaluate((k) => localStorage.getItem(k), HISTORY_KEY)).toBeNull()
    // 状态只在上下文栏显示一处：状态栏不再重复「本机草稿」
    await expect(contextBar(page)).toContainText('未保存')
    await expect(statusBar(page)).not.toContainText('本机草稿')

    // 手动保存入库，状态转为已保存
    await saveViaToolbar(page)
    await expect(contextBar(page)).toContainText('已保存')
    await expect(statusBar(page)).not.toContainText('已保存')
    expect(await page.evaluate((k) => localStorage.getItem(k), HISTORY_KEY)).toContain('YOUR_TOKEN')

    // 刷新：编辑器从空白开始，片段保留在库中
    await page.reload()
    expect(await getDoc(page)).toBe('')
    const library = await openLibrary(page)
    await expect(library.locator('.row-list .row')).toHaveCount(1)

    // 从片段库恢复到编辑器（桌面：右侧预览；窄屏：详情页）
    const detail = await openDetail(page, ITEM)
    await detail.getByRole('button', { name: '在编辑器中打开' }).click()
    await expect(page.locator('.editor-view')).toBeVisible()
    expect(await getDoc(page)).toBe(K3S)
  })

  test('复制不再写入片段库', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.goto('/')
    await setDoc(page, K3S)
    await copyButton(page).click()
    await expect(page.getByRole('status')).toHaveText('已复制全部内容')
    expect(await page.evaluate((k) => localStorage.getItem(k), HISTORY_KEY)).toBeNull()
  })

  test('Ctrl/Cmd+S 手动保存（类型已选定时不再弹类型选择）', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    await expect(saveButton(page)).toBeEnabled()
    await page.keyboard.press('ControlOrMeta+s')
    // 命名框不是阻塞式弹窗：回车即保存
    await expect(page.locator('.save-name-popover')).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('status')).toHaveText('已保存到本机')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(await page.evaluate((k) => localStorage.getItem(k), HISTORY_KEY)).toContain('YOUR_TOKEN')
  })

  test('详情展示完整信息：类型 / 语言 / 统计 / 全文，行号不进正文也不进选区', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    await expect(await languageSelect(page)).toHaveValue('shell', { timeout: 5000 })
    await closePanel(page)
    await saveViaToolbar(page)

    await openLibrary(page)
    const detail = await openDetail(page, ITEM)
    await expect(detail.locator('.detail-title')).toContainText(K3S_TITLE)
    await expect(detail.locator('.tag.kind-command')).toHaveText('命令')
    await expect(detail.locator('.detail-meta')).toContainText(`${K3S.length} 字符 · 5 行`)

    // 属性与同步详情默认折叠，打开后按字段读
    await expect(detail.locator('details.detail-props')).not.toHaveAttribute('open')
    await detail.locator('.detail-props summary').click()
    const props = detail.locator('.detail-props')
    await expect(props).toContainText('Shell / Bash')
    await expect(props).toContainText(String(K3S.length))
    await expect(props).toContainText('属性与同步详情')

    // 全文逐字保留；每个逻辑行一个 .detail-line，行号 1..5 且 aria-hidden
    expect(await detailText(page)).toBe(K3S)
    const lines = detail.locator('.detail-line')
    await expect(lines).toHaveCount(5)
    await expect(lines.first().locator('.detail-ln')).toHaveText('1')
    await expect(lines.last().locator('.detail-ln')).toHaveText('5')
    await expect(detail.locator('.detail-ln').first()).toHaveAttribute('aria-hidden', 'true')

    // 手动全选只拿到正文：行号 user-select:none，不进选区
    const selected = await detail.locator('.detail-body').evaluate((el) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
      return selection?.toString()
    })
    expect(selected).toBe(K3S)

    // 回到编辑器（导航链接（桌面）或先返回列表（窄屏））：预览只是查看，编辑器内容原样保留
    if (isNarrow(page)) await page.getByRole('button', { name: '返回片段列表' }).click()
    await openEditorView(page)
    expect(await getDoc(page)).toBe(K3S)
  })

  test('详情 / 预览里的长行：命令在预览框内横向滚动，Prompt 按词折行，页面都不横向溢出', async ({
    page,
  }) => {
    const LONG = `https://example.com/${'a'.repeat(400)}`
    await page.goto('/')
    await setDoc(page, LONG)
    await saveViaToolbar(page)
    await openLibrary(page)
    const detail = await openDetail(page, /^https:\/\/example/)
    expect(await detailText(page)).toBe(LONG)

    // 命令：逐字保留（不插入换行），横滚只在预览框里
    const body = detail.locator('.detail-body')
    const metrics = await body.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      whiteSpace: getComputedStyle(el).whiteSpace,
    }))
    expect(metrics.whiteSpace).toBe('pre')
    expect(metrics.scrollWidth).toBeGreaterThan(metrics.clientWidth)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(1)
    // 预览框没有被长内容撑宽
    const widths = await detail.evaluate((el) => ({
      article: el.getBoundingClientRect().width,
      wrap: (el.querySelector('.detail-body-wrap') as HTMLElement).getBoundingClientRect().width,
    }))
    expect(widths.wrap).toBeLessThanOrEqual(widths.article)

    // Prompt：长行折行，预览框不横滚
    await openEditorView(page)
    await startNew(page, 'Prompt')
    await setDoc(page, `请总结下面这段话：${LONG}`)
    await saveViaToolbar(page)
    await openLibrary(page)
    const promptDetail = await openDetail(page, /^请总结下面这段话/)
    expect(await detailText(page)).toBe(`请总结下面这段话：${LONG}`)
    const promptMetrics = await promptDetail.locator('.detail-body').evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      whiteSpace: getComputedStyle(el).whiteSpace,
    }))
    expect(promptMetrics.whiteSpace).toBe('pre-wrap')
    expect(promptMetrics.scrollWidth).toBeLessThanOrEqual(promptMetrics.clientWidth + 1)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(1)
  })

  test('详情 / 预览可直接复制条目内容', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.goto('/')
    await setDoc(page, K3S)
    await saveViaToolbar(page)
    await openLibrary(page)
    const detail = await openDetail(page, ITEM)
    await detail.getByRole('button', { name: '复制' }).click()
    await expect(page.getByRole('status')).toContainText('已复制「')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(K3S)
  })

  test('有未保存修改时打开条目先确认：保存并继续 / 放弃修改 / 继续编辑', async ({ page }) => {
    await page.goto('/')
    // 入库两条：curl 与 docker（docker 为当前活动条目）
    await setDoc(page, K3S)
    await saveViaToolbar(page)
    await clearEditor(page)
    await setDoc(page, 'docker run -d -p 80:80 nginx')
    await saveViaToolbar(page)

    // 修改当前 docker 条目（产生未保存修改），到片段库打开 curl 条目
    const DOCKER_CHANGED = 'docker run -d -p 80:80 nginx --restart=always'
    await setDoc(page, DOCKER_CHANGED)
    await openLibrary(page)
    const detail = await openDetail(page, ITEM)
    await detail.getByRole('button', { name: '在编辑器中打开' }).click()

    // 确认对话框：保存并继续 → docker 的修改先入库，再载入 curl 条目
    const dialog = page.getByRole('dialog', { name: '有未保存的修改' })
    await expect(dialog).toBeVisible()
    // 初始焦点在「继续编辑」：回车不会丢东西
    await expect(dialog.getByRole('button', { name: '继续编辑' })).toBeFocused()
    await dialog.getByRole('button', { name: '保存并继续' }).click()
    expect(await getDoc(page)).toBe(K3S)
    expect(await page.evaluate((k) => localStorage.getItem(k), HISTORY_KEY)).toContain(
      '--restart=always',
    )

    // 再次制造未保存修改：「继续编辑」原地不动
    const DISCARDED = K3S.replace('YOUR_TOKEN', 'DISCARDED')
    await setDoc(page, DISCARDED)
    await openLibrary(page)
    await row(page, ITEM).click()
    await page.getByRole('article').getByRole('button', { name: '在编辑器中打开' }).click()
    await dialog.getByRole('button', { name: '继续编辑' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.locator('.editor-view')).toBeVisible()
    expect(await getDoc(page)).toBe(DISCARDED)

    // 这次选「放弃修改」：丢弃未保存的改动，载入 docker 条目已保存的版本
    await openLibrary(page)
    const dockerDetail = await openDetail(page, /^docker run/)
    await dockerDetail.getByRole('button', { name: '在编辑器中打开' }).click()
    await dialog.getByRole('button', { name: '放弃修改' }).click()
    expect(await getDoc(page)).toBe(DOCKER_CHANGED)
    expect(await page.evaluate((k) => localStorage.getItem(k), HISTORY_KEY)).not.toContain(
      'DISCARDED',
    )
  })

  test('片段库支持搜索；删除单条可撤销；清空片段库走确认框', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    await saveViaToolbar(page)

    await openLibrary(page)
    const search = page.getByRole('textbox', { name: '搜索片段' })
    await search.fill('k3s.io')
    await expect(row(page, ITEM)).toBeVisible()
    await search.fill('不存在的命令')
    await expect(page.getByText('没有匹配「不存在的命令」的片段')).toBeVisible()
    if (!isNarrow(page)) {
      // 搜索没有结果时，右侧预览区不再写「选择一条片段预览」——没有可选的
      await expect(page.locator('.library-preview')).toContainText('没有可预览的片段')
      await expect(page.locator('.library-preview')).not.toContainText('选择一条片段预览')
    }
    await search.fill('')
    if (!isNarrow(page)) {
      await expect(page.locator('.library-preview')).toContainText('curl -sfL')
    }

    // 删除单条：行菜单 → 删除 → 确认框。打开对话框时列表原封不动
    await rowMenu(page, ITEM).click()
    await page.getByRole('menuitem', { name: '删除', exact: true }).click()
    const confirmDelete = page.getByRole('dialog', { name: /^删除「curl · get\.k3s\.io/ })
    await expect(confirmDelete).toBeVisible()
    await expect(confirmDelete).toContainText('这条命令会移入回收站，30 天内仍可恢复。')
    // 危险确认默认聚焦取消
    await expect(confirmDelete.getByRole('button', { name: '取消' })).toBeFocused()
    // 遮罩铺满整个视口（对话框挂在 body 上，不被列表布局压窄）
    const backdropBox = await page.locator('.dialog-backdrop').boundingBox()
    const viewport = page.viewportSize()
    expect(Math.round(backdropBox?.width ?? 0)).toBe(viewport?.width)
    expect(Math.round(backdropBox?.height ?? 0)).toBe(viewport?.height)
    await expect(row(page, ITEM)).toBeVisible()

    // 取消不删
    await confirmDelete.getByRole('button', { name: '取消' }).click()
    await expect(confirmDelete).toBeHidden()
    await expect(row(page, ITEM)).toBeVisible()
    // 确认后才进回收站
    await rowMenu(page, ITEM).click()
    await page.getByRole('menuitem', { name: '删除', exact: true }).click()
    await confirmDelete.getByRole('button', { name: /^确认删除「curl · get\.k3s\.io/ }).click()
    await expect(page.getByText('片段库是空的')).toBeVisible()
    let history = await readHistory(page)
    expect(history).toHaveLength(1)
    expect(history[0].deletedAt).not.toBeNull()

    // 撤销：条目回到片段库
    await expect(page.getByRole('status')).toContainText('移入回收站')
    await page.getByRole('button', { name: '撤销' }).click()
    await expect(page.getByRole('status')).toHaveText('已恢复到片段库')
    await expect(row(page, ITEM)).toBeVisible()
    history = await readHistory(page)
    expect(history[0].deletedAt).toBeNull()

    // 清空片段库：片段库的「⋯」菜单 → 确认框 → 全部移入回收站
    await page.getByRole('button', { name: '片段库操作' }).click()
    await page.getByRole('menuitem', { name: '清空片段库' }).click()
    const confirmClear = page.getByRole('dialog', { name: '清空片段库？' })
    await expect(confirmClear).toContainText('会把 1 条片段全部移入回收站，30 天内仍可恢复。')
    await confirmClear.getByRole('button', { name: '全部移入回收站' }).click()
    await expect(page.getByText('片段库是空的')).toBeVisible()
    history = await readHistory(page)
    expect(history.every((s) => s.deletedAt !== null)).toBe(true)
  })

  test('搜索后进出详情再回来：关键词与筛选结果都还在', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    await saveViaToolbar(page)
    await clearEditor(page)
    await setDoc(page, 'docker run -d -p 80:80 nginx')
    await saveViaToolbar(page)

    await openLibrary(page)
    const search = page.getByRole('textbox', { name: '搜索片段' })
    await search.fill('k3s')
    await openDetail(page, ITEM)
    // 回到列表：窄屏从详情页返回；桌面没有详情页，切去编辑器再回片段库
    await backToList(page)
    if (!isNarrow(page)) {
      await openEditorView(page)
      await openLibrary(page)
    }
    await expect(search).toHaveValue('k3s')
    await expect(row(page, ITEM)).toBeVisible()
    await expect(row(page, /^docker run/)).toHaveCount(0)
  })

  test('hash 路由：#/saved 与 #/saved/:id 直达，刷新后保持', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    await saveViaToolbar(page)

    const id = (await readHistory(page))[0].id
    expect(id).toBeTruthy()

    // hash 导航直达片段库与详情（等同书签 / 分享链接的行为）
    await page.evaluate(() => {
      window.location.hash = '/saved'
    })
    await expect(page.locator('.library')).toBeVisible()
    await page.evaluate((entryId) => {
      window.location.hash = `/saved/${entryId}`
    }, id)
    await expect(page.getByRole('article')).toBeVisible()
    expect(await detailText(page)).toBe(K3S)

    // 刷新后 hash 路由保持，详情仍然可见
    await page.reload()
    await expect(page.getByRole('article')).toBeVisible()
    expect(await detailText(page)).toBe(K3S)
  })
})

test.describe('片段标题与备注；编辑身份在上下文栏显示一次', () => {
  test('新片段：上下文栏写明「新建命令 · 未保存」；属性面板里的标题备注随保存入库', async ({
    page,
  }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    await expect(contextBar(page)).toContainText('新建命令')
    await expect(contextBar(page)).toContainText('未保存')
    // 空白处只有正文：属性按需打开
    await expect(page.getByRole('textbox', { name: '片段标题' })).toHaveCount(0)

    const props = await openPropsPanel(page)
    await props.getByRole('textbox', { name: '片段标题' }).fill('重装 k3s')
    await props.getByRole('textbox', { name: '片段备注' }).fill('master 节点的安装脚本')
    await closePanel(page)
    await saveViaToolbar(page)

    // 入库内容带自定义标题与备注
    const history = await readHistory(page)
    expect(history[0].title).toBe('重装 k3s')
    expect(history[0].note).toBe('master 节点的安装脚本')

    // 保存后：上下文栏换成这一条的类型、标题与「已保存」
    await expect(contextBar(page)).toContainText('命令')
    await expect(contextBar(page)).toContainText('重装 k3s')
    await expect(contextBar(page)).toContainText('已保存')

    // 片段库列表显示备注；预览里也有
    await openLibrary(page)
    await expect(row(page, /^重装 k3s/)).toContainText('master 节点的安装脚本')
    const detail = await openDetail(page, /^重装 k3s/)
    await expect(detail.locator('.detail-title')).toHaveText('重装 k3s')
    await expect(detail.locator('.detail-note')).toHaveText('master 节点的安装脚本')
  })

  test('载入已有片段：改标题失焦即入库，改内容保存后标题保留', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    await saveViaToolbar(page)
    await clearEditor(page)
    // 清空后是「新建」身份
    await expect(contextBar(page)).toContainText('新建命令')

    // 从片段库载入：上下文栏是这一条
    await openLibrary(page)
    await openDetail(page, ITEM).then((d) =>
      d.getByRole('button', { name: '在编辑器中打开' }).click(),
    )
    await expect(contextBar(page)).not.toContainText('新建命令')
    await expect(contextBar(page)).toContainText('已保存')

    // 标题失焦即入库
    const props = await openPropsPanel(page)
    const titleInput = props.getByRole('textbox', { name: '片段标题' })
    await titleInput.fill('重装 k3s 脚本')
    await titleInput.blur()
    await expect.poll(async () => (await readHistory(page))[0].title).toBe('重装 k3s 脚本')
    await closePanel(page)

    // 修改内容再保存：自定义标题不被自动标题覆盖
    await setDoc(page, K3S.replace('YOUR_TOKEN', 'MY_TOKEN'))
    await saveViaToolbar(page)
    const history = await readHistory(page)
    expect(history[0].title).toBe('重装 k3s 脚本')
    expect(history[0].content).toBe(K3S.replace('YOUR_TOKEN', 'MY_TOKEN'))
  })

  test('编辑已有片段时真实粘贴只修改内容，保存写回本条', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.goto('/')
    await setDoc(page, K3S)
    await saveViaToolbar(page)

    // 从片段库打开这条
    await openLibrary(page)
    await openDetail(page, ITEM).then((d) =>
      d.getByRole('button', { name: '在编辑器中打开' }).click(),
    )
    await expect(savedButton(page)).toBeDisabled()

    // 真实剪贴板粘贴：]v 选中 YOUR_TOKEN，c 进入插入后粘贴替换值
    await page.locator('.cm-content').click()
    await page.keyboard.press('Escape')
    await page.keyboard.press(']')
    await page.keyboard.press('v')
    await page.keyboard.press('c')
    await page.evaluate(() => navigator.clipboard.writeText('MY_TOKEN'))
    await page.keyboard.press('ControlOrMeta+v')
    await page.keyboard.press('Escape')

    // 粘贴后身份不变：保存按钮是「保存修改到「这一条」」
    await expect(
      page.getByRole('button', { name: /^保存修改到「curl · get\.k3s\.io/ }),
    ).toBeEnabled()
    expect(await getDoc(page)).toBe(K3S.replace('YOUR_TOKEN', 'MY_TOKEN'))

    await saveViaToolbar(page)
    const history = await readHistory(page)
    expect(history).toHaveLength(1)
    expect(history[0].content).toBe(K3S.replace('YOUR_TOKEN', 'MY_TOKEN'))
  })

  test('保存按钮随去向改文案：新片段「保存到片段库」→ 编辑中「保存修改」→ 已保存时仍是「保存」并禁用', async ({
    page,
  }) => {
    await page.goto('/')
    await setDoc(page, K3S)

    // 新片段：按钮明说存到哪，快捷键写在提示里
    const newButton = page.getByRole('button', { name: SAVE_BTN })
    await expect(newButton).toBeEnabled()
    await expect(newButton).toHaveAttribute('aria-label', '保存到片段库')
    await expect(newButton).toHaveAttribute('title', /Ctrl\/Cmd\+S/)

    await saveViaToolbar(page)
    // 已保存：按钮禁用，可见文字仍是「保存」，状态由上下文栏说
    await expect(savedButton(page)).toBeDisabled()
    await expect(savedButton(page)).toHaveText('保存')
    await expect(contextBar(page)).toContainText('已保存')

    // 再改动内容：按钮变「保存修改」，名称带上条目标题
    await setDoc(page, K3S.replace('YOUR_TOKEN', 'MY_TOKEN'))
    const editButton = page.getByRole('button', { name: /^保存修改到「curl · get\.k3s\.io/ })
    await expect(editButton).toBeEnabled()
    await expect(editButton).toContainText('保存修改')
    await expect(contextBar(page)).toContainText('有未保存的修改')

    // 从片段库重新载入这条：仍然是「保存修改」的去向，而不是「保存到片段库」
    await saveViaToolbar(page)
    await openLibrary(page)
    await openDetail(page, ITEM).then((d) =>
      d.getByRole('button', { name: '在编辑器中打开' }).click(),
    )
    await expect(savedButton(page)).toBeDisabled()
  })

  test('未保存标记进标签页标题，保存后恢复干净标题', async ({ page }) => {
    await page.goto('/')
    await expect(page).toHaveTitle(/^VimPaste/)

    await setDoc(page, K3S)
    await expect(page).toHaveTitle(/^● VimPaste/)

    await saveViaToolbar(page)
    await expect(page).toHaveTitle(/^VimPaste — /)
  })

  test('提示条在编辑器与片段库里位置一致（底部居中），切页时清掉只属于上一页的提示', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    await saveViaToolbar(page)
    // 保存后的提示只属于编辑器这一页
    await expect(page.getByRole('status')).toHaveText(/^已保存到本机/)

    await openLibrary(page)
    // 切到片段库：「已保存到本机」不该跟着过来
    await expect(page.getByRole('status')).toHaveCount(0)

    // 在片段库里再产生一条提示：位置与编辑器一致（底部居中）
    await rowMenu(page, ITEM).click()
    await page.getByRole('menuitem', { name: '复制内容', exact: true }).click()
    const notice = page.locator('.notice')
    await expect(notice).toBeVisible()
    const box = await notice.boundingBox()
    const viewport = page.viewportSize()
    expect(box).not.toBeNull()
    if (box && viewport) {
      const center = box.x + box.width / 2
      expect(Math.abs(center - viewport.width / 2)).toBeLessThanOrEqual(2)
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height)
    }
  })

  test('属性面板按需出现：打开后正文仍可见，页面不横向溢出；关闭回到入口', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    const before = await page.locator('.cm-content').boundingBox()
    const props = await openPropsPanel(page)
    await expect(props.getByRole('textbox', { name: '片段标题' })).toBeVisible()
    if (!isNarrow(page)) {
      const after = await page.locator('.cm-content').boundingBox()
      expect(after?.width).toBeLessThan(before?.width ?? 0)
      // 正文宽度收窄了 320px 的面板，但仍在视口里
      expect(after?.width).toBeGreaterThan(300)
    }
    expect(await pageOverflow(page)).toBeLessThanOrEqual(1)
    await closePanel(page)
    await expect(page.locator('.side-panel, .dialog')).toHaveCount(0)
    if (!isNarrow(page)) {
      const restored = await page.locator('.cm-content').boundingBox()
      expect(Math.round(restored?.width ?? 0)).toBe(Math.round(before?.width ?? 0))
    }
  })
})

test.describe('同一入口只留一处；空态不做无意义的展示', () => {
  test('片段库页头不再有「新建」：新建统一走全局导航', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    await saveViaToolbar(page)
    await openLibrary(page)

    // 页头只留「回收站」与「⋯」；新建只在全局导航上
    await expect(page.locator('.library-head').getByRole('button', { name: '新建' })).toHaveCount(0)
    if (isNarrow(page)) {
      // 窄屏的全局新建入口收在 ☰「更多」菜单里
      await nav(page).getByRole('button', { name: '更多', exact: true }).click()
      const menu = page.getByRole('menu', { name: '更多' })
      await expect(menu.getByRole('menuitem', { name: '新建命令' })).toBeVisible()
      await expect(menu.getByRole('menuitem', { name: '新建 Prompt' })).toBeVisible()
      await page.keyboard.press('Escape')
    } else {
      await expect(nav(page).getByRole('button', { name: '新建', exact: true })).toBeVisible()
    }
  })

  test('桌面「新建 ▾」菜单里，分隔线之后是「清空编辑器」，仍走确认框', async ({ page }) => {
    test.skip(isNarrow(page), '窄屏的「清空编辑器」在编辑器上下文行的「⋯」里')
    await page.goto('/')
    await setDoc(page, K3S)

    // 上下文栏不再有独立的「清空」按钮
    await expect(contextBar(page).getByRole('button', { name: '清空编辑器' })).toHaveCount(0)

    await nav(page).getByRole('button', { name: '新建', exact: true }).click()
    const menu = page.getByRole('menu', { name: '新建' })
    await expect(menu.getByRole('menuitem', { name: '新建命令' })).toBeVisible()
    await expect(menu.getByRole('menuitem', { name: '新建 Prompt' })).toBeVisible()
    await expect(menu.getByRole('separator')).toHaveCount(1)
    await menu.getByRole('menuitem', { name: '清空编辑器' }).click()

    const dialog = page.getByRole('dialog', { name: '清空编辑器？' })
    await expect(dialog).toBeVisible()
    expect(await getDoc(page)).toBe(K3S)
    await dialog.getByRole('button', { name: '确认清空全部内容' }).click()
    await expect(dialog).toBeHidden()
    expect(await getDoc(page)).toBe('')
  })

  test('空态：编辑条隐藏，主按钮是中性描边禁用态，卡片贴着正文并写明 Ctrl/Cmd+V', async ({
    page,
  }) => {
    await page.goto('/')

    // 正文为空：语言 / 自动识别 / 折行都没有意义（属性入口仍保留）
    await expect(page.locator('.editor-strip').getByRole('combobox', { name: '语言' })).toHaveCount(0)
    await expect(page.locator('.editor-strip').getByRole('checkbox', { name: '折行' })).toHaveCount(0)
    // 主按钮退成中性描边，不再是半透明的青色块
    const copy = copyButton(page)
    await expect(copy).toBeDisabled()
    await expect(copy).toHaveClass(/outline/)
    await expect(copy).not.toHaveClass(/primary/)
    // 卡片上移：贴着正文第一行
    const card = page.locator('.editor-empty-card')
    const editor = page.locator('.cm-content')
    const cardBox = await card.boundingBox()
    const editorBox = await editor.boundingBox()
    expect(cardBox?.y ?? Infinity).toBeLessThan((editorBox?.y ?? 0) + 120)
    await expect(page.getByText(/也可以直接按/)).toContainText('Ctrl/Cmd+V')

    // 第一次输入之后编辑条出现
    await setDoc(page, K3S)
    if (!isNarrow(page)) {
      await expect(page.locator('.editor-strip').getByRole('combobox', { name: '语言' })).toBeVisible()
    }
    await expect(copy).toBeEnabled()
    await expect(copy).toHaveClass(/primary/)
  })
})
