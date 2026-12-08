/**
 * App 级别的行为测试：关注「用户看到什么、点了会发生什么」。
 * 这一层覆盖设计文档里的核心契约——保存结果以实际落盘为准、复制结果以实际写入剪贴板为准、
 * 编辑身份只被明确的动作改变、未保存时离开先确认，以及弹窗的焦点进出。
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../src/App'
import { HelpDialog } from '../../src/components/HelpDialog'

const K3S = [
  "curl -sfL https://get.k3s.io | K3S_TOKEN='YOUR_TOKEN' sh -s - server \\",
  '  --server https://10.10.0.11:6443 \\',
  '  --node-ip 10.10.0.12 \\',
  '  --advertise-address 10.10.0.12 \\',
  '  --flannel-iface eth1',
].join('\n')
const PROMPT = '请用 {{语言}} 写一段说明，面向 {{读者}}。'

const PREFS_KEY = 'vimpaste.prefs.v1'
const HISTORY_KEY = 'vimpaste.history.v1'
const VARFILL_KEY = 'vimpaste.varfill.v1'

function setDoc(text: string) {
  window.__vimpaste?.setDoc(text)
}

function getDoc(): string {
  return window.__vimpaste?.getDoc() ?? ''
}

function stored<T = Record<string, unknown>>(): T[] {
  return JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '[]') as T[]
}

/**
 * 保存按钮的无障碍名称随去向变化：新片段=「保存到片段库」、编辑中=「保存修改到「标题」」；
 * 已保存时按钮禁用，名称说明「当前内容已保存到片段库」。
 */
const SAVE_BTN_NAME = /^保存(到片段库|修改)/
const SAVED_BTN_NAME = /当前内容已保存到片段库/

/** 可操作的保存按钮（新片段 / 编辑中两态）；已保存态请用 savedSaveBtn() */
function saveBtn(): HTMLElement {
  return screen.getByRole('button', { name: SAVE_BTN_NAME })
}

/** 已保存态的保存按钮（禁用，无障碍名称说明内容已入库） */
function savedSaveBtn(): HTMLElement {
  return screen.getByRole('button', { name: SAVED_BTN_NAME })
}

/**
 * 首次保存会先弹命名框（预填建议标题）：这里按回车确认。
 * 编辑已有片段时没有这个框，函数直接返回。
 */
async function confirmNamePopover(user: ReturnType<typeof userEvent.setup>) {
  const popover = document.querySelector('.save-name-popover')
  if (!popover) return
  await user.keyboard('{Enter}')
  await waitFor(() => expect(document.querySelector('.save-name-popover')).toBeNull())
}

/** 保存前的疑似凭据确认（内容命中检测时）：选「仍然保存」 */
async function confirmRiskIfAsked(user: ReturnType<typeof userEvent.setup>) {
  const dialog = screen.queryByRole('dialog', { name: '保存前确认' })
  if (!dialog) return
  await user.click(within(dialog).getByRole('button', { name: '仍然保存' }))
}

/** 保存入口之后的收尾：先过疑似凭据确认，再过命名框 */
async function finishSave(user: ReturnType<typeof userEvent.setup>) {
  await confirmRiskIfAsked(user)
  await confirmNamePopover(user)
}

/**
 * 点保存：先等它真的可点（setDoc 的内容落到 React 状态后才由「已保存」变回可操作）。
 * 少了这一步，点击会落在禁用按钮上被静默吞掉。
 */
async function clickSave(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(() => expect(saveBtn()).toBeEnabled())
  await user.click(saveBtn())
  await finishSave(user)
}

/** 打开片段库并等待页面出现（导航上的名称带条数：片段库 3） */
async function openLibrary(user: ReturnType<typeof userEvent.setup>) {
  const nav = screen.getByRole('navigation', { name: '全局导航' })
  await user.click(within(nav).getByRole('button', { name: /^片段库/ }))
  return await screen.findByRole('heading', { name: '片段库' })
}

/** 片段库里「回编辑器」：全局导航的链接（返回后编辑器内容保持） */
async function openEditor(user: ReturnType<typeof userEvent.setup>) {
  const nav = screen.getByRole('navigation', { name: '全局导航' })
  await user.click(within(nav).getByRole('button', { name: '编辑器' }))
}

/** 确认清空编辑器（显式的「开始新片段」边界）：桌面在全局「新建 ▾」菜单里 */
async function clearEditor(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: '新建' }))
  await user.click(screen.getByRole('menuitem', { name: '清空编辑器' }))
  await user.click(screen.getByRole('button', { name: '确认清空全部内容' }))
}

async function openSettings(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: '设置' }))
  return screen.getByRole('dialog', { name: '设置' })
}

async function openProps(user: ReturnType<typeof userEvent.setup>) {
  // 编辑条在正文为空时隐藏：等它出现（setDoc 的内容落到 React 状态之后）
  const toggle = await waitFor(() => screen.getByRole('button', { name: '属性' }))
  await user.click(toggle)
  const panel = document.querySelector('.side-panel') as HTMLElement
  return within(panel)
}

/** 新建一条 Prompt（与全局导航共用的「新建」入口） */
async function startPrompt(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: '新建' }))
  await user.click(screen.getByRole('menuitem', { name: '新建 Prompt' }))
}

/** 让所有写入都失败：模拟浏览器存储已满 / 被禁用 */
function breakStorage() {
  return vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
  })
}

/** 让 Clipboard API 与降级复制都失败 */
function breakClipboard() {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn().mockRejectedValue(new Error('NotAllowedError')) },
  })
  document.execCommand = vi.fn(() => false) as typeof document.execCommand
}

beforeEach(() => {
  localStorage.clear()
  window.location.hash = ''
  delete document.documentElement.dataset.theme
  document.documentElement.style.removeProperty('--editor-font-size')
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('App 基础渲染与可访问性', () => {
  it('渲染品牌、全局导航、隐私状态与可访问名称', () => {
    render(<App />)
    expect(screen.getByRole('button', { name: 'VimPaste' })).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: '全局导航' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '编辑器' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: /^片段库/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '设置' })).toBeInTheDocument()
    // 匿名版：内容只在这台设备上
    expect(document.querySelector('.statusbar .privacy')).toHaveTextContent('仅本机 · 不上传')
    // 手动保存模型：编辑器为空时保存与复制都不可用
    expect(screen.getByRole('button', { name: '复制' })).toBeDisabled()
    expect(saveBtn()).toBeDisabled()
    // 上下文栏不再有独立的「清空」按钮：它收在全局「新建 ▾」菜单里
    expect(screen.queryByRole('button', { name: '清空编辑器' })).not.toBeInTheDocument()
    // 正文为空时编辑条里的语言、自动识别、折行隐藏；「属性」入口仍在
    expect(screen.queryByRole('combobox', { name: '语言' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '折行' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '属性' })).toBeInTheDocument()
    // 占位符数量为零时，导航收起（不留两个灰按钮占位）
    expect(screen.queryByRole('group', { name: '占位符导航' })).not.toBeInTheDocument()
    // 默认 Vim 模式：状态栏显示 NORMAL
    expect(screen.getByLabelText('编辑器模式：NORMAL')).toBeInTheDocument()
    expect(document.querySelector('.statusbar')).toHaveTextContent('行 1 · 列 1')
  })

  it('第一次输入后编辑条出现；空态的主按钮是中性描边禁用态', async () => {
    render(<App />)
    const copy = screen.getByRole('button', { name: '复制' })
    expect(copy).toBeDisabled()
    expect(copy).toHaveClass('outline')
    expect(copy).not.toHaveClass('primary')

    setDoc(K3S)
    expect(await waitFor(() => screen.getByRole('combobox', { name: '语言' }))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '折行' })).toBeInTheDocument()
  })

  it('空白编辑器显示空态：粘贴入口、新建 Prompt 与隐私说明', () => {
    render(<App />)
    expect(screen.getByRole('heading', { name: '粘贴或输入命令' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '粘贴内容' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '新建 Prompt' })).toBeInTheDocument()
    expect(screen.getByText('内容只在这台设备上处理，不上传')).toBeInTheDocument()
    expect(screen.getByText(/也可以直接按/)).toHaveTextContent('Ctrl/Cmd+V')
    expect(document.querySelector('.context-bar')).toHaveTextContent('新建命令')
  })

  it('空态在 Vim Normal 下写明键位，并可一键切到普通编辑器（焦点回到正文）', async () => {
    const user = userEvent.setup()
    render(<App />)
    const line = screen.getByText(/Vim 键位 · 按/)
    expect(line).toHaveTextContent('按 i 开始输入')
    // Vim 的 p 粘贴的是内部寄存器，不是系统剪贴板：不能教用户按 p 粘贴
    expect(line).not.toHaveTextContent('按 p')

    await user.click(screen.getByRole('button', { name: '切换到普通编辑器' }))
    expect(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}').editorMode).toBe('standard')
    // 切换后首行提示消失，状态栏徽标不再是 NORMAL
    expect(screen.queryByText(/Vim 键位 · 按/)).not.toBeInTheDocument()
    expect(screen.getByLabelText('编辑器模式：—')).toBeInTheDocument()
    // 焦点回到正文：接着就能打字
    await waitFor(() => expect(document.querySelector('.cm-content')).toHaveFocus())
  })

  it('状态栏的模式徽标是按钮：点开就是三种键位的单选菜单', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: '编辑器模式：NORMAL' }))
    const menu = screen.getByRole('menu', { name: '编辑器键位' })
    expect(within(menu).getByRole('menuitemradio', { name: 'Vim' })).toBeChecked()
    await user.click(within(menu).getByRole('menuitemradio', { name: 'Emacs' }))
    expect(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}').editorMode).toBe('emacs')
    expect(screen.getByLabelText('编辑器模式：EMACS')).toBeInTheDocument()
  })

  it('切换颜色主题：同步 html[data-theme] 并持久化（偏好不含编辑内容）', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<App />)
    let dialog = await openSettings(user)
    const systemRadio = within(dialog).getByRole('radio', { name: '跟随系统' })
    // 没选过主题：默认「跟随系统」（测试环境里系统是深色）
    expect(systemRadio).toBeChecked()
    expect(document.documentElement.dataset.theme).toBe('dark')

    await user.click(within(dialog).getByRole('radio', { name: '雾灰浅色' }))
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}').theme).toBe('light')

    setDoc(K3S)
    // 编辑内容不允许出现在偏好键里（片段内容按功能要求存放在片段库键中）
    expect(localStorage.getItem(PREFS_KEY) ?? '').not.toContain('YOUR_TOKEN')

    // "刷新"：重挂载后主题保留
    unmount()
    render(<App />)
    dialog = await openSettings(user)
    expect(within(dialog).getByRole('radio', { name: '雾灰浅色' })).toBeChecked()
    expect(document.documentElement.dataset.theme).toBe('light')
    await user.click(within(dialog).getByRole('radio', { name: '高对比' }))
    expect(document.documentElement.dataset.theme).toBe('contrast')
  })

  it('没有保存过主题时跟随系统明暗：系统是浅色就用雾灰浅色', () => {
    const original = window.matchMedia
    window.matchMedia = ((query: string) => ({
      matches: /prefers-color-scheme: light/.test(query),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia
    try {
      render(<App />)
      expect(document.documentElement.dataset.theme).toBe('light')
    } finally {
      window.matchMedia = original
    }
  })

  it('「跟随系统」时系统明暗一变就实时切换；选了具体主题就不再跟随', async () => {
    const user = userEvent.setup()
    const original = window.matchMedia
    /** 可手动触发 change 的媒体查询桩 */
    let prefersLight = false
    const listeners = new Set<(event: MediaQueryListEvent) => void>()
    window.matchMedia = ((query: string) => ({
      get matches() {
        if (/min-width:\s*1024px/.test(query)) return true
        return /prefers-color-scheme: light/.test(query) && prefersLight
      },
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) =>
        listeners.add(listener),
      removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) =>
        listeners.delete(listener),
      dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia
    try {
      render(<App />)
      expect(document.documentElement.dataset.theme).toBe('dark')

      // 系统切到浅色：无需重开应用，界面立刻跟着变
      const emit = () =>
        listeners.forEach((listener) =>
          listener({ type: 'change', matches: prefersLight } as unknown as MediaQueryListEvent),
        )
      prefersLight = true
      emit()
      await waitFor(() => expect(document.documentElement.dataset.theme).toBe('light'))

      // 选了具体主题：不再跟随系统
      const dialog = await openSettings(user)
      await user.click(within(dialog).getByRole('radio', { name: '高对比' }))
      prefersLight = false
      emit()
      expect(document.documentElement.dataset.theme).toBe('contrast')
      expect(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}').theme).toBe('contrast')
    } finally {
      window.matchMedia = original
    }
  })
})

describe('设置面板', () => {
  it('可打开、有对话框语义，含外观与键位两组；关闭后焦点回到「设置」', async () => {
    const user = userEvent.setup()
    render(<App />)
    const dialog = await openSettings(user)
    expect(within(dialog).getByRole('radio', { name: '跟随系统' })).toBeChecked()
    expect(within(dialog).getByRole('slider', { name: '字体大小' })).toHaveValue('14')
    // 字号旁有一行等宽预览
    expect(dialog.querySelector('.font-preview')).toHaveTextContent('curl -s')
    const keybindings = within(dialog).getByRole('radiogroup', { name: '编辑器键位' })
    expect(within(keybindings).getByRole('radio', { name: /Vim/ })).toBeChecked()
    expect(within(keybindings).getByRole('radio', { name: /普通编辑器/ })).not.toBeChecked()
    expect(within(keybindings).getByRole('radio', { name: /Emacs/ })).toBeInTheDocument()
    // 焦点进得去、出得来：打开时落在弹窗里，关闭后回到触发按钮
    expect(dialog.contains(document.activeElement)).toBe(true)
    await user.click(within(dialog).getByRole('button', { name: '关闭设置' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('切换键位模式：即时生效并持久化（偏好不含编辑内容）', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<App />)
    let dialog = await openSettings(user)
    await user.click(within(dialog).getByRole('radio', { name: /普通编辑器/ }))
    expect(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}').editorMode).toBe('standard')

    setDoc(K3S)
    // 编辑内容不允许出现在偏好键里（片段内容按功能要求存放在片段库键中）
    expect(localStorage.getItem(PREFS_KEY) ?? '').not.toContain('YOUR_TOKEN')
    expect(localStorage.getItem(PREFS_KEY) ?? '').not.toContain('k3s')
    unmount()

    // "刷新"：重挂载后键位模式保留（状态栏不再显示 Vim 模式徽章）
    render(<App />)
    expect(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}').editorMode).toBe('standard')
    expect(screen.getByLabelText('编辑器模式：—')).toBeInTheDocument()

    // 切回 Vim
    dialog = await openSettings(user)
    await user.click(within(dialog).getByRole('radio', { name: /Vim/ }))
    expect(screen.getByLabelText('编辑器模式：NORMAL')).toBeInTheDocument()
  })

  it('调整字体大小：CSS 变量即时生效并持久化，越界值被钳制', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<App />)
    let dialog = await openSettings(user)
    fireEvent.change(within(dialog).getByRole('slider', { name: '字体大小' }), {
      target: { value: '18' },
    })
    await waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--editor-font-size')).toBe('18px')
    })
    expect(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}').fontSize).toBe(18)

    unmount()
    render(<App />)
    expect(document.documentElement.style.getPropertyValue('--editor-font-size')).toBe('18px')

    // 越界值被钳制到允许范围
    dialog = await openSettings(user)
    fireEvent.change(within(dialog).getByRole('slider', { name: '字体大小' }), {
      target: { value: '99' },
    })
    await waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--editor-font-size')).toBe('20px')
    })
  })

  it('长行折行：编辑条上的开关，开了之后持久化', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<App />)
    // 编辑条在正文为空时隐藏：先写点内容
    setDoc(K3S)
    const wrap = await waitFor(() => screen.getByRole('button', { name: '折行' }))
    expect(wrap).toHaveAttribute('aria-pressed', 'false')
    await user.click(wrap)
    expect(wrap).toHaveAttribute('aria-pressed', 'true')
    expect(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}').lineWrap).toBe(true)

    unmount()
    render(<App />)
    setDoc(K3S)
    expect(await waitFor(() => screen.getByRole('button', { name: '折行' }))).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })
})

