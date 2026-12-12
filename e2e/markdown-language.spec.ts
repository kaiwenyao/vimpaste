import { expect, serverFor, test, type Page } from './fixtures'
import {
  closePanel,
  copyRawTemplate,
  getDoc,
  openDetail,
  openLibrary,
  openPropsPanel,
  saveButton,
  SAVE_TOAST,
  seedHistory,
  setDoc,
  startNew,
} from './helpers'

/**
 * Markdown 语言端到端：
 * - 三种进入 Prompt 的路径默认 Markdown；
 * - 语言下拉切换必须有真实的 token / 样式变化（不只看下拉框的值）；
 * - 只改语言立即 PATCH，刷新后标签与高亮仍一致；
 * - 服务端失败时回滚语言并明确提示。
 */

const MARKDOWN = [
  '## 我的考试信息',
  '',
  '- 考试时间',
  '',
  '### 学·要点',
  '',
  '**重点** 和 `文件`',
  '',
  '> 引用一行',
  '',
  '[链接](https://example.com)',
  '',
  '```ts',
  'const 值 = 1',
  '```',
].join('\n')

const UNSAVED = `${MARKDOWN}\n\n这一句还没有提交`

async function markdownStyle(page: Page, selector: string) {
  return page.evaluate((sel) => {
    const content = document.querySelector(sel)
    if (!content) return { tokens: [], headingWeight: '', strongWeight: '', codeFont: '' }
    const tokens = [...content.querySelectorAll<HTMLElement>('span[class]')].filter(
      (el) => !el.classList.contains('cm-vp-placeholder'),
    )
    const find = (text: string) => tokens.find((el) => el.textContent === text)
    const heading = find('## 我的考试信息')
    const strong = find('**重点**')
    const code = find('`文件`')
    return {
      tokens: tokens.map((el) => el.textContent ?? ''),
      headingWeight: heading ? getComputedStyle(heading).fontWeight : '',
      strongWeight: strong ? getComputedStyle(strong).fontWeight : '',
      codeFont: code ? getComputedStyle(code).fontFamily : '',
    }
  }, selector)
}

async function lineText(page: Page, selector: string): Promise<string> {
  return page.evaluate(
    (sel) =>
      [...document.querySelectorAll(`${sel} .cm-line`)]
        .map((el) => el.textContent ?? '')
        .join('\n'),
    selector,
  )
}

async function saveWithTitle(page: Page, title: string) {
  await saveButton(page).click()
  const popover = page.locator('.save-name-popover')
  await expect(popover).toBeVisible()
  await popover.getByRole('textbox', { name: '片段标题' }).fill(title)
  await page.keyboard.press('Enter')
  await expect(popover).toHaveCount(0)
  await expect(page.getByRole('status')).toHaveText(SAVE_TOAST)
}

