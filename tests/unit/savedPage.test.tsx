import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SavedPage } from '../../src/pages/SavedPage'
import { SnippetDetailPage } from '../../src/pages/SnippetDetailPage'
import type { SnippetDetailPageProps } from '../../src/pages/SnippetDetailPage'
import type { Snippet } from '../../src/storage/snippets'
import type { ApiCollection } from '../../src/cloud/api'

const NOW = Date.now()
const CONTENT = "curl -sfL https://get.k3s.io | K3S_TOKEN='YOUR_TOKEN' sh -s -"
const TITLE = "curl -sfL https://get.k3s.io | K3S_TOKEN='…' sh -s - server"

function snippet(overrides: Partial<Snippet> = {}): Snippet {
  return {
    id: overrides.id ?? 'e1',
    title: overrides.title ?? TITLE,
    content: overrides.content ?? CONTENT,
    langId: overrides.langId ?? 'shell',
    createdAt: overrides.createdAt ?? NOW - 30_000,
    updatedAt: overrides.updatedAt ?? NOW - 30_000,
    kind: overrides.kind ?? 'command',
    pinned: overrides.pinned,
    note: overrides.note,
    tags: overrides.tags,
    collectionId: overrides.collectionId,
    usageCount: overrides.usageCount,
    lastUsedAt: overrides.lastUsedAt,
  }
}

type SavedPageProps = Parameters<typeof SavedPage>[0]

/** 预览区 / 详情页的替身：只记下传入的条目与 embedded 标记 */
function fakeRenderDetail() {
  return vi.fn((entry: Snippet, embedded: boolean, _rename: number, _onHandled: () => void) => (
    <div data-testid="detail-pane">
      {embedded ? '预览' : '详情'}：{entry.title}
    </div>
  ))
}

function renderSavedPage(overrides: Partial<SavedPageProps> = {}) {
  const props = {
    entries: [snippet()],
    activeId: null,
    detailId: null,
    isDesktop: true,
    retentionDays: 30,
    renderDetail: fakeRenderDetail(),
    onOpenDetail: vi.fn(),
    onShowList: vi.fn(),
    onOpenInEditor: vi.fn(),
    onCopy: vi.fn(),
    onTogglePin: vi.fn(),
    onDeleteEntry: vi.fn(),
    onClearAll: vi.fn(),
    kindFilter: 'all',
    onKindFilterChange: vi.fn(),
    sort: 'updated' as const,
    onSortChange: vi.fn(),
    onOpenEditor: vi.fn(),
    onExport: vi.fn(),
    ...overrides,
  } as SavedPageProps
  const view = render(<SavedPage {...props} />)
  return { props, view }
}

/** 冻结 Date（只冻结时钟、不动定时器）：相对时间文案随渲染时的墙钟漂移，
 * 慢 CI 上模块加载到用例执行隔几秒，「30 秒前」就会变成「31/32 秒前」导致断言失败 */
function freezeClock() {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
}

/** 打开某一行的「⋯」菜单 */
async function openRowMenu(user: ReturnType<typeof userEvent.setup>, title = TITLE) {
  await user.click(screen.getByRole('button', { name: `更多操作：「${title}」` }))
  return screen.getByRole('menu', { name: `更多操作：「${title}」` })
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('SavedPage（窄屏：行尾复制按钮 + 长按）', () => {
  it('窄屏行尾是复制按钮，没有「⋯」；点它直接复制这一条', async () => {
    const user = userEvent.setup()
    const { props } = renderSavedPage({
      isDesktop: false,
      entries: [snippet({ id: 'plain', title: '一条命令', content: 'echo hi' })],
    })

    expect(screen.queryByRole('button', { name: '更多操作：「一条命令」' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '复制「一条命令」' }))
    expect(props.onCopy).toHaveBeenCalledWith(expect.objectContaining({ id: 'plain' }))
    // 复制不打开详情
    expect(props.onOpenDetail).not.toHaveBeenCalled()
  })

  it('片段带占位符时行尾走「填充并复制」', async () => {
    const user = userEvent.setup()
    const onOpenFill = vi.fn()
    const { props } = renderSavedPage({
      isDesktop: false,
      onOpenFill,
      entries: [snippet({ id: 'p1', title: '带变量', kind: 'prompt', content: '你好 {{名字}}' })],
    })

    await user.click(screen.getByRole('button', { name: '填充并复制「带变量」' }))
    expect(onOpenFill).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }))
    expect(props.onCopy).not.toHaveBeenCalled()
  })

  it('其余操作改长按：长按一行打开菜单，短按仍然是打开详情', () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    const { props } = renderSavedPage({
      isDesktop: false,
      entries: [snippet({ id: 'plain', title: '一条命令', content: 'echo hi' })],
    })
    const row = screen.getByRole('button', { name: /^一条命令/ })

    // 短按：打开详情
    fireEvent.pointerDown(row)
    fireEvent.pointerUp(row)
    fireEvent.click(row)
    expect(props.onOpenDetail).toHaveBeenCalledWith('plain')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()

    // 长按：菜单打开，这次抬起不再打开详情
    vi.mocked(props.onOpenDetail).mockClear()
    fireEvent.pointerDown(row)
    act(() => {
      vi.advanceTimersByTime(600)
    })
    const menu = screen.getByRole('menu', { name: '更多操作：「一条命令」' })
    expect(within(menu).getByRole('menuitem', { name: '置顶' })).toBeInTheDocument()
    fireEvent.pointerUp(row)
    fireEvent.click(row)
    expect(props.onOpenDetail).not.toHaveBeenCalled()

    fireEvent.click(within(menu).getByRole('menuitem', { name: '置顶' }))
    expect(props.onTogglePin).toHaveBeenCalledWith('plain')
  })
})

describe('SavedPage（导出与导入入口）', () => {
  it('页头「⋯」里有「导出全部为 JSON」与「从 JSON 导入」', async () => {
    const user = userEvent.setup()
    const { props } = renderSavedPage({ onImport: vi.fn() })

    await user.click(screen.getByRole('button', { name: '片段库操作' }))
    const menu = screen.getByRole('menu', { name: '片段库操作' })
    await user.click(within(menu).getByRole('menuitem', { name: '导出全部为 JSON' }))
    expect(props.onExport).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('button', { name: '片段库操作' }))
    await user.click(
      within(screen.getByRole('menu', { name: '片段库操作' })).getByRole('menuitem', {
        name: '从 JSON 导入',
      }),
    )
    expect(props.onImport).toHaveBeenCalledTimes(1)
  })

  it('不传 onImport 时没有导入入口（匿名构建的片段库页头保持原样）', async () => {
    const user = userEvent.setup()
    renderSavedPage()
    await user.click(screen.getByRole('button', { name: '片段库操作' }))
    expect(
      within(screen.getByRole('menu', { name: '片段库操作' })).queryByRole('menuitem', {
        name: '从 JSON 导入',
      }),
    ).not.toBeInTheDocument()
  })
})