describe('首次提示与帮助面板', () => {
  it('首次使用提示显示核心流程且可关闭（持久化）', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<App />)
    expect(screen.getByText(/粘贴命令 →/)).toHaveTextContent(']v')
    expect(screen.getByText(']v')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '关闭提示' }))
    unmount()
    render(<App />)
    expect(screen.queryByText(/粘贴命令 →/)).not.toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}').hintDismissed).toBe(true)
  })

  it('非 Vim 键位不提示 ]v，改成按钮的说法', async () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ editorMode: 'standard' }))
    render(<App />)
    expect(screen.queryByText(']v')).not.toBeInTheDocument()
    expect(screen.getByText(/用「下一个占位符」定位变量/)).toBeInTheDocument()
  })

  it('帮助面板从设置进入：优先当前键位与复制保存，可关闭', async () => {
    const user = userEvent.setup()
    render(<App />)
    const settings = await openSettings(user)
    await user.click(within(settings).getByRole('button', { name: '快捷键帮助' }))
    const dialog = screen.getByRole('dialog', { name: '快捷键与使用帮助' })
    expect(dialog).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: '设置' })).not.toBeInTheDocument()
    expect(within(dialog).getByRole('heading', { name: '复制与保存' })).toBeInTheDocument()
    expect(within(dialog).getByText('Ctrl/Cmd+Enter')).toBeInTheDocument()
    // 当前键位（Vim）的按键表默认展开，其它键位折叠
    expect(dialog.querySelector('details.help-fold[open]')).toHaveTextContent('Vim 模式按键')
    const emacs = [...dialog.querySelectorAll('details.help-fold')].find((el) =>
      el.textContent?.includes('Emacs 模式按键'),
    ) as HTMLDetailsElement
    expect(emacs).not.toHaveAttribute('open')
    await user.click(within(dialog).getByRole('button', { name: '关闭帮助' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('匿名构建的帮助面板不提收藏夹，隐私说明写明无后端', () => {
    render(<HelpDialog open onClose={() => {}} editorMode="vim" />)
    expect(screen.queryByText(/收藏夹/)).not.toBeInTheDocument()
    expect(screen.getByText(/无后端、无账号、无统计/)).toBeInTheDocument()
  })

  it('登录版帮助面板说明收藏夹管理；隐私说明按登录状态切换', () => {
    render(<HelpDialog open onClose={() => {}} editorMode="vim" cloudMode loggedIn />)
    expect(screen.getByText('收藏夹', { selector: 'summary' })).toBeInTheDocument()
    expect(screen.getByText(/把条目移动到收藏夹/)).toBeInTheDocument()
    expect(screen.getByText(/default 是系统收藏夹/)).toBeInTheDocument()
    expect(screen.getByText(/标为「仅本机」的片段/)).toBeInTheDocument()
  })

  it('登录版未登录时：隐私说明说清「登录后才上传」', () => {
    render(<HelpDialog open onClose={() => {}} editorMode="vim" cloudMode loggedIn={false} />)
    expect(screen.getByText(/未登录时与本地版一样/)).toBeInTheDocument()
    expect(screen.queryByText(/收藏夹（自托管登录版）/)).not.toBeInTheDocument()
  })
})

describe('编辑内容与占位符', () => {
  it('写入 K3s 命令后出现占位符导航与计数，且可点击', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    await waitFor(() => {
      expect(screen.getByRole('group', { name: '占位符导航' })).toHaveTextContent('1 个待替换')
    })
    const prev = screen.getByRole('button', { name: '上一个占位符' })
    const next = screen.getByRole('button', { name: '下一个占位符' })
    expect(prev).toBeEnabled()
    expect(next).toBeEnabled()
    await user.click(next)
    // 跳转后占位符被选中（可直接替换）
    await waitFor(() => {
      const sel = window.__vimpaste?.getSelection()
      expect(sel?.to).toBeGreaterThan(sel?.from ?? 0)
    })
  })

  it('语言自动检测为 Shell（防抖后）；编辑条标出自动识别', async () => {
    render(<App />)
    setDoc(K3S)
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: '语言' })).toHaveValue('shell')
    })
    expect(document.querySelector('.lang-mode')).toHaveTextContent('自动识别')
  })

  it('手动选择语言后自动检测不再覆盖，可一键恢复自动识别', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    const select = await waitFor(() => screen.getByRole('combobox', { name: '语言' }))
    await user.selectOptions(select, 'json')
    expect(select).toHaveValue('json')
    expect(document.querySelector('.lang-mode')).toHaveTextContent('手动')
    await new Promise((r) => setTimeout(r, 700))
    expect(select).toHaveValue('json')

    await user.click(screen.getByRole('button', { name: '恢复自动识别' }))
    await waitFor(() => expect(select).toHaveValue('shell'), { timeout: 3000 })
  }, 10_000)

  it('清空编辑器：非空时先确认，确认后清空并开始新片段', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    await user.click(screen.getByRole('button', { name: '新建' }))
    await user.click(screen.getByRole('menuitem', { name: '清空编辑器' }))
    const dialog = screen.getByRole('dialog', { name: '清空编辑器？' })
    expect(dialog).toHaveTextContent('清空后无法找回')
    // 危险确认默认聚焦取消；此时内容仍在
    expect(within(dialog).getByRole('button', { name: '取消' })).toHaveFocus()
    expect(getDoc()).toBe(K3S)
    await user.click(within(dialog).getByRole('button', { name: '确认清空全部内容' }))
    expect(getDoc()).toBe('')
    expect(screen.getByRole('button', { name: '复制' })).toBeDisabled()
    expect(screen.getByRole('heading', { name: '粘贴或输入命令' })).toBeInTheDocument()
  })

  it('清空编辑器：本来就是空的就直接清，不弹确认框', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: '新建' }))
    await user.click(screen.getByRole('menuitem', { name: '清空编辑器' }))
    expect(screen.queryByRole('dialog', { name: '清空编辑器？' })).not.toBeInTheDocument()
    expect(getDoc()).toBe('')
  })

  it('清空确认框：Esc（cancel 事件）只关闭，内容原封不动', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    await waitFor(() => expect(saveBtn()).toBeEnabled())
    await user.click(screen.getByRole('button', { name: '新建' }))
    await user.click(screen.getByRole('menuitem', { name: '清空编辑器' }))
    const dialog = screen.getByRole('dialog', { name: '清空编辑器？' })
    // jsdom 不会替我们把 Esc 变成原生 dialog 的 cancel；这里直接派发该事件，
    // 验证的是我们自己的 cancel 处理。真实 Esc 与焦点归还由 e2e 覆盖。
    fireEvent(dialog, new Event('cancel', { cancelable: true }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(getDoc()).toBe(K3S)
  })
})

