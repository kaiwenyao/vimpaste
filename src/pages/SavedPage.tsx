import {
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { languageLabel } from '../detection/language'
import type { Snippet, SnippetKind } from '../storage/snippets'
import { isAutoTitle } from '../storage/snippets'
import { formatRelativeTime } from '../utils/time'
import { excerptAroundMatch, matchesSnippetQuery } from '../utils/search'
import type { LibrarySort } from '../storage/prefs'
import { hasFillFields } from '../utils/fill'
import { hasOpenDialog, hasOpenMenu, isTextEntry } from '../utils/focus'
import type { ApiCollection, CollectionPatch } from '../cloud/api'
import { nextColor } from '../utils/collections'
import { CollectionFormDialog, ColorDot } from '../components/CollectionDialogs'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Highlight } from '../components/Highlight'
import { CollectionPanel } from '../components/CollectionPanel'
import { Menu } from '../components/Menu'
import type { MenuEntry } from '../components/Menu'
import { Resizer } from '../components/Resizer'
import {
  IconChevronLeft,
  IconClose,
  IconCopy,
  IconPin,
  IconSearch,
  IconTrash,
} from '../components/icons'

export type SnippetKindFilter = 'all' | SnippetKind

export interface SavedPageProps {
  /** 当前收藏夹筛选下的全部条目（App 已按收藏夹裁好） */
  entries: Snippet[]
  /** 当前编辑器中已打开的条目 */
  activeId: string | null
  /**
   * 路由里的详情 id（#/saved/:id）。桌面把它显示为右侧预览，窄屏显示为独立页面；
   * 这个组件在列表与详情之间保持挂载，所以搜索、筛选与滚动位置都不会丢。
   */
  detailId: string | null
  isDesktop: boolean
  /** 回收站保留天数：删除确认里如实说明（取自部署配置） */
  retentionDays: number
  /** 渲染一条条目的详情；embedded=true 时是桌面右侧的预览区 */
  /**
   * renameRequest > 0 表示「⋯ → 重命名」待处理；详情进入编辑后调用 onRenameHandled 清掉，
   * 否则窄屏返回列表再进详情（详情重新挂载）会再次进入编辑。
   */
  renderDetail: (
    entry: Snippet,
    embedded: boolean,
    renameRequest: number,
    onRenameHandled: () => void,
  ) => ReactNode
  /** 行菜单里显示「重命名」：打开详情并进入标题编辑（详情需要支持改标题） */
  canRename?: boolean
  /** 点击条目行：桌面选中并预览，窄屏进入详情页 */
  onOpenDetail: (id: string) => void
  /** 窄屏详情页的「返回片段列表」 */
  onShowList: () => void
  onOpenInEditor: (id: string) => void
  onCopy: (entry: Snippet) => void
  onShare?: (entry: Snippet) => void
  /** 有可填占位符时 y 走「填充并复制」；不传则一律直接复制原文 */
  onFillAndCopy?: (entry: Snippet) => void
  onTogglePin: (id: string) => void
  onDeleteEntry: (id: string) => void
  onClearAll: (ids: readonly string[]) => void
  kindFilter: SnippetKindFilter
  onKindFilterChange: (filter: SnippetKindFilter) => void
  /** 列表排序：最近更新 / 最近使用 / 标题 */
  sort: LibrarySort
  onSortChange: (sort: LibrarySort) => void
  /** —— 云端模式（匿名路径不传）—— */
  cloudMode?: boolean
  collections?: ApiCollection[]
  activeCollectionId?: number | null
  onSelectCollection?: (id: number | null) => void
  /** 每个收藏夹的条目数（对全集计数，不随筛选变化） */
  collectionCounts?: Record<number, number>
  onCreateCollection?: (name: string, color: string) => Promise<ApiCollection | null>
  onUpdateCollection?: (id: number, patch: CollectionPatch) => Promise<void>
  onDeleteCollection?: (id: number) => Promise<void>
  /** 收藏夹排序：dir=-1 上移，1 下移 */
  onMoveCollection?: (id: number, dir: -1 | 1) => Promise<void>
  /** 把条目移到收藏夹（null = 未分类） */
  onMoveEntry?: (entryId: string, collectionId: number | null) => void
  /** 打开回收站（#/trash）；不传则没有入口 */
  onOpenTrash?: () => void
  /** 回收站里的条目数（入口角标；0 时不显示数字） */
  trashCount?: number
  /** 片段库后台加载中（首屏不等全库）：列表区显示加载状态，不显示空状态 */
  loading?: boolean
  /** 加载失败的原因；列表为空时显示重试入口 */
  loadError?: string | null
  onRetryLoad?: () => void
  onOpenEditor: () => void
  onExport: () => void
  /** 打开「从 JSON 导入」（文件选择与预览由上层负责）；不传则没有这个入口 */
  onImport?: () => void
  /** 窄屏行尾的「填充并复制」：打开这条片段的填充面板 */
  onOpenFill?: (entry: Snippet) => void
  /** 左栏宽度（px）；null = 从没拖过，用样式表里的默认宽度 */
  listWidth?: number | null
  /** 分隔条调整结束后的新宽度；null = 恢复默认宽度 */
  onListWidthChange?: (next: number | null) => void
}