test.describe('Markdown 语言与高亮', () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] })

  test('新建 Prompt 默认 Markdown；纯文本往返切换时高亮真实增删且正文不变', async ({ page }) => {
    await page.goto('/')
    await startNew(page, 'Prompt')
    await setDoc(page, MARKDOWN)

    const props = await openPropsPanel(page)
    const lang = props.getByRole('combobox', { name: '语言' })
    await expect(lang).toHaveValue('markdown')

    // 实际高亮：标题 / 粗体字重、行内代码等宽，以及引用、链接、代码围栏的 token
    await expect
      .poll(async () => (await markdownStyle(page, '.editor-view .cm-content')).headingWeight)
      .toBe('600')
    const highlighted = await markdownStyle(page, '.editor-view .cm-content')
    expect(highlighted.strongWeight).toBe('600')
    expect(highlighted.codeFont.toLowerCase()).toContain('mono')
    expect(highlighted.tokens).toEqual(
      expect.arrayContaining(['## 我的考试信息', '- ', '**重点**', '`文件`', '> 引用一行']),
    )
    expect(highlighted.tokens).toEqual(
      expect.arrayContaining(['[链接](https://example.com)', '```ts', 'const 值 = 1']),
    )
    expect(await lineText(page, '.editor-view .cm-content')).toBe(MARKDOWN)

    // 切到纯文本：源码逐字保留，但所有 markdown token 消失
    await lang.selectOption('plaintext')
    await expect
      .poll(async () => (await markdownStyle(page, '.editor-view .cm-content')).tokens.length)
      .toBe(0)
    expect(await lineText(page, '.editor-view .cm-content')).toBe(MARKDOWN)

    // 再切回 Markdown：同一份正文恢复高亮
    await lang.selectOption('markdown')
    await expect
      .poll(async () => (await markdownStyle(page, '.editor-view .cm-content')).headingWeight)
      .toBe('600')
    expect(await lineText(page, '.editor-view .cm-content')).toBe(MARKDOWN)

    // 复制原文不受语言开关影响
    await closePanel(page)
    await page.evaluate((text) => navigator.clipboard.writeText(text), 'sentinel')
    await copyRawTemplate(page)
    await expect(page.getByRole('status')).toHaveText('已复制全部内容')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(MARKDOWN)
  })

  test('只改语言立即 PATCH；不保存未提交正文，刷新后标签与高亮一致', async ({ page }) => {
    await page.goto('/')
    await startNew(page, 'Prompt')
    await setDoc(page, MARKDOWN)
    await saveWithTitle(page, '考试提示')
    const server = serverFor(page)
    expect(server.rows[0]).toMatchObject({ langId: 'markdown', content: MARKDOWN })

    // 已保存片段只改语言：立即提交，请求里不能带正文
    let props = await openPropsPanel(page)
    const lang = props.getByRole('combobox', { name: '语言' })
    await lang.selectOption('plaintext')
    await expect.poll(() => server.rows[0]?.langId).toBe('plaintext')
    let patches = server.writes.filter((write) => write.method === 'PATCH')
    expect(patches).toHaveLength(1)
    expect(patches[0].body).toMatchObject({ langId: 'plaintext' })
    expect(patches[0].body).not.toHaveProperty('content')
    expect(server.rows[0].content).toBe(MARKDOWN)

    // 正文先改但不提交；语言改回 Markdown 仍然只发 langId
    await setDoc(page, UNSAVED)
    await expect(saveButton(page)).toBeEnabled()
    await lang.selectOption('markdown')
    await expect.poll(() => server.rows[0]?.langId).toBe('markdown')
    patches = server.writes.filter((write) => write.method === 'PATCH')
    expect(patches).toHaveLength(2)
    expect(patches[1].body).not.toHaveProperty('content')
    expect(server.rows[0].content).toBe(MARKDOWN)
    expect(await getDoc(page)).toBe(UNSAVED)

    // 刷新：重新从服务端读出已保存版本；语言标签与预览高亮都保持 Markdown
    await page.reload()
    await openLibrary(page)
    const detail = await openDetail(page, '考试提示')
    await expect(detail.locator('.detail-meta')).toContainText('Markdown')
    await expect
      .poll(async () => (await markdownStyle(page, '.detail-body .cm-content')).headingWeight)
      .toBe('600')

    // 在编辑器中打开：语言仍是 Markdown，正文是上次保存的内容（未提交的句子不会混进来）
    await detail.getByRole('button', { name: '在编辑器中打开' }).click()
    expect(await getDoc(page)).toBe(MARKDOWN)
    props = await openPropsPanel(page)
    await expect(props.getByRole('combobox', { name: '语言' })).toHaveValue('markdown')
    await expect(page.getByRole('button', { name: /当前内容已保存到片段库/ })).toBeDisabled()
  })

  test('草稿切换与已保存命令转 Prompt 都默认 Markdown', async ({ page }) => {
    await page.goto('/')

    // 新建 Prompt 已在上一组覆盖；这里验证「命令草稿 → Prompt」保存后的落库语言
    await startNew(page, '命令')
    await setDoc(page, MARKDOWN)
    let props = await openPropsPanel(page)
    await props.getByRole('combobox', { name: '片段类型' }).selectOption('prompt')
    await expect(props.getByRole('combobox', { name: '语言' })).toHaveValue('markdown')
    await closePanel(page)
    await saveWithTitle(page, '草稿转提示')
    expect(serverFor(page).rows[0]).toMatchObject({ kind: 'prompt', langId: 'markdown' })

    // 已保存命令 → Prompt：不沿用命令的 shell，默认 Markdown，并立即出现真实高亮
    seedHistory(page, [
      {
        id: 'saved-command',
        kind: 'command',
        title: '命令提示',
        titleAuto: false,
        content: MARKDOWN,
        langId: 'shell',
        pinned: false,
        tags: [],
        note: null,
        collectionId: null,
        usageCount: 0,
        lastUsedAt: null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        deletedAt: null,
      },
    ])
    await page.reload()
    await openLibrary(page)
    const detail = await openDetail(page, '命令提示')
    await detail.getByRole('button', { name: '在编辑器中打开' }).click()
    props = await openPropsPanel(page)
    await props.getByRole('combobox', { name: '片段类型' }).selectOption('prompt')
    await expect.poll(() => serverFor(page).rows[0]?.langId).toBe('markdown')
    await expect.poll(() => serverFor(page).rows[0]?.kind).toBe('prompt')
    await expect(props.getByRole('combobox', { name: '语言' })).toHaveValue('markdown')
    await expect
      .poll(async () => (await markdownStyle(page, '.editor-view .cm-content')).headingWeight)
      .toBe('600')
    expect(serverFor(page).rows[0].content).toBe(MARKDOWN)
  })

  test('服务端保存语言失败：明确提示并恢复到上次确认的语言', async ({ page }) => {
    await page.goto('/')
    await startNew(page, 'Prompt')
    await setDoc(page, MARKDOWN)
    await saveWithTitle(page, '失败回滚')
    const server = serverFor(page)

    const props = await openPropsPanel(page)
    const lang = props.getByRole('combobox', { name: '语言' })
    server.setBroken(true)
    await lang.selectOption('plaintext')

    await expect(page.getByRole('status')).toContainText('语言保存失败')
    await expect(lang).toHaveValue('markdown')
    expect(server.rows[0].langId).toBe('markdown')
    expect(server.rows[0].content).toBe(MARKDOWN)
    // 回滚后高亮也恢复，不是只改了下拉框
    await expect
      .poll(async () => (await markdownStyle(page, '.editor-view .cm-content')).headingWeight)
      .toBe('600')

    // 恢复服务端后，下一次选择可以正常保存
    server.setBroken(false)
    await lang.selectOption('plaintext')
    await expect.poll(() => server.rows[0]?.langId).toBe('plaintext')
    await expect(lang).toHaveValue('plaintext')
    expect(await lineText(page, '.editor-view .cm-content')).toBe(MARKDOWN)
  })
})