describe('复制与隐私', () => {
  function mockClipboard() {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    return writeText
  }

  it('复制内容与编辑器逐字一致；按钮与播报由同一个结果驱动', async () => {
    const user = userEvent.setup()
    const writeText = mockClipboard()
    render(<App />)
    const replaced = K3S.replace('YOUR_TOKEN', 'MY_TOKEN')
    setDoc(replaced)
    const copyBtn = screen.getByRole('button', { name: '复制' })
    await waitFor(() => expect(copyBtn).toBeEnabled())
    await user.click(copyBtn)
    expect(writeText.mock.calls).toHaveLength(1)
    expect(writeText.mock.calls[0][0]).toBe(replaced)
    expect(await screen.findByRole('status')).toHaveTextContent('已复制全部内容')
    // 按钮原位显示「已复制」（图标 + 文案都在 aria-hidden 里，名称仍是「复制」）
    expect(copyBtn).toHaveTextContent('已复制')
    expect(copyBtn).toHaveClass('success')
    // 说明里点出这份内容尚未保存
    expect(document.querySelector('.notice')).toHaveTextContent('尚未保存')
  })

  it('命令里还有占位符时照样复制原文，并就地说明还剩几处', async () => {
    const user = userEvent.setup()
    const writeText = mockClipboard()
    render(<App />)
    setDoc(K3S)
    await waitFor(() => expect(screen.getByRole('button', { name: '复制' })).toBeEnabled())
    await user.click(screen.getByRole('button', { name: '复制' }))
    expect(writeText.mock.calls[0][0]).toBe(K3S)
    expect(document.querySelector('.notice')).toHaveTextContent('还有 1 处占位符')
  })

  it('继续编辑后，「已复制」立即复位', async () => {
    const user = userEvent.setup()
    mockClipboard()
    render(<App />)
    setDoc(K3S)
    await waitFor(() => expect(screen.getByRole('button', { name: '复制' })).toBeEnabled())
    await user.click(screen.getByRole('button', { name: '复制' }))
    expect(screen.getByRole('button', { name: '复制' })).toHaveTextContent('已复制')
    setDoc(`${K3S}\n# 又加了一行`)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '复制' })).toHaveTextContent('复制全部'),
    )
  })

  it('剪贴板不可用：不说「已复制」，保留重试与手动复制的出路', async () => {
    const user = userEvent.setup()
    breakClipboard()
    render(<App />)
    setDoc(K3S)
    await waitFor(() => expect(screen.getByRole('button', { name: '复制' })).toBeEnabled())

    await user.click(screen.getByRole('button', { name: '复制' }))
    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent('复制失败，内容没有写入剪贴板')
    // 按钮原位提示失败并可重试；绝不显示「已复制」
    const copyBtn = screen.getByRole('button', { name: '复制' })
    expect(copyBtn).toHaveTextContent('复制失败，重试')
    expect(copyBtn).toHaveClass('failed')
    expect(document.body.textContent).not.toContain('已复制全部内容')
    // 内容还在编辑器里
    expect(getDoc()).toBe(K3S)

    // 恢复剪贴板后点「重试」：这次真的复制成功，失败提示被成功反馈替换
    const writeText = mockClipboard()
    await user.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByRole('status')).toHaveTextContent('已复制全部内容')
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: '关闭提示' })).not.toBeInTheDocument()
  })

  it('剪贴板不可用时，「全选正文」把焦点与选区交给编辑器供手动复制', async () => {
    const user = userEvent.setup()
    breakClipboard()
    render(<App />)
    setDoc(K3S)
    await waitFor(() => expect(screen.getByRole('button', { name: '复制' })).toBeEnabled())
    await user.click(screen.getByRole('button', { name: '复制' }))
    await screen.findByRole('status')
    await user.click(screen.getByRole('button', { name: '全选正文' }))
    const sel = window.__vimpaste?.getSelection()
    expect(sel?.from).toBe(0)
    expect(sel?.to).toBe(K3S.length)
    expect(document.activeElement?.closest('.cm-editor')).not.toBeNull()
  })

  it('编辑内容不进入偏好存储；刷新后编辑器为空、键位偏好保留', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<App />)
    setDoc(K3S)
    // 修改一个偏好（切换到普通编辑器模式）
    const dialog = await openSettings(user)
    await user.click(within(dialog).getByRole('radio', { name: /普通编辑器/ }))
    // 偏好键永远不含编辑内容（片段内容按功能要求存放在片段库键中）
    expect(localStorage.getItem(PREFS_KEY) ?? '').not.toContain('YOUR_TOKEN')
    expect(localStorage.getItem(PREFS_KEY) ?? '').not.toContain('k3s')
    unmount()

    // "刷新"：重新挂载全新实例，编辑器从空白开始
    render(<App />)
    expect(getDoc()).toBe('')
    expect(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}').editorMode).toBe('standard')
  })
})

describe('手动保存（唯一的入库入口）', () => {
  it('无自动保存：编辑不落盘；点「保存」写入；上下文栏在 未保存/已保存 间切换', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    // 不再有任何防抖自动保存：编辑后存储保持为空
    await new Promise((r) => setTimeout(r, 1900))
    expect(localStorage.getItem(HISTORY_KEY)).toBeNull()

    expect(document.querySelector('.context-bar')).toHaveTextContent('未保存')
    expect(saveBtn()).toBeEnabled()

    await clickSave(user)
    expect(await screen.findByRole('status')).toHaveTextContent('已保存到本机')
    expect(stored()[0].content).toBe(K3S)
    expect(document.querySelector('.context-bar')).toHaveTextContent('已保存')
    expect(document.querySelector('.context-bar')).not.toHaveTextContent('未保存')
    // 已保存且无修改：按钮回到禁用态，可见文字仍是「保存」，无障碍名称说明「已入库」
    expect(savedSaveBtn()).toBeDisabled()
    expect(savedSaveBtn()).toHaveTextContent('保存')
    // 保存状态只在上下文栏出现一次：状态栏不再重复
    expect(document.querySelector('.statusbar .save-state')).toBeNull()
  })

  it('复制不写入片段库', async () => {
    const user = userEvent.setup()
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    })
    render(<App />)
    setDoc(K3S)
    await waitFor(() => expect(screen.getByRole('button', { name: '复制' })).toBeEnabled())
    await user.click(screen.getByRole('button', { name: '复制' }))
    expect(await screen.findByRole('status')).toHaveTextContent('已复制全部内容')
    expect(localStorage.getItem(HISTORY_KEY)).toBeNull()
  })

  it('Ctrl/Cmd+S 保存；无修改时按键不重复写入', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    await waitFor(() => expect(saveBtn()).toBeEnabled())
    fireEvent.keyDown(window, { key: 's', ctrlKey: true })
    // 新片段：命名框弹出来，回车即保存
    await confirmNamePopover(user)
    await waitFor(() => expect(stored()).toHaveLength(1))

    // 无修改再按：不产生新条目，也不刷新 updatedAt
    const firstUpdatedAt = stored()[0].updatedAt
    fireEvent.keyDown(window, { key: 's', metaKey: true })
    expect(stored()).toHaveLength(1)
    expect(stored()[0].updatedAt).toBe(firstUpdatedAt)
  })

  it('类型已经选定时直接保存：Prompt 形态下保存的就是 Prompt', async () => {
    const user = userEvent.setup()
    render(<App />)
    await startPrompt(user)
    setDoc(PROMPT)
    await clickSave(user)
    expect(await screen.findByRole('status')).toHaveTextContent('已保存到本机')
    expect(stored<{ kind: string; langId: string }>()[0]).toMatchObject({
      kind: 'prompt',
      langId: 'markdown',
    })
    expect(document.querySelector('.statusbar')).toHaveTextContent('tokens（估算）')
  })

  it('草稿阶段切换类型保留正文，保存按切换后的类型入库', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(PROMPT)
    await waitFor(() => expect(saveBtn()).toBeEnabled())
    const props = await openProps(user)
    await user.selectOptions(props.getByRole('combobox', { name: '片段类型' }), 'prompt')
    expect(getDoc()).toBe(PROMPT)
    await clickSave(user)
    expect(stored<{ kind: string }>()[0].kind).toBe('prompt')
  })

  it('已保存片段可在属性面板改类型；再保存修改时不再询问', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    await clickSave(user)
    expect(stored<{ kind: string }>()[0].kind).toBe('command')

    setDoc(K3S.replace('YOUR_TOKEN', 'MY_TOKEN'))
    await waitFor(() => expect(saveBtn()).toBeEnabled())
    expect(saveBtn()).toHaveTextContent('保存修改')
    await user.click(saveBtn())
    // 只问一次疑似凭据（占位符被填了值），不再问保存去向
    const risk = screen.getByRole('dialog', { name: '保存前确认' })
    expect(risk).toHaveTextContent('原占位符的位置被填进了值')
    await user.click(within(risk).getByRole('button', { name: '仍然保存' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(await screen.findByRole('status')).toHaveTextContent(/^已保存对「curl/)

    const props = await openProps(user)
    await user.selectOptions(props.getByRole('combobox', { name: '片段类型' }), 'prompt')
    await waitFor(() => expect(stored<{ kind: string }>()[0].kind).toBe('prompt'))
    expect(document.querySelector('.statusbar')).toHaveTextContent('tokens（估算）')

    await user.selectOptions(props.getByRole('combobox', { name: '片段类型' }), 'command')
    await waitFor(() => expect(stored<{ kind: string }>()[0].kind).toBe('command'))
  })

  it('持续保存更新当前条目；清空后保存另一段内容产生新条目', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    await clickSave(user)
    setDoc(K3S.replace('YOUR_TOKEN', 'MY_TOKEN'))
    await clickSave(user)
    expect(stored()).toHaveLength(1)

    // 清空（确认框）→ 保存另一段内容 → 第二条
    await clearEditor(user)
    setDoc('docker run -d -p 80:80 nginx')
    await clickSave(user)
    const titles = stored<{ title: string }>().map((e) => e.title)
    expect(titles).toHaveLength(2)
    expect(titles.some((t) => t === 'docker run')).toBe(true)
    expect(titles.some((t) => t === 'curl · get.k3s.io | sh')).toBe(true)
  })

  it('编辑已有片段时粘贴新内容：保存写回原条目，不产生副本', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    await clickSave(user)
    // 真实粘贴（DOM paste 事件）+ 内容整体替换：粘贴不得改变正在编辑的条目
    const cmContent = document.querySelector('.cm-content')
    expect(cmContent).not.toBeNull()
    fireEvent(cmContent as Element, new Event('paste', { bubbles: true, cancelable: true }))
    setDoc('kubectl get nodes -o wide')

    // 身份不变：上下文栏仍是那一条的标题，按钮是「保存修改」
    await waitFor(() => expect(saveBtn()).toHaveTextContent('保存修改'))
    expect(document.querySelector('.context-bar')).not.toHaveTextContent('新建命令')
    await clickSave(user)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    const list = stored<{ title: string; content: string }>()
    expect(list).toHaveLength(1)
    expect(list[0].content).toBe('kubectl get nodes -o wide')
    expect(list[0].title.startsWith('curl')).toBe(true)
  })

  it('多条目时，粘贴后保存写回当前打开的条目，不影响其它条目', async () => {
    const user = userEvent.setup()
    render(<App />)
    const DOCKER = 'docker run -d -p 80:80 nginx'
    // 条目 A：K3S
    setDoc(K3S)
    await clickSave(user)
    // 条目 B：清空是显式的新片段边界
    await clearEditor(user)
    setDoc(DOCKER)
    await clickSave(user)

    // 打开 A，粘贴替换内容后保存
    await openLibrary(user)
    await user.click(screen.getByRole('button', { name: /^curl · get\.k3s\.io/ }))
    await user.click(screen.getByRole('button', { name: '在编辑器中打开' }))
    await waitFor(() => expect(getDoc()).toBe(K3S))
    const cmContent = document.querySelector('.cm-content')
    fireEvent(cmContent as Element, new Event('paste', { bubbles: true, cancelable: true }))
    setDoc(K3S.replace('YOUR_TOKEN', 'MY_TOKEN'))
    await clickSave(user)

    const list = stored<{ title: string; content: string }>()
    expect(list).toHaveLength(2)
    expect(list.find((e) => e.title === 'curl · get.k3s.io | sh')?.content).toBe(
      K3S.replace('YOUR_TOKEN', 'MY_TOKEN'),
    )
    expect(list.find((e) => e.title === 'docker run')?.content).toBe(DOCKER)
  })

  it('已保存片段的正文删到空再重输：保存的仍是这一条（身份只被明确的动作改变）', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    await clickSave(user)
    const title = stored<{ title: string }>()[0].title

    // 把正文删光：条目本身还在，编辑器说明情况并给出两条出路
    setDoc('')
    await screen.findByRole('heading', { name: '正文已清空' })
    expect(document.querySelector('.context-bar')).toHaveTextContent(title)
    expect(document.querySelector('.context-bar')).toHaveTextContent('内容已清空')
    expect(screen.getByRole('button', { name: '恢复已保存的内容' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '改为新建片段' })).toBeInTheDocument()
    // 空内容不可保存：按 Ctrl+S 得到原因，已保存的片段保持不变
    fireEvent.keyDown(window, { key: 's', ctrlKey: true })
    expect(await screen.findByRole('status')).toHaveTextContent(
      '内容为空，没有保存；已保存的片段保持不变',
    )
    expect(stored()).toHaveLength(1)

    // 重新输入后保存：仍是那一条（标题保留），不产生第二条
    setDoc(K3S.replace('YOUR_TOKEN', 'MY_TOKEN'))
    await waitFor(() => expect(saveBtn()).toHaveAccessibleName(`保存修改到「${title}」`))
    await clickSave(user)
    const list = stored<{ title: string; content: string }>()
    expect(list).toHaveLength(1)
    expect(list[0].title).toBe(title)
    expect(list[0].content).toBe(K3S.replace('YOUR_TOKEN', 'MY_TOKEN'))
  })

  it('正文清空后：「恢复已保存的内容」放回原文，「改为新建片段」解除关联', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    await clickSave(user)

    setDoc('')
    await user.click(await screen.findByRole('button', { name: '恢复已保存的内容' }))
    await waitFor(() => expect(getDoc()).toBe(K3S))
    expect(savedSaveBtn()).toBeInTheDocument()

    setDoc('')
    await user.click(await screen.findByRole('button', { name: '改为新建片段' }))
    expect(screen.getByRole('heading', { name: '粘贴或输入命令' })).toBeInTheDocument()
    expect(document.querySelector('.context-bar')).toHaveTextContent('新建命令')
    setDoc(K3S.replace('YOUR_TOKEN', 'ANOTHER'))
    await clickSave(user)
    expect(stored()).toHaveLength(2)
  })

  it('与最近一条内容相同：清空后再保存会独立创建新条目', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    await clickSave(user)
    await clearEditor(user)
    setDoc(K3S)
    await clickSave(user)
    expect(stored()).toHaveLength(2)
  })

  it('同一段正文按选定的类型分别保存：命令与 Prompt 各一条', async () => {
    const user = userEvent.setup()
    render(<App />)
    const BODY = '检查 {{target}} 的磁盘占用并给出清理建议'
    setDoc(BODY)
    await clickSave(user)
    await clearEditor(user)
    await startPrompt(user)
    setDoc(BODY)
    await clickSave(user)
    const list = stored<{ kind: string; content: string }>()
    expect(list).toHaveLength(2)
    expect(list.map((e) => e.kind).sort()).toEqual(['command', 'prompt'])
  })

  it('有未保存修改时打开另一条先确认：「保存并继续」先入库再载入', async () => {
    const user = userEvent.setup()
    render(<App />)
    // 先入库两条
    setDoc(K3S)
    await clickSave(user)
    await clearEditor(user)
    setDoc('docker run -d -p 80:80 nginx')
    await clickSave(user)

    // 修改当前条目（产生未保存修改），然后从片段库打开另一条
    setDoc('docker run -d -p 80:80 nginx --restart=always')
    await openLibrary(user)
    await user.click(screen.getByRole('button', { name: /^curl · get\.k3s\.io/ }))
    await user.click(screen.getByRole('button', { name: '在编辑器中打开' }))
    const dialog = screen.getByRole('dialog', { name: '有未保存的修改' })
    expect(dialog).toBeInTheDocument()
    // 初始焦点在「继续编辑」：回车不会丢东西
    expect(within(dialog).getByRole('button', { name: '继续编辑' })).toHaveFocus()
    await user.click(within(dialog).getByRole('button', { name: '保存并继续' }))

    // 修改先入库，随后载入 curl 条目
    expect(stored<{ content: string }>().some((e) => e.content.includes('--restart=always'))).toBe(
      true,
    )
    await waitFor(() => expect(getDoc()).toBe(K3S))
  })

  it('确认对话框选「放弃修改」：丢弃修改并继续；「继续编辑」原地不动', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    await clickSave(user)
    const CHANGED = K3S.replace('YOUR_TOKEN', 'CHANGED_TOKEN')
    setDoc(CHANGED)

    const openOther = async () => {
      await openLibrary(user)
      await user.click(screen.getByRole('button', { name: /^curl · get\.k3s\.io/ }))
      await user.click(screen.getByRole('button', { name: '在编辑器中打开' }))
      return screen.getByRole('dialog', { name: '有未保存的修改' })
    }

    let dialog = await openOther()
    await user.click(within(dialog).getByRole('button', { name: '继续编辑' }))
    // 继续编辑：内容原封不动，仍在编辑器里
    await waitFor(() => expect(getDoc()).toBe(CHANGED))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    dialog = await openOther()
    await user.click(within(dialog).getByRole('button', { name: '放弃修改' }))
    // 放弃：修改丢失，载入的是那一条已保存的版本
    await waitFor(() => expect(getDoc()).toBe(K3S))
    const list = stored<{ content: string }>()
    expect(list).toHaveLength(1)
    expect(list[0].content).toBe(K3S)
  })

  it('没有未保存修改时打开另一条不弹确认', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    await clickSave(user)
    await openLibrary(user)
    await user.click(screen.getByRole('button', { name: /^curl · get\.k3s\.io/ }))
    await user.click(screen.getByRole('button', { name: '在编辑器中打开' }))
    await waitFor(() => expect(getDoc()).toBe(K3S))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})