const KIND_FILTERS: { id: SnippetKindFilter; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'command', label: '命令' },
  { id: 'prompt', label: 'Prompt' },
]

/** 匿名模式（不传云端回调）下的占位实现，省掉满屏的非空断言 */
const noopCreate = async (): Promise<ApiCollection | null> => null
const noopAsync = async (): Promise<void> => {}
const noop = (): void => {}

/** id 里若有引号等字符，选择器要转义 */
function attrValue(id: string): string {
  return id.replace(/["\\]/g, '\\$&')
}

/** 触屏上长按一行多久算「长按」（其余操作收在这里） */
const LONG_PRESS_MS = 500

interface LibraryRowProps {
  entry: Snippet
  selected: boolean
  /** roving tabindex：整个列表只有这一行可以 Tab 进来 */
  tabStop: boolean
  isDesktop: boolean
  /** 编辑器里正在编辑的就是这一条 */
  editing: boolean
  collection: ApiCollection | null
  menuEntries: MenuEntry[]
  /** 当前搜索词（deferred）：用于标题/摘要高亮 */
  query: string
  onOpen: (id: string) => void
  onCopy: (entry: Snippet) => void
  onOpenFill?: (entry: Snippet) => void
}

/**
 * 列表的一行。桌面：行尾是「⋯」菜单。
 * 窄屏：取用是手机上最常见的任务，行尾直接是复制按钮（片段带占位符时是「填充并复制」），
 * 其余操作改成「长按这一行」或进详情完成。
 */
function LibraryRow({
  entry,
  selected,
  tabStop,
  isDesktop,
  editing,
  collection,
  menuEntries,
  query,
  onOpen,
  onCopy,
  onOpenFill,
}: LibraryRowProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const mainRef = useRef<HTMLButtonElement | null>(null)
  const pressTimer = useRef(0)
  const longPressed = useRef(false)
  const kind = entry.kind ?? 'command'
  const needsFill = hasFillFields(kind, entry.content)
  const needle = query.trim().toLowerCase()
  const noteText = entry.note ?? ''
  // 标题与备注都没命中、正文命中时，第二行显示命中上下文，而不是一条无关的备注
  const contentExcerpt =
    needle !== '' &&
    !entry.title.toLowerCase().includes(needle) &&
    !noteText.toLowerCase().includes(needle) &&
    entry.content.toLowerCase().includes(needle)
      ? excerptAroundMatch(entry.content, query)
      : null
  const secondary = contentExcerpt ?? noteText

  const stopPress = () => window.clearTimeout(pressTimer.current)
  const startPress = () => {
    if (isDesktop) return
    longPressed.current = false
    stopPress()
    pressTimer.current = window.setTimeout(() => {
      longPressed.current = true
      setMenuOpen(true)
    }, LONG_PRESS_MS)
  }

  return (
    <li className={`row ${selected ? 'selected' : ''}`} data-id={entry.id}>
      {/* 选中光标：默认主题不显示；P5R 主题里换条目时沿列表滑到新的一行 */}
      {selected && <span className="row-mark" aria-hidden="true" />}
      {/* 字形用 CSS 生成：不进入行的 textContent，列表的文本匹配仍从标题开始 */}
      <span
        className={`row-kind ${kind === 'prompt' ? 'kind-prompt' : 'kind-command'}`}
        role="img"
        aria-label={kind === 'prompt' ? 'Prompt' : '命令'}
      />
      <button
        ref={mainRef}
        type="button"
        className="row-main"
        tabIndex={tabStop ? 0 : -1}
        aria-current={selected ? 'true' : undefined}
        onClick={() => {
          // 长按刚打开菜单：这一次抬起不算「打开详情」
          if (longPressed.current) {
            longPressed.current = false
            return
          }
          onOpen(entry.id)
        }}
        onPointerDown={startPress}
        onPointerUp={stopPress}
        onPointerLeave={stopPress}
        onPointerCancel={stopPress}
        onContextMenu={(e) => {
          if (!isDesktop) e.preventDefault()
        }}
      >
        <span className="row-title-line">
          <span
            className={`row-title truncate${isAutoTitle(entry) ? ' auto' : ''}`}
            title={isAutoTitle(entry) ? '点击补一个标题' : entry.title}
          >
            <Highlight text={entry.title} query={query} />
          </span>
          {entry.pinned === true && (
            <span className="tag pinned" aria-label="已置顶">
              <IconPin size={11} />
            </span>
          )}
        </span>
        {secondary !== '' && (
          <span className="row-note truncate">
            <Highlight text={secondary} query={query} />
          </span>
        )}
        <span className="row-meta">
          <span>{formatRelativeTime(entry.updatedAt)}</span>
          <span>
            <span aria-hidden="true">· </span>
            {languageLabel(entry.langId)}
          </span>
          <span>
            <span aria-hidden="true">· </span>
            {entry.content.length} 字符
          </span>
          <span className="row-tags">
            {(entry.tags ?? []).slice(0, 2).map((tag) => (
              <span key={tag} className="tag row-tag" title={`标签：${tag}`}>
                <span className="truncate">#{tag}</span>
              </span>
            ))}
            {collection !== null && (
              <span className="tag collection-tag" title={`收藏夹：${collection.name}`}>
                <ColorDot color={collection.color} size={8} />
                <span className="truncate">{collection.name}</span>
              </span>
            )}
            {editing && <span className="tag accent">编辑中</span>}
          </span>
        </span>
      </button>
      {isDesktop ? (
        <Menu
          label={`更多操作：「${entry.title}」`}
          triggerClassName="btn ghost icon row-menu"
          entries={menuEntries}
        />
      ) : (
        <>
          <button
            type="button"
            className="btn ghost icon row-copy"
            aria-label={needsFill ? `填充并复制「${entry.title}」` : `复制「${entry.title}」`}
            title={needsFill ? '填写占位符后复制，原文不变' : '复制内容'}
            onClick={() => (needsFill ? onOpenFill?.(entry) : onCopy(entry))}
          >
            <IconCopy size={16} />
          </button>
          {/* 其余操作：长按这一行打开（触发按钮不渲染，浮层贴着这一行定位） */}
          <Menu
            label={`更多操作：「${entry.title}」`}
            entries={menuEntries}
            hideTrigger
            open={menuOpen}
            onOpenChange={setMenuOpen}
            anchorRef={mainRef}
          />
        </>
      )}
    </li>
  )
}

/**
 * 片段库：可搜索的列表 + 正文预览。
 * 桌面是左右两栏（列表宽度可拖动、预览占满剩余），窄屏是单列——点行进详情，返回后列表原样。
 * 行内动作收进「⋯」：复制、置顶、移到收藏夹、删除都还在，只是不再各占一个图标位。
 */
export function SavedPage({
  entries,
  activeId,
  detailId,
  isDesktop,
  retentionDays,
  renderDetail,
  canRename = false,
  onOpenDetail,
  onShowList,
  onOpenInEditor,
  onCopy,
  onShare,
  onFillAndCopy,
  onTogglePin,
  onDeleteEntry,
  onClearAll,
  kindFilter,
  onKindFilterChange,
  sort,
  onSortChange,
  cloudMode = false,
  collections = [],
  activeCollectionId = null,
  onSelectCollection,
  collectionCounts = {},
  onCreateCollection,
  onUpdateCollection,
  onDeleteCollection,
  onMoveCollection,
  onMoveEntry,
  onOpenTrash,
  trashCount = 0,
  loading = false,
  loadError = null,
  onRetryLoad,
  onOpenEditor,
  onExport,
  onImport,
  onOpenFill,
  listWidth = null,
  onListWidthChange = noop,
}: SavedPageProps) {
  const [query, setQuery] = useState('')
  /** 当前标签筛选（null = 全部标签）；选项从已载入的片段里算，不额外请求 */
  const [tagFilter, setTagFilter] = useState<string | null>(null)
  /** 过滤用 deferred：输入不被 500 条内容的 toLowerCase/includes 阻塞 */
  const deferredQuery = useDeferredValue(query)
  /** 键盘选中的那一行（j / k / ↓ / ↑）；点击行、路由里的 detailId 都会同步它 */
  const [kbdId, setKbdId] = useState<string | null>(null)
  /** 等待确认的删除 / 清空：入口只负责打开对话框，绝不直接落库 */
  const [pendingDelete, setPendingDelete] = useState<Snippet | null>(null)
  const [pendingClear, setPendingClear] = useState<readonly string[] | null>(null)
  /** 行内「新建收藏夹…」：创建成功后把这条片段移进新收藏夹 */
  const [createForEntry, setCreateForEntry] = useState<string | null>(null)
  /** 「⋯ → 重命名」：打开该条详情，并让详情进入标题编辑（n 递增，重复点击也生效） */
  const [renameRequest, setRenameRequest] = useState<{ id: string; n: number }>({ id: '', n: 0 })
  const renameNonce = (id: string) => (renameRequest.id === id ? renameRequest.n : 0)
  // 只清 id、保留序号：下一次请求仍然递增，不会与已处理的序号撞上
  const clearRenameRequest = useCallback(
    () => setRenameRequest((prev) => (prev.id === '' ? prev : { id: '', n: prev.n })),
    [],
  )
  const rootRef = useRef<HTMLDivElement | null>(null)
  const listRef = useRef<HTMLUListElement | null>(null)
  const listColRef = useRef<HTMLElement | null>(null)
  const listColId = useId()
  const searchRef = useRef<HTMLInputElement | null>(null)
  /** 窄屏进详情时列表会卸载：滚动位置记在这里，回来时在同一帧还原 */
  const savedScroll = useRef(0)
  /** 从列表点进的那一条：返回时焦点交还给它（深链直接进详情的不算） */
  const openedFromList = useRef<string | null>(null)
  /** 那一行删掉之后焦点去哪：触发按钮随行消失，交给相邻的一行 */
  const focusAfterDelete = useRef<string | null>(null)
  const deleteConfirmed = useRef(false)

  const collectionEntries = useMemo(
    () =>
      activeCollectionId === null
        ? entries
        : entries.filter((entry) => entry.collectionId === activeCollectionId),
    [entries, activeCollectionId],
  )

  const tagOptions = useMemo(() => {
    const counts = new Map<string, number>()
    for (const entry of collectionEntries) {
      for (const tag of entry.tags ?? []) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1)
      }
    }
    return [...counts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-Hans-CN'))
  }, [collectionEntries])

  // 选中的标签被删光 / 改名后按「全部标签」处理（不额外渲染一轮）
  const activeTag =
    tagFilter !== null && tagOptions.some((option) => option.name === tagFilter) ? tagFilter : null

  const filtered = useMemo(() => {
    let list = collectionEntries
    if (kindFilter !== 'all') list = list.filter((e) => (e.kind ?? 'command') === kindFilter)
    if (activeTag !== null) list = list.filter((e) => (e.tags ?? []).includes(activeTag))
    if (deferredQuery.trim() === '') return list
    return list.filter((entry) => matchesSnippetQuery(entry, deferredQuery))
  }, [collectionEntries, deferredQuery, kindFilter, activeTag])

  // 置顶条目永远在前；组内按所选排序。默认仍是「最近更新」，与旧行为一致
  const ordered = useMemo(() => {
    const compare = (a: Snippet, b: Snippet) => {
      if (sort === 'title') return a.title.localeCompare(b.title, 'zh-Hans-CN')
      if (sort === 'used') {
        return (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0) || b.updatedAt - a.updatedAt
      }
      return b.updatedAt - a.updatedAt
    }
    const pinned = filtered.filter((e) => e.pinned).sort(compare)
    const rest = filtered.filter((e) => !e.pinned).sort(compare)
    return [...pinned, ...rest]
  }, [filtered, sort])

  const detailEntry = detailId !== null ? (entries.find((e) => e.id === detailId) ?? null) : null
  // 窄屏的详情页：路由带 id 且不是桌面布局
  const mobileDetail = !isDesktop && detailId !== null
  useLayoutEffect(() => {
    if (mobileDetail) return
    const col = listColRef.current
    if (col) col.scrollTop = savedScroll.current
    const id = openedFromList.current
    if (id === null) return
    openedFromList.current = null
    listRef.current
      ?.querySelector<HTMLButtonElement>(`.row[data-id="${attrValue(id)}"] .row-main`)
      ?.focus({ preventScroll: true })
  }, [mobileDetail])

  const openRow = (id: string) => {
    openedFromList.current = id
    setKbdId(id)
    onOpenDetail(id)
  }
  // 桌面右侧预览的条目：选中的那条；没选过、或它被搜索 / 筛选筛掉时，预览列表里的第一条
  // （路由不动：切回原筛选时预览自动回到原来那条；与 activeRowId 的回退保持一致）
  const selectedEntry = detailId !== null ? (ordered.find((e) => e.id === detailId) ?? null) : null
  const previewEntry = selectedEntry ?? (isDesktop ? (ordered[0] ?? null) : null)

  /**
   * 键盘与读屏眼里的「当前这一行」：键盘选中优先，其次是路由里的 detailId，最后落到列表第一条。
   * 它只决定高亮、焦点与 aria-current；桌面右侧预览仍跟随 detailId（Enter / 点击才会改它），
   * 只有 detailId 被筛掉时才回退到第一条——高亮与预览因此始终是同一条。
   */
  const activeRowId =
    (kbdId !== null ? ordered.find((e) => e.id === kbdId)?.id : undefined) ??
    (detailId !== null ? ordered.find((e) => e.id === detailId)?.id : undefined) ??
    ordered[0]?.id ??
    null
  const activeIndex = activeRowId === null ? -1 : ordered.findIndex((e) => e.id === activeRowId)
  const activeRow = activeIndex >= 0 ? ordered[activeIndex] : null
  /**
   * 高亮哪一行：桌面始终高亮 activeRowId（旁边就是预览）；窄屏没有预览，
   * 只有真的选过（键盘移动 / 点开过）才高亮——「默认第一行」亮着像是选了什么。
   * Tab 停靠点仍是 activeRowId，键盘用户在窄屏上也进得了列表。
   */
  const highlightRowId =
    isDesktop || activeRowId === kbdId || activeRowId === detailId ? activeRowId : null

  /** 把焦点交给某一行的主按钮，并让它滚进可视区（键盘移动选中项时用） */
  const focusRow = (id: string) => {
    const el = listRef.current?.querySelector<HTMLButtonElement>(
      `.row[data-id="${attrValue(id)}"] .row-main`,
    )
    if (!el) return
    el.focus({ preventScroll: true })
    el.scrollIntoView({ block: 'nearest' })
  }

  const moveSelection = (delta: number) => {
    if (ordered.length === 0) return
    const from = activeIndex >= 0 ? activeIndex : 0
    const next = ordered[Math.min(ordered.length - 1, Math.max(0, from + delta))]
    if (!next) return
    setKbdId(next.id)
    focusRow(next.id)
  }

  const copyActiveRow = (entry: Snippet) => {
    if (onFillAndCopy && hasFillFields(entry.kind ?? 'command', entry.content)) {
      onFillAndCopy(entry)
      return
    }
    onCopy(entry)
  }

  /**
   * 片段库的键盘操作（焦点不在输入框里时）：
   * / 聚焦搜索；j / k 与 ↓ / ↑ 移动选中项；Enter 预览（窄屏进详情）；
   * y 复制（有占位符走「填充并复制」）；e 在编辑器中打开；Esc 从搜索框回到列表。
   * 不接管任何带修饰键的组合，也不碰 CodeMirror / Vim 自己的按键处理。
   */
  useEffect(() => {
    if (mobileDetail) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return
      // 对话框与菜单自己处理按键；片段库此时也不该抢
      if (hasOpenDialog() || hasOpenMenu()) return
      const root = rootRef.current
      // 编辑器视图下片段库只是隐藏着（保持挂载）：那里的按键不归这里
      if (!root || root.closest('[hidden]')) return
      const target = e.target instanceof HTMLElement ? e.target : null

      // Esc：从搜索框回到列表（焦点交给当前选中项）
      if (e.key === 'Escape' && target === searchRef.current) {
        e.preventDefault()
        // 有搜索词时先清空，再按一次才回到列表；不会一下子跳走
        if (query !== '') {
          setQuery('')
          return
        }
        if (activeRowId !== null) focusRow(activeRowId)
        else searchRef.current?.blur()
        return
      }
      // 输入框里的字母属于内容：j / k / y / e / / 都不该被抢走
      if (isTextEntry(target)) return
      if (target?.closest('[role="menu"]')) return

      switch (e.key) {
        case '/':
          e.preventDefault()
          searchRef.current?.focus()
          searchRef.current?.select()
          return
        case 'j':
        case 'ArrowDown':
          e.preventDefault()
          moveSelection(1)
          return
        case 'k':
        case 'ArrowUp':
          e.preventDefault()
          moveSelection(-1)
          return
        case 'Enter': {
          // 焦点已经在按钮 / 链接 / 分隔条上：回车是它们自己的激活，不重复触发
          if (target?.closest('button, a, summary, [role^="menuitem"], [role="separator"]')) return
          if (!activeRow) return
          e.preventDefault()
          openRow(activeRow.id)
          return
        }
        case 'y':
          if (!activeRow) return
          e.preventDefault()
          copyActiveRow(activeRow)
          return
        case 'e':
          if (!activeRow) return
          e.preventDefault()
          onOpenInEditor(activeRow.id)
          return
        default:
          return
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  const canMoveEntries = cloudMode && onMoveEntry !== undefined && onCreateCollection !== undefined

  const rowMenu = (entry: Snippet): MenuEntry[] => [
    { type: 'item', label: '在编辑器中打开', onSelect: () => onOpenInEditor(entry.id) },
    { type: 'item', label: '复制内容', onSelect: () => onCopy(entry) },
    ...(canRename
      ? [
          {
            type: 'item' as const,
            label: '重命名',
            onSelect: () => {
              setRenameRequest((prev) => ({ id: entry.id, n: prev.n + 1 }))
              onOpenDetail(entry.id)
            },
          },
        ]
      : []),
    {
      type: 'item',
      label: entry.pinned === true ? '取消置顶' : '置顶',
      onSelect: () => onTogglePin(entry.id),
    },
    ...(onShare ? [{ type: 'item' as const, label: '分享', onSelect: () => onShare(entry) }] : []),
    ...(canMoveEntries
      ? [
          { type: 'separator' as const },
          { type: 'heading' as const, label: '移到收藏夹' },
          {
            type: 'radio' as const,
            label: '未分类',
            checked: entry.collectionId == null,
            onSelect: () => onMoveEntry(entry.id, null),
          },
          ...collections.map((c) => ({
            type: 'radio' as const,
            label: c.name,
            checked: entry.collectionId === c.id,
            onSelect: () => onMoveEntry(entry.id, c.id),
          })),
          {
            type: 'item' as const,
            label: '新建收藏夹…',
            onSelect: () => setCreateForEntry(entry.id),
          },
        ]
      : []),
    { type: 'separator' },
    { type: 'item', label: '删除', danger: true, onSelect: () => setPendingDelete(entry) },
  ]

  const resetFilters = () => {
    setQuery('')
    setTagFilter(null)
    onKindFilterChange('all')
  }

  const confirmDelete = () => {
    const target = pendingDelete
    if (!target) return
    // 记下相邻的一行：对话框关闭后焦点交给它（被删那一行的按钮已经不在了）
    const index = ordered.findIndex((e) => e.id === target.id)
    focusAfterDelete.current = ordered[index + 1]?.id ?? ordered[index - 1]?.id ?? null
    deleteConfirmed.current = true
    setPendingDelete(null)
    onDeleteEntry(target.id)
  }

  const afterDeleteDialog = () => {
    // 取消删除：焦点留给对话框自己还给「⋯」触发按钮，不动
    if (!deleteConfirmed.current) return
    deleteConfirmed.current = false
    const id = focusAfterDelete.current
    focusAfterDelete.current = null
    const next = id
      ? listRef.current?.querySelector<HTMLButtonElement>(
          `.row[data-id="${attrValue(id)}"] .row-main`,
        )
      : null
    // 列表空了：焦点退回搜索框，键盘用户不会掉到页面顶部
    ;(next ?? searchRef.current)?.focus()
  }

  let listBody: ReactNode
  if (loading && collectionEntries.length === 0) {
    listBody = (
      <div className="list-empty" role="status">
        <p className="list-empty-title">正在加载片段库…</p>
        <p className="list-empty-desc">片段库在后台从服务器分页读取，编辑器已经可以使用。</p>
      </div>
    )
  } else if (loadError !== null && collectionEntries.length === 0) {
    listBody = (
      <div className="list-empty" role="alert">
        <p className="list-empty-title">片段库加载失败</p>
        <p className="list-empty-desc">{loadError}</p>
        {onRetryLoad && (
          <button type="button" className="btn outline" onClick={onRetryLoad}>
            重试
          </button>
        )}
      </div>
    )
  } else if (collectionEntries.length === 0) {
    listBody =
      activeCollectionId !== null ? (
        <div className="list-empty">
          <p className="list-empty-title">这个收藏夹还是空的</p>
          <p className="list-empty-desc">
            {isDesktop
              ? '在条目的「⋯」菜单里可以把它移进来。'
              : '长按条目，或进入详情，可以把它移进来。'}
          </p>
          {onSelectCollection && (
            <button type="button" className="btn outline" onClick={() => onSelectCollection(null)}>
              查看全部片段
            </button>
          )}
        </div>
      ) : (
        <div className="list-empty">
          <p className="list-empty-title">片段库是空的</p>
          <p className="list-empty-desc">在编辑器里点「保存」或按 Ctrl/Cmd+S，内容会出现在这里。</p>
          <button type="button" className="btn outline" onClick={onOpenEditor}>
            去编辑器
          </button>
        </div>
      )
  } else if (ordered.length === 0) {
    // 空态要说出「是哪个筛选筛没的」：只筛类型不搜索时，不能显示成「没有匹配『』」
    const q = query.trim()
    const active = [
      q !== '' ? `关键词「${q}」` : null,
      activeTag !== null ? `标签「#${activeTag}」` : null,
      kindFilter !== 'all' ? `只看 ${KIND_FILTERS.find((f) => f.id === kindFilter)?.label}` : null,
    ].filter((part): part is string => part !== null)
    listBody = (
      <div className="list-empty">
        <p className="list-empty-title">
          {q !== ''
            ? `没有匹配「${q}」的片段`
            : `没有 ${KIND_FILTERS.find((f) => f.id === kindFilter)?.label} 类型的片段`}
        </p>
        <p className="list-empty-desc">
          生效中的筛选：{active.join('、')}。换一个关键词，或清除搜索与筛选。
        </p>
        <button type="button" className="btn outline" onClick={resetFilters}>
          清除搜索与筛选
        </button>
      </div>
    )
  } else {
    listBody = (
      <ul className="row-list" ref={listRef}>
        {ordered.map((entry) => (
          <LibraryRow
            key={entry.id}
            entry={entry}
            selected={entry.id === highlightRowId}
            tabStop={entry.id === activeRowId}
            isDesktop={isDesktop}
            editing={entry.id === activeId}
            collection={collections.find((c) => c.id === entry.collectionId) ?? null}
            menuEntries={rowMenu(entry)}
            query={deferredQuery}
            onOpen={openRow}
            onCopy={onCopy}
            onOpenFill={onOpenFill}
          />
        ))}
      </ul>
    )
  }

  let previewBody: ReactNode
  if (detailId !== null && !detailEntry) {
    previewBody = (
      <div className="list-empty">
        <p className="list-empty-title">这条片段不存在或已经被删除</p>
        <button type="button" className="btn outline" onClick={onShowList}>
          返回片段列表
        </button>
      </div>
    )
  } else if (previewEntry) {
    previewBody = renderDetail(previewEntry, true, renameNonce(previewEntry.id), clearRenameRequest)
  } else {
    // 搜索 / 筛选把列表筛空了：预览区不能还写着「选择一条片段预览」——没有可选的
    const nothingToPreview = collectionEntries.length > 0 && ordered.length === 0
    previewBody = (
      <div className="list-empty preview-empty">
        <p className="list-empty-title">
          {loading && entries.length === 0
            ? '正在加载片段库…'
            : collectionEntries.length === 0
              ? '还没有片段'
              : nothingToPreview
                ? '没有可预览的片段'
                : '选择一条片段预览'}
        </p>
        <p className="list-empty-desc">
          {collectionEntries.length === 0
            ? '保存后的片段会显示在这里。'
            : nothingToPreview
              ? '当前搜索与筛选下没有匹配的片段，清除后即可预览。'
              : '正文会在这里展开，可以直接复制或在编辑器中打开。'}
        </p>
      </div>
    )
  }

  return (
    <div className={`page library ${mobileDetail ? 'is-detail' : ''}`} ref={rootRef}>
      {/* 窄屏：详情页占满整页，列表留在挂载状态里（回来时原样） */}
      {mobileDetail ? (
        <div className="library-detail-pane">
          {detailEntry ? (
            renderDetail(detailEntry, false, renameNonce(detailEntry.id), clearRenameRequest)
          ) : (
            <div className="page-padding">
              <button
                type="button"
                className="btn ghost"
                aria-label="返回片段列表"
                onClick={onShowList}
              >
                <IconChevronLeft size={14} />
                片段库
              </button>
              <div className="list-empty">
                <p className="list-empty-title">这条片段不存在或已经被删除</p>
              </div>
            </div>
          )}
        </div>
      ) : (
        <>
          <header className="library-head">
            <div className="library-title-row">
              <h1 className="page-title">片段库</h1>
              <span className="page-count">
                {loading && entries.length === 0 ? '加载中…' : `${collectionEntries.length} 条`}
              </span>
              <span className="spacer" />
              {/* 新建统一走全局导航的「新建 ▾」：页头不再重复一个入口 */}
              {onOpenTrash && (
                <button
                  type="button"
                  className="btn ghost library-trash"
                  onClick={onOpenTrash}
                  aria-label={trashCount > 0 ? `回收站（${trashCount} 条）` : '回收站（空）'}
                >
                  <IconTrash size={14} />
                  <span aria-hidden="true">回收站</span>
                  {trashCount > 0 && (
                    <span className="nav-count" aria-hidden="true">
                      {trashCount}
                    </span>
                  )}
                </button>
              )}
              <Menu
                label="片段库操作"
                entries={[
                  { type: 'item', label: '导出全部为 JSON', onSelect: onExport },
                  ...(onImport
                    ? [{ type: 'item' as const, label: '从 JSON 导入', onSelect: onImport }]
                    : []),
                  ...(entries.length > 0
                    ? [
                        { type: 'separator' as const },
                        {
                          type: 'item' as const,
                          label: '清空片段库',
                          danger: true,
                          onSelect: () => setPendingClear(entries.map((entry) => entry.id)),
                        },
                      ]
                    : []),
                ]}
              />
            </div>
            <div className="library-tools">
              <search className="search-field">
                <IconSearch size={14} />
                <input
                  ref={searchRef}
                  type="search"
                  placeholder="搜索标题、正文、备注、标签"
                  aria-label="搜索片段"
                  enterKeyHint="search"
                  autoComplete="off"
                  spellCheck={false}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                {query !== '' && (
                  <button
                    type="button"
                    className="search-clear"
                    aria-label="清除搜索"
                    onClick={() => {
                      setQuery('')
                      searchRef.current?.focus()
                    }}
                  >
                    <IconClose size={12} />
                  </button>
                )}
              </search>
              {query.trim() !== '' && (
                <output className="search-count" aria-live="polite">
                  {ordered.length} 条结果
                </output>
              )}
              {tagOptions.length > 0 && (
                <div className="sort-field">
                  <label htmlFor="library-tag">标签</label>
                  <select
                    id="library-tag"
                    className="select bare"
                    value={activeTag ?? ''}
                    onChange={(e) => setTagFilter(e.target.value === '' ? null : e.target.value)}
                  >
                    <option value="">全部标签</option>
                    {tagOptions.map((option) => (
                      <option key={option.name} value={option.name}>
                        #{option.name}（{option.count}）
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="sort-field">
                <label htmlFor="library-sort">排序</label>
                <select
                  id="library-sort"
                  className="select bare"
                  value={sort}
                  onChange={(e) => onSortChange(e.target.value as LibrarySort)}
                >
                  <option value="updated">最近更新</option>
                  <option value="used">最近使用</option>
                  <option value="title">标题</option>
                </select>
              </div>
              <div className="segmented" role="group" aria-label="类型筛选">
                {KIND_FILTERS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={kindFilter === f.id}
                    onClick={() => onKindFilterChange(f.id)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
            <p className="library-note">片段保存在你的服务器</p>
          </header>

          <section
            className="library-list-col"
            id={listColId}
            aria-label="片段列表"
            ref={listColRef}
            onScroll={(e) => {
              savedScroll.current = e.currentTarget.scrollTop
            }}
          >
            {cloudMode && (
              <CollectionPanel
                collections={collections}
                counts={collectionCounts}
                totalCount={entries.length}
                activeId={activeCollectionId}
                onSelect={(id) => onSelectCollection?.(id)}
                onCreate={onCreateCollection ?? noopCreate}
                onUpdate={onUpdateCollection ?? noopAsync}
                onDelete={onDeleteCollection ?? noopAsync}
                onMove={onMoveCollection ?? noopAsync}
              />
            )}
            {listBody}
          </section>
          {/* 两栏之间的分隔条：拖动 / 方向键调整左栏宽度（窄屏是单列，没有它） */}
          {isDesktop && (
            <Resizer
              className="library-resizer"
              containerRef={rootRef}
              variable="--library-list-w"
              pane="left"
              paneRef={listColRef}
              controls={listColId}
              label="调整片段列表宽度"
              value={listWidth}
              onCommit={onListWidthChange}
            />
          )}
          {isDesktop && <section className="library-preview">{previewBody}</section>}
        </>
      )}

      {/* 删除进回收站：统一确认框，保留天数来自部署配置 */}
      {pendingDelete !== null && (
        <ConfirmDialog
          title={`删除「${pendingDelete.title}」？`}
          message={`这条${pendingDelete.kind === 'prompt' ? ' Prompt ' : '命令'}会移入回收站，${retentionDays} 天内仍可恢复。已有分享链接会永久失效。`}
          confirmLabel="移入回收站"
          confirmAriaLabel={`确认删除「${pendingDelete.title}」`}
          onConfirm={confirmDelete}
          onClose={() => setPendingDelete(null)}
          onClosed={afterDeleteDialog}
        />
      )}

      {/* 清空片段库 = 全部移入回收站（可恢复） */}
      {pendingClear !== null && (
        <ConfirmDialog
          title="清空片段库？"
          message={`会把 ${pendingClear.length} 条片段全部移入回收站，${retentionDays} 天内仍可恢复。已有分享链接会永久失效。${activeCollectionId !== null ? '范围包括所有收藏夹。' : ''}`}
          confirmLabel="全部移入回收站"
          confirmAriaLabel={`确认把 ${pendingClear.length} 条片段全部移入回收站`}
          onConfirm={() => {
            setPendingClear(null)
            onClearAll(pendingClear)
          }}
          onClose={() => setPendingClear(null)}
        />
      )}

      {/* 行内「新建收藏夹…」：创建成功后直接把该条目移进去，少一次来回 */}
      {createForEntry !== null && (
        <CollectionFormDialog
          collection={null}
          defaultColor={nextColor(collections)}
          onClose={() => setCreateForEntry(null)}
          onSubmit={async ({ name, color }) => {
            const created = await onCreateCollection?.(name, color)
            if (created) onMoveEntry?.(createForEntry, created.id)
          }}
        />
      )}
    </div>
  )
}
