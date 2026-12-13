import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../src/App'
import { CloudApiError } from '../../src/cloud/api'
import { createTestSession, makeApiSnippet, type MemoryTransport } from './cloudTestUtils'
import type { ApiSnippet } from '../../src/cloud/api'

/**
 * 语言持久化与 Prompt 默认语言的 App 级回归。
 * 断言落点始终是「服务端行 + 实际渲染出的高亮 token」，而不是只看下拉框的值。
 */

const MARKDOWN = [
  '## 我的考试信息',
  '',
  '- 考试时间',
  '',
  '### 学·要点',
  '',
  '**重点** 和 `文件`',
].join('\n')

type User = ReturnType<typeof userEvent.setup>

let transport: MemoryTransport

function renderApp(seed: ApiSnippet[] = []) {
  const context = createTestSession(seed)
  transport = context.transport
  return render(<App initialSession={context.session} initialCollections={[]} />)
}

function getDoc(): string {
  return window.__vimpaste?.getDoc() ?? ''
}

function setDoc(text: string) {
  window.__vimpaste?.setDoc(text)
}

async function openLibrary(user: User) {
  const nav = screen.getByRole('navigation', { name: '全局导航' })
  await user.click(within(nav).getByRole('button', { name: /^片段库/ }))
  return screen.findByRole('heading', { name: '片段库' })
}

async function openInEditor(user: User, title: string, expected: string) {
  await openLibrary(user)
  await user.click(screen.getByRole('button', { name: new RegExp(`^${title}`) }))
  const detail = await screen.findByRole('article')
  await user.click(within(detail).getByRole('button', { name: '在编辑器中打开' }))
  await waitFor(() => expect(getDoc()).toBe(expected))
}

async function openProps(user: User) {
  const toggle = await waitFor(() => screen.getByRole('button', { name: '属性' }))
  if (toggle.getAttribute('aria-pressed') !== 'true') await user.click(toggle)
  const panel = document.querySelector('.side-panel') as HTMLElement
  expect(panel).toBeTruthy()
  return within(panel)
}

function highlightedTokens(root: ParentNode = document): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('.cm-content span[class]')].filter(
    (el) => !el.classList.contains('cm-vp-placeholder'),
  )
}

function savedPrompt(overrides: Partial<ApiSnippet> = {}): ApiSnippet {
  return makeApiSnippet({
    id: 'prompt-1',
    kind: 'prompt',
    title: '考试提示',
    content: MARKDOWN,
    langId: 'markdown',
    ...overrides,
  })
}

beforeEach(() => {
  localStorage.clear()
  window.location.hash = ''
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Prompt 默认语言', () => {
  it('新建 Prompt 默认 Markdown，并用实际 token 证明高亮生效', async () => {
    const user = userEvent.setup()
    renderApp()
    await user.click(screen.getByRole('button', { name: '新建' }))
    await user.click(screen.getByRole('menuitem', { name: '新建 Prompt' }))
    setDoc(MARKDOWN)

    const panel = await openProps(user)
    await expect(panel.getByRole('combobox', { name: '语言' })).toHaveValue('markdown')
    await waitFor(() =>
      expect(
        highlightedTokens(document.querySelector('.editor-view') as HTMLElement).length,
      ).toBeGreaterThan(0),
    )
  })

  it('草稿从命令切换为 Prompt：默认 Markdown，保存结果也是 Markdown', async () => {
    const user = userEvent.setup()
    renderApp()
    setDoc(MARKDOWN)
    const panel = await openProps(user)
    await user.selectOptions(panel.getByRole('combobox', { name: '片段类型' }), 'prompt')
    await expect(panel.getByRole('combobox', { name: '语言' })).toHaveValue('markdown')

    await waitFor(() => expect(screen.getByRole('button', { name: /^保存到片段库/ })).toBeEnabled())
    await user.click(screen.getByRole('button', { name: /^保存到片段库/ }))
    await waitFor(() => expect(document.querySelector('.save-name-popover')).toBeTruthy())
    await user.keyboard('{Enter}')
    await waitFor(() =>
      expect(transport.rows).toEqual([
        expect.objectContaining({ kind: 'prompt', langId: 'markdown', content: MARKDOWN }),
      ]),
    )
  })

  it('已保存命令转换为 Prompt：默认 Markdown，而不是沿用命令的 shell', async () => {
    const user = userEvent.setup()
    renderApp([
      makeApiSnippet({
        id: 'cmd-1',
        kind: 'command',
        title: '命令提示',
        content: MARKDOWN,
        langId: 'shell',
      }),
    ])
    await openInEditor(user, '命令提示', MARKDOWN)
    const panel = await openProps(user)
    await user.selectOptions(panel.getByRole('combobox', { name: '片段类型' }), 'prompt')

    await waitFor(() =>
      expect(transport.rows[0]).toMatchObject({
        kind: 'prompt',
        langId: 'markdown',
        content: MARKDOWN,
      }),
    )
    await expect(panel.getByRole('combobox', { name: '语言' })).toHaveValue('markdown')
    await waitFor(() =>
      expect(
        highlightedTokens(document.querySelector('.editor-view') as HTMLElement).length,
      ).toBeGreaterThan(0),
    )
  })
})