describe('保存结果以实际落盘为准', () => {
  it('超过单条上限：保存被拒并说明原因，内容留在编辑器里', async () => {
    const user = userEvent.setup()
    render(<App />)
    const huge = 'a'.repeat(100_001)
    setDoc(huge)
    await waitFor(() =>
      expect(document.querySelector('.context-bar')).toHaveTextContent('超过保存上限'),
    )
    // 按钮仍可点：点了会得到带出路的说明
    expect(saveBtn()).toBeEnabled()
    expect(saveBtn()).toHaveAccessibleName(/内容超过单条上限，无法保存/)
    await clickSave(user)

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('没能保存到片段库')
    expect(alert).toHaveTextContent('100,001 字符，超过单条上限 100,000 字符')
    expect(alert).toHaveTextContent('内容还在编辑器里，没有丢')
    expect(alert).toHaveTextContent('复制内容')
    expect(alert).toHaveTextContent('下载为文件')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(localStorage.getItem(HISTORY_KEY)).toBeNull()
    expect(getDoc()).toBe(huge)

    // 改回上限以内：失败说明随之收起
    setDoc('echo ok')
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })

  it('本机存储写入失败：不显示成功、不丢草稿，「重试保存」可用', async () => {
    const user = userEvent.setup()
    const broken = breakStorage()
    render(<App />)
    setDoc(K3S)
    await clickSave(user)

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('没能保存到片段库')
    expect(alert).toHaveTextContent('本机浏览器存储写入失败')
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    // 保存按钮仍是「保存到片段库」：这份内容还没有入库
    expect(saveBtn()).toHaveTextContent('保存到片段库')
    expect(getDoc()).toBe(K3S)

    // 存储恢复后重试：这次真的写进去了
    broken.mockRestore()
    await user.click(within(alert).getByRole('button', { name: '重试保存' }))
    await finishSave(user)
    expect(await screen.findByRole('status')).toHaveTextContent('已保存到本机')
    expect(stored()[0].content).toBe(K3S)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('保存失败时可以把内容复制出去', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    breakStorage()
    render(<App />)
    setDoc(K3S)
    await clickSave(user)
    await user.click(within(screen.getByRole('alert')).getByRole('button', { name: '复制内容' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(K3S))
  })

  it('「保存并继续」要等写入成功才导航：写失败留在编辑器里处理', async () => {
    const user = userEvent.setup()
    render(<App />)
    // 先入库一条，再在编辑器里准备另一段未保存的内容
    setDoc(K3S)
    await clickSave(user)
    await clearEditor(user)
    const DRAFT = 'kubectl get nodes -o wide'
    setDoc(DRAFT)
    await waitFor(() => expect(saveBtn()).toBeEnabled())

    // 存储坏掉后从片段库打开已保存的那条
    const broken = breakStorage()
    await openLibrary(user)
    await user.click(screen.getByRole('button', { name: /^curl · get\.k3s\.io/ }))
    await user.click(screen.getByRole('button', { name: '在编辑器中打开' }))
    await user.click(
      within(screen.getByRole('dialog', { name: '有未保存的修改' })).getByRole('button', {
        name: '保存并继续',
      }),
    )
    await finishSave(user)

    // 写失败：回到编辑器、草稿原样保留、失败说明可见；没有载入另一条
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('没能保存到片段库'))
    expect(getDoc()).toBe(DRAFT)
    expect(screen.queryByRole('heading', { name: '片段库' })).not.toBeInTheDocument()
    expect(stored()).toHaveLength(1)

    // 存储恢复后重试成功：草稿入库，不会悄悄跳走
    broken.mockRestore()
    await user.click(within(screen.getByRole('alert')).getByRole('button', { name: '重试保存' }))
    await finishSave(user)
    expect(await screen.findByRole('status')).toHaveTextContent('已保存到本机')
    expect(stored()).toHaveLength(2)
    expect(getDoc()).toBe(DRAFT)
  })

  it('片段库已满：命名框里就说明会清退哪一条，确认后才写入', async () => {
    const user = userEvent.setup()
    const now = Date.now()
    localStorage.setItem(
      HISTORY_KEY,
      JSON.stringify(
        Array.from({ length: 30 }, (_, i) => ({
          id: `a${i}`,
          title: `在用 ${i}`,
          content: `content-${i}`,
          langId: 'plaintext',
          createdAt: now,
          // i 越大越旧：最久未更新的是「在用 29」
          updatedAt: now - i * 1000,
          // 最旧的那条置顶：它不参与清退，候选顺延到「在用 28」
          pinned: i === 29,
        })),
      ),
    )
    render(<App />)
    setDoc('echo new one')
    await waitFor(() => expect(saveBtn()).toBeEnabled())
    // 属性面板提前说明会清退谁（置顶的「在用 29」不在候选里）
    const props = await openProps(user)
    expect(props.getByText(/片段库已满/)).toHaveTextContent('在用 28')

    // 清退说明并进同一个命名框，不再连弹两次
    await user.click(saveBtn())
    const popover = document.querySelector('.save-name-popover') as HTMLElement
    expect(popover).toHaveTextContent(
      '片段库已满（上限 30 条）：保存后会把最久未更新的「在用 28」移入回收站，30 天内可恢复。',
    )
    // 不确认就不动任何东西
    await user.click(within(popover).getByRole('button', { name: '取消' }))
    expect(stored()).toHaveLength(30)
    expect(stored().some((e) => e.title === '在用 28')).toBe(true)

    await user.click(saveBtn())
    await user.click(
      within(document.querySelector('.save-name-popover') as HTMLElement).getByRole('button', {
        name: '移入回收站并保存',
      }),
    )
    const list = stored<{ title: string; deletedAt?: number | null }>()
    // 在用条目仍是 30 条；被清退的那条带着墓碑留在存储里，没有被抹掉
    expect(list.filter((e) => e.deletedAt == null)).toHaveLength(30)
    expect(list).toHaveLength(31)
    expect(list.find((e) => e.title === '在用 28')?.deletedAt).toEqual(expect.any(Number))
    // 置顶的最旧条目安然无恙
    expect(list.find((e) => e.title === '在用 29')?.deletedAt).toBeNull()
    expect(list.some((e) => e.title.startsWith('echo new one') && e.deletedAt == null)).toBe(true)
    expect(await screen.findByRole('status')).toHaveTextContent(
      '已保存到本机，并把最早的「在用 28」移入回收站',
    )

    // 回收站里看得到它（匿名版不标「未同步」）
    await openLibrary(user)
    await user.click(screen.getByRole('button', { name: /^回收站（1 条）/ }))
    expect(await screen.findByRole('heading', { name: '回收站' })).toBeInTheDocument()
    const trashList = screen.getByRole('region', { name: '回收站列表' })
    expect(within(trashList).getByRole('button', { name: '恢复「在用 28」' })).toBeInTheDocument()
    expect(screen.queryByLabelText('尚未同步到服务器')).not.toBeInTheDocument()
  })

  it('片段库已满且全部置顶：不清退，命名框说明原因并只留「取消」', async () => {
    const user = userEvent.setup()
    const now = Date.now()
    localStorage.setItem(
      HISTORY_KEY,
      JSON.stringify(
        Array.from({ length: 30 }, (_, i) => ({
          id: `a${i}`,
          title: `在用 ${i}`,
          content: `content-${i}`,
          langId: 'plaintext',
          createdAt: now,
          updatedAt: now - i * 1000,
          pinned: true,
        })),
      ),
    )
    render(<App />)
    setDoc('echo new one')
    await waitFor(() => expect(saveBtn()).toBeEnabled())

    await user.click(saveBtn())
    const popover = document.querySelector('.save-name-popover') as HTMLElement
    expect(popover).toHaveTextContent('每一条都已置顶')
    expect(popover).toHaveTextContent('请先取消置顶，或删除一条')
    // 没有可清退的条目：命名框里没有「保存」按钮，只有取消
    expect(within(popover).queryByRole('button', { name: /并保存/ })).not.toBeInTheDocument()
    expect(within(popover).getByRole('button', { name: '取消' })).toHaveFocus()

    await user.click(within(popover).getByRole('button', { name: '取消' }))
    // 一条都没动：没有新条目落盘，也没有条目被清退
    const list = stored<{ title: string; deletedAt?: number | null }>()
    expect(list).toHaveLength(30)
    expect(list.every((e) => e.deletedAt == null)).toBe(true)
  })
})

describe('Prompt 变量：填充并复制', () => {
  function mockClipboard() {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    return writeText
  }

  async function openVars(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: '填充变量' }))
    return within(document.querySelector('.side-panel') as HTMLElement)
  }

  it('替换变量后复制，模板原文不变；没填完也能复制（默认保留原占位符）', async () => {
    const user = userEvent.setup()
    const writeText = mockClipboard()
    render(<App />)
    await startPrompt(user)
    setDoc(PROMPT)
    const panel = await openVars(user)
    expect(panel.getByText('已填写 0/2')).toBeInTheDocument()
    const fillBtn = panel.getByRole('button', { name: '填充并复制' })
    // 部分填写也可用
    expect(fillBtn).toBeEnabled()

    await user.type(panel.getByRole('textbox', { name: '变量 语言 的值' }), 'Go')
    expect(panel.getByText('已填写 1/2')).toBeInTheDocument()
    // 复制前可预览替换结果
    await user.click(panel.getByText('预览替换结果'))
    expect(panel.getByText('请用 Go 写一段说明，面向 {{读者}}。')).toBeInTheDocument()

    await user.click(fillBtn)
    expect(writeText).toHaveBeenCalledWith('请用 Go 写一段说明，面向 {{读者}}。')
    expect(await screen.findByRole('status')).toHaveTextContent('已复制填充后的内容')
    // 模板原文保持原值
    expect(getDoc()).toBe(PROMPT)
  })

  it('部分填写：就地选择「留空」，选择记进偏好，原文仍不变', async () => {
    const user = userEvent.setup()
    const writeText = mockClipboard()
    render(<App />)
    await startPrompt(user)
    setDoc(PROMPT)
    const panel = await openVars(user)
    await user.type(panel.getByRole('textbox', { name: '变量 语言 的值' }), 'Go')
    await user.click(panel.getByRole('radio', { name: /留空/ }))
    await user.click(panel.getByRole('button', { name: '填充并复制' }))

    expect(writeText).toHaveBeenCalledWith('请用 Go 写一段说明，面向 。')
    expect(getDoc()).toBe(PROMPT)
    // 选择记进非敏感偏好；填写的值不落盘
    expect(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}')).toMatchObject({
      unfilledStrategy: 'blank',
    })
    expect(localStorage.getItem(VARFILL_KEY)).toBeNull()
  })

  it('桌面上下文栏的主按钮是「填充并复制 · x/y」：没填完时打开面板并聚焦第一个未填字段', async () => {
    const user = userEvent.setup()
    mockClipboard()
    render(<App />)
    await startPrompt(user)
    setDoc(PROMPT)
    const primary = await screen.findByRole('button', { name: /^填充并复制（已填写/ })
    expect(primary).toHaveTextContent('填充并复制 · 0/2')
    // 「复制原模板」降为次要按钮
    expect(screen.getByRole('button', { name: '复制原模板' })).toBeInTheDocument()

    await user.click(primary)
    let panel = within(document.querySelector('.side-panel') as HTMLElement)
    await user.type(panel.getByRole('textbox', { name: '变量 语言 的值' }), 'Go')
    await user.click(screen.getByRole('button', { name: '关闭面板' }))
    await user.click(screen.getByRole('button', { name: /^填充并复制（已填写/ }))
    // 焦点落在第一个未填字段（读者），而不是第一个字段
    panel = within(document.querySelector('.side-panel') as HTMLElement)
    await waitFor(() =>
      expect(panel.getByRole('textbox', { name: '变量 读者 的值' })).toHaveFocus(),
    )
  })

  it('全部填完时主按钮直接复制，不再打开面板', async () => {
    const user = userEvent.setup()
    const writeText = mockClipboard()
    render(<App />)
    await startPrompt(user)
    setDoc(PROMPT)
    const panel = await openVars(user)
    await user.type(panel.getByRole('textbox', { name: '变量 语言 的值' }), 'Go')
    await user.type(panel.getByRole('textbox', { name: '变量 读者 的值' }), '新人')
    await user.click(screen.getByRole('button', { name: '关闭面板' }))

    await user.click(screen.getByRole('button', { name: /^填充并复制（已填写 2\/2/ }))
    expect(writeText).toHaveBeenCalledWith('请用 Go 写一段说明，面向 新人。')
    expect(document.querySelector('.side-panel')).toBeNull()
  })

  it('复制失败：已填的值都还在，提供重试与可手动复制的结果', async () => {
    const user = userEvent.setup()
    breakClipboard()
    render(<App />)
    await startPrompt(user)
    setDoc(PROMPT)
    const panel = await openVars(user)
    await user.type(panel.getByRole('textbox', { name: '变量 语言 的值' }), 'Go')
    await user.type(panel.getByRole('textbox', { name: '变量 读者 的值' }), '新人')
    await user.click(panel.getByRole('button', { name: '填充并复制' }))

    const error = panel.getByRole('alert')
    expect(error).toHaveTextContent('复制失败，剪贴板没有写入')
    // 结果文本可选可复制；已填的值没有被清掉
    expect(panel.getByRole('textbox', { name: '替换后的内容' })).toHaveValue(
      '请用 Go 写一段说明，面向 新人。',
    )
    expect(panel.getByRole('textbox', { name: '变量 语言 的值' })).toHaveValue('Go')
    expect(panel.getByRole('textbox', { name: '变量 读者 的值' })).toHaveValue('新人')

    const writeText = mockClipboard()
    await user.click(within(error).getByRole('button', { name: '重试' }))
    expect(await screen.findByRole('status')).toHaveTextContent('已复制填充后的内容')
    expect(writeText).toHaveBeenCalledWith('请用 Go 写一段说明，面向 新人。')
    expect(panel.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('变量记忆默认关闭：不开就不会把填写的值写进本机存储', async () => {
    const user = userEvent.setup()
    mockClipboard()
    render(<App />)
    await startPrompt(user)
    setDoc(PROMPT)
    const panel = await openVars(user)
    expect(panel.getByRole('switch', { name: '在这台设备记住填写的值' })).not.toBeChecked()
    await user.type(panel.getByRole('textbox', { name: '变量 语言 的值' }), 'Go')
    await user.type(panel.getByRole('textbox', { name: '变量 读者 的值' }), '新人')
    await user.click(panel.getByRole('button', { name: '填充并复制' }))
    await screen.findByRole('status')
    expect(localStorage.getItem(VARFILL_KEY)).toBeNull()
  })

  it('打开变量记忆后：复制成功才记住，关掉即清除', async () => {
    const user = userEvent.setup()
    mockClipboard()
    render(<App />)
    await startPrompt(user)
    setDoc(PROMPT)
    const panel = await openVars(user)
    await user.click(panel.getByRole('switch', { name: '在这台设备记住填写的值' }))
    await user.type(panel.getByRole('textbox', { name: '变量 语言 的值' }), 'Go')
    await user.type(panel.getByRole('textbox', { name: '变量 读者 的值' }), '新人')
    await user.click(panel.getByRole('button', { name: '填充并复制' }))
    await screen.findByRole('status')
    expect(localStorage.getItem(VARFILL_KEY)).toContain('Go')

    // 关掉开关：记住的值随即清掉
    await user.click(panel.getByRole('switch', { name: '在这台设备记住填写的值' }))
    expect(localStorage.getItem(VARFILL_KEY)).toBeNull()
  })

  it('复制原模板：不替换变量，复制的是正文本身', async () => {
    const user = userEvent.setup()
    const writeText = mockClipboard()
    render(<App />)
    await startPrompt(user)
    setDoc(PROMPT)
    const panel = await openVars(user)
    await user.type(panel.getByRole('textbox', { name: '变量 语言 的值' }), 'Go')
    await user.click(panel.getByRole('button', { name: '复制原模板' }))
    expect(writeText).toHaveBeenCalledWith(PROMPT)
  })
})

describe('命令占位符：填充并复制（原文不动）', () => {
  const CMD = [
    "curl -sfL https://get.k3s.io | K3S_TOKEN='YOUR_TOKEN' sh -s - server \\",
    '  --server https://<HOST>:6443 \\',
    '  --token YOUR_TOKEN',
  ].join('\n')

  function mockClipboard() {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    return writeText
  }

  it('相同占位符合并成一个字段：填一次，所有出现位置一起替换；正文与保存状态都不变', async () => {
    const user = userEvent.setup()
    const writeText = mockClipboard()
    render(<App />)
    setDoc(CMD)

    // 命令的主按钮仍是「复制全部」；编辑条上出现「填充变量」开关
    expect(screen.getByRole('button', { name: '复制' })).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: '填充变量' }))
    const panel = within(document.querySelector('.side-panel') as HTMLElement)
    expect(panel.getByText('已填写 0/2')).toBeInTheDocument()
    expect(panel.getByText('出现 2 次')).toBeInTheDocument()

    await user.type(panel.getByRole('textbox', { name: '变量 YOUR_TOKEN 的值' }), 'abc123')
    await user.type(panel.getByRole('textbox', { name: '变量 <HOST> 的值' }), '10.10.0.11')
    await user.click(panel.getByRole('button', { name: '填充并复制' }))

    expect(writeText).toHaveBeenCalledWith(
      "curl -sfL https://get.k3s.io | K3S_TOKEN='abc123' sh -s - server \\\n  --server https://10.10.0.11:6443 \\\n  --token abc123",
    )
    expect(await screen.findByRole('status')).toHaveTextContent('已复制填充后的内容')
    // 原文不动，也没有因为复制而入库
    expect(getDoc()).toBe(CMD)
    expect(stored()).toHaveLength(0)
    expect(saveBtn()).toBeEnabled()
  })

  it('命令也遵守「记住填写的值」：默认不落盘，打开后才写本机', async () => {
    const user = userEvent.setup()
    mockClipboard()
    render(<App />)
    setDoc(CMD)
    await user.click(await screen.findByRole('button', { name: '填充变量' }))
    const panel = within(document.querySelector('.side-panel') as HTMLElement)
    await user.type(panel.getByRole('textbox', { name: '变量 YOUR_TOKEN 的值' }), 'abc123')
    await user.click(panel.getByRole('button', { name: '填充并复制' }))
    await screen.findByRole('status')
    expect(localStorage.getItem(VARFILL_KEY)).toBeNull()

    await user.click(panel.getByRole('switch', { name: '在这台设备记住填写的值' }))
    await user.click(panel.getByRole('button', { name: '填充并复制' }))
    await screen.findByRole('status')
    expect(localStorage.getItem(VARFILL_KEY)).toContain('abc123')
  })

  it('聚焦字段时正文里它的全部出现位置一起高亮', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(CMD)
    await user.click(await screen.findByRole('button', { name: '填充变量' }))
    const panel = within(document.querySelector('.side-panel') as HTMLElement)
    await user.click(panel.getByRole('textbox', { name: '变量 YOUR_TOKEN 的值' }))
    await waitFor(() =>
      expect(document.querySelectorAll('.cm-vp-placeholder.cm-vp-focused')).toHaveLength(2),
    )
    expect(getDoc()).toBe(CMD)
  })
})

