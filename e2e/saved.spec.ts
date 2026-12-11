import { expect, test, type Page } from './fixtures'
import {
  K3S,
  K3S_REPLACED,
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
  openRowMenu,
  saveButton,
  saveViaToolbar,
  savedButton,
  setDoc,
  startNew,
  statusBar,
} from './helpers'

const ITEM = K3S_ROW
const DOCKER = 'docker run -d -p 80:80 nginx'

/** 详情 / 预览里的逐字正文（只读 CodeMirror 的每一行；行号在 gutter 里，不进正文） */
async function detailText(page: Page): Promise<string> {
  const lines = page.getByRole('article').locator('.cm-content .cm-line')
  await expect(lines.first()).toBeVisible()
  return lines.evaluateAll((els) => els.map((el) => el.textContent ?? '').join('\n'))
}

/** 预览里可见的行号（CodeMirror 用一个隐藏的占位元素量宽度，过滤掉它） */
async function gutterNumbers(page: Page): Promise<string[]> {
  return page
    .getByRole('article')
    .locator('.cm-gutterElement')
    .evaluateAll((els) =>
      els
        .filter((el) => (el as HTMLElement).style.visibility !== 'hidden')
        .map((el) => el.textContent ?? ''),
    )
}

/** 正文里被语法高亮染色的 span 用了几种不同于正文基色的颜色 */
async function highlightColorCount(page: Page): Promise<number> {
  return page
    .getByRole('article')
    .locator('.cm-content')
    .evaluate((el) => {
      const base = getComputedStyle(el).color
      const colors = new Set<string>()
      for (const span of el.querySelectorAll('span')) {
        if (span.classList.contains('cm-vp-placeholder')) continue
        const color = getComputedStyle(span).color
        if (color !== base) colors.add(color)
      }
      return colors.size
    })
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
    expect(await readHistory(page)).toHaveLength(0)
    // 状态只在上下文栏显示一处：状态栏不再重复「本机草稿」
    await expect(contextBar(page)).toContainText('未保存')
    await expect(statusBar(page)).not.toContainText('本机草稿')

    // 手动保存入库，状态转为已保存
    await saveViaToolbar(page)
    await expect(contextBar(page)).toContainText('已保存')
    await expect(statusBar(page)).not.toContainText('已保存')
    expect(JSON.stringify(await readHistory(page))).toContain('YOUR_TOKEN')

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
    expect(await readHistory(page)).toHaveLength(0)
  })

  test('Ctrl/Cmd+S 手动保存（类型已选定时不再弹类型选择）', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    await expect(saveButton(page)).toBeEnabled()
    await page.keyboard.press('ControlOrMeta+s')
    // 命名框不是阻塞式弹窗：回车即保存
    await expect(page.locator('.save-name-popover')).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('status')).toHaveText('已保存')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(JSON.stringify(await readHistory(page))).toContain('YOUR_TOKEN')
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
    await expect(props).toContainText('属性')

    // 全文逐字保留；每个逻辑行一个 .cm-line，行号 1..5 在 gutter 里且 aria-hidden
    expect(await detailText(page)).toBe(K3S)
    await expect(detail.locator('.cm-content .cm-line')).toHaveCount(5)
    expect(await gutterNumbers(page)).toEqual(['1', '2', '3', '4', '5'])
    await expect(detail.locator('.cm-gutters')).toHaveAttribute('aria-hidden', 'true')
    // 预览是只读的：正文可选中复制，但不可编辑
    await expect(detail.locator('.cm-content')).toHaveAttribute('aria-readonly', 'true')

    // 手动全选只拿到正文：行号 user-select:none，不进选区
    const selected = await detail.locator('.cm-scroller').evaluate((el) => {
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

  test('预览与编辑器一致：有语法高亮、占位符标记与「N 个待替换」', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    await expect(await languageSelect(page)).toHaveValue('shell', { timeout: 5000 })
    await closePanel(page)
    await saveViaToolbar(page)

    await openLibrary(page)
    const detail = await openDetail(page, ITEM)

    // 语言包按需加载：等高亮真的落到正文上
    await expect.poll(() => highlightColorCount(page), { timeout: 5000 }).toBeGreaterThan(0)
    // 占位符装饰与编辑器同一套：YOUR_TOKEN 带 .cm-vp-placeholder
    await expect(detail.locator('.cm-vp-placeholder')).toHaveCount(1)
    await expect(detail.locator('.cm-vp-placeholder')).toHaveText('YOUR_TOKEN')
    // 头部说明还剩几处待替换
    await expect(detail.locator('.detail-tags .tag.pending')).toHaveText('1 个待替换')
    // 有占位符：主按钮「填充并复制」，次按钮「复制原文」
    await expect(detail.getByRole('button', { name: '填充并复制' })).toBeVisible()
    await expect(detail.getByRole('button', { name: '复制原文' })).toBeVisible()
    await expect(detail.getByRole('button', { name: '复制', exact: true })).toHaveCount(0)
  })

  test('从预览「填充并复制」：得到替换后的文本，片段原文与已保存状态不变', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.goto('/')
    await setDoc(page, K3S)
    await saveViaToolbar(page)

    await openLibrary(page)
    const detail = await openDetail(page, ITEM)
    await detail.getByRole('button', { name: '填充并复制' }).click()

    // 通用变量面板在片段库里直接打开
    const dialog = page.getByRole('dialog', { name: '填充变量' })
    await expect(dialog).toBeVisible()
    const field = dialog.getByRole('textbox', { name: '变量 YOUR_TOKEN 的值' })
    await expect(field).toBeFocused()
    // 允许部分填写：没填完也能复制
    await expect(dialog.getByRole('button', { name: '填充并复制' })).toBeEnabled()
    await field.fill('MY_TOKEN')
    await dialog.getByRole('button', { name: '填充并复制' }).click()

    // 剪贴板里是替换后的文本
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(K3S_REPLACED)
    // 片段原文没被改写：预览正文、片段库存储都还是 YOUR_TOKEN
    expect(await detailText(page)).toBe(K3S)
    const stored = JSON.stringify(await readHistory(page))
    expect(stored).toContain('YOUR_TOKEN')
    expect(stored).not.toContain('MY_TOKEN')
    // 也没有多出一条片段（窄屏当前在详情页，直接看存储）
    expect(await readHistory(page)).toHaveLength(1)
  })

  test('窄屏：命令预览默认折行，第一行的占位符不横向滑动就能看到', async ({ page }) => {
    test.skip(!isNarrow(page), '窄屏默认折行；桌面跟随「折行」偏好')
    await page.goto('/')
    await setDoc(page, K3S)
    await saveViaToolbar(page)

    await openLibrary(page)
    const detail = await openDetail(page, ITEM)
    await expect(detail.locator('.cm-content')).toHaveClass(/cm-lineWrapping/)

    // 第一行的占位符整段落在视口里，且预览框没有横向滚动
    const viewport = page.viewportSize()
    const box = await detail.locator('.cm-vp-placeholder').first().boundingBox()
    expect(box).not.toBeNull()
    expect(box?.x ?? -1).toBeGreaterThanOrEqual(0)
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(viewport?.width ?? 0)
    const scroller = await detail.locator('.cm-scroller').evaluate((el) => ({
      scrollLeft: el.scrollLeft,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }))
    expect(scroller.scrollLeft).toBe(0)
    expect(scroller.scrollWidth).toBeLessThanOrEqual(scroller.clientWidth + 1)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(1)
  })

  test('详情 / 预览里的长行：桌面命令跟随「折行」偏好，窄屏默认折行，Prompt 始终软换行', async ({
    page,
  }) => {
    const LONG = `https://example.com/${'a'.repeat(400)}`
    await page.goto('/')
    await setDoc(page, LONG)
    await saveViaToolbar(page)
    await openLibrary(page)
    const detail = await openDetail(page, /^https:\/\/example/)
    expect(await detailText(page)).toBe(LONG)

    const body = detail.locator('.cm-scroller')
    const metrics = await body.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }))
    if (isNarrow(page)) {
      // 窄屏默认折行：不横滚，页面也不横向溢出
      await expect(detail.locator('.cm-content')).toHaveClass(/cm-lineWrapping/)
      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1)
    } else {
      // 桌面默认不折行：逐字保留（不插入换行），横滚只在预览框里
      await expect(detail.locator('.cm-content')).not.toHaveClass(/cm-lineWrapping/)
      expect(metrics.scrollWidth).toBeGreaterThan(metrics.clientWidth)
    }
    expect(await pageOverflow(page)).toBeLessThanOrEqual(1)
    // 预览框没有被长内容撑宽
    const widths = await detail.evaluate((el) => ({
      article: el.getBoundingClientRect().width,
      wrap: (el.querySelector('.detail-body-wrap') as HTMLElement).getBoundingClientRect().width,
    }))
    expect(widths.wrap).toBeLessThanOrEqual(widths.article)

    // Prompt：长行始终折行，预览框不横滚
    await openEditorView(page)
    await startNew(page, 'Prompt')
    await setDoc(page, `请总结下面这段话：${LONG}`)
    await saveViaToolbar(page)
    await openLibrary(page)
    const promptDetail = await openDetail(page, /^请总结下面这段话/)
    expect(await detailText(page)).toBe(`请总结下面这段话：${LONG}`)
    await expect(promptDetail.locator('.cm-content')).toHaveClass(/cm-lineWrapping/)
    const promptMetrics = await promptDetail.locator('.cm-scroller').evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }))
    expect(promptMetrics.scrollWidth).toBeLessThanOrEqual(promptMetrics.clientWidth + 1)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(1)
  })

  test('窄屏列表行尾直接复制；有占位符时打开「填充并复制」', async ({ page, context }) => {
    test.skip(!isNarrow(page), '桌面行尾是「⋯」菜单，窄屏才是直接复制按钮')
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.goto('/')
    await setDoc(page, K3S)
    await saveViaToolbar(page)
    await startNew(page, '命令')
    await setDoc(page, DOCKER)
    await saveViaToolbar(page)
    await openLibrary(page)

    // 无占位符：行尾按钮直接复制原文
    await page
      .locator('.row')
      .filter({ hasText: /^docker run/ })
      .getByRole('button', { name: /^复制「docker run/ })
      .click()
    await expect(page.getByRole('status')).toContainText('已复制「')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(DOCKER)

    // 有占位符：行尾按钮打开填充面板，复制替换后的文本，片段原文不变
    await page
      .locator('.row')
      .filter({ hasText: K3S_ROW })
      .getByRole('button', { name: /^填充并复制「/ })
      .click()
    const dialog = page.getByRole('dialog', { name: /^填充并复制「/ })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('textbox', { name: '变量 YOUR_TOKEN 的值' }).fill('MY_TOKEN')
    await dialog.getByRole('button', { name: '填充并复制' }).click()
    await expect(page.getByRole('status')).toHaveText('已复制填充后的内容')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      K3S.replace('YOUR_TOKEN', 'MY_TOKEN'),
    )
    expect((await readHistory(page)).find((s) => s.title === K3S_TITLE)?.content).toBe(K3S)
  })

  test('详情 / 预览可直接复制条目内容', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.goto('/')
    await setDoc(page, K3S)
    await saveViaToolbar(page)
    await openLibrary(page)
    const detail = await openDetail(page, ITEM)
    await detail.getByRole('button', { name: '复制原文' }).click()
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
    await expect.poll(() => getDoc(page)).toBe(K3S)
    expect(JSON.stringify(await readHistory(page))).toContain('--restart=always')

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
    expect(JSON.stringify(await readHistory(page))).not.toContain('DISCARDED')
  })

  test('片段库支持搜索；删除单条可撤销；清空片段库走确认框', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    await saveViaToolbar(page)

    await openLibrary(page)
    const search = page.getByRole('searchbox', { name: '搜索片段' })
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
    await openRowMenu(page, ITEM)
    await page.getByRole('menuitem', { name: '删除', exact: true }).click()
    const confirmDelete = page.getByRole('dialog', { name: /^删除「curl · get\.k3s\.io/ })
    await expect(confirmDelete).toBeVisible()
    await expect(confirmDelete).toContainText('这条命令会移入回收站，30 天内仍可恢复。')
    // 危险确认默认聚焦取消
    await expect(confirmDelete.getByRole('button', { name: '取消' })).toBeFocused()
    // 原生 dialog 在 top layer、直接挂在 body 上，不被列表布局压窄
    expect(await confirmDelete.evaluate((el) => el.parentElement === document.body)).toBe(true)
    const box = await confirmDelete.boundingBox()
    const viewport = page.viewportSize()
    expect(box?.width ?? 0).toBeLessThanOrEqual(viewport?.width ?? 0)
    await expect(row(page, ITEM)).toBeVisible()

    // 取消不删
    await confirmDelete.getByRole('button', { name: '取消' }).click()
    await expect(confirmDelete).toBeHidden()
    await expect(row(page, ITEM)).toBeVisible()
    // 确认后才进回收站
    await openRowMenu(page, ITEM)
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

  test('搜索命中高亮、结果计数与清除；排序切换并持久化', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, 'zsh last')
    await saveViaToolbar(page)
    // 先明确开一条新片段：否则第二次编辑会写回上一条，库里只有一条
    await startNew(page, '命令')
    await setDoc(page, 'aaa first')
    await saveViaToolbar(page)
    await openLibrary(page)

    const search = page.getByRole('searchbox', { name: '搜索片段' })
    await search.fill('aaa')
    await expect(page.locator('mark.hl').first()).toHaveText('aaa')
    await expect(page.getByText('1 条结果')).toBeVisible()
    await page.getByRole('button', { name: '清除搜索' }).click()
    await expect(search).toHaveValue('')

    const sort = page.getByRole('combobox', { name: '排序' })
    await sort.selectOption('title')
    await expect(page.locator('.row-title').first()).toHaveText(/aaa/)
    await expect(sort).toHaveValue('title')

    // 偏好保留：刷新后仍是标题排序
    await page.reload()
    await openLibrary(page)
    await expect(page.getByRole('combobox', { name: '排序' })).toHaveValue('title')
  })

  test('复制记录使用次数；「最近使用」排序把刚用过的排到前面', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.goto('/')
    await setDoc(page, 'aaa first')
    await saveViaToolbar(page)
    await startNew(page, '命令')
    await setDoc(page, 'zzz last')
    await saveViaToolbar(page)
    await openLibrary(page)

    // 默认「最近更新」：后保存的 zzz 在前
    await expect(page.locator('.row-title').first()).toHaveText('zzz last')
    // 复制较早的 aaa：使用记录写在本地，不改 updatedAt
    await openRowMenu(page, 'aaa first')
    await page.getByRole('menuitem', { name: '复制内容' }).click()
    await expect(page.getByRole('status')).toContainText('已复制「aaa first」')

    await page.getByRole('combobox', { name: '排序' }).selectOption('used')
    await expect(page.locator('.row-title').first()).toHaveText('aaa first')

    const history = await readHistory(page)
    const used = history.find((row) => row.title === 'aaa first')
    expect(used?.usageCount).toBe(1)
    expect(typeof used?.lastUsedAt).toBe('number')
  })

  test('搜索后进出详情再回来：关键词与筛选结果都还在', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    await saveViaToolbar(page)
    await clearEditor(page)
    await setDoc(page, 'docker run -d -p 80:80 nginx')
    await saveViaToolbar(page)

    await openLibrary(page)
    const search = page.getByRole('searchbox', { name: '搜索片段' })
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

  test('切换类别后预览自动显示第一条；切回「全部」回到原来选中的那条', async ({ page }) => {
    test.skip(isNarrow(page), '窄屏没有右侧预览区')
    const PROMPT = '请总结下面这段话'
    await page.goto('/')
    await setDoc(page, DOCKER)
    await saveViaToolbar(page)
    await startNew(page, '命令')
    await setDoc(page, 'kubectl get pods -A')
    await saveViaToolbar(page)
    await startNew(page, 'Prompt')
    await setDoc(page, PROMPT)
    await saveViaToolbar(page)

    await openLibrary(page)
    // 选中 Prompt：路由带上它的 id，预览显示它
    await openDetail(page, new RegExp(`^${PROMPT}`))
    await expect(page.locator('.library-preview .detail-title')).toHaveText(PROMPT)
    const urlBefore = page.url()
    expect(urlBefore).toContain('#/saved/')

    // 切到「命令」：选中的 Prompt 被筛掉，预览自动显示列表第一条（与高亮的那一行一致）
    const kinds = page.getByRole('group', { name: '类型筛选' })
    await kinds.getByRole('button', { name: '命令' }).click()
    await expect(page.locator('.library-preview .detail-title')).toHaveText('kubectl get pods')
    await expect(page.locator('.library-preview')).not.toContainText('选择一条片段预览')
    await expect(page.locator('.row.selected .row-title')).toHaveText('kubectl get pods')
    // 路由不动：只是预览临时回退
    expect(page.url()).toBe(urlBefore)

    // 切回「全部」：预览回到原先选中的 Prompt
    await kinds.getByRole('button', { name: '全部' }).click()
    await expect(page.locator('.library-preview .detail-title')).toHaveText(PROMPT)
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
    await page.locator('.editor-view .cm-content').click()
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

  test('提示条在编辑器与片段库里位置一致（底部居中），切页时清掉只属于上一页的提示', async ({
    page,
  }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    await saveViaToolbar(page)
    // 保存后的提示只属于编辑器这一页
    await expect(page.getByRole('status')).toHaveText(/^已保存$/)

    await openLibrary(page)
    // 切到片段库：「已保存到本机」不该跟着过来
    await expect(page.getByRole('status')).toHaveCount(0)

    // 在片段库里再产生一条提示：位置与编辑器一致（底部居中）
    await openRowMenu(page, ITEM)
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
    const before = await page.locator('.editor-view .cm-scroller').boundingBox()
    const props = await openPropsPanel(page)
    await expect(props.getByRole('textbox', { name: '片段标题' })).toBeVisible()
    if (!isNarrow(page)) {
      const after = await page.locator('.editor-view .cm-scroller').boundingBox()
      expect(after?.width).toBeLessThan(before?.width ?? 0)
      // 正文宽度收窄了 320px 的面板，但仍在视口里
      expect(after?.width).toBeGreaterThan(300)
    }
    expect(await pageOverflow(page)).toBeLessThanOrEqual(1)
    await closePanel(page)
    await expect(page.locator('.side-panel, .dialog')).toHaveCount(0)
    if (!isNarrow(page)) {
      const restored = await page.locator('.editor-view .cm-scroller').boundingBox()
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
    await expect(page.locator('.editor-strip').getByRole('combobox', { name: '语言' })).toHaveCount(
      0,
    )
    await expect(page.locator('.editor-strip').getByRole('button', { name: '折行' })).toHaveCount(0)
    // 主按钮退成中性描边，不再是半透明的青色块
    const copy = copyButton(page)
    await expect(copy).toBeDisabled()
    await expect(copy).toHaveClass(/outline/)
    await expect(copy).not.toHaveClass(/primary/)
    // 卡片上移：贴着正文第一行
    const card = page.locator('.editor-empty-card')
    const editor = page.locator('.editor-view .cm-content')
    const cardBox = await card.boundingBox()
    const editorBox = await editor.boundingBox()
    expect(cardBox?.y ?? Infinity).toBeLessThan((editorBox?.y ?? 0) + 120)
    await expect(page.getByText(/也可以直接按/)).toContainText('Ctrl/Cmd+V')

    // 第一次输入之后编辑条出现
    await setDoc(page, K3S)
    if (!isNarrow(page)) {
      await expect(
        page.locator('.editor-strip').getByRole('combobox', { name: '语言' }),
      ).toBeVisible()
    }
    await expect(copy).toBeEnabled()
    await expect(copy).toHaveClass(/primary/)
  })
})
