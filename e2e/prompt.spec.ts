import { expect, test, type Page } from './fixtures'
import {
  closePanel,
  copyRawTemplate,
  getDoc,
  HISTORY_KEY,
  isNarrow,
  openDetail,
  openEditorView,
  openLibrary,
  openPropsPanel,
  openVarsPanel,
  saveViaToolbar,
  setDoc,
  startNew,
} from './helpers'

/**
 * Prompt 类型端到端：建 prompt → 填变量 → 复制 → 存 → 刷新 → 搜到 → 恢复（匿名本地路径）。
 * 保存模型为纯手动：入库一律通过「保存」。
 */

const PROMPT = '请审查下面的 {{语言}} 代码，关注边界条件：\n{{代码}}\n背景：[请填写背景]'
const FILLED = '请审查下面的 TypeScript 代码，关注边界条件：\nlet x = 1\n背景：[请填写背景]'
const VARFILL_KEY = 'vimpaste.varfill.v1'

async function fillVars(page: Page) {
  const vars = await openVarsPanel(page)
  await vars.getByRole('textbox', { name: '变量 语言 的值' }).fill('TypeScript')
  await vars.getByRole('textbox', { name: '变量 代码 的值' }).fill('let x = 1')
  return vars
}

test.describe('Prompt 类型片段', () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] })

  test('新建 Prompt → 软换行与 {{变量}} → 手动保存 → 刷新 → 搜到 → 恢复 → 复制原文', async ({
    page,
  }) => {
    await page.goto('/')
    await startNew(page, 'Prompt')
    await setDoc(page, PROMPT)

    // prompt 形态：软换行、不显示行号
    await expect(page.locator('.editor-view .cm-content')).toHaveClass(/cm-lineWrapping/)
    await expect(page.locator('.cm-gutters')).toBeHidden()
    // 状态栏换成字数 + 预估 token（估算）
    const status = page.locator('.statusbar')
    await expect(status).toContainText('字')
    await expect(status).toContainText('tokens（估算）')
    // {{变量}} ×2 与 [请填写背景] 都被标记为占位符
    await expect(page.locator('.editor-view .cm-vp-placeholder')).toHaveCount(3)

    // 先手动保存入库
    await saveViaToolbar(page)

    // 变量面板随内容出现：没填完也能「填充并复制」（未填的默认保留原占位符）；变量记忆默认关闭
    const vars = await openVarsPanel(page)
    await expect(vars.getByRole('textbox', { name: '变量 语言 的值' })).toBeVisible()
    await expect(vars.getByRole('button', { name: '填充并复制' })).toBeEnabled()
    await expect(vars.getByRole('radio', { name: /保留原占位符/ })).toBeChecked()
    await expect(vars.getByRole('switch', { name: '在这台设备记住填写的值' })).not.toBeChecked()
    // 复制前可预览替换结果
    await vars.getByText('预览替换结果').click()
    await expect(vars.locator('.fill-preview')).toContainText('{{语言}}')
    await closePanel(page)

    // 刷新：条目在片段库中可搜到（Prompt 类型筛选生效）
    await page.reload()
    const reopened = await openLibrary(page)
    await reopened.getByRole('button', { name: 'Prompt', exact: true }).click()
    await reopened.getByRole('searchbox', { name: '搜索片段' }).fill('边界条件')
    const detail = await openDetail(page, /^请审查下面的/)
    await expect(detail.locator('.preview-host')).toHaveClass(/is-prompt/)
    await detail.getByRole('button', { name: '在编辑器中打开' }).click()
    expect(await getDoc(page)).toBe(PROMPT)

    // 恢复后仍是 prompt 形态；默认不记住上次填的值
    const restored = await openVarsPanel(page)
    await expect(restored.getByRole('textbox', { name: '变量 语言 的值' })).toHaveValue('')
    await closePanel(page)

    // 普通复制保持原文（模板不被改写）
    await page.evaluate((t) => navigator.clipboard.writeText(t), 'sentinel')
    await copyRawTemplate(page)
    await expect(page.getByRole('status')).toHaveText('已复制全部内容')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(PROMPT)
  })

  test('Prompt 的编辑条没有语言下拉与自动/手动徽标；语言只在属性面板里改', async ({ page }) => {
    await page.goto('/')
    await startNew(page, 'Prompt')

    if (!isNarrow(page)) {
      // 桌面的编辑条上不再有语言下拉，也不再标「自动识别 / 手动」
      await expect(
        page.locator('.editor-strip').getByRole('combobox', { name: '语言' }),
      ).toHaveCount(0)
      await expect(page.locator('.editor-strip .lang-mode')).toHaveCount(0)
      await expect(
        page.locator('.editor-strip').getByRole('button', { name: '恢复自动识别' }),
      ).toHaveCount(0)
    }

    // 语言在「属性」面板里改，只有「纯文本 / Markdown」两个选项
    const props = await openPropsPanel(page)
    const lang = props.getByRole('combobox', { name: '语言' })
    await expect(lang).toHaveValue('markdown')
    expect(await lang.locator('option').evaluateAll((els) => els.map((el) => el.value))).toEqual([
      'plaintext',
      'markdown',
    ])
    await lang.selectOption('plaintext')
    await expect(lang).toHaveValue('plaintext')
    await closePanel(page)

    // 命令的编辑条保持现状：语言下拉与徽标都在
    await startNew(page, '命令')
    await setDoc(page, 'echo hi')
    if (!isNarrow(page)) {
      await expect(
        page.locator('.editor-strip').getByRole('combobox', { name: '语言' }),
      ).toBeVisible()
      await expect(page.locator('.editor-strip .lang-mode')).toBeVisible()
    }
  })

  test('填充并复制：得到替换后的成品，原文不被修改，也不写入片段库', async ({ page }) => {
    await page.goto('/')
    await startNew(page, 'Prompt')
    await setDoc(page, PROMPT)
    const vars = await fillVars(page)

    await page.evaluate((t) => navigator.clipboard.writeText(t), 'sentinel')
    await vars.getByRole('button', { name: '填充并复制' }).click()
    // 按钮就地变为「已复制」（可访问名保持「填充并复制」，检查可见文本）
    await expect(vars.getByRole('button', { name: '填充并复制' })).toContainText('已复制')
    await expect(page.getByRole('status')).toHaveText('已复制填充后的内容')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(FILLED)
    // 原文不动；没点保存就不入库
    expect(await getDoc(page)).toBe(PROMPT)
    expect(await page.evaluate((key) => localStorage.getItem(key), HISTORY_KEY)).toBeNull()
  })

  test('变量记忆：默认不记；开启后只在复制成功时记住，关掉即清除', async ({ page }) => {
    await page.goto('/')
    await startNew(page, 'Prompt')
    await setDoc(page, PROMPT)
    const vars = await fillVars(page)

    await vars.getByRole('button', { name: '填充并复制' }).click()
    await expect(page.getByRole('status')).toHaveText('已复制填充后的内容')
    // 开关没开：填写的值不落盘
    expect(await page.evaluate((k) => localStorage.getItem(k), VARFILL_KEY)).toBeNull()

    await vars.getByRole('switch', { name: '在这台设备记住填写的值' }).click()
    await vars.getByRole('button', { name: '填充并复制' }).click()
    await expect(vars.getByRole('button', { name: '清除记住的值' })).toBeVisible()
    expect(await page.evaluate((k) => localStorage.getItem(k), VARFILL_KEY)).toContain('TypeScript')

    // 关掉开关：记住的值随即清掉
    await vars.getByRole('switch', { name: '在这台设备记住填写的值' }).click()
    expect(await page.evaluate((k) => localStorage.getItem(k), VARFILL_KEY)).toBeNull()
  })

  test('填充并复制失败：按钮不说已复制，已填的值保留，可重试或手动复制', async ({ page }) => {
    // Clipboard API 与降级复制都失败
    await page.addInitScript(() => {
      const broken = () => Promise.reject(new Error('NotAllowedError'))
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: broken, readText: broken },
      })
      document.execCommand = () => false
    })
    await page.goto('/')
    await startNew(page, 'Prompt')
    await setDoc(page, PROMPT)
    const vars = await fillVars(page)

    await vars.getByRole('button', { name: '填充并复制' }).click()
    const error = vars.getByRole('alert')
    await expect(error).toContainText('复制失败，剪贴板没有写入')
    await expect(vars.getByRole('button', { name: '填充并复制' })).toHaveText('填充并复制')
    // 已填的值都还在；结果文本可选可复制
    await expect(vars.getByRole('textbox', { name: '变量 语言 的值' })).toHaveValue('TypeScript')
    await expect(vars.getByRole('textbox', { name: '替换后的内容' })).toHaveValue(FILLED)
    // 失败时不写入变量记忆
    expect(await page.evaluate((k) => localStorage.getItem(k), VARFILL_KEY)).toBeNull()
    // 模板原文不变
    expect(await getDoc(page)).toBe(PROMPT)
  })

  test('切回命令形态：长行不换行、语言识别恢复', async ({ page }) => {
    test.skip(
      (page.viewportSize()?.width ?? 0) < 1024,
      '窄屏没有桌面编辑条：命令的语言入口在属性面板里',
    )
    await page.goto('/')
    await startNew(page, 'Prompt')
    // Prompt 的语言只在属性面板里改：只剩 纯文本 / Markdown
    const promptProps = await openPropsPanel(page)
    await expect(promptProps.getByRole('combobox', { name: '语言' }).locator('option')).toHaveCount(
      2,
    )
    await closePanel(page)

    // 「新建命令」把编辑器切回命令形态（空编辑器不弹未保存确认）
    await startNew(page, '命令')
    // 命令形态：识别生效（长串放在注释里，不改变识别结果），长行不换行
    await setDoc(
      page,
      `curl -sfL https://get.k3s.io | K3S_TOKEN='YOUR_TOKEN' sh -s - # ${'x'.repeat(300)}`,
    )
    const langSelect = page.locator('.editor-strip').getByRole('combobox', { name: '语言' })
    await expect(langSelect.locator('option')).toHaveCount(12)
    await expect(langSelect).toHaveValue('shell', { timeout: 5000 })
    await expect(page.locator('.editor-view .cm-content')).not.toHaveClass(/cm-lineWrapping/)

    // 编辑条上的「折行」开关：打开后长行在编辑器内折行，内容不变
    await page.getByRole('button', { name: '折行' }).click()
    await expect(page.getByRole('button', { name: '折行' })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.editor-view .cm-content')).toHaveClass(/cm-lineWrapping/)
    expect((await getDoc(page)).includes('x'.repeat(300))).toBe(true)
    await page.getByRole('button', { name: '折行' }).click()
    await expect(page.getByRole('button', { name: '折行' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  })

  test('草稿阶段切换类型保留正文；同一段正文可分别存成命令和 Prompt', async ({ page }) => {
    await page.goto('/')
    const BODY = '检查 {{target}} 的磁盘占用'
    await setDoc(page, BODY)
    await saveViaToolbar(page)
    // 清空是显式的新片段边界
    await startNew(page, 'Prompt')
    await setDoc(page, BODY)
    await saveViaToolbar(page)
    await openEditorView(page)
    await openLibrary(page)
    await expect(page.locator('.row-list .row')).toHaveCount(2)
    // 两条各带自己的类型标签
    await expect(page.locator('.row-list .row-kind.kind-prompt')).toHaveCount(1)
    await expect(page.locator('.row-list .row-kind.kind-command')).toHaveCount(1)
  })
})