describe('片段标题、备注与标签；编辑身份在上下文栏显示一次', () => {
  it('新片段的标题 / 备注 / 标签草稿随保存入库；保存后面板显示已入库的值', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    let props = await openProps(user)
    await user.type(props.getByRole('textbox', { name: '片段标题' }), '重装 k3s')
    await user.type(props.getByRole('textbox', { name: '片段备注' }), 'master 节点的安装脚本')
    await user.type(props.getByRole('textbox', { name: '标签（逗号分隔）' }), 'k3s, 安装, k3s')
    await clickSave(user)

    const list = stored<{ title: string; note?: string; tags?: string[] }>()
    expect(list).toHaveLength(1)
    expect(list[0].title).toBe('重装 k3s')
    expect(list[0].note).toBe('master 节点的安装脚本')
    // 标签去重与去空白
    expect(list[0].tags).toEqual(['k3s', '安装'])

    // 保存后进入编辑态：输入框显示已入库的值（而不是残留草稿态）
    props = within(document.querySelector('.side-panel') as HTMLElement)
    expect(props.getByRole('textbox', { name: '片段标题' })).toHaveValue('重装 k3s')
    expect(props.getByRole('textbox', { name: '片段备注' })).toHaveValue('master 节点的安装脚本')
    // 上下文栏显示标题与已保存状态
    expect(document.querySelector('.context-bar')).toHaveTextContent('重装 k3s')
    expect(document.querySelector('.context-bar')).toHaveTextContent('已保存')
  })

  it('编辑已有片段：标题失焦即入库，保存修改内容后自定义标题不被覆盖', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    await clickSave(user)
    const autoTitle = stored<{ title: string }>()[0].title

    const props = await openProps(user)
    const titleInput = props.getByRole('textbox', { name: '片段标题' })
    expect(titleInput).toHaveValue(autoTitle)
    await user.clear(titleInput)
    await user.type(titleInput, '重装 k3s 脚本')
    await user.tab() // 失焦提交
    expect(stored<{ title: string }>()[0].title).toBe('重装 k3s 脚本')

    // 修改内容再保存：自定义标题保留
    setDoc(K3S.replace('YOUR_TOKEN', 'MY_TOKEN'))
    await clickSave(user)
    const list = stored<{ title: string }>()
    expect(list).toHaveLength(1)
    expect(list[0].title).toBe('重装 k3s 脚本')
  })

  it('编辑已有片段：备注失焦即入库，清空备注即删除', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    await clickSave(user)

    const props = await openProps(user)
    const noteInput = props.getByRole('textbox', { name: '片段备注' })
    await user.type(noteInput, '测试集群专用')
    await user.tab()
    expect(stored<{ note?: string }>()[0].note).toBe('测试集群专用')

    await user.clear(noteInput)
    await user.tab()
    expect(stored<{ note?: string }>().length).toBe(1)
    expect(stored<{ note?: string }>().some((e) => e.note !== undefined)).toBe(false)
  })

  it('内容与最近一条相同但草稿标题不同：创建新条目而不覆盖旧条目', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    await clickSave(user)
    await clearEditor(user)
    // 粘贴与最近一条完全相同的内容：这是「新片段」
    setDoc(K3S)
    const props = await openProps(user)
    await user.type(props.getByRole('textbox', { name: '片段标题' }), '同名内容的另一份')
    await user.type(props.getByRole('textbox', { name: '片段备注' }), '给新片段的备注')
    await clickSave(user)

    const list = stored<{ title: string; note?: string }>()
    expect(list).toHaveLength(2)
    // 草稿元信息落在新条目上；旧条目的标题 / 备注原样保留
    expect(list.some((e) => e.title === '同名内容的另一份' && e.note === '给新片段的备注')).toBe(
      true,
    )
    expect(list.some((e) => e.title === 'curl · get.k3s.io | sh' && e.note === undefined)).toBe(
      true,
    )
  })

  it('标题留空提交时恢复自动标题（取内容首行）', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    await clickSave(user)
    const autoTitle = stored<{ title: string }>()[0].title

    const props = await openProps(user)
    const titleInput = props.getByRole('textbox', { name: '片段标题' })
    // 先起一个自定义标题，再清空提交：应回到自动标题而不是留空
    await user.type(titleInput, '我的脚本')
    await user.tab()
    await user.clear(titleInput)
    await user.tab()
    await waitFor(() => expect(titleInput).toHaveValue(autoTitle))
    expect(stored<{ title: string }>().some((e) => e.title === '')).toBe(false)
  })

  it('属性面板按需出现，关闭后焦点回到入口', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    const toggle = await waitFor(() => screen.getByRole('button', { name: '属性' }))
    expect(document.querySelector('.side-panel')).toBeNull()
    await user.click(toggle)
    const panel = document.querySelector('.side-panel') as HTMLElement
    expect(panel).toBeInTheDocument()
    expect(panel.contains(document.activeElement)).toBe(true)
    await user.click(within(panel).getByRole('button', { name: '关闭面板' }))
    expect(document.querySelector('.side-panel')).toBeNull()
    expect(screen.getByRole('button', { name: '属性' })).toHaveFocus()
  })
})