describe('SavedPage（片段库：列表 + 预览）', () => {
  it('渲染标题、条数、行内元信息与隐私提示', () => {
    freezeClock()
    renderSavedPage()
    expect(screen.getByRole('heading', { name: '片段库' })).toBeInTheDocument()
    expect(screen.getByText('1 条')).toBeInTheDocument()
    const row = screen.getByRole('button', { name: new RegExp(`^${TITLE.slice(0, 12)}`) })
    expect(row).toHaveTextContent('30 秒前')
    expect(row).toHaveTextContent('Shell / Bash')
    expect(row).toHaveTextContent(`${CONTENT.length} 字符`)
    expect(screen.getByText('片段保存在你的服务器')).toBeInTheDocument()
  })

  it('不再按时间分组：每一行自带相对时间', () => {
    freezeClock()
    // 相对「今日零点」构造时间戳，几小时前 / 几天前的落点不随运行时刻漂移
    const startOfToday = new Date(NOW)
    startOfToday.setHours(0, 0, 0, 0)
    const t0 = startOfToday.getTime()
    const DAY = 86_400_000
    const {
      view: { container },
    } = renderSavedPage({
      entries: [
        snippet({ id: 'a', updatedAt: NOW - 60_000 }),
        // 「几小时前」直接相对 NOW：用零点倒推的话，晚上 11 点以后会超过 24 小时变成「1 天前」
        snippet({ id: 'b', updatedAt: NOW - 2 * 3_600_000 }),
        snippet({ id: 'c', updatedAt: t0 - 3 * DAY }),
        snippet({ id: 'd', updatedAt: t0 - 40 * DAY }),
      ],
    })
    expect(container.querySelectorAll('.history-group')).toHaveLength(0)
    expect(container.querySelectorAll('.row')).toHaveLength(4)
    // 每一行各带一个相对时间：几分钟前 / 几小时前 / 几天前 / 具体日期
    expect(screen.getByText('1 分钟前')).toBeInTheDocument()
    expect(screen.getByText('2 小时前')).toBeInTheDocument()
    expect(screen.getByText('3 天前')).toBeInTheDocument()
    expect(screen.getByText(/^\d+ 月 \d+ 日$/)).toBeInTheDocument()
  })

  it('点击条目行通知选中；桌面右侧预览第一条，传给 renderDetail 的是 embedded=true', async () => {
    const user = userEvent.setup()
    const { props } = renderSavedPage({
      entries: [snippet(), snippet({ id: 'e2', title: '第二条' })],
    })

    // 没有选中任何一条时，预览区显示列表里的第一条
    expect(screen.getByTestId('detail-pane')).toHaveTextContent(`预览：${TITLE}`)
    expect(props.renderDetail).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'e1' }),
      true,
      0,
      expect.any(Function),
    )

    await user.click(screen.getByRole('button', { name: /^第二条/ }))
    expect(props.onOpenDetail).toHaveBeenCalledWith('e2')
  })

  it('路由里的 detailId 决定预览哪一条；找不到时如实说明', () => {
    renderSavedPage({ detailId: 'missing' })
    expect(screen.getByText('这条片段不存在或已经被删除')).toBeInTheDocument()
    cleanup()
    renderSavedPage({
      detailId: 'e2',
      entries: [snippet(), snippet({ id: 'e2', title: '第二条' })],
    })
    expect(screen.getByTestId('detail-pane')).toHaveTextContent('预览：第二条')
  })

  it('切换类别把选中项筛掉时，预览自动显示列表第一条；切回后回到原来那条', () => {
    const { props, view } = renderSavedPage({
      detailId: 'p',
      entries: [
        snippet({ id: 'c1', title: '第一条命令', updatedAt: NOW - 10_000 }),
        snippet({ id: 'c2', title: '第二条命令', updatedAt: NOW - 20_000 }),
        snippet({
          id: 'p',
          title: '一条提示',
          kind: 'prompt',
          langId: 'plaintext',
          updatedAt: NOW - 5_000,
        }),
      ],
    })
    expect(screen.getByTestId('detail-pane')).toHaveTextContent('预览：一条提示')

    // 切到「命令」：选中的 Prompt 被筛掉，预览区显示列表第一条，而不是「选择一条片段预览」
    view.rerender(<SavedPage {...props} kindFilter="command" />)
    expect(screen.getByTestId('detail-pane')).toHaveTextContent('预览：第一条命令')
    expect(screen.queryByText('选择一条片段预览')).not.toBeInTheDocument()
    // 高亮与预览是同一条
    expect(document.querySelector('.row.selected .row-title')).toHaveTextContent('第一条命令')

    // 切回「全部」：路由没动，预览回到原先选中的 Prompt
    view.rerender(<SavedPage {...props} kindFilter="all" />)
    expect(screen.getByTestId('detail-pane')).toHaveTextContent('预览：一条提示')
  })

  it('搜索把选中项筛掉时，预览自动显示第一条匹配项', async () => {
    const user = userEvent.setup()
    renderSavedPage({
      detailId: 'a',
      entries: [
        snippet({ id: 'a', title: 'kubectl 命令', content: 'kubectl get nodes' }),
        snippet({
          id: 'b',
          title: 'docker ps',
          content: 'docker ps',
          updatedAt: NOW - 60_000,
        }),
      ],
    })
    expect(screen.getByTestId('detail-pane')).toHaveTextContent('预览：kubectl 命令')

    // 过滤用 deferred 查询：等预览真的换成匹配项
    await user.type(screen.getByRole('searchbox', { name: '搜索片段' }), 'docker')
    await waitFor(() =>
      expect(screen.getByTestId('detail-pane')).toHaveTextContent('预览：docker ps'),
    )
    expect(screen.queryByText('选择一条片段预览')).not.toBeInTheDocument()
  })

  it('选中项被筛掉且列表为空时仍如实说明；不存在的条目不被回退掩盖', () => {
    // 条目还在（detailEntry 找得到）但被类别筛空：没有可预览的
    renderSavedPage({
      detailId: 'p',
      kindFilter: 'command',
      entries: [snippet({ id: 'p', title: '一条提示', kind: 'prompt', langId: 'plaintext' })],
    })
    expect(screen.getByText('没有可预览的片段')).toBeInTheDocument()
    expect(screen.queryByTestId('detail-pane')).not.toBeInTheDocument()

    // 路由指向不存在的条目：即使列表里还有别的，也只说「不存在或已经被删除」
    cleanup()
    renderSavedPage({
      detailId: 'missing',
      entries: [snippet({ id: 'c1', title: '第一条命令' })],
    })
    expect(screen.getByText('这条片段不存在或已经被删除')).toBeInTheDocument()
    expect(screen.queryByTestId('detail-pane')).not.toBeInTheDocument()
  })

  it('行菜单：在编辑器中打开 / 复制内容 / 置顶 各自触发回调', async () => {
    const user = userEvent.setup()
    const { props } = renderSavedPage()

    let menu = await openRowMenu(user)
    await user.click(within(menu).getByRole('menuitem', { name: '在编辑器中打开' }))
    expect(props.onOpenInEditor).toHaveBeenCalledWith('e1')
    // 选完即收起
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()

    menu = await openRowMenu(user)
    await user.click(within(menu).getByRole('menuitem', { name: '复制内容' }))
    expect(props.onCopy).toHaveBeenCalledWith(expect.objectContaining({ id: 'e1' }))

    menu = await openRowMenu(user)
    await user.click(within(menu).getByRole('menuitem', { name: '置顶' }))
    expect(props.onTogglePin).toHaveBeenCalledWith('e1')
  })

  it('行菜单「重命名」：打开这一条的详情，并把递增的重命名请求交给 renderDetail', async () => {
    const user = userEvent.setup()
    const renderDetail = fakeRenderDetail()
    const { props, view } = renderSavedPage({ canRename: true, renderDetail })

    const menu = await openRowMenu(user)
    await user.click(within(menu).getByRole('menuitem', { name: '重命名' }))
    expect(props.onOpenDetail).toHaveBeenCalledWith('e1')
    expect(renderDetail).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'e1' }),
      true,
      1,
      expect.any(Function),
    )

    // 再点一次也要生效：序号继续递增
    await user.click(within(await openRowMenu(user)).getByRole('menuitem', { name: '重命名' }))
    expect(renderDetail).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'e1' }),
      true,
      2,
      expect.any(Function),
    )

    view.rerender(<SavedPage {...props} canRename={false} />)
    const plain = await openRowMenu(user)
    expect(within(plain).queryByRole('menuitem', { name: '重命名' })).not.toBeInTheDocument()
  })

  it('详情处理完重命名请求后清掉它：详情重新挂载（如窄屏返回列表再进来）不会再次进入编辑', async () => {
    const user = userEvent.setup()
    const renderDetail = fakeRenderDetail()
    const { props, view } = renderSavedPage({ canRename: true, renderDetail })

    const menu = await openRowMenu(user)
    await user.click(within(menu).getByRole('menuitem', { name: '重命名' }))
    view.rerender(<SavedPage {...props} detailId="e1" />)
    const call = renderDetail.mock.calls.at(-1)!
    expect(call[2]).toBe(1)
    // 详情进入编辑后回调：之后（比如返回列表再进来）传下去的就是 0
    act(() => call[3]())
    view.rerender(<SavedPage {...props} detailId={null} />)
    view.rerender(<SavedPage {...props} detailId="e1" />)
    expect(renderDetail.mock.calls.at(-1)![2]).toBe(0)
  })

  it('删除走确认框：打开与取消都不删，确认后才回调', async () => {
    const user = userEvent.setup()
    const { props } = renderSavedPage()

    const menu = await openRowMenu(user)
    await user.click(within(menu).getByRole('menuitem', { name: '删除' }))
    expect(props.onDeleteEntry).not.toHaveBeenCalled()
    const dialog = screen.getByRole('dialog', { name: `删除「${TITLE}」？` })
    // 原生 dialog 直接挂在 body 上：不在 .page 的布局里，也不会被预览区压窄
    expect(dialog.parentElement).toBe(document.body)
    expect(document.querySelector('.page')?.contains(dialog)).toBe(false)

    await user.click(within(dialog).getByRole('button', { name: '取消' }))
    expect(props.onDeleteEntry).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    const again = await openRowMenu(user)
    await user.click(within(again).getByRole('menuitem', { name: '删除' }))
    await user.click(screen.getByRole('button', { name: `确认删除「${TITLE}」` }))
    expect(props.onDeleteEntry).toHaveBeenCalledWith('e1')
  })

  it('删除确认文案写明类型与保留期（天数取自部署配置）', async () => {
    const user = userEvent.setup()
    renderSavedPage({
      retentionDays: 7,
      entries: [
        snippet({ id: 'c', title: '一条命令', kind: 'command' }),
        snippet({ id: 'p', title: '一条提示', kind: 'prompt', langId: 'plaintext' }),
      ],
    })

    let menu = await openRowMenu(user, '一条命令')
    await user.click(within(menu).getByRole('menuitem', { name: '删除' }))
    expect(screen.getByRole('dialog', { name: '删除「一条命令」？' })).toHaveTextContent(
      '这条命令会移入回收站，7 天内仍可恢复。',
    )
    await user.click(screen.getByRole('button', { name: '取消' }))

    menu = await openRowMenu(user, '一条提示')
    await user.click(within(menu).getByRole('menuitem', { name: '删除' }))
    expect(screen.getByRole('dialog', { name: '删除「一条提示」？' })).toHaveTextContent(
      '这条 Prompt 会移入回收站，7 天内仍可恢复。',
    )
  })

  it('删除后焦点交给相邻的一行（被删那一行的按钮已经不在了）', async () => {
    const user = userEvent.setup()
    const { props } = renderSavedPage({
      entries: [snippet({ id: 'a', title: '第一条' }), snippet({ id: 'b', title: '第二条' })],
    })
    const menu = await openRowMenu(user, '第一条')
    await user.click(within(menu).getByRole('menuitem', { name: '删除' }))
    await user.click(screen.getByRole('button', { name: '确认删除「第一条」' }))
    expect(props.onDeleteEntry).toHaveBeenCalledWith('a')
    await waitFor(() => expect(screen.getByRole('button', { name: /^第二条/ })).toHaveFocus())
  })

  it('列表同时标出命令和 Prompt', () => {
    renderSavedPage({
      entries: [
        snippet({ id: 'c', title: '一条命令', kind: 'command' }),
        snippet({ id: 'p', title: '一条提示', kind: 'prompt', langId: 'plaintext' }),
      ],
    })
    expect(screen.getByRole('img', { name: '命令' })).toHaveClass('kind-command')
    expect(screen.getByRole('img', { name: 'Prompt' })).toHaveClass('kind-prompt')
  })

  it('页头不再有「新建」入口：新建统一走全局导航', () => {
    renderSavedPage()
    expect(screen.queryByRole('button', { name: '新建' })).not.toBeInTheDocument()
    expect(screen.queryByRole('menu', { name: '新建' })).not.toBeInTheDocument()
  })

  it('导出与清空收在片段库的「⋯」菜单里', async () => {
    const user = userEvent.setup()
    const { props } = renderSavedPage()
    await user.click(screen.getByRole('button', { name: '片段库操作' }))
    await user.click(screen.getByRole('menuitem', { name: '导出全部为 JSON' }))
    expect(props.onExport).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('button', { name: '片段库操作' }))
    await user.click(screen.getByRole('menuitem', { name: '清空片段库' }))
    const dialog = screen.getByRole('dialog', { name: '清空片段库？' })
    expect(dialog).toHaveTextContent('会把 1 条片段全部移入回收站，30 天内仍可恢复。')
    expect(screen.getByRole('button', { name: '取消' })).toHaveFocus()
    expect(props.onClearAll).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: '确认把 1 条片段全部移入回收站' }))
    expect(props.onClearAll).toHaveBeenCalledTimes(1)
  })

  it('搜索按标题、正文与备注过滤；无匹配时指出筛选并提供清除入口', async () => {
    const user = userEvent.setup()
    renderSavedPage({
      entries: [
        snippet({ id: 'a', title: 'kubectl 命令', content: 'kubectl get nodes', note: '看节点' }),
      ],
    })
    const search = screen.getByRole('searchbox', { name: '搜索片段' })
    expect(search).toHaveAttribute('placeholder', '搜索标题、正文、备注、标签')

    await user.type(search, 'nodes')
    expect(screen.getByRole('button', { name: /^kubectl 命令/ })).toBeInTheDocument()
    await user.clear(search)
    await user.type(search, '看节点')
    expect(screen.getByRole('button', { name: /^kubectl 命令/ })).toBeInTheDocument()

    await user.clear(search)
    await user.type(search, 'docker-compose')
    expect(screen.getByText('没有匹配「docker-compose」的片段')).toBeInTheDocument()
    expect(screen.getByText(/生效中的筛选：关键词「docker-compose」/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '清除搜索与筛选' }))
    expect(screen.getByRole('button', { name: /^kubectl 命令/ })).toBeInTheDocument()
  })

  it('标签可搜索、行内只显示前两个、可按标签筛选', async () => {
    const user = userEvent.setup()
    renderSavedPage({
      entries: [
        snippet({
          id: 'a',
          title: 'kubectl 命令',
          content: 'kubectl get nodes',
          tags: ['k3s', '集群', 'ops'],
        }),
        snippet({ id: 'b', title: 'docker ps', content: 'docker ps', tags: ['docker'] }),
      ],
    })

    const rowA = screen
      .getByRole('button', { name: /^kubectl 命令/ })
      .closest('.row') as HTMLElement
    expect([...rowA.querySelectorAll('.row-tag')].map((el) => el.textContent)).toEqual([
      '#k3s',
      '#集群',
    ])

    // 搜索纳入标签；#tag 只匹配标签
    const search = screen.getByRole('searchbox', { name: '搜索片段' })
    await user.type(search, '#集群')
    expect(screen.queryByRole('button', { name: /^docker ps/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^kubectl 命令/ })).toBeInTheDocument()

    await user.clear(search)
    await user.selectOptions(screen.getByLabelText('标签'), 'docker')
    expect(screen.queryByRole('button', { name: /^kubectl 命令/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^docker ps/ })).toBeInTheDocument()

    // 选中标签但不匹配任何搜索词：空态说出标签筛选，并可一键清除
    await user.type(search, '不存在的词')
    expect(screen.getByText(/标签「#docker」/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '清除搜索与筛选' }))
    expect(screen.getByRole('button', { name: /^kubectl 命令/ })).toBeInTheDocument()
    expect(screen.getByLabelText('标签')).toHaveValue('')
  })

  it('搜索命中高亮、结果计数与清除按钮', async () => {
    const user = userEvent.setup()
    renderSavedPage({
      entries: [
        snippet({ id: 'a', title: 'kubectl 命令', content: 'kubectl get nodes' }),
        snippet({ id: 'b', title: 'docker ps', content: 'docker ps' }),
      ],
    })
    const search = screen.getByRole('searchbox', { name: '搜索片段' })
    await user.type(search, 'kubectl')
    await waitFor(() => expect(document.querySelector('mark.hl')?.textContent).toBe('kubectl'))
    expect(screen.getByText('1 条结果')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '清除搜索' }))
    expect(search).toHaveValue('')
  })

  it('排序：最近使用按 lastUsedAt，标题按 localeCompare；切换回调携带新值', async () => {
    const user = userEvent.setup()
    const { props } = renderSavedPage({
      sort: 'used',
      entries: [
        snippet({ id: 'a', title: 'AAA', updatedAt: NOW - 1000, lastUsedAt: NOW - 5000 }),
        snippet({ id: 'b', title: 'BBB', updatedAt: NOW - 2000, lastUsedAt: NOW - 100 }),
      ],
    })
    const titles = () =>
      Array.from(document.querySelectorAll('.row-title')).map((el) => el.textContent)
    expect(titles()).toEqual(['BBB', 'AAA'])

    await user.selectOptions(screen.getByRole('combobox', { name: '排序' }), 'title')
    expect(props.onSortChange).toHaveBeenCalledWith('title')
  })

  it('只按类型筛空时，空态说的是类型而不是「没有匹配『』」', async () => {
    const user = userEvent.setup()
    const { props } = renderSavedPage({
      entries: [snippet({ id: 'c', title: '一条命令', kind: 'command' })],
      kindFilter: 'prompt',
    })
    expect(screen.getByText('没有 Prompt 类型的片段')).toBeInTheDocument()
    expect(screen.getByText('生效中的筛选：只看 Prompt。换一个关键词，或清除搜索与筛选。'))
    await user.click(screen.getByRole('button', { name: '清除搜索与筛选' }))
    expect(props.onKindFilterChange).toHaveBeenLastCalledWith('all')
  })

  it('类型筛选按钮点击回调携带筛选 id，并带按下态', async () => {
    const user = userEvent.setup()
    const { props } = renderSavedPage()
    await user.click(screen.getByRole('button', { name: '命令' }))
    expect(props.onKindFilterChange).toHaveBeenLastCalledWith('command')
    await user.click(screen.getByRole('button', { name: 'Prompt' }))
    expect(props.onKindFilterChange).toHaveBeenLastCalledWith('prompt')
    const group = screen.getByRole('group', { name: '类型筛选' })
    expect(within(group).getByRole('button', { name: '全部' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  })

  it('置顶条目排在最前并带标记', () => {
    const {
      view: { container },
    } = renderSavedPage({
      entries: [snippet({ id: 'a' }), snippet({ id: 'b', pinned: true })],
    })
    const rows = container.querySelectorAll('.row')
    expect(rows).toHaveLength(2)
    expect(rows[0].querySelector('.tag.pinned')).not.toBeNull()
    expect(rows[0].querySelector('.tag.pinned')).toHaveAccessibleName('已置顶')
    expect(rows[1].querySelector('.tag.pinned')).toBeNull()
  })

  it('当前编辑中的条目带「编辑中」标记', () => {
    const {
      view: { container },
    } = renderSavedPage({
      entries: [snippet({ id: 'a' }), snippet({ id: 'b', title: '第二条' })],
      activeId: 'b',
    })
    const rows = container.querySelectorAll('.row')
    expect(within(rows[0] as HTMLElement).queryByText('编辑中')).toBeNull()
    expect(within(rows[1] as HTMLElement).getByText('编辑中')).toBeInTheDocument()
  })

  it('有回收站入口，角标显示回收站里的条数（0 时不显示数字）', async () => {
    const user = userEvent.setup()
    const onOpenTrash = vi.fn()
    renderSavedPage({ onOpenTrash, trashCount: 3 })

    const button = screen.getByRole('button', { name: '回收站（3 条）' })
    expect(within(button).getByText('3')).toBeInTheDocument()
    await user.click(button)
    expect(onOpenTrash).toHaveBeenCalledTimes(1)

    cleanup()
    renderSavedPage({ onOpenTrash, trashCount: 0 })
    expect(screen.getByRole('button', { name: '回收站（空）' })).toBeInTheDocument()
  })

  it('不传 onOpenTrash 时不渲染回收站入口', () => {
    renderSavedPage()
    expect(screen.queryByRole('button', { name: /^回收站（/ })).not.toBeInTheDocument()
  })

  it('空库说明是手动保存，并给出回编辑器的入口', async () => {
    const user = userEvent.setup()
    const { props } = renderSavedPage({ entries: [] })
    expect(screen.getByText('片段库是空的')).toBeInTheDocument()
    expect(screen.getByText(/点「保存」/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '去编辑器' }))
    expect(props.onOpenEditor).toHaveBeenCalledTimes(1)
  })
})