describe('语言独立保存', () => {
  it('只改语言也会提交服务端：只发 langId，不连带未提交的正文', async () => {
    const user = userEvent.setup()
    renderApp([savedPrompt()])
    await openInEditor(user, '考试提示', MARKDOWN)

    // 先制造一份未提交的正文修改
    const unsaved = `${MARKDOWN}\n\n还没有保存的一句`
    setDoc(unsaved)
    await waitFor(() => expect(screen.getByRole('button', { name: /^保存修改/ })).toBeEnabled())

    const updateSpy = vi.spyOn(transport, 'updateSnippet')
    const panel = await openProps(user)
    await user.selectOptions(panel.getByRole('combobox', { name: '语言' }), 'plaintext')

    await waitFor(() => expect(transport.rows[0].langId).toBe('plaintext'))
    // 正文仍是上次保存的版本，编辑器的未提交修改也原样保留
    expect(transport.rows[0].content).toBe(MARKDOWN)
    expect(getDoc()).toBe(unsaved)
    expect(screen.getByRole('button', { name: /^保存修改/ })).toBeEnabled()

    const patch = updateSpy.mock.calls.at(-1)?.[1] as Record<string, unknown>
    expect(patch).toMatchObject({ langId: 'plaintext' })
    expect(patch).not.toHaveProperty('content')

    // 反向切换同样独立提交，并最终落到 Markdown
    await user.selectOptions(panel.getByRole('combobox', { name: '语言' }), 'markdown')
    await waitFor(() => expect(transport.rows[0].langId).toBe('markdown'))
    expect(transport.rows[0].content).toBe(MARKDOWN)
    expect(getDoc()).toBe(unsaved)
  })

  it('保存成功后片段库预览与语言标签同步更新', async () => {
    const user = userEvent.setup()
    renderApp([savedPrompt()])
    await openInEditor(user, '考试提示', MARKDOWN)
    const panel = await openProps(user)
    await user.selectOptions(panel.getByRole('combobox', { name: '语言' }), 'plaintext')
    await waitFor(() => expect(transport.rows[0].langId).toBe('plaintext'))
    await user.click(screen.getByRole('button', { name: '关闭面板' }))

    await openLibrary(user)
    await user.click(screen.getByRole('button', { name: /^考试提示/ }))
    const detail = await screen.findByRole('article')
    expect(detail.querySelector('.detail-meta')).toHaveTextContent('纯文本')
    await waitFor(() => expect(highlightedTokens(detail)).toEqual([]))

    // 切回 Markdown：标签与预览同步恢复，正文逐字未变
    await user.click(within(detail).getByRole('button', { name: '在编辑器中打开' }))
    const panelAgain = await openProps(user)
    await user.selectOptions(panelAgain.getByRole('combobox', { name: '语言' }), 'markdown')
    await waitFor(() => expect(transport.rows[0].langId).toBe('markdown'))
    await openLibrary(user)
    await user.click(screen.getByRole('button', { name: /^考试提示/ }))
    const detailAgain = await screen.findByRole('article')
    expect(detailAgain.querySelector('.detail-meta')).toHaveTextContent('Markdown')
    await waitFor(() => expect(highlightedTokens(detailAgain).length).toBeGreaterThan(0))
    expect(detailAgain.querySelector('.cm-content .cm-line')?.textContent).toBe('## 我的考试信息')
  })

  it('服务端保存失败时给出明确提示，并把语言恢复到上次确认值', async () => {
    const user = userEvent.setup()
    renderApp([savedPrompt()])
    await openInEditor(user, '考试提示', MARKDOWN)
    const panel = await openProps(user)

    transport.failNext = { status: 500, code: 'INTERNAL', message: '服务器开小差了' }
    await user.selectOptions(panel.getByRole('combobox', { name: '语言' }), 'plaintext')

    const notice = await screen.findByRole('status')
    expect(notice).toHaveTextContent(/语言保存失败/)
    expect(notice).toHaveTextContent(/服务器开小差了/)
    await waitFor(() =>
      expect(panel.getByRole('combobox', { name: '语言' })).toHaveValue('markdown'),
    )
    expect(transport.rows[0].langId).toBe('markdown')
    expect(transport.rows[0].content).toBe(MARKDOWN)
    expect(getDoc()).toBe(MARKDOWN)
    // 失败没有把编辑器弄成「有未保存的修改」
    expect(screen.getByRole('button', { name: /当前内容已保存到片段库/ })).toBeDisabled()
  })

  it('连续 Markdown → 纯文本 → Markdown：旧请求晚到也不会覆盖最后一次选择', async () => {
    const user = userEvent.setup()
    renderApp([savedPrompt()])
    await openInEditor(user, '考试提示', MARKDOWN)
    const panel = await openProps(user)

    const original = transport.updateSnippet.bind(transport)
    let calls = 0
    const updateSpy = vi.spyOn(transport, 'updateSnippet').mockImplementation(async (id, patch) => {
      calls += 1
      if (calls === 1) await new Promise((resolve) => setTimeout(resolve, 40))
      return original(id, patch)
    })

    const lang = panel.getByRole('combobox', { name: '语言' })
    await user.selectOptions(lang, 'plaintext')
    await user.selectOptions(lang, 'markdown')

    await waitFor(() => expect(transport.rows[0].langId).toBe('markdown'))
    await waitFor(() => expect(calls).toBe(2))
    expect(updateSpy).toHaveBeenCalledTimes(2)
    await expect(lang).toHaveValue('markdown')
    expect(transport.rows[0].content).toBe(MARKDOWN)
  })

  it('旧请求失败晚到时不回滚最新选择，也不弹出过时错误', async () => {
    const user = userEvent.setup()
    renderApp([savedPrompt()])
    await openInEditor(user, '考试提示', MARKDOWN)
    const panel = await openProps(user)

    const original = transport.updateSnippet.bind(transport)
    let calls = 0
    vi.spyOn(transport, 'updateSnippet').mockImplementation(async (id, patch) => {
      calls += 1
      if (calls === 1) {
        await new Promise((resolve) => setTimeout(resolve, 40))
        throw new CloudApiError(500, 'INTERNAL', '第一次请求失败')
      }
      return original(id, patch)
    })

    const lang = panel.getByRole('combobox', { name: '语言' })
    await user.selectOptions(lang, 'plaintext')
    await user.selectOptions(lang, 'markdown')

    // 第二次请求排在失败之后仍然成功；界面保持最新的 Markdown，不出现旧失败提示
    await waitFor(() => expect(calls).toBe(2))
    await waitFor(() => expect(transport.rows[0].langId).toBe('markdown'))
    await expect(lang).toHaveValue('markdown')
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('语言请求失败但随后的正文保存成功时，以服务端确认的语言为准', async () => {
    const user = userEvent.setup()
    renderApp([savedPrompt()])
    await openInEditor(user, '考试提示', MARKDOWN)
    const panel = await openProps(user)

    const original = transport.updateSnippet.bind(transport)
    let calls = 0
    // 由测试决定语言 PATCH 何时失败：必须在点「保存修改」之后，正文保存才会排在它后面并携带这次语言选择。
    // 固定延时在慢的 CI 上可能先到期，导致语言先回滚、正文保存带着旧语言。
    let failLangRequest!: () => void
    const langRequestGate = new Promise<void>((resolve) => {
      failLangRequest = resolve
    })
    vi.spyOn(transport, 'updateSnippet').mockImplementation(async (id, patch) => {
      calls += 1
      if (calls === 1) {
        await langRequestGate
        throw new CloudApiError(500, 'INTERNAL', '语言请求失败')
      }
      return original(id, patch)
    })

    const lang = panel.getByRole('combobox', { name: '语言' })
    await user.selectOptions(lang, 'plaintext')
    const changed = `${MARKDOWN}\n\n这次正文会保存`
    setDoc(changed)
    const save = await waitFor(() => screen.getByRole('button', { name: /^保存修改/ }))
    await waitFor(() => expect(save).toBeEnabled())
    await user.click(save)
    failLangRequest()

    // 正文保存排队在失败的语言请求之后：成功后服务端与编辑器都应是 plaintext
    await waitFor(() => expect(calls).toBe(2))
    await waitFor(() => expect(transport.rows[0].content).toBe(changed))
    expect(transport.rows[0].langId).toBe('plaintext')
    await expect(lang).toHaveValue('plaintext')
    expect(getDoc()).toBe(changed)
  })
})

const SHELL = "curl -sfL https://get.k3s.io | K3S_TOKEN='YOUR_TOKEN' sh -s -"

describe('命令的语言识别', () => {
  it('编辑器开着另一条时，从片段库把 Prompt 改为命令：仍按内容识别并保存语言', async () => {
    const user = userEvent.setup()
    renderApp([
      savedPrompt({ id: 'p1', title: '安装脚本', content: SHELL, langId: 'markdown' }),
      makeApiSnippet({
        id: 'x1',
        kind: 'command',
        title: '另一条',
        content: 'echo hi',
        langId: 'plaintext',
      }),
    ])
    // 编辑器里打开的是另一条：它的手动语言标记不能影响片段库里别的条目
    await openInEditor(user, '另一条', 'echo hi')

    await openLibrary(user)
    await user.click(screen.getByRole('button', { name: /^安装脚本/ }))
    await user.click(await screen.findByRole('button', { name: '片段操作：「安装脚本」' }))
    const menu = screen.getByRole('menu', { name: '片段操作：「安装脚本」' })
    await user.click(within(menu).getByRole('menuitem', { name: '改为命令' }))

    await waitFor(() =>
      expect(transport.rows.find((row) => row.id === 'p1')).toMatchObject({
        kind: 'command',
        langId: 'shell',
        content: SHELL,
      }),
    )
    const detail = await screen.findByRole('article')
    await waitFor(() => expect(detail.querySelector('.detail-meta')).toHaveTextContent('Shell'))
    // 编辑器里那一条不受影响
    expect(getDoc()).toBe('echo hi')
    expect(transport.rows.find((row) => row.id === 'x1')?.langId).toBe('plaintext')
  })

  it('已保存命令点「恢复自动识别」：识别结果立即保存，重新打开仍一致', async () => {
    const user = userEvent.setup()
    renderApp([
      makeApiSnippet({
        id: 'c1',
        kind: 'command',
        title: '安装命令',
        content: SHELL,
        langId: 'plaintext',
      }),
    ])
    await openInEditor(user, '安装命令', SHELL)
    const panel = await openProps(user)
    await expect(panel.getByRole('combobox', { name: '语言' })).toHaveValue('plaintext')

    const updateSpy = vi.spyOn(transport, 'updateSnippet')
    await user.click(panel.getByRole('button', { name: '恢复自动识别' }))

    await waitFor(() => expect(transport.rows[0].langId).toBe('shell'))
    await expect(panel.getByRole('combobox', { name: '语言' })).toHaveValue('shell')
    const patch = updateSpy.mock.calls.at(-1)?.[1] as Record<string, unknown>
    expect(patch).toMatchObject({ langId: 'shell' })
    expect(patch).not.toHaveProperty('content')
    expect(screen.getByRole('button', { name: /当前内容已保存到片段库/ })).toBeDisabled()

    // 重新打开：语言来自服务端，不会回到旧的纯文本
    await openInEditor(user, '安装命令', SHELL)
    const panelAgain = await openProps(user)
    await expect(panelAgain.getByRole('combobox', { name: '语言' })).toHaveValue('shell')
    expect(transport.rows[0].content).toBe(SHELL)
  })

  it('「恢复自动识别」的保存失败：明确提示，并恢复为上次保存的语言', async () => {
    const user = userEvent.setup()
    renderApp([
      makeApiSnippet({
        id: 'c1',
        kind: 'command',
        title: '安装命令',
        content: SHELL,
        langId: 'plaintext',
      }),
    ])
    await openInEditor(user, '安装命令', SHELL)
    const panel = await openProps(user)

    transport.failNext = { status: 500, code: 'INTERNAL', message: '服务器开小差了' }
    await user.click(panel.getByRole('button', { name: '恢复自动识别' }))

    const notice = await screen.findByRole('status')
    expect(notice).toHaveTextContent(/语言保存失败/)
    await waitFor(() =>
      expect(panel.getByRole('combobox', { name: '语言' })).toHaveValue('plaintext'),
    )
    // 回到手动状态：自动识别不会在失败后又把界面改成 shell
    expect(panel.getByRole('button', { name: '恢复自动识别' })).toBeInTheDocument()
    // 越过识别防抖（400ms）：确认自动识别没有在失败后重新接管
    await new Promise((resolve) => setTimeout(resolve, 700))
    await expect(panel.getByRole('combobox', { name: '语言' })).toHaveValue('plaintext')
    expect(transport.rows[0].langId).toBe('plaintext')
    expect(getDoc()).toBe(SHELL)
  })
})

describe('恢复自动识别后继续改正文', () => {
  const PYTHON = 'import os\n\ndef main():\n    print(os.name)\n'
  // 不带占位符：换成 Python 后保存不会触发「占位符被填值」的确认
  const INSTALL = 'curl -sfL https://get.k3s.io | sh -s -'

  /** 让语言 PATCH 停在半路，直到测试手动放行 */
  function holdUpdates(fail = false) {
    const original = transport.updateSnippet.bind(transport)
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.spyOn(transport, 'updateSnippet').mockImplementation(async (id, patch) => {
      await gate
      if (fail) throw new CloudApiError(500, 'INTERNAL', '服务器开小差了')
      return original(id, patch)
    })
    return () => release()
  }

  async function restoreAutoThenEdit(user: User) {
    await openInEditor(user, '安装命令', INSTALL)
    const panel = await openProps(user)
    const lang = panel.getByRole('combobox', { name: '语言' })
    await user.click(panel.getByRole('button', { name: '恢复自动识别' }))
    await waitFor(() => expect(lang).toHaveValue('shell'))
    // 语言 PATCH 还没返回时改正文：防抖后的识别给出新语言
    setDoc(PYTHON)
    await waitFor(() => expect(lang).toHaveValue('python'), { timeout: 3000 })
    return lang
  }

  const seed = () =>
    renderApp([
      makeApiSnippet({
        id: 'c1',
        kind: 'command',
        title: '安装命令',
        content: INSTALL,
        langId: 'plaintext',
      }),
    ])

  it('晚到的成功响应不把新内容的识别结果改回旧值，随后保存正文提交的是新语言', async () => {
    const user = userEvent.setup()
    seed()
    const release = holdUpdates()
    const lang = await restoreAutoThenEdit(user)

    release()
    await waitFor(() => expect(transport.rows[0].langId).toBe('shell'))
    await new Promise((resolve) => setTimeout(resolve, 50))
    await expect(lang).toHaveValue('python')
    expect(transport.rows[0].content).toBe(INSTALL)

    await user.click(screen.getByRole('button', { name: /^保存修改/ }))
    await waitFor(() => expect(transport.rows[0].content).toBe(PYTHON))
    expect(transport.rows[0].langId).toBe('python')
    await expect(lang).toHaveValue('python')
  })

  it('晚到的失败响应只提示，不把界面回滚到旧语言', async () => {
    const user = userEvent.setup()
    seed()
    const release = holdUpdates(true)
    const lang = await restoreAutoThenEdit(user)

    release()
    const notice = await screen.findByRole('status')
    expect(notice).toHaveTextContent(/语言保存失败/)
    expect(notice).toHaveTextContent(/保存正文时会一并提交当前语言/)
    await expect(lang).toHaveValue('python')
    expect(transport.rows[0].langId).toBe('plaintext')
    expect(getDoc()).toBe(PYTHON)
  })
})

describe('切换片段与历史语言', () => {
  it('快速在 Markdown Prompt 与纯文本 Prompt 之间切换：高亮不残留，正文不变', async () => {
    const user = userEvent.setup()
    renderApp([
      savedPrompt({ id: 'md', title: 'Markdown 提示' }),
      savedPrompt({ id: 'plain', title: '纯文本提示', langId: 'plaintext' }),
    ])

    await openInEditor(user, 'Markdown 提示', MARKDOWN)
    await waitFor(() =>
      expect(
        highlightedTokens(document.querySelector('.editor-view') as HTMLElement).length,
      ).toBeGreaterThan(0),
    )

    // 打开纯文本 Prompt：编辑器和片段库预览都不应残留上一条的 Markdown 高亮
    await openInEditor(user, '纯文本提示', MARKDOWN)
    await waitFor(() =>
      expect(highlightedTokens(document.querySelector('.editor-view') as HTMLElement)).toEqual([]),
    )
    expect(getDoc()).toBe(MARKDOWN)
    await openLibrary(user)
    await user.click(screen.getByRole('button', { name: /^纯文本提示/ }))
    const detail = await screen.findByRole('article')
    expect(detail.querySelector('.detail-meta')).toHaveTextContent('纯文本')
    await waitFor(() => expect(highlightedTokens(detail)).toEqual([]))

    // 再切回 Markdown：高亮恢复，正文仍逐字一致
    await openInEditor(user, 'Markdown 提示', MARKDOWN)
    await waitFor(() =>
      expect(
        highlightedTokens(document.querySelector('.editor-view') as HTMLElement).length,
      ).toBeGreaterThan(0),
    )
    expect(getDoc()).toBe(MARKDOWN)
  })

  it('历史数据里 Prompt 带着 shell 语言时按纯文本处理，不强行开 Markdown', async () => {
    const user = userEvent.setup()
    renderApp([savedPrompt({ id: 'legacy', title: '历史提示', langId: 'shell' })])
    await openInEditor(user, '历史提示', MARKDOWN)
    const panel = await openProps(user)
    await expect(panel.getByRole('combobox', { name: '语言' })).toHaveValue('plaintext')
    await waitFor(() =>
      expect(highlightedTokens(document.querySelector('.editor-view') as HTMLElement)).toEqual([]),
    )
    // 打开/编辑不会把历史值批量改写成 Markdown
    expect(transport.rows[0].langId).toBe('shell')
    expect(getDoc()).toBe(MARKDOWN)
  })
})