describe('片段库与预览', () => {
  it('保存 → 片段库：列表与右侧预览展示元信息与全文，可直接复制或在编辑器中打开', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    render(<App />)
    setDoc(K3S)
    // 等语言识别完成再保存：预览里的语言才断言得到 Shell
    await waitFor(
      () => expect(screen.getByRole('combobox', { name: '语言' })).toHaveValue('shell'),
      { timeout: 3000 },
    )
    await clickSave(user)
    await openLibrary(user)

    expect(screen.getByText('1 条')).toBeInTheDocument()
    const row = screen.getByRole('button', { name: /^curl · get\.k3s\.io/ })
    expect(row).toHaveAttribute('aria-current', 'true')

    // 预览区：标题、元信息与逐字全文
    const preview = screen.getByRole('article')
    // 自动生成的标题：不是标题而是一个可点的按钮（点了就地补一个标题）
    expect(
      within(preview).getByRole('button', {
        name: `点击补一个标题：${stored<{ title: string }>()[0].title}`,
      }),
    ).toBeInTheDocument()
    expect(preview).toHaveTextContent('Shell / Bash')
    expect(preview).toHaveTextContent(`${K3S.length} 字符 · 5 行`)
    expect([...preview.querySelectorAll('.cm-line')].map((el) => el.textContent).join('\n')).toBe(
      K3S,
    )
    expect(preview).toHaveTextContent('1 个待替换')

    // 预览里：有占位符时主按钮是「填充并复制」，次按钮「复制原文」
    await user.click(within(preview).getByRole('button', { name: '复制原文' }))
    expect(writeText).toHaveBeenCalledWith(K3S)
    expect(await screen.findByRole('status')).toHaveTextContent(/^已复制「curl/)
    await user.click(within(preview).getByRole('button', { name: '在编辑器中打开' }))
    await waitFor(() => expect(getDoc()).toBe(K3S))
    // 载入的条目成为活动条目：保存按钮显示已保存
    expect(savedSaveBtn()).toBeInTheDocument()
  })

  it('片段库空态给出回编辑器的入口；切到片段库再回来编辑器内容不丢', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    await openLibrary(user)
    expect(screen.getByText('片段库是空的')).toBeInTheDocument()
    await openEditor(user)
    await waitFor(() => expect(getDoc()).toBe(K3S))
  })

  it('片段库中删除单条与清空全部：内容进回收站而不是立即消失；删除后可撤销', async () => {
    const user = userEvent.setup()
    localStorage.setItem(
      HISTORY_KEY,
      JSON.stringify([
        {
          id: 'a',
          title: 'curl 命令',
          content: 'curl example.com',
          langId: 'shell',
          createdAt: 1,
          updatedAt: Date.now(),
        },
        {
          id: 'b',
          title: 'docker 命令',
          content: 'docker ps',
          langId: 'shell',
          createdAt: 2,
          updatedAt: Date.now() - 1000,
        },
      ]),
    )
    render(<App />)
    await openLibrary(user)
    // 行菜单 → 删除：先确认
    await user.click(screen.getByRole('button', { name: '更多操作：「curl 命令」' }))
    await user.click(screen.getByRole('menuitem', { name: '删除' }))
    // 列表行与预览标题都还在：打开对话框本身不删
    expect(screen.getByRole('button', { name: /^curl 命令/ })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '确认删除「curl 命令」' }))

    // 列表里消失了，但内容仍在存储里（deletedAt 墓碑）：这正是回收站的意义
    expect(screen.queryByRole('button', { name: /^curl 命令/ })).not.toBeInTheDocument()
    const afterDelete = stored<{ id: string; content: string; deletedAt: number | null }>()
    expect(afterDelete).toHaveLength(2)
    expect(afterDelete.find((s) => s.id === 'a')).toMatchObject({
      content: 'curl example.com',
      deletedAt: expect.any(Number),
    })
    expect(afterDelete.find((s) => s.id === 'b')?.deletedAt).toBeNull()

    // 撤销：回到片段库
    expect(screen.getByRole('status')).toHaveTextContent('已把「curl 命令」移入回收站')
    await user.click(screen.getByRole('button', { name: '撤销' }))
    expect(await screen.findByRole('status')).toHaveTextContent('已恢复到片段库')
    expect(screen.getByRole('button', { name: /^curl 命令/ })).toBeInTheDocument()

    // 清空片段库：在用条目全部进回收站，不是抹掉内容
    await user.click(screen.getByRole('button', { name: '更多操作：「curl 命令」' }))
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: '片段库操作' }))
    await user.click(screen.getByRole('menuitem', { name: '清空片段库' }))
    await user.click(screen.getByRole('button', { name: '确认把 2 条片段全部移入回收站' }))
    expect(screen.getByText('片段库是空的')).toBeInTheDocument()
    const afterClear = stored<{ content: string; deletedAt: number | null }>()
    expect(afterClear).toHaveLength(2)
    expect(afterClear.every((s) => s.deletedAt !== null)).toBe(true)
    expect(JSON.stringify(afterClear)).toContain('curl example.com')
  })

  it('回收站往返：删除 → 回收站可见 → 恢复回片段库 → 彻底删除才真的消失', async () => {
    const user = userEvent.setup()
    localStorage.setItem(
      HISTORY_KEY,
      JSON.stringify([
        {
          id: 'a',
          title: 'curl 命令',
          content: 'curl example.com',
          langId: 'shell',
          createdAt: 1,
          updatedAt: Date.now(),
        },
      ]),
    )
    render(<App />)
    await openLibrary(user)
    await user.click(screen.getByRole('button', { name: '更多操作：「curl 命令」' }))
    await user.click(screen.getByRole('menuitem', { name: '删除' }))
    await user.click(screen.getByRole('button', { name: '确认删除「curl 命令」' }))

    // 入口角标显示回收站里有 1 条，点进回收站能看到它
    await user.click(screen.getByRole('button', { name: '回收站（1 条）' }))
    expect(await screen.findByRole('heading', { name: '回收站' })).toBeInTheDocument()
    const trashList = screen.getByRole('region', { name: '回收站列表' })
    expect(within(trashList).getByText('curl 命令')).toBeInTheDocument()
    expect(within(trashList).getByText(/剩余 30 天/)).toBeInTheDocument()

    // 恢复：回到片段库（桌面右侧预览也有同名按钮，限定在列表里点）
    await user.click(within(trashList).getByRole('button', { name: '恢复「curl 命令」' }))
    expect(within(trashList).getByText('回收站是空的')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '返回片段库' }))
    await screen.findByRole('heading', { name: '片段库' })
    expect(screen.getByRole('button', { name: /^curl 命令/ })).toBeInTheDocument()

    // 再删一次 → 这次彻底删除
    await user.click(screen.getByRole('button', { name: '更多操作：「curl 命令」' }))
    await user.click(screen.getByRole('menuitem', { name: '删除' }))
    await user.click(screen.getByRole('button', { name: '确认删除「curl 命令」' }))
    await user.click(screen.getByRole('button', { name: '回收站（1 条）' }))
    const trashList2 = screen.getByRole('region', { name: '回收站列表' })
    await user.click(within(trashList2).getByRole('button', { name: '彻底删除「curl 命令」' }))
    expect(within(trashList2).getByText('curl 命令')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '确认彻底删除「curl 命令」' }))
    expect(within(trashList2).getByText('回收站是空的')).toBeInTheDocument()
    expect(stored()).toHaveLength(0)
  })

  it('回收站里的条目刷新后仍在（#/trash 深链接可达），清空回收站要确认', async () => {
    const user = userEvent.setup()
    localStorage.setItem(
      HISTORY_KEY,
      JSON.stringify([
        {
          id: 'a',
          title: 'curl 命令',
          content: 'curl example.com',
          langId: 'shell',
          createdAt: 1,
          updatedAt: Date.now(),
        },
      ]),
    )
    render(<App />)
    await openLibrary(user)
    await user.click(screen.getByRole('button', { name: '更多操作：「curl 命令」' }))
    await user.click(screen.getByRole('menuitem', { name: '删除' }))
    await user.click(screen.getByRole('button', { name: '确认删除「curl 命令」' }))

    // 直接访问 #/trash（刷新 / 收藏夹直达的路径）
    window.location.hash = '#/trash'
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    expect(await screen.findByRole('heading', { name: '回收站' })).toBeInTheDocument()
    const trashList = screen.getByRole('region', { name: '回收站列表' })
    expect(within(trashList).getByText('curl 命令')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '清空回收站' }))
    expect(within(trashList).getByText('curl 命令')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '确认清空回收站里的 1 条内容' }))
    expect(within(trashList).getByText('回收站是空的')).toBeInTheDocument()

    // 彻底没了：连墓碑都不剩
    expect(stored()).toHaveLength(0)
  })

  it('片段库已满时恢复被拒绝，不挤掉另一条在用条目', async () => {
    const user = userEvent.setup()
    const now = Date.now()
    const active = Array.from({ length: 30 }, (_, i) => ({
      id: `a${i}`,
      title: `在用 ${i}`,
      content: `content-${i}`,
      langId: 'plaintext',
      createdAt: now,
      updatedAt: now - i,
    }))
    localStorage.setItem(
      HISTORY_KEY,
      JSON.stringify([
        ...active,
        {
          id: 'trashed',
          title: '被删的',
          content: 'should-stay-in-trash',
          langId: 'plaintext',
          createdAt: now,
          updatedAt: now - 1000,
          deletedAt: now - 1000,
        },
      ]),
    )
    render(<App />)
    window.location.hash = '#/trash'
    window.dispatchEvent(new HashChangeEvent('hashchange'))
    expect(await screen.findByRole('heading', { name: '回收站' })).toBeInTheDocument()
    const trashList = screen.getByRole('region', { name: '回收站列表' })
    expect(within(trashList).getByText('被删的')).toBeInTheDocument()

    await user.click(within(trashList).getByRole('button', { name: '恢复「被删的」' }))
    expect(await screen.findByRole('status')).toHaveTextContent('片段库已满，请先删一条再恢复')
    expect(within(trashList).getByText('被删的')).toBeInTheDocument()

    const list = stored<{ id: string; deletedAt: number | null }>()
    expect(list.filter((s) => s.deletedAt == null)).toHaveLength(30)
    expect(list.find((s) => s.id === 'a29')).toBeDefined()
    expect(list.find((s) => s.id === 'trashed')?.deletedAt).toEqual(expect.any(Number))
  })

  it('打开应用时清掉超过 30 天的墓碑（到期自动删除，本地路径靠惰性清理）', async () => {
    const DAY = 24 * 60 * 60 * 1000
    localStorage.setItem(
      HISTORY_KEY,
      JSON.stringify([
        {
          id: 'expired',
          title: '31 天前删的',
          content: 'old stuff',
          langId: 'shell',
          createdAt: 1,
          updatedAt: 2,
          deletedAt: Date.now() - 31 * DAY,
        },
        {
          id: 'fresh',
          title: '今天删的',
          content: 'new stuff',
          langId: 'shell',
          createdAt: 3,
          updatedAt: 4,
          deletedAt: Date.now() - 1000,
        },
      ]),
    )
    render(<App />)
    // 加载即清理：不用等定时器
    await waitFor(() => {
      expect(stored<{ id: string }>().map((r) => r.id)).toEqual(['fresh'])
    })
  })

  it('保存 → 刷新：编辑器为空，片段仍在库中且可恢复', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<App />)
    setDoc(K3S)
    await waitFor(
      () => expect(screen.getByRole('combobox', { name: '语言' })).toHaveValue('shell'),
      { timeout: 3000 },
    )
    await clickSave(user)
    unmount()

    // "刷新"：编辑器从空白开始，片段库保留
    render(<App />)
    expect(getDoc()).toBe('')
    await openLibrary(user)
    expect(screen.getByRole('button', { name: /^curl · get\.k3s\.io/ })).toBeInTheDocument()

    // 从片段库恢复到编辑器
    await user.click(screen.getByRole('button', { name: '在编辑器中打开' }))
    await waitFor(() => expect(getDoc()).toBe(K3S))
    expect(screen.getByRole('combobox', { name: '语言' })).toHaveValue('shell')
  })

  it('搜索后直接从预览复制：返回编辑器再回来，搜索词还在', async () => {
    const user = userEvent.setup()
    localStorage.setItem(
      HISTORY_KEY,
      JSON.stringify([
        {
          id: 'a',
          title: 'kubectl 命令',
          content: 'kubectl get nodes',
          langId: 'shell',
          createdAt: 1,
          updatedAt: Date.now(),
        },
        {
          id: 'b',
          title: 'docker 命令',
          content: 'docker ps',
          langId: 'shell',
          createdAt: 2,
          updatedAt: Date.now() - 1000,
        },
      ]),
    )
    render(<App />)
    await openLibrary(user)
    await user.type(screen.getByRole('searchbox', { name: '搜索片段' }), 'kubectl')
    expect(screen.queryByRole('button', { name: /^docker 命令/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^kubectl 命令/ }))
    expect(screen.getByRole('article')).toHaveTextContent('kubectl get nodes')

    // 回编辑器再回片段库：关键词与选中的条目都还在
    await openEditor(user)
    await openLibrary(user)
    expect(screen.getByRole('searchbox', { name: '搜索片段' })).toHaveValue('kubectl')
    expect(screen.getByRole('article')).toHaveTextContent('kubectl get nodes')
  })
})