describe('SavedPage（窄屏：单列，点行进详情）', () => {
  it('不渲染预览区；带 detailId 时整页显示详情，返回交还给列表', () => {
    const { props, view } = renderSavedPage({ isDesktop: false })
    expect(screen.queryByTestId('detail-pane')).toBeNull()
    expect(screen.getByRole('button', { name: /^[c]/ })).toBeInTheDocument()

    view.rerender(<SavedPage {...props} detailId="e1" />)
    expect(screen.getByTestId('detail-pane')).toHaveTextContent(`详情：${TITLE}`)
    expect(props.renderDetail).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'e1' }),
      false,
      0,
      expect.any(Function),
    )
    expect(screen.queryByRole('searchbox', { name: '搜索片段' })).toBeNull()

    view.rerender(<SavedPage {...props} detailId="missing" />)
    expect(screen.getByText('这条片段不存在或已经被删除')).toBeInTheDocument()
  })

  it('返回列表后关键词还在，焦点交回刚才打开的那一行', async () => {
    const user = userEvent.setup()
    const { props, view } = renderSavedPage({
      isDesktop: false,
      entries: [snippet({ id: 'a', title: '第一条' }), snippet({ id: 'b', title: '第二条' })],
    })
    await user.type(screen.getByRole('searchbox', { name: '搜索片段' }), '条')
    await user.click(screen.getByRole('button', { name: /^第二条/ }))
    expect(props.onOpenDetail).toHaveBeenCalledWith('b')

    view.rerender(<SavedPage {...props} detailId="b" />)
    view.rerender(<SavedPage {...props} detailId={null} />)
    expect(screen.getByRole('searchbox', { name: '搜索片段' })).toHaveValue('条')
    expect(screen.getByRole('button', { name: /^第二条/ })).toHaveFocus()
  })

  it('深链直接进详情再返回时不抢焦点（不是从列表点进去的）', () => {
    const { props, view } = renderSavedPage({ isDesktop: false, detailId: 'e1' })
    view.rerender(<SavedPage {...props} detailId={null} />)
    expect(screen.getByRole('button', { name: /^[c]/ })).not.toHaveFocus()
  })
})