describe('保存按钮文案与「当前改的是哪一条」的可见线索', () => {
  /** 等保存按钮变为可操作（内容落到 React 状态后才由「已保存」回到可点） */
  async function armedSaveBtn(): Promise<HTMLElement> {
    return await waitFor(() => {
      const btn = saveBtn()
      expect(btn).toBeEnabled()
      return btn
    })
  }

  it('新片段：可见文案是「保存到片段库」，无障碍名称同源并说明去向', async () => {
    render(<App />)
    setDoc(K3S)

    const btn = await armedSaveBtn()
    expect(btn).toHaveTextContent('保存到片段库')
    // 无障碍名称与可见文案同源：不再是「保存」这类泛称
    expect(btn).toHaveAccessibleName('保存到片段库')
    expect(btn).toHaveAttribute('title', expect.stringContaining('Ctrl/Cmd+S'))
    // 编辑身份在上下文栏显示一次；状态栏不再重复保存状态
    expect(document.querySelector('.context-bar')).toHaveTextContent('新建命令')
    expect(document.querySelector('.statusbar .save-state')).toBeNull()
    expect(document.querySelector('.statusbar')).not.toHaveTextContent('本机草稿')
  })

  it('编辑已有片段：按钮变成「保存修改」，名称带上条目标题；上下文栏写明是哪一条', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    await clickSave(user) // 入库 → 编辑器进入「编辑中」
    const title = stored<{ title: string }>()[0].title
    setDoc(K3S.replace('YOUR_TOKEN', 'MY_TOKEN'))

    const btn = await armedSaveBtn()
    expect(btn).toHaveTextContent('保存修改')
    expect(btn).toHaveAccessibleName(`保存修改到「${title}」`)
    expect(btn).toHaveAttribute('title', expect.stringContaining('Ctrl/Cmd+S'))
    const bar = document.querySelector('.context-bar') as HTMLElement
    expect(bar).toHaveTextContent('命令')
    expect(bar).toHaveTextContent(title)
    expect(bar).toHaveTextContent('有未保存的修改')
    expect(document.querySelector('.statusbar .save-state')).toBeNull()
  })

  it('已保存：按钮可见文字仍是「保存」并禁用，名称说明内容已入库；状态只在上下文栏', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    await clickSave(user)

    const btn = savedSaveBtn()
    expect(btn).toHaveTextContent('保存')
    expect(btn).toBeDisabled()
    expect(btn).toHaveAccessibleName('当前内容已保存到片段库')
    // 已入库后不再喊未保存；状态栏里没有任何保存状态
    expect(document.querySelector('.context-bar')).not.toHaveTextContent('未保存')
    expect(document.querySelector('.context-bar')).toHaveTextContent('已保存')
    expect(document.querySelector('.statusbar .save-state')).toBeNull()
    expect(document.querySelector('.statusbar')).not.toHaveTextContent('已保存')
  })

  it('未保存时标签页标题带 ● 标记，保存后恢复干净标题', async () => {
    const user = userEvent.setup()
    render(<App />)
    // 空编辑器：没有未保存内容，标题保持基线
    expect(document.title).not.toContain('●')

    setDoc(K3S)
    await waitFor(() => expect(document.title.startsWith('●')).toBe(true))

    await clickSave(user)
    await waitFor(() => expect(document.title.startsWith('●')).toBe(false))
    expect(document.title).toContain('VimPaste')
  })

  it('有未保存修改时离开页面会被拦下；保存后再离开不拦', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    await waitFor(() => expect(saveBtn()).toBeEnabled())

    // 未保存：beforeunload 被 preventDefault（浏览器据此弹原生确认）
    const dirtyLeave = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(dirtyLeave)
    expect(dirtyLeave.defaultPrevented).toBe(true)

    await clickSave(user)
    // 已保存：不再拦截，不打扰用户
    const cleanLeave = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(cleanLeave)
    expect(cleanLeave.defaultPrevented).toBe(false)
  })
})

describe('一次性填写与疑似密钥：保存前的提醒', () => {
  const FILLED = K3S.replace('YOUR_TOKEN', 'K10f8a7c-real-token')
  const SECRET = K3S.replace('YOUR_TOKEN', 'sk-abcdefghijklmnopqrstuvwxyz012345')

  it('只填了占位符：上下文栏提示一次性填写，「保存修改」降为次要样式，可「放弃修改」', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    await clickSave(user)

    setDoc(FILLED)
    const bar = document.querySelector('.context-bar') as HTMLElement
    await waitFor(() => expect(bar).toHaveTextContent('看起来是一次性填写：复制后可以放弃修改'))
    // 保存降为次要样式（ghost），不再是描边主操作
    expect(saveBtn()).toHaveClass('ghost')
    expect(saveBtn()).not.toHaveClass('outline')

    await user.click(screen.getByRole('button', { name: '放弃修改' }))
    await waitFor(() => expect(getDoc()).toBe(K3S))
    expect(stored()).toHaveLength(1)
    expect(stored<{ content: string }>()[0].content).toBe(K3S)
    expect(bar).not.toHaveTextContent('看起来是一次性填写')
  })

  it('占位符之外也有改动：不提示一次性填写，保存仍是主样式', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    await clickSave(user)

    setDoc(`${FILLED}\n  --node-label x=1`)
    await waitFor(() => expect(saveBtn()).toBeEnabled())
    expect(document.querySelector('.context-bar')).not.toHaveTextContent('看起来是一次性填写')
    expect(saveBtn()).toHaveClass('outline')
    expect(screen.queryByRole('button', { name: '放弃修改' })).not.toBeInTheDocument()
  })

  it('填入疑似密钥后保存：先确认，默认聚焦「取消」，可「仍然保存」', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    await clickSave(user)

    setDoc(SECRET)
    await waitFor(() => expect(saveBtn()).toBeEnabled())
    await user.click(saveBtn())

    const dialog = screen.getByRole('dialog', { name: '保存前确认' })
    expect(dialog).toHaveTextContent('保存会把这些值写进片段库')
    expect(dialog).not.toHaveTextContent('同步到服务器')
    expect(dialog).toHaveTextContent('原占位符的位置被填进了值')
    expect(dialog).toHaveTextContent('疑似密钥')
    // 危险动作不抢焦点：默认落在「取消」
    expect(within(dialog).getByRole('button', { name: '取消' })).toHaveFocus()
    // 取消：什么都不写
    await user.click(within(dialog).getByRole('button', { name: '取消' }))
    expect(stored<{ content: string }>()[0].content).toBe(K3S)

    await user.click(saveBtn())
    await user.click(
      within(screen.getByRole('dialog', { name: '保存前确认' })).getByRole('button', {
        name: '仍然保存',
      }),
    )
    await waitFor(() => expect(stored<{ content: string }>()[0].content).toBe(SECRET))
  })

  it('「保存为模板（还原占位符）」：把填进去的值换回占位符再入库，正文同步还原', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    await clickSave(user)

    setDoc(SECRET)
    await waitFor(() => expect(saveBtn()).toBeEnabled())
    await user.click(saveBtn())
    await user.click(
      within(screen.getByRole('dialog', { name: '保存前确认' })).getByRole('button', {
        name: '保存为模板（还原占位符）',
      }),
    )

    await waitFor(() => expect(stored<{ content: string }>()[0].content).toBe(K3S))
    expect(getDoc()).toBe(K3S)
    expect(localStorage.getItem(HISTORY_KEY) ?? '').not.toContain('sk-abcdefghijklmnopqrstuvwxyz')
  })

  it('新片段里的疑似密钥：没有已保存版本可对照，只给「仍然保存」与「取消」', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc('export OPENAI_API_KEY=sk-abcdefghijklmnopqrstuvwxyz012345')
    await waitFor(() => expect(saveBtn()).toBeEnabled())
    await user.click(saveBtn())

    const dialog = screen.getByRole('dialog', { name: '保存前确认' })
    expect(
      within(dialog).queryByRole('button', { name: '保存为模板（还原占位符）' }),
    ).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: '仍然保存' }))
    // 过了确认才到命名框
    const popover = document.querySelector('.save-name-popover') as HTMLElement
    expect(popover).toBeInTheDocument()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(stored()).toHaveLength(1))
  })

  it('正文里没有占位符、也没有疑似密钥：直接保存，不打扰', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc('kubectl get pods -A')
    await clickSave(user)
    expect(screen.queryByRole('dialog', { name: '保存前确认' })).not.toBeInTheDocument()
    expect(stored()).toHaveLength(1)
  })
})

describe('首次保存的命名框与自动标题', () => {
  it('预填建议标题；回车按输入框保存；取消不保存', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    await waitFor(() => expect(saveBtn()).toBeEnabled())

    await user.click(saveBtn())
    const popover = document.querySelector('.save-name-popover') as HTMLElement
    const input = within(popover).getByRole('textbox', { name: '片段标题' })
    expect(input).toHaveValue('curl · get.k3s.io | sh')
    expect(input).toHaveFocus()
    // 非阻塞：没有遮罩、没有 role=dialog
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    // 片段库没满：主按钮就是「保存」，不提清退
    expect(within(popover).getByRole('button', { name: '保存' })).toBeInTheDocument()
    expect(within(popover).queryByRole('button', { name: /回收站|移除/ })).toBeNull()

    await user.click(within(popover).getByRole('button', { name: '取消' }))
    expect(document.querySelector('.save-name-popover')).toBeNull()
    expect(localStorage.getItem(HISTORY_KEY)).toBeNull()

    await user.click(saveBtn())
    const again = document.querySelector('.save-name-popover') as HTMLElement
    await user.clear(within(again).getByRole('textbox', { name: '片段标题' }))
    await user.type(within(again).getByRole('textbox', { name: '片段标题' }), '重装 k3s')
    await user.keyboard('{Enter}')

    const list = stored<{ title: string; titleAuto?: boolean }>()
    expect(list).toHaveLength(1)
    expect(list[0].title).toBe('重装 k3s')
    expect(list[0].titleAuto).toBe(false)
  })

  it('Esc 也保存：用的是建议标题，并记为自动生成', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    await waitFor(() => expect(saveBtn()).toBeEnabled())
    await user.click(saveBtn())
    await user.keyboard('{Escape}')

    await waitFor(() => expect(stored()).toHaveLength(1))
    const [entry] = stored<{ title: string; titleAuto?: boolean }>()
    expect(entry.title).toBe('curl · get.k3s.io | sh')
    expect(entry.titleAuto).toBe(true)
    expect(document.querySelector('.save-name-popover')).toBeNull()
  })

  it('片段库里自动生成的标题用次要色，悬停提示「点击补一个标题」；点了就地补标题', async () => {
    const user = userEvent.setup()
    render(<App />)
    setDoc(K3S)
    await clickSave(user)
    await openLibrary(user)

    const row = screen.getByRole('button', { name: /^curl · get\.k3s\.io/ })
    const title = row.querySelector('.row-title') as HTMLElement
    expect(title).toHaveClass('auto')
    expect(title).toHaveAttribute('title', '点击补一个标题')

    // 详情 / 预览里点标题 → 就地输入 → 回车入库
    const preview = screen.getByRole('article')
    await user.click(
      within(preview).getByRole('button', { name: '点击补一个标题：curl · get.k3s.io | sh' }),
    )
    const input = within(preview).getByRole('textbox', { name: '片段标题' })
    await user.clear(input)
    await user.type(input, '重装 k3s')
    await user.keyboard('{Enter}')

    await waitFor(() => expect(stored<{ title: string }>()[0].title).toBe('重装 k3s'))
    expect(stored<{ titleAuto?: boolean }>()[0].titleAuto).toBe(false)
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /^重装 k3s/ }).querySelector('.row-title'),
      ).not.toHaveClass('auto'),
    )
  })

  it('旧数据没有 titleAuto：标题等于第一行时按自动生成处理，起了标题就不算', async () => {
    const user = userEvent.setup()
    const now = Date.now()
    localStorage.setItem(
      HISTORY_KEY,
      JSON.stringify([
        {
          id: 'old-auto',
          title: 'docker run -d -p 80:80 nginx',
          content: 'docker run -d -p 80:80 nginx',
          langId: 'shell',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'old-manual',
          title: '启动 nginx',
          content: 'docker run -d -p 80:80 nginx',
          langId: 'shell',
          createdAt: now,
          updatedAt: now - 1000,
        },
      ]),
    )
    render(<App />)
    await openLibrary(user)

    const auto = screen.getByRole('button', { name: /^docker run -d/ }).querySelector('.row-title')
    expect(auto).toHaveClass('auto')
    const manual = screen.getByRole('button', { name: /^启动 nginx/ }).querySelector('.row-title')
    expect(manual).not.toHaveClass('auto')
  })
})

describe('从 JSON 导入', () => {
  const NOW = Date.now()

  function exportFile(items: Record<string, unknown>[]): File {
    return new File(
      [JSON.stringify({ exportedAt: new Date(NOW).toISOString(), snippets: items })],
      'vimpaste-export.json',
      { type: 'application/json' },
    )
  }

  function item(overrides: Record<string, unknown> = {}) {
    return {
      id: 'imp-1',
      kind: 'command',
      title: '导入的命令',
      content: 'echo imported',
      langId: 'shell',
      pinned: false,
      localOnly: false,
      tags: [],
      createdAt: new Date(NOW - 1000).toISOString(),
      updatedAt: new Date(NOW).toISOString(),
      ...overrides,
    }
  }

  async function pickFile(user: ReturnType<typeof userEvent.setup>, file: File) {
    const input = screen.getByLabelText('选择要导入的 JSON 文件')
    await user.upload(input, file)
  }

  it('导入前预览「将新增 X 条，跳过 Y 条重复」，确认后才落库', async () => {
    const user = userEvent.setup()
    localStorage.setItem(
      HISTORY_KEY,
      JSON.stringify([
        {
          id: 'a',
          title: '已有',
          content: 'echo hi',
          langId: 'shell',
          createdAt: NOW,
          updatedAt: NOW,
        },
      ]),
    )
    render(<App />)
    await openLibrary(user)
    await user.click(screen.getByRole('button', { name: '片段库操作' }))
    await user.click(screen.getByRole('menuitem', { name: '从 JSON 导入' }))

    await pickFile(
      user,
      exportFile([
        item({ id: 'new-1', content: 'echo one' }),
        item({ id: 'a', content: 'echo other' }), // id 重复
        item({ id: 'new-2', content: 'echo hi' }), // 正文重复
      ]),
    )

    const dialog = await screen.findByRole('dialog', { name: '从 JSON 导入' })
    expect(dialog).toHaveTextContent('将新增 1 条，跳过 2 条重复')
    // 预览阶段不写库
    expect(stored()).toHaveLength(1)

    await user.click(within(dialog).getByRole('button', { name: '导入 1 条' }))
    const list = stored<{ id: string; content: string }>()
    expect(list.map((s) => s.id).sort()).toEqual(['a', 'new-1'])
    expect(list.find((s) => s.id === 'new-1')?.content).toBe('echo one')
    expect(await screen.findByRole('status')).toHaveTextContent('已导入 1 条')
  })

  it('格式不对时说明原因，不写任何数据', async () => {
    const user = userEvent.setup()
    render(<App />)
    await openLibrary(user)
    await user.click(screen.getByRole('button', { name: '片段库操作' }))
    await user.click(screen.getByRole('menuitem', { name: '从 JSON 导入' }))

    await pickFile(user, new File(['{not json'], 'broken.json', { type: 'application/json' }))
    const dialog = await screen.findByRole('dialog', { name: '从 JSON 导入' })
    expect(within(dialog).getByRole('alert')).toHaveTextContent('这不是合法的 JSON 文件')
    expect(within(dialog).getByRole('button', { name: /^导入/ })).toBeDisabled()
    expect(stored()).toHaveLength(0)
  })

  it('超出上限时先说明：置顶不被清退，被清退的进回收站', async () => {
    const user = userEvent.setup()
    localStorage.setItem(
      HISTORY_KEY,
      JSON.stringify(
        Array.from({ length: 30 }, (_, i) => ({
          id: `a${i}`,
          title: `在用 ${i}`,
          content: `content-${i}`,
          langId: 'plaintext',
          createdAt: NOW,
          // i 越大越新；第 0 条最旧且置顶 —— 它不会被清退
          updatedAt: NOW + i,
          pinned: i === 0,
        })),
      ),
    )
    render(<App />)
    await openLibrary(user)
    await user.click(screen.getByRole('button', { name: '片段库操作' }))
    await user.click(screen.getByRole('menuitem', { name: '从 JSON 导入' }))

    await pickFile(user, exportFile([item({ id: 'new-1', content: 'echo imported' })]))
    const dialog = await screen.findByRole('dialog', { name: '从 JSON 导入' })
    expect(dialog).toHaveTextContent('将新增 1 条，跳过 0 条重复')
    expect(dialog).toHaveTextContent('超出 1 条')
    expect(dialog).toHaveTextContent('置顶条目不会被清退')
    expect(dialog).toHaveTextContent('移入回收站')
    // 导入保留原始时间戳：这条比库里所有条目都旧，所以会直接进回收站——预览里要说清楚
    expect(dialog).toHaveTextContent('1 条是这次导入的条目')

    await user.click(within(dialog).getByRole('button', { name: '导入 1 条' }))
    const list = stored<{ id: string; deletedAt: number | null }>()
    expect(list.filter((s) => s.deletedAt == null)).toHaveLength(30)
    // 置顶的 a0 还在库里；被清退的是时间戳最旧的那条（刚导入的 new-1），它在回收站里
    expect(list.find((s) => s.id === 'a0')?.deletedAt).toBeNull()
    expect(list.find((s) => s.id === 'new-1')?.deletedAt).toEqual(expect.any(Number))
    expect(list.some((s) => s.id === 'a29')).toBe(true)
  })
})