describe('SavedPage（收藏夹管理，云端模式）', () => {
  const COLLECTIONS: ApiCollection[] = [
    { id: 1, name: 'work', color: '#3f8f7d', order: 0 },
    { id: 2, name: '笔记', color: '#5a7fb8', order: 1 },
  ]

  function renderCloudPage(overrides: Partial<SavedPageProps> = {}) {
    const base: Partial<SavedPageProps> = {
      cloudMode: true,
      collections: COLLECTIONS,
      activeCollectionId: null,
      onSelectCollection: vi.fn(),
      collectionCounts: { 1: 3, 2: 0 },
      entries: [
        snippet({ id: 'work-1', collectionId: 1 }),
        snippet({ id: 'work-2', collectionId: 1 }),
        snippet({ id: 'work-3', collectionId: 1 }),
        snippet({ id: 'unfiled' }),
      ],
      onCreateCollection: vi.fn(
        async (name: string, color: string): Promise<ApiCollection | null> => ({
          id: 9,
          name,
          color,
          order: 2,
        }),
      ),
      onUpdateCollection: vi.fn(async () => {}),
      onDeleteCollection: vi.fn(async () => {}),
      onMoveCollection: vi.fn(async () => {}),
      onMoveEntry: vi.fn(),
      ...overrides,
    }
    return renderSavedPage(base)
  }

  it('面板列出全部收藏夹与各自条目数，点击行触发筛选', async () => {
    const user = userEvent.setup()
    const { props } = renderCloudPage()
    const panel = screen.getByRole('region', { name: '收藏夹' })
    expect(within(panel).getByRole('button', { name: /全部收藏夹/ })).toBeInTheDocument()
    expect(within(panel).getByText('4')).toBeInTheDocument()
    const workRow = within(panel).getByRole('button', { name: /^work/ })
    expect(within(workRow).getByText('3')).toBeInTheDocument()
    const noteRow = within(panel).getByRole('button', { name: /^笔记/ })
    expect(within(noteRow).getByText('0')).toBeInTheDocument()
    // 颜色圆点按用户数据渲染色值（不走主题令牌）
    expect(workRow.querySelector('.collection-dot')).not.toBeNull()

    await user.click(workRow)
    expect(props.onSelectCollection).toHaveBeenCalledWith(1)
    await user.click(within(panel).getByRole('button', { name: /全部收藏夹/ }))
    expect(props.onSelectCollection).toHaveBeenLastCalledWith(null)
  })

  it('从收藏夹清空时确认整个片段库，之后同步的新条目不在清空范围内', async () => {
    const user = userEvent.setup()
    const { props, view } = renderCloudPage({ activeCollectionId: 1 })
    const list = screen.getByRole('region', { name: '片段列表' })
    expect(within(list).getAllByRole('button', { name: /^curl -sfL/ })).toHaveLength(3)
    await user.click(screen.getByRole('button', { name: '片段库操作' }))
    await user.click(screen.getByRole('menuitem', { name: '清空片段库' }))
    const dialog = screen.getByRole('dialog', { name: '清空片段库？' })
    expect(dialog).toHaveTextContent('范围包括所有收藏夹')

    view.rerender(
      <SavedPage {...props} entries={[...props.entries, snippet({ id: 'newly-synced' })]} />,
    )
    await user.click(within(dialog).getByRole('button', { name: '确认把 4 条片段全部移入回收站' }))
    expect(props.onClearAll).toHaveBeenCalledWith(props.entries.map((entry) => entry.id))
  })

  it('选中态高亮：选中「全部收藏夹」时它那一行也带 active（不只是文字变色）', () => {
    // 选中态的背景挂在 li.collection-item.active 上，只有按钮上的 active 会让高亮整块丢失
    renderCloudPage({ activeCollectionId: null })
    let items = screen.getByRole('region', { name: '收藏夹' }).querySelectorAll('.collection-item')
    expect(items[0].classList.contains('active')).toBe(true)
    expect(items[1].classList.contains('active')).toBe(false)

    cleanup()
    renderCloudPage({ activeCollectionId: 1 })
    items = screen.getByRole('region', { name: '收藏夹' }).querySelectorAll('.collection-item')
    expect(items[0].classList.contains('active')).toBe(false)
    expect(items[1].classList.contains('active')).toBe(true)
  })

  it('未登录时不出现收藏夹面板，行菜单里也没有收藏夹', async () => {
    const user = userEvent.setup()
    renderSavedPage()
    expect(screen.queryByRole('region', { name: '收藏夹' })).toBeNull()
    const menu = await openRowMenu(user)
    expect(within(menu).queryByRole('menuitemradio', { name: '未分类' })).toBeNull()
  })

  it('新建收藏夹：对话框里填名称与颜色后提交', async () => {
    const user = userEvent.setup()
    const { props } = renderCloudPage()
    await user.click(screen.getByRole('button', { name: /新建收藏夹/ }))
    const dialog = screen.getByRole('dialog', { name: '新建收藏夹' })
    await user.type(within(dialog).getByRole('textbox', { name: '名称' }), '  临时  ')
    await user.click(within(dialog).getByRole('radio', { name: '鼠尾草' }))
    await user.click(within(dialog).getByRole('button', { name: '创建' }))
    expect(props.onCreateCollection).toHaveBeenCalledWith('临时', '#7d9463')
    // 成功后对话框自行收起
    expect(screen.queryByRole('dialog', { name: '新建收藏夹' })).toBeNull()
  })

  it('新建收藏夹：重名等失败就地报错且对话框不关闭', async () => {
    const user = userEvent.setup()
    const { props } = renderCloudPage({
      onCreateCollection: vi.fn(async () => {
        throw new Error('同名收藏夹已存在')
      }),
    })
    await user.click(screen.getByRole('button', { name: /新建收藏夹/ }))
    const dialog = screen.getByRole('dialog', { name: '新建收藏夹' })
    await user.type(within(dialog).getByRole('textbox', { name: '名称' }), 'work')
    await user.click(within(dialog).getByRole('button', { name: '创建' }))
    expect(props.onCreateCollection).toHaveBeenCalledTimes(1)
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('同名收藏夹已存在')
    expect(screen.getByRole('dialog', { name: '新建收藏夹' })).toBeInTheDocument()
  })

  it('新建收藏夹：名称为空时不发请求，就地提示', async () => {
    const user = userEvent.setup()
    const { props } = renderCloudPage()
    await user.click(screen.getByRole('button', { name: /新建收藏夹/ }))
    const dialog = screen.getByRole('dialog', { name: '新建收藏夹' })
    await user.click(within(dialog).getByRole('button', { name: '创建' }))
    expect(props.onCreateCollection).not.toHaveBeenCalled()
    expect(within(dialog).getByRole('alert')).toHaveTextContent('收藏夹名称不能为空')
  })

  it('新建收藏夹：在名称框里按 Enter 即可提交（键盘可达）', async () => {
    const user = userEvent.setup()
    const { props } = renderCloudPage()
    await user.click(screen.getByRole('button', { name: /新建收藏夹/ }))
    const dialog = screen.getByRole('dialog', { name: '新建收藏夹' })
    await user.type(within(dialog).getByRole('textbox', { name: '名称' }), 'k8s{Enter}')
    expect(props.onCreateCollection).toHaveBeenCalledWith('k8s', expect.any(String))
  })

  it('编辑收藏夹：改名称与颜色后 PATCH', async () => {
    const user = userEvent.setup()
    const { props } = renderCloudPage()
    await user.click(screen.getByRole('button', { name: '管理收藏夹「work」' }))
    const dialog = screen.getByRole('dialog', { name: '编辑收藏夹「work」' })
    const input = within(dialog).getByRole('textbox', { name: '名称' })
    expect(input).toHaveValue('work')
    await user.clear(input)
    await user.type(input, '工作')
    await user.click(within(dialog).getByRole('radio', { name: '玫瑰' }))
    await user.click(within(dialog).getByRole('button', { name: '保存' }))
    expect(props.onUpdateCollection).toHaveBeenCalledWith(1, { name: '工作', color: '#c06a86' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('编辑收藏夹：没有任何改动时保存不发请求', async () => {
    const user = userEvent.setup()
    const { props } = renderCloudPage()
    await user.click(screen.getByRole('button', { name: '管理收藏夹「work」' }))
    const dialog = screen.getByRole('dialog', { name: '编辑收藏夹「work」' })
    await user.click(within(dialog).getByRole('button', { name: '保存' }))
    expect(props.onUpdateCollection).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('排序：上移/下移触发回调，边界上按钮置灰', async () => {
    const user = userEvent.setup()
    const { props } = renderCloudPage()
    await user.click(screen.getByRole('button', { name: '管理收藏夹「笔记」' }))
    const dialog = screen.getByRole('dialog', { name: '编辑收藏夹「笔记」' })
    // 笔记 order=1 在最后：不能再下移
    expect(within(dialog).getByRole('button', { name: '下移收藏夹「笔记」' })).toBeDisabled()
    await user.click(within(dialog).getByRole('button', { name: '上移收藏夹「笔记」' }))
    expect(props.onMoveCollection).toHaveBeenCalledWith(2, -1)
  })

  it('删除收藏夹：统一确认框说明会影响到多少条片段，默认聚焦取消；确认后才删', async () => {
    const user = userEvent.setup()
    const { props } = renderCloudPage()
    await user.click(screen.getByRole('button', { name: '管理收藏夹「work」' }))
    await user.click(
      within(screen.getByRole('dialog', { name: '编辑收藏夹「work」' })).getByRole('button', {
        name: '删除收藏夹',
      }),
    )
    const confirm = screen.getByRole('dialog', { name: '删除收藏夹「work」' })
    expect(confirm).toHaveTextContent('其中的 3 条片段会变为未分类，片段本身不会被删除。')
    expect(within(confirm).getByRole('button', { name: '取消' })).toHaveFocus()
    await user.click(within(confirm).getByRole('button', { name: '取消' }))
    expect(props.onDeleteCollection).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: '管理收藏夹「work」' }))
    await user.click(
      within(screen.getByRole('dialog', { name: '编辑收藏夹「work」' })).getByRole('button', {
        name: '删除收藏夹',
      }),
    )
    await user.click(screen.getByRole('button', { name: '确认删除收藏夹「work」' }))
    expect(props.onDeleteCollection).toHaveBeenCalledWith(1)
  })

  it('删除空收藏夹时说明「还没有片段」', async () => {
    const user = userEvent.setup()
    renderCloudPage()
    await user.click(screen.getByRole('button', { name: '管理收藏夹「笔记」' }))
    await user.click(screen.getByRole('button', { name: '删除收藏夹' }))
    expect(screen.getByRole('dialog', { name: '删除收藏夹「笔记」' })).toHaveTextContent(
      '这个收藏夹里还没有片段。',
    )
  })

  it('default 是系统收藏夹：不能重命名或删除，但仍可改色', async () => {
    const user = userEvent.setup()
    const { props } = renderCloudPage({
      collections: [{ id: 5, name: 'default', color: '#c96442', order: 0 }],
      collectionCounts: { 5: 1 },
    })
    expect(screen.getByText('系统')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '管理收藏夹「default」' }))
    const dialog = screen.getByRole('dialog', { name: '编辑收藏夹「default」' })
    expect(within(dialog).getByRole('textbox', { name: '名称' })).toBeDisabled()
    expect(within(dialog).getByRole('button', { name: '删除收藏夹' })).toBeDisabled()
    expect(within(dialog).getByText(/系统收藏夹/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('radio', { name: '琥珀' }))
    await user.click(within(dialog).getByRole('button', { name: '保存' }))
    expect(props.onUpdateCollection).toHaveBeenCalledWith(5, { color: '#d9a24a' })
  })

  it('行菜单「移到收藏夹」：列出未分类与各收藏夹，选中后回写归属并标出当前项', async () => {
    const user = userEvent.setup()
    const { props } = renderCloudPage({
      entries: [snippet({ title: 'kubectl get nodes', collectionId: 2 })],
    })
    const menu = await openRowMenu(user, 'kubectl get nodes')
    expect(within(menu).getByText('移到收藏夹')).toBeInTheDocument()
    expect(within(menu).getByRole('menuitemradio', { name: '未分类' })).toHaveAttribute(
      'aria-checked',
      'false',
    )
    expect(within(menu).getByRole('menuitemradio', { name: '笔记' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    await user.click(within(menu).getByRole('menuitemradio', { name: 'work' }))
    expect(props.onMoveEntry).toHaveBeenCalledWith('e1', 1)
    // 选完即收起
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('行菜单里按 Escape 收起并把焦点还给「⋯」', async () => {
    const user = userEvent.setup()
    renderCloudPage({ entries: [snippet({ title: 'kubectl get nodes' })] })
    const trigger = screen.getByRole('button', { name: '更多操作：「kubectl get nodes」' })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await user.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
  })

  it('行菜单「新建收藏夹…」：创建成功后直接把条目移进去', async () => {
    const user = userEvent.setup()
    const { props } = renderCloudPage({ entries: [snippet({ title: 'kubectl get nodes' })] })
    const menu = await openRowMenu(user, 'kubectl get nodes')
    await user.click(within(menu).getByRole('menuitem', { name: '新建收藏夹…' }))
    const dialog = screen.getByRole('dialog', { name: '新建收藏夹' })
    await user.type(within(dialog).getByRole('textbox', { name: '名称' }), 'k8s')
    await user.click(within(dialog).getByRole('button', { name: '创建' }))
    expect(props.onCreateCollection).toHaveBeenCalledWith('k8s', expect.any(String))
    expect(props.onMoveEntry).toHaveBeenCalledWith('e1', 9)
  })

  it('条目行显示所属收藏夹与色点；筛选到空收藏夹时给出针对性提示与返回入口', async () => {
    const user = userEvent.setup()
    const onSelectCollection = vi.fn()
    renderCloudPage({ entries: [snippet({ title: 'kubectl get nodes', collectionId: 1 })] })
    const tag = screen.getByTitle('收藏夹：work')
    expect(tag.querySelector('.collection-dot')).not.toBeNull()

    cleanup()
    renderCloudPage({ entries: [], activeCollectionId: 1, onSelectCollection })
    expect(screen.getByText('这个收藏夹还是空的')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '查看全部片段' }))
    expect(onSelectCollection).toHaveBeenCalledWith(null)
  })
})

describe('SnippetDetailPage（片段详情 / 预览）', () => {
  function renderDetail(overrides: Partial<SnippetDetailPageProps> = {}) {
    const props: SnippetDetailPageProps = {
      entry: snippet({
        tags: ['k3s', 'install'],
        createdAt: NOW - 86_400_000,
        updatedAt: NOW - 30_000,
      }),
      retentionDays: 30,
      onOpenInEditor: vi.fn(),
      onCopy: vi.fn(),
      onTogglePin: vi.fn(),
      onDelete: vi.fn(),
      ...overrides,
    }
    const view = render(<SnippetDetailPage {...props} />)
    return { props, view }
  }

  async function openDetailMenu(user: ReturnType<typeof userEvent.setup>, title = TITLE) {
    await user.click(screen.getByRole('button', { name: `片段操作：「${title}」` }))
    return screen.getByRole('menu', { name: `片段操作：「${title}」` })
  }

  it('已命名的标题也能点击修改：回车提交，Esc 放弃', async () => {
    const user = userEvent.setup()
    const onTitleChange = vi.fn()
    renderDetail({ autoTitle: false, onTitleChange })

    const title = screen.getByRole('button', { name: `点击修改标题：${TITLE}` })
    expect(title).not.toHaveClass('auto')
    await user.click(title)
    const input = screen.getByRole('textbox', { name: '片段标题' })
    expect(input).toHaveFocus()
    expect(input).toHaveValue(TITLE)
    await user.clear(input)
    await user.type(input, '安装 k3s{Enter}')
    expect(onTitleChange).toHaveBeenCalledWith('e1', '安装 k3s')

    await user.click(screen.getByRole('button', { name: `点击修改标题：${TITLE}` }))
    await user.type(screen.getByRole('textbox', { name: '片段标题' }), '不要{Escape}')
    expect(onTitleChange).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('textbox', { name: '片段标题' })).not.toBeInTheDocument()
  })

  it('自动标题保持次要色样式与「补一个标题」提示', () => {
    renderDetail({ autoTitle: true, onTitleChange: vi.fn() })
    expect(screen.getByRole('button', { name: `点击补一个标题：${TITLE}` })).toHaveClass('auto')
  })

  it('「⋯ → 重命名」进入标题编辑；不支持改标题时没有这一项', async () => {
    const user = userEvent.setup()
    const onTitleChange = vi.fn()
    const { view, props } = renderDetail({ onTitleChange })

    await user.click(within(await openDetailMenu(user)).getByRole('menuitem', { name: '重命名' }))
    const input = screen.getByRole('textbox', { name: '片段标题' })
    expect(input).toHaveFocus()
    await user.clear(input)
    await user.type(input, '新标题{Enter}')
    expect(onTitleChange).toHaveBeenCalledWith('e1', '新标题')

    view.rerender(<SnippetDetailPage {...props} onTitleChange={undefined} />)
    const menu = await openDetailMenu(user)
    expect(within(menu).queryByRole('menuitem', { name: '重命名' })).not.toBeInTheDocument()
  })

  it('列表发来的重命名请求直接进入标题编辑，同一序号只处理一次', async () => {
    const onTitleChange = vi.fn()
    const { view, props } = renderDetail({ onTitleChange, renameRequest: 1 })
    const input = await screen.findByRole('textbox', { name: '片段标题' })
    expect(input).toHaveValue(TITLE)
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: '片段标题' })).not.toBeInTheDocument()

    view.rerender(<SnippetDetailPage {...props} renameRequest={1} />)
    expect(screen.queryByRole('textbox', { name: '片段标题' })).not.toBeInTheDocument()
    view.rerender(<SnippetDetailPage {...props} renameRequest={2} />)
    expect(await screen.findByRole('textbox', { name: '片段标题' })).toBeInTheDocument()
  })

  it('进入编辑后通知上层请求已处理', async () => {
    const onRenameHandled = vi.fn()
    renderDetail({ onTitleChange: vi.fn(), renameRequest: 1, onRenameHandled })
    await screen.findByRole('textbox', { name: '片段标题' })
    expect(onRenameHandled).toHaveBeenCalledTimes(1)
  })

  it('展示标题、类型、元信息与逐字的正文', () => {
    freezeClock()
    const { view } = renderDetail()
    expect(screen.getByRole('heading', { name: TITLE })).toBeInTheDocument()
    expect(screen.getByText('命令', { selector: '.tag.kind-command' })).toBeInTheDocument()
    expect(screen.getByText(`30 秒前 · Shell / Bash · ${CONTENT.length} 字符 · 1 行`))
    expect(view.container.querySelector('.detail-body')).toHaveTextContent(CONTENT)
  })

  it('命令按逻辑行显示行号：行号不进正文，各行拼回去就是原文', () => {
    renderDetail({ entry: snippet({ content: 'a\nb\nc' }) })
    const region = screen.getByRole('region', { name: '片段内容' })
    expect([...region.querySelectorAll('.cm-line')].map((el) => el.textContent)).toEqual([
      'a',
      'b',
      'c',
    ])
    // 行号在 gutter 里：只读实例把它标成 aria-hidden，且不参与正文
    const gutters = [...region.querySelectorAll('.cm-gutterElement')].filter(
      (el) => (el as HTMLElement).style.visibility !== 'hidden',
    )
    expect(gutters.map((el) => el.textContent)).toEqual(['1', '2', '3'])
    expect(region.querySelector('.cm-gutters')).toHaveAttribute('aria-hidden', 'true')
    expect(region.querySelector('.cm-content')).toHaveAttribute('aria-readonly', 'true')
  })

  it('尾随换行如实保留：预览多出一个空行，行数与编辑器一致', () => {
    renderDetail({ entry: snippet({ content: 'a\n' }) })
    const region = screen.getAllByRole('region', { name: '片段内容' })[0]
    // 只读实例与编辑器一样保留正文：第二个逻辑行就是空的
    expect([...region.querySelectorAll('.cm-line')].map((el) => el.textContent)).toEqual(['a', ''])
    expect(screen.getByText(/2 行/)).toBeInTheDocument()
  })

  it('长片段不再截断：只读实例只渲染可视区，正文整段保留', () => {
    const content = Array.from({ length: 600 }, (_, i) => `line ${i + 1}`).join('\n')
    renderDetail({ entry: snippet({ content }) })
    const region = screen.getByRole('region', { name: '片段内容' })
    // CodeMirror 虚拟化：600 行只铺出可视区那几十个节点
    expect(region.querySelectorAll('.cm-line').length).toBeLessThan(600)
    expect(region.querySelector('.cm-content')?.textContent).toContain('line 1')
    expect(screen.queryByText(/仅显示前/)).toBeNull()
    expect(screen.getByText(/600 行/)).toBeInTheDocument()
  })

  it('命令预览：占位符带与编辑器相同的装饰标记', () => {
    renderDetail()
    const region = screen.getByRole('region', { name: '片段内容' })
    expect([...region.querySelectorAll('.cm-vp-placeholder')].map((el) => el.textContent)).toEqual([
      'YOUR_TOKEN',
    ])
    expect(region.querySelector('.preview-host')).toHaveClass('is-command')
  })

  it('预览头部显示「N 个待替换」；有占位符时主按钮是「填充并复制」，次按钮是「复制原文」', () => {
    const { view } = renderDetail()
    expect(view.container.querySelector('.detail-tags .tag.pending')).toHaveTextContent(
      '1 个待替换',
    )
    expect(screen.getByRole('button', { name: '填充并复制' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '复制原文' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^复制$/ })).toBeNull()

    cleanup()
    renderDetail({ entry: snippet({ content: 'docker run -d -p 80:80 nginx' }) })
    // 没有占位符：保持「复制」，也不显示待替换计数
    expect(screen.getByRole('button', { name: /^复制$/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '填充并复制' })).toBeNull()
    expect(screen.queryByText(/个待替换/)).toBeNull()
  })

  it('从预览「填充并复制」：得到替换后的文本，条目原文不变', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    const { props } = renderDetail()
    await user.click(screen.getByRole('button', { name: '填充并复制' }))

    // 通用变量面板在片段库里直接打开，焦点落在第一个字段
    const dialog = screen.getByRole('dialog', { name: '填充变量' })
    const field = within(dialog).getByRole('textbox', { name: '变量 YOUR_TOKEN 的值' })
    expect(field).toHaveFocus()
    // 允许部分填写：没填完也能复制（未填字段按偏好保留占位符）
    expect(within(dialog).getByRole('button', { name: '填充并复制' })).toBeEnabled()

    await user.type(field, 'MY_TOKEN')
    await user.click(within(dialog).getByRole('button', { name: '填充并复制' }))

    expect(writeText).toHaveBeenCalledWith(CONTENT.replace('YOUR_TOKEN', 'MY_TOKEN'))
    // 原文与条目都没被动过
    expect(props.entry.content).toBe(CONTENT)
    expect(
      screen.getByRole('region', { name: '片段内容' }).querySelector('.cm-content'),
    ).toHaveTextContent('YOUR_TOKEN')
    expect(props.onCopy).not.toHaveBeenCalled()
  })

  it('变量面板里可以跳到编辑器继续填；「复制原模板」复制的是原文', async () => {
    const user = userEvent.setup()
    const onOpenInEditor = vi.fn()
    const onCopy = vi.fn()
    renderDetail({ onOpenInEditor, onCopy })
    await user.click(screen.getByRole('button', { name: '填充并复制' }))
    const dialog = screen.getByRole('dialog', { name: '填充变量' })

    await user.click(within(dialog).getByRole('button', { name: '复制原模板' }))
    expect(onCopy).toHaveBeenCalledTimes(1)

    await user.click(within(dialog).getByRole('button', { name: '在编辑器中打开' }))
    expect(onOpenInEditor).toHaveBeenCalledWith('e1')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '填充变量' })).toBeNull())
  })

  it('Prompt 预览：无衬线、不显示行号，变量名标记为占位符，正文逐字保留', () => {
    const content = '请为 {{service}} 写一份报告，参考 `kubectl top` 的输出'
    renderDetail({ entry: snippet({ kind: 'prompt', langId: 'markdown', content }) })
    const region = screen.getByRole('region', { name: '片段内容' })
    expect(region.querySelector('.preview-host')).toHaveClass('is-prompt')
    expect(region.querySelector('.cm-content')?.textContent).toBe(content)
    expect([...region.querySelectorAll('.cm-vp-placeholder')].map((el) => el.textContent)).toEqual([
      '{{service}}',
    ])
    expect(screen.getByText('Prompt', { selector: '.tag.kind-prompt' })).toBeInTheDocument()
  })

  it('备注直接显示在标题下', () => {
    renderDetail({ entry: snippet({ note: '重装 k3s 用的安装脚本' }) })
    expect(screen.getByText('重装 k3s 用的安装脚本')).toBeInTheDocument()
  })

  it('分享在标题栏，不在 ⋯ 里；没有回调时不显示', async () => {
    const user = userEvent.setup()
    const onShare = vi.fn()
    const { props } = renderDetail({ onShare })
    await user.click(screen.getByRole('button', { name: '分享' }))
    expect(onShare).toHaveBeenCalledWith(props.entry)
    const menu = await openDetailMenu(user)
    expect(within(menu).queryByRole('menuitem', { name: '分享' })).toBeNull()

    cleanup()
    renderDetail()
    expect(screen.queryByRole('button', { name: '分享' })).toBeNull()
  })

  it('动作：返回 / 在编辑器中打开 / 复制；⋯ 里是置顶与删除（二次确认）', async () => {
    const user = userEvent.setup()
    const { props } = renderDetail({ onBack: vi.fn() })
    await user.click(screen.getByRole('button', { name: '返回片段列表' }))
    expect(props.onBack).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole('button', { name: '在编辑器中打开' }))
    expect(props.onOpenInEditor).toHaveBeenCalledWith('e1')
    await user.click(screen.getByRole('button', { name: '复制原文' }))
    expect(props.onCopy).toHaveBeenCalledWith(props.entry)

    const menu = await openDetailMenu(user)
    await user.click(within(menu).getByRole('menuitem', { name: '置顶' }))
    expect(props.onTogglePin).toHaveBeenCalledWith('e1')

    const again = await openDetailMenu(user)
    await user.click(within(again).getByRole('menuitem', { name: '删除' }))
    expect(props.onDelete).not.toHaveBeenCalled()
    const dialog = screen.getByRole('dialog', { name: `删除「${TITLE}」？` })
    expect(dialog).toHaveTextContent('这条命令会移入回收站，30 天内仍可恢复。')
    // 危险确认默认聚焦取消；取消不删
    expect(within(dialog).getByRole('button', { name: '取消' })).toHaveFocus()
    await user.click(within(dialog).getByRole('button', { name: '取消' }))
    expect(props.onDelete).not.toHaveBeenCalled()

    const third = await openDetailMenu(user)
    await user.click(within(third).getByRole('menuitem', { name: '删除' }))
    await user.click(screen.getByRole('button', { name: `确认删除「${TITLE}」` }))
    expect(props.onDelete).toHaveBeenCalledWith('e1')
  })

  it('桌面预览区（embedded）没有返回按钮；窄屏详情页有', () => {
    renderDetail({ embedded: true })
    expect(screen.queryByRole('button', { name: '返回片段列表' })).toBeNull()
    cleanup()
    renderDetail({ onBack: vi.fn() })
    expect(screen.getByRole('button', { name: '返回片段列表' })).toBeInTheDocument()
  })

  it('⋯ 里可改类型，回调携带条目 id', async () => {
    const user = userEvent.setup()
    const onKindChange = vi.fn()
    const { props } = renderDetail({ onKindChange })
    const menu = await openDetailMenu(user)
    await user.click(within(menu).getByRole('menuitem', { name: '改为 Prompt' }))
    expect(onKindChange).toHaveBeenCalledWith(props.entry.id, 'prompt')
  })

  it('置顶条目：标签与「取消置顶」', async () => {
    const user = userEvent.setup()
    renderDetail({ entry: snippet({ pinned: true }) })
    expect(screen.getByText('已置顶')).toBeInTheDocument()
    const menu = await openDetailMenu(user)
    expect(within(menu).getByRole('menuitem', { name: '取消置顶' })).toBeInTheDocument()
  })

  it('「属性」显示使用次数与最近使用时间', () => {
    freezeClock()
    renderDetail({ entry: snippet({ usageCount: 4, lastUsedAt: NOW - 60_000 }) })
    const details = screen.getByText('属性').closest('details') as HTMLElement
    expect(details).toHaveTextContent('用过 4 次')
    expect(details).toHaveTextContent('最近 1 分钟前')
  })

  it('「属性」默认折叠，里面有标签、字符数与创建 / 更新时间', () => {
    freezeClock()
    const { view } = renderDetail()
    const details = view.container.querySelector('details.detail-props') as HTMLDetailsElement
    expect(details).not.toHaveAttribute('open')
    expect(details).toHaveTextContent('属性')
    const ddOfRow = (label: string) =>
      Array.from(details.querySelectorAll('dl > div'))
        .find((row) => row.querySelector('dt')?.textContent === label)
        ?.querySelector('dd')?.textContent
    expect(ddOfRow('标签')).toBe('#k3s  #install')
    expect(ddOfRow('字符数')).toBe(String(CONTENT.length))
    expect(ddOfRow('创建')).toBe('1 天前')
    expect(ddOfRow('更新')).toBe('30 秒前')
  })

  it('登录版：⋯ 里可移到收藏夹、就地新建；属性里显示所属收藏夹', async () => {
    const user = userEvent.setup()
    const onMoveEntry = vi.fn()
    const collections: ApiCollection[] = [
      { id: 1, name: 'work', color: '#3f8f7d', order: 0 },
      { id: 2, name: '笔记', color: '#5a7fb8', order: 1 },
    ]
    const onCreateCollection = vi.fn(async (): Promise<ApiCollection | null> => ({
      id: 7,
      name: '临时',
      color: '#3f8f7d',
      order: 2,
    }))
    renderDetail({ collections, onMoveEntry, onCreateCollection })

    let menu = await openDetailMenu(user)
    await user.click(within(menu).getByRole('menuitemradio', { name: 'work' }))
    expect(onMoveEntry).toHaveBeenCalledWith('e1', 1)

    menu = await openDetailMenu(user)
    await user.click(within(menu).getByRole('menuitem', { name: '新建收藏夹…' }))
    const dialog = screen.getByRole('dialog', { name: '新建收藏夹' })
    await user.type(within(dialog).getByRole('textbox', { name: '名称' }), '临时')
    await user.click(within(dialog).getByRole('button', { name: '创建' }))
    expect(onMoveEntry).toHaveBeenCalledWith('e1', 7)

    cleanup()
    renderDetail({
      entry: snippet({ collectionId: 2 }),
      collections,
      onMoveEntry,
      onCreateCollection,
    })
    expect(
      screen.getByText('笔记', { selector: '.detail-props .collection-inline' }),
    ).toBeInTheDocument()
  })

  it('未登录：属性里没有收藏夹一行', () => {
    const { view } = renderDetail({ collections: [] })
    expect(view.container.querySelector('.detail-props')).not.toHaveTextContent('收藏夹')
  })
})

describe('SavedPage（两栏之间的分隔条）', () => {
  it('桌面：分隔条指向列表栏；回车是「恢复默认宽度」，不会打开选中项', () => {
    const onListWidthChange = vi.fn()
    const { props } = renderSavedPage({ onListWidthChange })
    const handle = screen.getByRole('separator', { name: /调整片段列表宽度/ })
    const list = screen.getByRole('region', { name: '片段列表' })
    expect(handle).toHaveAttribute('aria-controls', list.id)
    expect(handle).toHaveAttribute('aria-orientation', 'vertical')
    expect(handle).toHaveAttribute('tabindex', '0')

    handle.focus()
    fireEvent.keyDown(handle, { key: 'Enter' })
    expect(onListWidthChange).toHaveBeenCalledWith(null)
    // 回车归分隔条自己：片段库的「Enter 预览选中项」不能跟着触发
    expect(props.onOpenDetail).not.toHaveBeenCalled()
  })

  it('窄屏是单列：没有分隔条', () => {
    renderSavedPage({ isDesktop: false })
    expect(screen.queryByRole('separator')).not.toBeInTheDocument()
  })
})
