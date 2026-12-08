import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CodeMirrorEditor } from './components/CodeMirrorEditor'
import { AppNav } from './components/AppNav'
import type { AccountNavState } from './components/AppNav'
import { ConfirmDialog } from './components/ConfirmDialog'
import { Dialog } from './components/Dialog'
import { EmptyState } from './components/EmptyState'
import { PropertiesPanel, VariablesPanel } from './components/EditorPanels'
import type { FillCopyState } from './components/EditorPanels'
import { Notice, SaveAlert } from './components/Notice'
import type { NoticeState, SaveFailure } from './components/Notice'
import { SaveNamePopover } from './components/SaveNamePopover'
import { SaveRiskDialog } from './components/SaveRiskDialog'
import { HelpDialog } from './components/HelpDialog'
import { ImportDialog } from './components/ImportDialog'
import type { ImportDialogState } from './components/ImportDialog'
import { QuickAccess } from './components/QuickAccess'
import { SnippetFillDialog } from './components/FillDialog'
import { SettingsDialog } from './components/SettingsDialog'
import { StatusBar } from './components/StatusBar'
import { Menu } from './components/Menu'
import type { MenuEntry } from './components/Menu'
import {
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconCopy,
  IconPanel,
  IconSave,
  IconWrap,
} from './components/icons'
import type { LangId } from './detection/language'
import { detectLanguage } from './detection/language'
import { LANGUAGES } from './detection/language'
import { collectFillFields, fillProgress, fillTemplate } from './detection/variables'
import type { UnfilledStrategy } from './detection/variables'
import { hasFilledPlaceholders, isOneOffFill, restorePlaceholders } from './detection/oneOffFill'
import { hasNewSuspectedSecret } from './detection/secrets'
import type { EditorApi } from './editor/createEditor'
import { isEditorMode, normalizeFontSize } from './editor/editorMode'
import type { EditorMode } from './editor/editorMode'
import { jumpToPlaceholder } from './editor/navigation'
import type { CloudSession } from './cloud/session'
import type { SyncStatus } from './cloud/sync'
import { cloudApi } from './cloud/api'
import type { ApiCollection, ApiSnippet, CollectionPatch } from './cloud/api'
import { countByCollection, planCollectionMove } from './utils/collections'
import type { Snippet, SnippetKind, SnippetSyncState } from './storage/snippets'
import {
  LOCAL_SNIPPET_STORAGE,
  MAX_TAG_CHARS,
  MAX_TAGS_PER_SNIPPET,
  SNIPPET_MAX_CHARS,
  SNIPPET_NOTE_MAX_CHARS,
  SNIPPET_TITLE_MAX_CHARS,
  TRASH_RETENTION_DAYS,
  isAutoTitle,
  trashedSnippets,
} from './storage/snippets'
import { LocalSnippetStore } from './storage/SnippetStore'
import type {
  EvictionPreview,
  SnippetStore,
  UpsertFailure,
  UpsertResult,
} from './storage/SnippetStore'
import { loadPrefs, savePrefs, effectiveLineWrap } from './storage/prefs'
import type { LibrarySort } from './storage/prefs'
import { createHistoryId } from './storage/history'
import { suggestTitle } from './utils/suggestTitle'
import { SAVED_PATH, TRASH_PATH, navigate, useHashRoute } from './router'
import { SavedPage } from './pages/SavedPage'
import type { SnippetKindFilter } from './pages/SavedPage'
import { SnippetDetailPage } from './pages/SnippetDetailPage'
import { TrashPage } from './pages/TrashPage'
import { mergeTrashEntries } from './utils/trash'
import {
  applyThemeColor,
  isThemePreference,
  resolveTheme,
  SYSTEM_THEME_QUERY,
} from './theme/themes'
import type { ThemeId, ThemePreference } from './theme/themes'
import { copyText } from './utils/clipboard'
import { parseImportJson, planImport } from './utils/importSnippets'
import { hasOpenDialog, hasOpenMenu, isTextEntry } from './utils/focus'
import { isQuickAccessKey } from './utils/quickAccessKey'
import { countWords, estimateTokens } from './utils/textStats'
import {
  clearVarValues,
  hasRememberedVarValues,
  lastVarValues,
  rememberVarValues,
} from './utils/varfill'
import { formatRelativeTime } from './utils/time'
import { useIsDesktop, useViewportHeight } from './hooks/useMediaQuery'

const DETECT_DEBOUNCE_MS = 400
/** 普通反馈的停留时长；带后续动作（撤销）的反馈停得更久 */
const TOAST_MS = 2600
const TOAST_WITH_ACTIONS_MS = 7000
/** 复制成功后按钮原位显示「已复制」的时长 */
const COPY_FEEDBACK_MS = 3000
/** 标签页标题基线：与 index.html 的 <title> 一致，未保存时前面加 ● 标记 */
const BASE_TITLE = 'VimPaste — 支持 Vim 的临时代码编辑器'
/** 未保存标记：浏览器标签页上提示「这里还有没入库的内容」 */
const DIRTY_MARK = '●'
/** 匿名版 / 未登录时右下角的隐私说明 */
const PRIVACY_LOCAL = '仅本机 · 不上传'
const KIND_LABEL: Record<SnippetKind, string> = { command: '命令', prompt: 'Prompt' }
/** Prompt 的语言只有这两种（其余语言对 Prompt 没有意义），在「属性」面板里选 */
const PROMPT_LANGUAGE_IDS: LangId[] = ['plaintext', 'markdown']

type EditorPanel = 'props' | 'vars'

/** 编辑器当前这份内容的保存状态（只看这一条，不混入全库同步） */
type EditorSaveState = 'empty' | 'unsaved' | 'saved' | 'too-long'

/** 新片段入库前的一次确认：命名框里同时选去向、说明会清退哪一条 */
interface SaveRequest {
  /** 保存成功之后要继续的动作（「保存并继续」）；写失败时不会执行 */
  after: (() => void) | null
  /** 建议标题（Esc 或没改就保存时用它，并记为自动生成） */
  suggested: string
  /** 命名框的初值：属性面板里已经起过草稿标题就优先用它 */
  initial: string
}

/** 保存前的疑似凭据确认：命中时先问一句，再决定存什么 */
interface RiskRequest {
  after: (() => void) | null
  /** 原占位符的位置被填进了值 */
  filled: boolean
  /** 正文里有疑似密钥 */
  secret: boolean
  /** 有已保存版本可对照：才提供「保存为模板（还原占位符）」 */
  canRestore: boolean
}

declare global {
  interface Window {
    /** 仅供自动化测试使用的最小句柄；不涉及任何持久化 */
    __vimpaste?: {
      getDoc(): string
      setDoc(text: string): void
      setSel(pos: number): void
      getSelection(): { anchor: number; head: number; from: number; to: number }
    }
  }
}

/** 云端对话框仅在 VITE_CLOUD_ENABLED=true 的构建里存在（define 替换后整支摇掉） */
const AccountDialog =
  import.meta.env.VITE_CLOUD_ENABLED === 'true'
    ? lazy(() => import('./cloud/ui/AccountDialog').then((m) => ({ default: m.AccountDialog })))
    : null

/** 墓碑条目（云端软删除）不进 UI 列表 */
function alive(list: Snippet[]): Snippet[] {
  return list.filter((s) => s.deletedAt == null)
}

/** default 收藏夹的 id：新片段未明确选择收藏夹时的保存落点（不存在时为 null） */
function defaultCollectionId(collections: ApiCollection[]): number | null {
  return collections.find((c) => c.name === 'default')?.id ?? null
}

/** 标签清洗：去空白、去重、截断，与服务端 schema（≤ 20 个、单个 ≤ 64 字符）对齐 */
function sanitizeTags(raw: string[]): string[] {
  return [
    ...new Set(
      raw
        .map((t) => t.trim())
        .filter((t) => t !== '')
        .map((t) => (t.length > MAX_TAG_CHARS ? t.slice(0, MAX_TAG_CHARS) : t)),
    ),
  ].slice(0, MAX_TAGS_PER_SNIPPET)
}

/**
 * 已保存片段的去向说明。登录版里当前条目只可能是这四种之一：
 * 仅本机 / 待同步 / 已同步 / 同步失败（同步引擎停摆时还挂着待同步，就是失败了）。
 */
function entrySyncLabel(entry: Snippet, syncPaused: boolean): string {
  if (entry.localOnly) return '仅本机'
  if (entry.syncState === 'synced') return '已同步'
  if (entry.syncState === 'pending') return syncPaused ? '同步失败' : '待同步'
  return '仅本机'
}

/** 把一段文本当作文件下载到本地（保存失败时的兜底出路，不经过网络） */
function downloadText(text: string, filename: string): void {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export default function App() {
  /** 云端构建（VITE_CLOUD_ENABLED）：有账号、同步与「保存去向」这回事 */
  const cloudBuild = import.meta.env.VITE_CLOUD_ENABLED === 'true'
  const editorRef = useRef<EditorApi | null>(null)
  const [content, setContent] = useState('')
  const [langId, setLangId] = useState<LangId>('plaintext')
  const [manualOverride, setManualOverride] = useState(false)
  const [placeholderCount, setPlaceholderCount] = useState(0)
  const [cursor, setCursor] = useState({ line: 1, col: 1 })
  const [editorMode, setEditorMode] = useState<EditorMode>(() => loadPrefs().editorMode)
  const [fontSize, setFontSize] = useState<number>(() => loadPrefs().fontSize)
  const [hintDismissed, setHintDismissed] = useState(() => loadPrefs().hintDismissed)
  const [theme, setTheme] = useState<ThemePreference>(() => loadPrefs().theme)
  const [rememberVars, setRememberVars] = useState<boolean>(() => loadPrefs().rememberVarValues)
  /** 「填充并复制」时未填变量的处理方式（非敏感偏好；不记任何填写的值） */
  const [unfilledStrategy, setUnfilledStrategy] = useState<UnfilledStrategy>(
    () => loadPrefs().unfilledStrategy,
  )
  /**
   * 命令的长行折行偏好：null = 从没选过。实际生效值由 effectiveLineWrap 决定
   * （窄屏默认折行，桌面默认横向滚动）；用户显式选过之后以选过的值为准。
   */
  const [lineWrapPref, setLineWrapPref] = useState<boolean | null>(() => loadPrefs().lineWrap)
  const [librarySort, setLibrarySort] = useState<LibrarySort>(() => loadPrefs().librarySort)
  const [hasVarMemory, setHasVarMemory] = useState<boolean>(() => hasRememberedVarValues())
  const [store, setStore] = useState<SnippetStore>(
    () => new LocalSnippetStore(LOCAL_SNIPPET_STORAGE),
  )
  const [library, setLibrary] = useState<Snippet[]>(() => alive(store.current()))
  /**
   * 当前正在编辑的片段 id；null = 编辑器里是「新片段」。
   * 不变量：只有显式动作会改它（清空编辑器 / 新建命令或 Prompt / 从片段库打开另一条 /
   * 删除当前条目 / 清空片段库 / 切换账号片段库）。输入、粘贴、撤销——包括把正文删到空——永远不改变身份：
   * 已保存片段的正文删光再重输，保存的仍是这一条。
   */
  const [activeEntryId, setActiveEntryId] = useState<string | null>(null)
  const [editorKind, setEditorKind] = useState<SnippetKind>('command')
  /** 新片段的标题/备注/标签/收藏夹草稿：随下一次保存一起入库 */
  const [newTitle, setNewTitle] = useState('')
  const [newNote, setNewNote] = useState('')
  const [newTags, setNewTags] = useState('')
  const [newCollectionId, setNewCollectionId] = useState<number | null | 'auto'>('auto')
  const [kindFilter, setKindFilter] = useState<SnippetKindFilter>('all')
  const [vimMode, setVimMode] = useState<string | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  /** 快速取用面板（Cmd+K / Ctrl+K，Emacs 键位下 Windows / Linux 是 Alt+K） */
  const [quickOpen, setQuickOpen] = useState(false)
  /** 正在「填充并复制」的已保存片段（片段库与快速取用面板共用） */
  const [fillEntry, setFillEntry] = useState<Snippet | null>(null)
  const [notice, setNotice] = useState<NoticeState | null>(null)
  /** null=空闲；ok=刚复制成功；err=上次复制失败（按钮原位提示可重试） */
  const [copyFeedback, setCopyFeedback] = useState<'ok' | 'err' | null>(null)
  /** 「填充并复制」的实际结果：失败时带着替换后的文本，供手动复制 */
  const [fillCopy, setFillCopy] = useState<FillCopyState>({ state: 'idle' })
  /** 保存失败的常驻提示：内容还在编辑器里，提示里直接给复制 / 下载 / 重试 */
  const [saveFailure, setSaveFailure] = useState<SaveFailure | null>(null)
  /** 按需打开的面板：属性 / 填充变量 */
  const [panel, setPanel] = useState<EditorPanel | null>(null)
  const [saveRequest, setSaveRequest] = useState<SaveRequest | null>(null)
  /** 保存去向对话框里选中的去向（登录版首次保存） */
  const [saveLocalOnly, setSaveLocalOnly] = useState(false)
  /** 保存前的疑似凭据确认（命中才弹） */
  const [riskRequest, setRiskRequest] = useState<RiskRequest | null>(null)
  const [clearConfirm, setClearConfirm] = useState(false)
  // 云端（VITE_CLOUD_ENABLED）状态；匿名构建恒为 null / idle
  const [cloudUser, setCloudUser] = useState<{ email: string } | null>(null)
  const [cloudSession, setCloudSession] = useState<CloudSession | null>(null)
  const [syncStatus, setSyncStatus] = useState<SyncStatus>({ state: 'idle', lastSyncAt: null })
  const [accountOpen, setAccountOpen] = useState(false)
  const [collections, setCollections] = useState<ApiCollection[]>([])
  const [activeCollectionId, setActiveCollectionId] = useState<number | null>(null)
  /** 本地墓碑（未登录时的回收站内容；登录后是「还没送达服务端」的那些） */
  const [trashedLocal, setTrashedLocal] = useState<Snippet[]>(() =>
    trashedSnippets(store.current()),
  )
  /** 登录模式下服务端回收站（权威列表 + 服务端保留天数） */
  const [serverTrash, setServerTrash] = useState<{
    items: ApiSnippet[]
    retentionDays: number
  } | null>(null)
  const [trashError, setTrashError] = useState<string | null>(null)
  /**
   * 仍存活且标为「仅本机」的条目 id：服务端上它们只剩墓碑（其它设备的删除信号），
   * 但本机没删它们，因此不进回收站。
   */
  const [localOnlyAliveIds, setLocalOnlyAliveIds] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  )
  const [varValues, setVarValues] = useState<Record<string, string>>({})
  /** 「从 JSON 导入」的预览状态：解析失败给原因，成功给「新增几条 / 跳过几条」 */
  const [importState, setImportState] = useState<ImportDialogState | null>(null)
  const importInputRef = useRef<HTMLInputElement | null>(null)
  /** 打开「填充变量」面板时要把焦点交给哪个字段（通常是第一个未填的）；seq 变化即重新聚焦 */
  const [varFocus, setVarFocus] = useState<{ key: string | null; seq: number }>({
    key: null,
    seq: 0,
  })
  /** 有未保存修改时的继续动作：确认对话框背后的那一步（打开条目 / 新建…） */
  const [pendingNav, setPendingNav] = useState<(() => void) | null>(null)

  const toastTimer = useRef(0)
  const copyTimer = useRef(0)
  /** 首次保存的命名框：popover 的锚点是保存按钮外层的这个 span */
  const saveAnchorRef = useRef<HTMLSpanElement | null>(null)
  const firstVarFieldRef = useRef<HTMLInputElement | null>(null)
  const stayRef = useRef<HTMLButtonElement | null>(null)

  // 保存/守卫需要读取最新值，用 ref 镜像状态（回调里避免闭包过期）
  const libraryRef = useRef(library)
  const contentRef = useRef(content)
  const langIdRef = useRef(langId)
  const activeEntryIdRef = useRef<string | null>(activeEntryId)
  const editorKindRef = useRef(editorKind)
  const newTitleRef = useRef('')
  const newNoteRef = useRef('')
  const newTagsRef = useRef('')
  const newCollectionRef = useRef<number | null | 'auto'>('auto')
  const storeRef = useRef(store)
  const sessionRef = useRef<CloudSession | null>(null)
  const collectionsRef = useRef<ApiCollection[]>([])
  const rememberVarsRef = useRef(rememberVars)
  const unfilledStrategyRef = useRef(unfilledStrategy)
  const varValuesRef = useRef(varValues)
  /** 从片段库跳回编辑器时是否自动聚焦（仅导航触发，刷新不聚焦） */
  const pendingFocusRef = useRef(false)
  const pendingSaveRef = useRef<SaveRequest | null>(null)
  /**
   * 云端会话恢复期间收到的保存请求。恢复完成前不知道用户登没登录，
   * 也就不知道该不该问「仅本机 / 同步」——先挂起，恢复后按真正的登录状态重新走一遍。
   */
  const restorePendingRef = useRef(cloudBuild)
  const deferredSaveRef = useRef<{ after: (() => void) | null } | null>(null)
  const requestSaveRef = useRef<(after: (() => void) | null) => void>(() => {})

  const isDesktop = useIsDesktop()
  const isDesktopRef = useRef(isDesktop)
  useViewportHeight()
  /** 实际生效的折行：没选过时窄屏折行（第一行的占位符才看得见），选过就听用户的 */
  const lineWrap = effectiveLineWrap(lineWrapPref, isDesktop)

  useEffect(() => {
    langIdRef.current = langId
  }, [langId])
  useEffect(() => {
    activeEntryIdRef.current = activeEntryId
  }, [activeEntryId])
  useEffect(() => {
    editorKindRef.current = editorKind
  }, [editorKind])
  useEffect(() => {
    sessionRef.current = cloudSession
  }, [cloudSession])
  useEffect(() => {
    collectionsRef.current = collections
  }, [collections])
  useEffect(() => {
    rememberVarsRef.current = rememberVars
  }, [rememberVars])
  useEffect(() => {
    unfilledStrategyRef.current = unfilledStrategy
  }, [unfilledStrategy])
  useEffect(() => {
    varValuesRef.current = varValues
  }, [varValues])
  useEffect(() => {
    isDesktopRef.current = isDesktop
  }, [isDesktop])

  const applySnippets = useCallback((list: Snippet[]) => {
    libraryRef.current = alive(list)
    setLibrary(libraryRef.current)
    setTrashedLocal(trashedSnippets(list))
    setLocalOnlyAliveIds(
      new Set(list.filter((s) => s.localOnly === true && s.deletedAt == null).map((s) => s.id)),
    )
  }, [])

  // 打开应用 / 换绑 store 时进行本机的惰性清理，并订阅当前片段库的快照。
  useEffect(() => {
    store.purgeExpired()
    applySnippets(store.current())
    return store.subscribe((list) => {
      if (storeRef.current === store) applySnippets(list)
    })
  }, [store, applySnippets])

  /** 活动条目（编辑器里打开的那条） */
  const activeEntry = library.find((e) => e.id === activeEntryId) ?? null
  const isPrompt = editorKind === 'prompt'
  const loggedIn = cloudUser !== null

  // —— 新片段的草稿元信息 ——（refs 供保存时读取，避免闭包过期）
  const resetNewMeta = useCallback(() => {
    newTitleRef.current = ''
    newNoteRef.current = ''
    newTagsRef.current = ''
    newCollectionRef.current = 'auto'
    setNewTitle('')
    setNewNote('')
    setNewTags('')
    setNewCollectionId('auto')
  }, [])
  const handleNewTitleChange = useCallback((title: string) => {
    newTitleRef.current = title
    setNewTitle(title)
  }, [])
  const handleNewNoteChange = useCallback((note: string) => {
    newNoteRef.current = note
    setNewNote(note)
  }, [])
  const handleNewTagsChange = useCallback((tags: string) => {
    newTagsRef.current = tags
    setNewTags(tags)
  }, [])
  const handleNewCollectionChange = useCallback((collectionId: number | null) => {
    newCollectionRef.current = collectionId
    setNewCollectionId(collectionId)
  }, [])

  /** 片段身份属于原片段库。换库时保留编辑中的正文和属性，后续保存按新草稿处理。 */
  const bindStore = useCallback(
    (nextStore: SnippetStore) => {
      if (activeEntryIdRef.current !== null) {
        const previous = libraryRef.current.find((entry) => entry.id === activeEntryIdRef.current)
        activeEntryIdRef.current = null
        setActiveEntryId(null)
        if (previous) {
          handleNewTitleChange(previous.title)
          handleNewNoteChange(previous.note ?? '')
          handleNewTagsChange((previous.tags ?? []).join(', '))
        }
      }
      newCollectionRef.current = 'auto'
      setNewCollectionId('auto')
      storeRef.current = nextStore
      applySnippets(nextStore.current())
      setStore(nextStore)
    },
    [applySnippets, handleNewTitleChange, handleNewNoteChange, handleNewTagsChange],
  )

  // —— 手动保存模型 ——
  // 内容只有点「保存」（或 Ctrl/Cmd+S）才进片段库
  const overLimit = content.length > SNIPPET_MAX_CHARS
  const savedMatch = activeEntry !== null && activeEntry.content === content
  const saveState: EditorSaveState = overLimit
    ? 'too-long'
    : content.trim() === ''
      ? 'empty'
      : savedMatch
        ? 'saved'
        : 'unsaved'
  /** 有未保存的修改（空编辑器不算：已保存的片段不受影响，离开也不会丢东西） */
  const dirty = content.trim() !== '' && !savedMatch
  const computeDirty = useCallback((): boolean => {
    const text = contentRef.current
    if (text.trim() === '') return false
    const active = libraryRef.current.find((e) => e.id === activeEntryIdRef.current)
    return !active || active.content !== text
  }, [])
  /** 有内容可保存（超过上限时也可点：点了会得到带出路的失败说明） */
  const canSave = saveState === 'unsaved' || saveState === 'too-long'
  /**
   * 「只是填了值」：编辑已保存片段时，改动只发生在原占位符的位置。
   * 这时正文多半是一次性可用的命令——提示可以复制后放弃修改，保存降为次要动作。
   */
  const oneOffFill =
    activeEntry !== null &&
    saveState === 'unsaved' &&
    isOneOffFill(activeEntry.content, content, editorKind)
  /** 同步引擎停摆（断网 / 服务端不可达）时还挂着待同步，对用户来说就是「同步失败」 */
  const syncPaused = syncStatus.state === 'paused'
  const entrySync = activeEntry && loggedIn ? entrySyncLabel(activeEntry, syncPaused) : null

  // —— 视图路由（#/ 编辑器 · #/saved 片段库 · #/saved/:id 详情 · #/trash 回收站）——
  const route = useHashRoute()

  /** 把焦点交给编辑器（仅桌面：窄屏上只在用户主动触碰正文时才唤起软键盘） */
  const focusEditor = useCallback(() => {
    if (isDesktopRef.current) editorRef.current?.view.focus()
  }, [])

  const showNotice = useCallback((next: NoticeState) => {
    window.clearTimeout(toastTimer.current)
    setNotice(next)
    if (next.sticky) return
    toastTimer.current = window.setTimeout(
      () => setNotice(null),
      next.actions && next.actions.length > 0 ? TOAST_WITH_ACTIONS_MS : TOAST_MS,
    )
  }, [])
  const dismissNotice = useCallback(() => {
    window.clearTimeout(toastTimer.current)
    setNotice(null)
  }, [])

  useEffect(() => () => window.clearTimeout(toastTimer.current), [])
  useEffect(() => () => window.clearTimeout(copyTimer.current), [])

  // 切换页面时清掉只属于上一页的提示（例如在编辑器保存后切到片段库，「已保存到本机」不该跟着过去）。
  // 带后续动作且换页后仍然有用的反馈（删除后的「撤销 / 查看回收站」）用 keepOnNavigate 留下来。
  const noticeRef = useRef<NoticeState | null>(null)
  useEffect(() => {
    noticeRef.current = notice
  }, [notice])
  const noticeRouteRef = useRef(route.view)
  useEffect(() => {
    if (noticeRouteRef.current === route.view) return
    noticeRouteRef.current = route.view
    if (noticeRef.current?.keepOnNavigate === true) return
    dismissNotice()
  }, [route.view, dismissNotice])

  // 云端会话静默恢复（VITE_CLOUD_ENABLED 构建；匿名构建整段摇掉）
  useEffect(() => {
    if (import.meta.env.VITE_CLOUD_ENABLED !== 'true') return
    let disposed = false
    /** 恢复期间挂起的保存：这时登录状态已定，按它重新走一遍保存入口 */
    const resumeDeferredSave = () => {
      if (disposed) return
      restorePendingRef.current = false
      const deferred = deferredSaveRef.current
      deferredSaveRef.current = null
      if (deferred) requestSaveRef.current(deferred.after)
    }
    void (async () => {
      try {
        const { restoreSession } = await import('./cloud/session')
        const session = await restoreSession({ onStatus: setSyncStatus })
        if (disposed || !session) return
        sessionRef.current = session
        setCloudSession(session)
        setCloudUser(session.user)
        setSyncStatus(session.engine.currentStatus())
        // 挂起的保存紧接着就要用新片段库，不能等下一次提交。
        bindStore(session.store)
      } finally {
        resumeDeferredSave()
      }
      const { cloudApi } = await import('./cloud/api')
      try {
        setCollections(await cloudApi.collections())
      } catch {
        /* 收藏夹加载失败不阻塞编辑，下次登录/同步时重试 */
      }
    })()
    return () => {
      disposed = true
      sessionRef.current?.engine.stop()
    }
  }, [bindStore])

  // 语言自动检测：防抖；用户手动选择后本次内容不再自动覆盖；prompt 类型关闭识别（§8）
  useEffect(() => {
    if (manualOverride || editorKind === 'prompt') return
    const timer = window.setTimeout(() => {
      void detectLanguage(content).then((id) => setLangId(id))
    }, DETECT_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [content, manualOverride, editorKind])

  // 编辑器类型（command / prompt）切换到编辑器实例
  useEffect(() => {
    void editorRef.current?.setKind(editorKind)
    // 换了字体（等宽 / 无衬线）要重新量字宽，否则光标与折行会错位
    editorRef.current?.view.requestMeasure()
  }, [editorKind])

  // 语法高亮跟随语言：识别或手动选择变化时把对应语言包装进编辑器
  // （prompt 形态由 setKind 固定轻高亮；须声明在 setKind 之后，语言包晚于类型重配置落地）
  useEffect(() => {
    void editorRef.current?.setLanguage(langId)
  }, [langId])

  // 长行折行跟随偏好（prompt 始终折行，编辑器内部按类型处理）
  useEffect(() => {
    editorRef.current?.setLineWrap(lineWrap)
  }, [lineWrap])

  // 应用编辑器键位模式到编辑器实例（编辑器内部对未变化的 mode 提前返回）
  useEffect(() => {
    editorRef.current?.setEditorMode(editorMode)
  }, [editorMode])

  // 持久化非敏感偏好（编辑内容只随片段功能保存在片段库存储键中）
  useEffect(() => {
    savePrefs({
      ...loadPrefs(),
      editorMode,
      fontSize,
      hintDismissed,
      theme,
      rememberVarValues: rememberVars,
      lineWrap: lineWrapPref,
      unfilledStrategy,
      librarySort,
    })
  }, [
    editorMode,
    fontSize,
    hintDismissed,
    theme,
    rememberVars,
    lineWrapPref,
    unfilledStrategy,
    librarySort,
  ])

  // 「跟随系统」：系统明暗一变就实时切换（只在这个偏好下监听）
  const [systemThemeId, setSystemThemeId] = useState<ThemeId>(() => resolveTheme('system'))
  useEffect(() => {
    if (theme !== 'system' || typeof window.matchMedia !== 'function') return
    const query = window.matchMedia(SYSTEM_THEME_QUERY)
    const sync = () => setSystemThemeId(query.matches ? 'light' : 'dark')
    sync()
    if (typeof query.addEventListener === 'function') {
      query.addEventListener('change', sync)
      return () => query.removeEventListener('change', sync)
    }
    // 旧版 Safari 只有 addListener / removeListener
    query.addListener(sync)
    return () => query.removeListener(sync)
  }, [theme])

  // 颜色主题：同步到 <html data-theme>，样式全部由 CSS 变量驱动
  const resolvedTheme: ThemeId = theme === 'system' ? systemThemeId : theme
  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme
    applyThemeColor(resolvedTheme)
  }, [resolvedTheme])

  // 未保存标记进标签页标题：切到别的标签页也能一眼看出这里还有没入库的内容
  useEffect(() => {
    document.title = dirty ? `${DIRTY_MARK} ${BASE_TITLE}` : BASE_TITLE
    return () => {
      document.title = BASE_TITLE
    }
  }, [dirty])

  // 有未保存修改时离开页面（关闭/刷新/外链）浏览器弹原生确认；无修改时不打扰
  useEffect(() => {
    if (!dirty) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      // 旧浏览器靠 returnValue 字符串判断是否弹窗，新规范只看 preventDefault
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [dirty])

  // 字体大小：通过 CSS 变量即时生效
  useEffect(() => {
    document.documentElement.style.setProperty('--editor-font-size', `${fontSize}px`)
  }, [fontSize])

  // 视图切走时收起面板：窄屏面板渲染在 body 上，不会跟着编辑器视图一起隐藏。
  // 渲染期同步派生（React 认可的「按上一轮状态重置」写法），不多一次 effect
  const [panelRoute, setPanelRoute] = useState(route.view)
  if (panelRoute !== route.view) {
    setPanelRoute(route.view)
    setPanel(null)
  }

  // 从片段库/详情页回到编辑器：视图重新可见后重测量并按需聚焦
  useEffect(() => {
    if (route.view !== 'editor') return
    editorRef.current?.view.requestMeasure()
    if (pendingFocusRef.current) {
      pendingFocusRef.current = false
      focusEditor()
    }
  }, [route.view, focusEditor])

  // 「填充变量」的字段：命令占位符与 Prompt 变量共用同一套识别结果；
  // 相同的占位文本合并成一个字段（填一次，所有出现位置一起替换）
  const fillFields = useMemo(() => collectFillFields(content, editorKind), [content, editorKind])
  const { filled: filledVars, unfilled: unfilledFields } = useMemo(
    () => fillProgress(fillFields, varValues),
    [fillFields, varValues],
  )
  // 字段全部删掉后，「填充变量」面板没有内容可填：视为已收起
  const activePanel = panel === 'vars' && fillFields.length === 0 ? null : panel
  // 内容改回上限以内：超限的失败说明随之收起（不留到下次超限时再冒出来）
  const [wasOverLimit, setWasOverLimit] = useState(overLimit)
  if (wasOverLimit !== overLimit) {
    setWasOverLimit(overLimit)
    if (!overLimit && saveFailure?.reason === 'too-long') setSaveFailure(null)
  }

  const handleReady = useCallback((api: EditorApi) => {
    editorRef.current = api
    // 窄屏不自动聚焦：软键盘只在用户主动触碰正文时出现
    if (isDesktopRef.current) api.view.focus()
    window.__vimpaste = {
      getDoc: () => api.view.state.doc.toString(),
      setDoc: (text: string) => api.setDoc(text),
      setSel: (pos: number) => {
        api.view.dispatch({ selection: { anchor: pos } })
        api.view.focus()
      },
      getSelection: () => {
        const s = api.view.state.selection.main
        return { anchor: s.anchor, head: s.head, from: s.from, to: s.to }
      },
    }
  }, [])

  /**
   * 正文变化只更新内容，不改变编辑归属：
   * 已保存片段的正文删到空再重输，仍是这一条（标题与身份都保留）。
   * 要开始新片段，得走明确的「清空编辑器」「新建命令 / 新建 Prompt」或从片段库打开另一条。
   */
  const handleDocChanged = useCallback((text: string) => {
    contentRef.current = text
    setContent(text)
    // 一旦继续编辑，复制按钮上的「已复制」立即复位——它不能停留在已经变了的内容上
    window.clearTimeout(copyTimer.current)
    setCopyFeedback(null)
    setFillCopy({ state: 'idle' })
  }, [])

  const handleLanguageChange = useCallback((id: LangId) => {
    setLangId(id)
    setManualOverride(true)
  }, [])

  const handleEditorModeChange = useCallback((mode: EditorMode) => {
    if (isEditorMode(mode)) setEditorMode(mode)
  }, [])

  /** 空态里的「切换到普通编辑器」：立即换键位，并把焦点放回正文接着打字 */
  const switchToStandardMode = useCallback(() => {
    handleEditorModeChange('standard')
    // 键位重配在下一帧落到编辑器实例上，随后把焦点交还正文
    window.requestAnimationFrame(() => editorRef.current?.view.focus())
  }, [handleEditorModeChange])

  const handleFontSizeChange = useCallback((size: number) => {
    setFontSize(normalizeFontSize(size))
  }, [])

  const handleThemeChange = useCallback((next: ThemePreference) => {
    if (isThemePreference(next)) setTheme(next)
  }, [])

  /** 保存失败：草稿原地不动，给出带出路的说明；reveal 时回到编辑器让用户看见它 */
  const handleSaveFailure = useCallback((reason: UpsertFailure, reveal: boolean) => {
    setSaveFailure({ reason, chars: contentRef.current.length })
    if (!reveal) return
    pendingFocusRef.current = true
    navigate('/')
  }, [])

  /**
   * 把编辑器当前内容写进片段库，返回实际落盘结果。
   * - 编辑已有片段：更新这一条，保留它的标题 / 备注 / 标签 / 同步去向；
   * - 新片段：按当前类型、草稿属性与选定去向独立创建一条（正文与别的片段相同也照样新建）。
   * 失败时内存与磁盘都停在写入之前，这里只负责把结果带回去。
   */
  const persistDraft = useCallback(
    (localOnly: boolean): UpsertResult => {
      const text = contentRef.current
      const now = Date.now()
      const kind = editorKindRef.current
      const session = sessionRef.current
      const langForKind: LangId =
        kind === 'prompt'
          ? langIdRef.current === 'markdown'
            ? 'markdown'
            : 'plaintext'
          : langIdRef.current
      const prevId = activeEntryIdRef.current
      const existing = prevId ? (libraryRef.current.find((e) => e.id === prevId) ?? null) : null
      const storeNow = storeRef.current

      if (existing) {
        return storeNow.upsert({
          ...existing,
          content: text,
          langId: langForKind,
          kind,
          updatedAt: now,
          syncState: (existing.localOnly
            ? 'local'
            : session
              ? 'pending'
              : 'local') as SnippetSyncState,
        })
      }

      const draftTitle = newTitleRef.current.trim().slice(0, SNIPPET_TITLE_MAX_CHARS)
      const draftNote = newNoteRef.current.trim().slice(0, SNIPPET_NOTE_MAX_CHARS)
      const draftTags = sanitizeTags(newTagsRef.current.split(/[,，]/))
      // 目标收藏夹：'auto' = 用户没碰过选择器，落 default 收藏夹（不存在则不入夹）
      const draftCollectionId =
        newCollectionRef.current === 'auto'
          ? defaultCollectionId(collectionsRef.current)
          : newCollectionRef.current
      // 标题：用户没起过（或起的正是建议标题）就按建议标题入库，并记为自动生成
      const suggested = suggestTitle(text, kind)
      const titleAuto = draftTitle === '' || draftTitle === suggested
      const result = storeNow.upsert({
        id: createHistoryId(),
        title: titleAuto ? suggested : draftTitle,
        content: text,
        ...(draftNote !== '' ? { note: draftNote } : {}),
        ...(draftTags.length > 0 ? { tags: draftTags } : {}),
        langId: langForKind,
        collectionId: draftCollectionId,
        createdAt: now,
        updatedAt: now,
        kind,
        titleAuto,
        // 「仅本机」从创建起就带上：同步队列看到 localOnly 根本不会入队，正文不会离开浏览器
        localOnly,
        syncState: session && !localOnly ? 'pending' : 'local',
      })
      if (!result.ok) return result
      activeEntryIdRef.current = result.snippet.id
      setActiveEntryId(result.snippet.id)
      resetNewMeta()
      return result
    },
    [resetNewMeta],
  )

  /** 保存成功后的播报：按去向说清楚「存在哪了」，片段库满了再说清退了谁 */
  const announceSaved = useCallback(
    (result: Extract<UpsertResult, { ok: true }>, created: boolean, localOnly: boolean) => {
      const evicted = result.evicted[0]
      if (!created) {
        showNotice({ text: `已保存对「${result.snippet.title}」的修改`, kind: 'ok' })
        return
      }
      const where = sessionRef.current && !localOnly ? '已保存在本机 · 待同步' : '已保存到本机'
      // 匿名本地路径的清退是移入回收站；登录版缓存仍是旧行为（直接丢弃）
      const evictionNote =
        evicted === undefined
          ? ''
          : sessionRef.current !== null
            ? `，并移除了最早的「${evicted.title}」`
            : `，并把最早的「${evicted.title}」移入回收站`
      showNotice({ text: `${where}${evictionNote}`, kind: 'ok' })
    },
    [showNotice],
  )

  /** 真正执行保存；返回是否写成功。「保存并继续」的后续动作只在写成功之后才执行。 */
  const performSave = useCallback(
    ({ localOnly, after }: { localOnly: boolean; after: (() => void) | null }): boolean => {
      const previousId = activeEntryIdRef.current
      const result = persistDraft(localOnly)
      if (!result.ok) {
        handleSaveFailure(result.reason, after !== null)
        return false
      }
      setSaveFailure(null)
      announceSaved(result, result.snippet.id !== previousId, localOnly)
      after?.()
      return true
    },
    [announceSaved, handleSaveFailure, persistDraft],
  )

  /**
   * 保存的第二步：已有片段直接写回；新片段先弹一次命名框
   * （登录版的去向、片段库已满的清退说明都并在这一个框里，不连弹两次）。
   */
  const proceedSave = useCallback(
    (after: (() => void) | null) => {
      if (libraryRef.current.some((entry) => entry.id === activeEntryIdRef.current)) {
        performSave({ localOnly: false, after })
        return
      }
      const suggested = suggestTitle(contentRef.current, editorKindRef.current)
      const request: SaveRequest = {
        after,
        suggested,
        // 属性面板里已经起过草稿标题：命名框预填它，Esc 才回到建议标题
        initial: newTitleRef.current.trim() || suggested,
      }
      pendingSaveRef.current = request
      setSaveLocalOnly(false)
      setSaveRequest(request)
    },
    [performSave],
  )

  /**
   * 保存入口（按钮 / Ctrl+Cmd+S / 保存并继续）。
   * 先在本机做一次疑似凭据检查：原占位符位置被填入了值，或正文里有疑似密钥时先确认；
   * 确认后按「保存为模板 / 仍然保存」分别处理，再进入命名或写回。
   * 空内容不弹任何东西（「保存并继续」照常继续）。
   */
  const requestSave = useCallback(
    (after: (() => void) | null) => {
      if (contentRef.current.trim() === '') {
        after?.()
        return
      }
      if (restorePendingRef.current) {
        deferredSaveRef.current = { after }
        return
      }
      // 命名框已经开着：Ctrl/Cmd+S 不再重开一次，交给框里的回车
      if (pendingSaveRef.current !== null) return
      const current = contentRef.current
      const kind = editorKindRef.current
      const saved =
        libraryRef.current.find((entry) => entry.id === activeEntryIdRef.current)?.content ?? null
      const filled = saved !== null && hasFilledPlaceholders(saved, current, kind)
      // 只问新出现的：已保存版本里本来就有的那串，上次已经确认过
      const secret = hasNewSuspectedSecret(current, saved)
      if (filled || secret) {
        setRiskRequest({
          after,
          filled,
          secret,
          canRestore: saved !== null && restorePlaceholders(saved, current, kind) !== null,
        })
        return
      }
      proceedSave(after)
    },
    [proceedSave],
  )

  const closeSaveRequest = useCallback(() => {
    pendingSaveRef.current = null
    setSaveRequest(null)
  }, [])

  // 会话恢复是异步的：恢复完成时要用最新的保存入口处理挂起的那一次保存
  useEffect(() => {
    requestSaveRef.current = requestSave
  }, [requestSave])

  /** 命名框确认：按输入框里的标题保存（回车 / 点保存 / Esc 都走这里） */
  const confirmSaveRequest = useCallback(
    (title: string) => {
      const request = pendingSaveRef.current
      pendingSaveRef.current = null
      setSaveRequest(null)
      if (!request) return
      handleNewTitleChange(title)
      performSave({ localOnly: saveLocalOnly, after: request.after })
    },
    [handleNewTitleChange, performSave, saveLocalOnly],
  )

  /** 疑似凭据确认：仍然保存（照原样入库） */
  const confirmRiskSave = useCallback(() => {
    const request = riskRequest
    setRiskRequest(null)
    if (!request) return
    proceedSave(request.after)
  }, [proceedSave, riskRequest])

  /** 疑似凭据确认：保存为模板（把填进去的值换回占位符，模板原文一字不动） */
  const confirmRiskAsTemplate = useCallback(() => {
    const request = riskRequest
    setRiskRequest(null)
    if (!request) return
    const saved = libraryRef.current.find((entry) => entry.id === activeEntryIdRef.current)
    const restored = saved
      ? restorePlaceholders(saved.content, contentRef.current, editorKindRef.current)
      : null
    if (restored === null) {
      proceedSave(request.after)
      return
    }
    contentRef.current = restored
    editorRef.current?.setDoc(restored)
    proceedSave(request.after)
  }, [proceedSave, riskRequest])

  const closeRiskRequest = useCallback(() => setRiskRequest(null), [])

  /** 「放弃修改」：把正文换回已保存的版本（一次性填写不该留在库里） */
  const discardOneOff = useCallback(() => {
    const entry = libraryRef.current.find((e) => e.id === activeEntryIdRef.current)
    if (!entry) return
    editorRef.current?.setDoc(entry.content)
    pendingFocusRef.current = true
    showNotice({ text: '已放弃修改，恢复了已保存的内容', kind: 'info' })
  }, [showNotice])

  /** 「保存」按钮：编辑中的片段被清空时说明原因，而不是无声无息 */
  const handleSave = useCallback(() => {
    if (saveState === 'empty') {
      if (activeEntryIdRef.current !== null) {
        showNotice({ text: '内容为空，没有保存；已保存的片段保持不变', kind: 'info' })
      }
      return
    }
    requestSave(null)
  }, [saveState, showNotice, requestSave])

  // Ctrl/Cmd+S 手动保存（capture 前于编辑器/浏览器默认行为）。清空了的已有片段也响应：
  // 这时要告诉用户「为什么没保存」，而不是按了没反应
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault()
        e.stopPropagation()
        const clearedEntry = activeEntryIdRef.current !== null && contentRef.current.trim() === ''
        if (computeDirty() || contentRef.current.length > SNIPPET_MAX_CHARS || clearedEntry)
          handleSave()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [computeDirty, handleSave])

  /**
   * 全局快捷键（capture 阶段，先于编辑器与浏览器默认行为）：
   * - `?` 打开帮助。焦点在正文或输入框里时不触发——那时 `?` 是内容；
   * - 打开快速取用面板：macOS 是 Cmd+K，Windows / Linux 是 Ctrl+K（Emacs 键位下是 Alt+K），
   *   都挑的是不和编辑器抢键的组合（见 utils/quickAccessKey.ts）。
   * 已经开着对话框时一律不抢：面板不与对话框叠放。
   */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      const target = e.target instanceof HTMLElement ? e.target : null
      if (e.key === '?') {
        if (e.ctrlKey || e.metaKey || e.altKey) return
        if (isTextEntry(target) || hasOpenDialog() || hasOpenMenu()) return
        e.preventDefault()
        e.stopPropagation()
        setHelpOpen(true)
        return
      }
      if (!isQuickAccessKey(e, editorMode)) return
      if (hasOpenDialog() || hasOpenMenu()) return
      e.preventDefault()
      e.stopPropagation()
      setQuickOpen(true)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [editorMode])

  /** 有未保存修改时先确认再继续；无修改直接放行 */
  const guardUnsaved = useCallback(
    (run: () => void) => {
      if (computeDirty()) setPendingNav(() => run)
      else run()
    },
    [computeDirty],
  )

  /** 把条目载入编辑器（不做保存——未保存的修改由确认对话框把关） */
  const loadEntryIntoEditor = useCallback(
    (id: string) => {
      const entry = libraryRef.current.find((e) => e.id === id)
      if (!entry) return
      activeEntryIdRef.current = id
      setActiveEntryId(id)
      resetNewMeta()
      const entryKind = entry.kind ?? 'command'
      editorKindRef.current = entryKind
      setEditorKind(entryKind)
      setLangId(entryKind === 'prompt' && entry.langId !== 'markdown' ? 'plaintext' : entry.langId)
      setManualOverride(true)
      editorRef.current?.setDoc(entry.content)
      setPanel(null)
      setSaveFailure(null)
      pendingFocusRef.current = true
      navigate('/')
    },
    [resetNewMeta],
  )

  const handleOpenEntry = useCallback(
    (id: string) => guardUnsaved(() => loadEntryIntoEditor(id)),
    [guardUnsaved, loadEntryIntoEditor],
  )

  /** 重新拉取服务端回收站（未登录时无事可做：本地回收站是同步读的） */
  const refreshTrash = useCallback(() => {
    if (cloudUser === null) return
    void (async () => {
      try {
        const { cloudApi } = await import('./cloud/api')
        const result = await cloudApi.trash()
        setServerTrash(result)
        setTrashError(null)
      } catch {
        // 拉不到就实话实说：不把空列表当成「回收站是空的」
        setTrashError('回收站加载失败，请检查网络后重试')
      }
    })()
  }, [cloudUser])

  /** 恢复：云端先请服务端清墓碑（失败要看得见），未登录直接本地恢复 */
  const handleRestoreFromTrash = useCallback(
    (id: string) => {
      const session = sessionRef.current
      if (session) {
        void (async () => {
          try {
            await session.engine.restoreFromTrash(id)
          } catch (error) {
            showNotice({
              text: error instanceof Error ? error.message : '恢复失败，请稍后重试',
              kind: 'err',
            })
            return
          }
          refreshTrash()
          showNotice({ text: '已恢复到片段库', kind: 'ok' })
        })()
        return
      }
      try {
        storeRef.current.restore(id)
      } catch (error) {
        showNotice({
          text: error instanceof Error ? error.message : '恢复失败，请稍后重试',
          kind: 'err',
        })
        return
      }
      showNotice({ text: '已恢复到片段库', kind: 'ok' })
    },
    [refreshTrash, showNotice],
  )

  /** 删除进回收站（保留期内可恢复）；返回是否真的写入。写不进去时如实告知。 */
  const handleDeleteEntry = useCallback(
    (id: string): boolean => {
      const entry = libraryRef.current.find((e) => e.id === id)
      // 云端模式：store 的写透钩子会把这次删除入队，由同步引擎在服务端写墓碑
      if (!storeRef.current.trash(id)) {
        showNotice({ text: '本机存储空间不足，没能移入回收站', kind: 'err', sticky: true })
        return false
      }
      if (activeEntryIdRef.current === id) {
        activeEntryIdRef.current = null
        setActiveEntryId(null)
        resetNewMeta()
      }
      if (entry) {
        showNotice({
          text: `已把「${entry.title}」移入回收站`,
          kind: 'info',
          keepOnNavigate: true,
          actions: [
            { label: '撤销', onClick: () => handleRestoreFromTrash(id) },
            { label: '查看回收站', onClick: () => navigate(TRASH_PATH) },
          ],
        })
      }
      return true
    },
    [handleRestoreFromTrash, resetNewMeta, showNotice],
  )

  /** 详情页删除：删除后回到片段列表 */
  const handleDeleteFromDetail = useCallback(
    (id: string) => {
      if (handleDeleteEntry(id)) navigate(SAVED_PATH)
    },
    [handleDeleteEntry],
  )

  /** 清空片段库：只移入打开确认框时列入的条目。 */
  const handleClearHistory = useCallback(
    (confirmedIds: readonly string[]) => {
      const confirmed = new Set(confirmedIds)
      const ids = libraryRef.current
        .filter((entry) => confirmed.has(entry.id))
        .map((entry) => entry.id)
      if (ids.length === 0) return
      if (!storeRef.current.trashMany(ids)) {
        showNotice({ text: '本机存储空间不足，片段库没有被清空', kind: 'err', sticky: true })
        return
      }
      if (activeEntryIdRef.current !== null && ids.includes(activeEntryIdRef.current)) {
        activeEntryIdRef.current = null
        setActiveEntryId(null)
        resetNewMeta()
      }
      showNotice({
        text: `已把 ${ids.length} 条片段移入回收站`,
        kind: 'info',
        keepOnNavigate: true,
        actions: [{ label: '查看回收站', onClick: () => navigate(TRASH_PATH) }],
      })
    },
    [resetNewMeta, showNotice],
  )

  /** 彻底删除：不可恢复，云端要求服务端立即物理删除 */
  const handlePurgeFromTrash = useCallback(
    (id: string) => {
      const session = sessionRef.current
      void (async () => {
        if (session) {
          try {
            await session.engine.purgeFromTrash(id)
          } catch (error) {
            showNotice({
              text: error instanceof Error ? error.message : '彻底删除失败，请稍后重试',
              kind: 'err',
            })
            return
          }
        }
        storeRef.current.purge(id)
        refreshTrash()
        showNotice({ text: '已彻底删除', kind: 'ok' })
      })()
    },
    [refreshTrash, showNotice],
  )

  const handleEmptyTrash = useCallback(() => {
    const session = sessionRef.current
    void (async () => {
      if (session) {
        try {
          await session.engine.emptyTrashRemote()
        } catch (error) {
          showNotice({
            text: error instanceof Error ? error.message : '清空失败，请稍后重试',
            kind: 'err',
          })
          return
        }
      }
      storeRef.current.emptyTrash()
      refreshTrash()
      showNotice({ text: '回收站已清空', kind: 'ok' })
    })()
  }, [refreshTrash, showNotice])

  // 进入回收站页面：登录模式下拉取服务端墓碑（本地模式直接读 store，不发请求）
  useEffect(() => {
    if (route.view !== 'trash' || cloudUser === null) return
    refreshTrash()
  }, [route.view, cloudUser, refreshTrash])

  /**
   * 登录 / 恢复会话后、以及每次同步完成后刷新服务端回收站。
   * 不刷新的话角标会说谎：本地墓碑在服务端确认删除后会被同步引擎从缓存里清掉，
   * 只算本地墓碑会让「回收站里有 2 条」显示成 0；另一台设备删的条目也不会出现。
   * 同步失败（paused）时不拉，避免断网时白发请求。
   */
  useEffect(() => {
    if (cloudUser === null || syncStatus.state === 'syncing' || syncStatus.state === 'paused')
      return
    refreshTrash()
  }, [cloudUser, syncStatus.state, refreshTrash])

  /** 新建命令 / 新建 Prompt：共用一个入口，清空正文并开始一条新片段（有未保存修改先确认） */
  const startNew = useCallback(
    (kind: SnippetKind) => {
      guardUnsaved(() => {
        activeEntryIdRef.current = null
        setActiveEntryId(null)
        resetNewMeta()
        editorKindRef.current = kind
        setEditorKind(kind)
        if (kind === 'prompt') {
          langIdRef.current = 'markdown'
          setLangId('markdown')
          setManualOverride(true)
        } else {
          // 命令形态：解除手动覆盖，语言识别重新接管（内容为空时归位纯文本）
          setManualOverride(false)
          setLangId((prev) => (prev === 'markdown' ? 'plaintext' : prev))
        }
        editorRef.current?.setDoc('')
        setPanel(null)
        setSaveFailure(null)
        pendingFocusRef.current = true
        navigate('/')
      })
    },
    [guardUnsaved, resetNewMeta],
  )

  /**
   * 草稿阶段切换类型：正文原样保留，只换编辑器形态
   * （命令 ↔ Prompt 的差别是折行与占位符规则，不是内容）。
   */
  const switchDraftKind = useCallback((kind: SnippetKind) => {
    if (editorKindRef.current === kind) return
    editorKindRef.current = kind
    setEditorKind(kind)
    if (kind === 'prompt') {
      langIdRef.current = 'markdown'
      setLangId('markdown')
      setManualOverride(true)
    } else {
      // 识别 effect 依赖 manualOverride：这里从 true 变回 false，识别立刻重新接管
      setManualOverride(false)
    }
  }, [])

  /** 未保存确认对话框的三个去向：保存并继续 / 放弃修改 / 继续编辑 */
  /** 继续编辑：回到编辑器（对话框可能是在片段库里点「在编辑器中打开」时弹出的） */
  const continueEditing = useCallback(() => {
    setPendingNav(null)
    if (route.view === 'editor') return
    pendingFocusRef.current = true
    navigate('/')
  }, [route.view])
  const closePendingNav = useCallback(() => setPendingNav(null), [])
  const confirmSaveAndContinue = useCallback(() => {
    const run = pendingNav
    setPendingNav(null)
    if (!run) return
    // 写成功才会执行 run（载入另一条 / 新建）；写失败留在编辑器里处理
    requestSave(run)
  }, [pendingNav, requestSave])
  const confirmDiscard = useCallback(() => {
    const run = pendingNav
    setPendingNav(null)
    run?.()
  }, [pendingNav])

  /** 清空编辑器是显式的「开始新片段」：两步确认后解除与当前片段的关联 */
  const confirmClear = useCallback(() => {
    setClearConfirm(false)
    editorRef.current?.setDoc('')
    activeEntryIdRef.current = null
    setActiveEntryId(null)
    resetNewMeta()
    setSaveFailure(null)
    setFillCopy({ state: 'idle' })
    pendingFocusRef.current = true
    showNotice({ text: '已清空编辑器', kind: 'info' })
  }, [resetNewMeta, showNotice])
  // 编辑器本来就是空的：没有会丢的内容，直接开始新片段，不弹一个空洞的确认框
  const requestClear = useCallback(() => {
    if (content === '') confirmClear()
    else setClearConfirm(true)
  }, [content, confirmClear])

  /** 正文被清空后的「改为新建片段」：解除与已保存片段的关联，编辑器从此是新片段 */
  const detachEntry = useCallback(() => {
    activeEntryIdRef.current = null
    setActiveEntryId(null)
    resetNewMeta()
    setSaveFailure(null)
    focusEditor()
  }, [focusEditor, resetNewMeta])

  /** 把已保存片段的内容放回编辑器（正文被清空时的「恢复」） */
  const restoreSavedContent = useCallback(() => {
    const entry = libraryRef.current.find((e) => e.id === activeEntryIdRef.current)
    if (!entry) return
    editorRef.current?.setDoc(entry.content)
    pendingFocusRef.current = true
  }, [])

  const handleTogglePin = useCallback((id: string) => {
    const entry = libraryRef.current.find((e) => e.id === id)
    if (!entry) return
    storeRef.current.upsert({
      ...entry,
      pinned: !entry.pinned,
      syncState: sessionRef.current && !entry.localOnly ? 'pending' : 'local',
    })
  }, [])

  /** 先保存去向，再删除已同步的服务器副本。 */
  const handleToggleLocalOnly = useCallback(
    (id: string) => {
      const entry = libraryRef.current.find((e) => e.id === id)
      const session = sessionRef.current
      if (!entry || !session) return
      const localOnly = !entry.localOnly
      const result = storeRef.current.upsert({
        ...entry,
        localOnly,
        syncState: localOnly ? 'local' : 'pending',
        updatedAt: Date.now(),
      })
      if (!result.ok) {
        showNotice({ text: '未能更改保存去向，本机存储写入失败', kind: 'err', sticky: true })
        return
      }
      if (localOnly && entry.syncState === 'synced') {
        session.engine.enqueueDelete(entry.id)
        void session.engine.flush()
      }
    },
    [showNotice],
  )

  /** 编辑已有片段的标题（立即入库，与标签同策略）：留空 = 恢复自动标题（建议标题） */
  const handleTitleChange = useCallback((id: string, rawTitle: string) => {
    const entry = libraryRef.current.find((e) => e.id === id)
    if (!entry) return
    const trimmed = rawTitle.trim().slice(0, SNIPPET_TITLE_MAX_CHARS)
    const suggested = suggestTitle(entry.content, entry.kind ?? 'command')
    // 没填、或填的正是建议标题：仍算自动生成（列表里继续用次要色提示「点一下补个标题」）
    const titleAuto = trimmed === '' || trimmed === suggested
    const title = titleAuto ? suggested : trimmed
    if (title === entry.title && titleAuto === isAutoTitle(entry)) return
    storeRef.current.upsert({
      ...entry,
      title,
      titleAuto,
      syncState: (sessionRef.current && !entry.localOnly ? 'pending' : 'local') as SnippetSyncState,
      updatedAt: Date.now(),
    })
  }, [])

  /** 编辑已有片段的备注（立即入库）：留空 = 清除备注 */
  const handleNoteChange = useCallback((id: string, rawNote: string) => {
    const entry = libraryRef.current.find((e) => e.id === id)
    if (!entry) return
    const note = rawNote.trim().slice(0, SNIPPET_NOTE_MAX_CHARS)
    if (note === (entry.note ?? '')) return
    const next: Snippet = {
      ...entry,
      syncState: (sessionRef.current && !entry.localOnly ? 'pending' : 'local') as SnippetSyncState,
      updatedAt: Date.now(),
    }
    if (note === '') delete next.note
    else next.note = note
    storeRef.current.upsert(next)
  }, [])

  const handleTagsChange = useCallback((id: string, tags: string[]) => {
    const entry = libraryRef.current.find((e) => e.id === id)
    if (!entry) return
    const sanitized = sanitizeTags(tags)
    if (sanitized.join('\u0000') === (entry.tags ?? []).join('\u0000')) return
    storeRef.current.upsert({
      ...entry,
      tags: sanitized,
      syncState: (sessionRef.current && !entry.localOnly ? 'pending' : 'local') as SnippetSyncState,
      updatedAt: Date.now(),
    })
  }, [])

  const handleCollectionChange = useCallback((id: string, collectionId: number | null) => {
    const entry = libraryRef.current.find((e) => e.id === id)
    if (!entry) return
    storeRef.current.upsert({
      ...entry,
      collectionId,
      syncState: (sessionRef.current && !entry.localOnly ? 'pending' : 'local') as SnippetSyncState,
      updatedAt: Date.now(),
    })
  }, [])

  /** 改已保存片段的类型（详情页 / 属性面板）。正在编辑的那条同时切换编辑器形态。 */
  const handleKindChange = useCallback((id: string, kind: SnippetKind) => {
    const entry = libraryRef.current.find((e) => e.id === id)
    if (!entry || (entry.kind ?? 'command') === kind) return
    const now = Date.now()
    const syncState = (
      sessionRef.current && !entry.localOnly ? 'pending' : 'local'
    ) as SnippetSyncState
    const editing = activeEntryIdRef.current === id

    if (kind === 'prompt') {
      const langId: LangId = entry.langId === 'markdown' ? 'markdown' : 'plaintext'
      storeRef.current.upsert({ ...entry, kind, langId, syncState, updatedAt: now })
      if (editing) {
        editorKindRef.current = 'prompt'
        setEditorKind('prompt')
        langIdRef.current = langId
        setLangId(langId)
        setManualOverride(true)
      }
      return
    }

    storeRef.current.upsert({ ...entry, kind: 'command', syncState, updatedAt: now })
    if (editing) {
      editorKindRef.current = 'command'
      setEditorKind('command')
      setManualOverride(false)
    }
    void detectLanguage(entry.content).then((detected) => {
      const latest = libraryRef.current.find((e) => e.id === id)
      if (!latest || (latest.kind ?? 'command') !== 'command') return
      if (activeEntryIdRef.current === id) {
        langIdRef.current = detected
        setLangId(detected)
      }
      if (latest.langId === detected) return
      storeRef.current.upsert({
        ...latest,
        langId: detected,
        syncState: (sessionRef.current && !latest.localOnly
          ? 'pending'
          : 'local') as SnippetSyncState,
        updatedAt: Date.now(),
      })
    })
  }, [])

  /** 「导出全部为 JSON」：不做服务端备份之后用户手里唯一的兜底（§10 风险 5） */
  const handleExport = useCallback(() => {
    const data = libraryRef.current.map((s) => ({
      id: s.id,
      kind: s.kind ?? 'command',
      title: s.title,
      content: s.content,
      ...(s.note ? { note: s.note } : {}),
      langId: s.langId,
      pinned: s.pinned === true,
      localOnly: s.localOnly === true,
      tags: s.tags ?? [],
      createdAt: new Date(s.createdAt).toISOString(),
      updatedAt: new Date(s.updatedAt).toISOString(),
    }))
    downloadText(
      JSON.stringify({ exportedAt: new Date().toISOString(), snippets: data }, null, 2),
      `vimpaste-export-${new Date().toISOString().slice(0, 10)}.json`,
    )
    showNotice({ text: '已导出 JSON 文件', kind: 'ok' })
  }, [showNotice])

  /**
   * 「从 JSON 导入」：文件只在本机读入与解析，原始文件不上传。
   * 导入前先给出预览（新增几条、跳过几条重复、超出上限会怎么处理），确认后才落库。
   */
  const handleImportFile = useCallback(async (file: File) => {
    let text: string
    try {
      text = await file.text()
    } catch {
      setImportState({ status: 'error', fileName: file.name, error: '读取文件失败，请重试' })
      return
    }
    const parsed = parseImportJson(text)
    if (!parsed.ok) {
      setImportState({ status: 'error', fileName: file.name, error: parsed.error })
      return
    }
    const plan = planImport(
      storeRef.current.current(),
      parsed.entries,
      storeRef.current.maxEntries,
      parsed.invalid,
      storeRef.current.evictsToTrash,
    )
    setImportState({ status: 'ready', fileName: file.name, plan })
  }, [])

  const confirmImport = useCallback(() => {
    const state = importState
    setImportState(null)
    if (state === null || state.status !== 'ready') return
    const session = sessionRef.current
    // 去向沿用默认：登录版进同步队列（localOnly 为 false、syncState 为 pending），匿名版只落本机
    const incoming = state.plan.added.map((entry) => ({
      ...entry,
      localOnly: false,
      syncState: (session ? 'pending' : 'local') as SnippetSyncState,
    }))
    const result = storeRef.current.importMany(incoming)
    if (!result.ok) {
      showNotice({
        text:
          result.reason === 'full'
            ? '片段库已满且没有可清退的条目（置顶不会被清退），没有导入'
            : '本机存储空间不足，没有导入',
        kind: 'err',
        sticky: true,
      })
      return
    }
    showNotice({
      text: `已导入 ${result.added.length} 条`,
      kind: 'ok',
      note:
        result.evicted.length === 0
          ? undefined
          : storeRef.current.evictsToTrash
            ? `${result.evicted.length} 条最久未更新的内容移入回收站`
            : `${result.evicted.length} 条最久未更新的内容移出了本机缓存`,
    })
  }, [importState, showNotice])

  // —— 收藏夹管理（云端模式；运行时动态 import 云模块）——
  // 这些回调不再自己 catch + toast：收藏夹的写操作全部发生在对话框里，
  // 失败信息（如重名 409「同名收藏夹已存在」）要就地显示在对话框内，而不是飘一条 toast。
  const refreshCollections = useCallback(async () => {
    if (import.meta.env.VITE_CLOUD_ENABLED !== 'true') return
    const { cloudApi } = await import('./cloud/api')
    setCollections(await cloudApi.collections())
  }, [])

  const handleCreateCollection = useCallback(
    async (name: string, color: string): Promise<ApiCollection | null> => {
      if (import.meta.env.VITE_CLOUD_ENABLED !== 'true') return null
      const { cloudApi } = await import('./cloud/api')
      const created = await cloudApi.createCollection(name, color)
      await refreshCollections()
      return created
    },
    [refreshCollections],
  )

  const handleUpdateCollection = useCallback(
    async (id: number, patch: CollectionPatch) => {
      if (import.meta.env.VITE_CLOUD_ENABLED !== 'true') return
      const { cloudApi } = await import('./cloud/api')
      await cloudApi.updateCollection(id, patch)
      await refreshCollections()
    },
    [refreshCollections],
  )

  /**
   * 上移 / 下移收藏夹：order 由 planCollectionMove 算出需要改动的条目（含重值归一下标），
   * 逐条 PATCH 后重新拉列表，界面顺序始终以服务端为准。
   */
  const handleMoveCollection = useCallback(
    async (id: number, dir: -1 | 1) => {
      if (import.meta.env.VITE_CLOUD_ENABLED !== 'true') return
      const patches = planCollectionMove(collectionsRef.current, id, dir)
      if (patches.length === 0) return
      const { cloudApi } = await import('./cloud/api')
      for (const patch of patches) {
        await cloudApi.updateCollection(patch.id, { order: patch.order })
      }
      await refreshCollections()
    },
    [refreshCollections],
  )

  const handleDeleteCollection = useCallback(
    async (id: number) => {
      if (import.meta.env.VITE_CLOUD_ENABLED !== 'true') return
      const { cloudApi } = await import('./cloud/api')
      await cloudApi.deleteCollection(id)
      await refreshCollections()
      setActiveCollectionId((prev) => (prev === id ? null : prev))
    },
    [refreshCollections],
  )

  // —— 云端会话接线（对话框回调）——
  const handleSessionReady = useCallback(
    (session: CloudSession, nextCollections: ApiCollection[]) => {
      sessionRef.current = session
      setCloudSession(session)
      setCloudUser(session.user)
      setSyncStatus(session.engine.currentStatus())
      bindStore(session.store)
      setCollections(nextCollections)
      // 换账号登录：上一个账号的回收站绝不能留在界面上
      setServerTrash(null)
      setTrashError(null)
    },
    [bindStore],
  )

  const handleLogout = useCallback(async () => {
    if (import.meta.env.VITE_CLOUD_ENABLED !== 'true') return
    const { localStoreAfterLogout } = await import('./cloud/session')
    const session = sessionRef.current
    sessionRef.current = null
    setCloudSession(null)
    setCloudUser(null)
    setCollections([])
    setActiveCollectionId(null)
    setSyncStatus({ state: 'idle', lastSyncAt: null })
    // 服务端回收站列表属于上一个账号，登出即清掉
    setServerTrash(null)
    setTrashError(null)
    bindStore(localStoreAfterLogout())
    if (session) await session.destroy()
  }, [bindStore])

  const handleRetrySync = useCallback(() => {
    sessionRef.current?.engine.retryNow()
  }, [])

  // 反馈条上的「重试」要再调一次复制本身：回调不该在定义里引用自己，用 ref 转发
  const copyAllRef = useRef<() => void>(() => {})
  const copyEntryRef = useRef<(entry: Snippet) => void>(() => {})

  /** 全选正文并把焦点交给编辑器：剪贴板不可用时的手动复制路径 */
  /**
   * 记录一次使用：先本地 +1（UI 立即反映），登录版再 fire-and-forget 通知服务端。
   * 只有已同步的条目才调 /usage（待推送的条目服务端还没有，404 没有意义）；
   * 失败不提示——下一次复制会再试，本地计数已经保留。
   */
  const recordUse = useCallback((id: string) => {
    const entry = storeRef.current.current().find((s) => s.id === id)
    if (!entry || entry.deletedAt != null) return
    storeRef.current.recordUse(id)
    if (
      sessionRef.current &&
      entry.syncState === 'synced' &&
      entry.localOnly !== true &&
      typeof cloudApi.recordUsage === 'function'
    ) {
      void cloudApi.recordUsage(id).catch(() => {
        /* 使用记录是尽力而为：本地计数已增量，下一次复制再同步 */
      })
    }
  }, [])

  const selectAllForManualCopy = useCallback(() => {
    const view = editorRef.current?.view
    if (!view) return
    view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } })
    view.focus()
    showNotice({ text: '已全选正文，按 Ctrl/Cmd+C 复制', kind: 'info' })
  }, [showNotice])

  /** 复制全部。按钮文字与读屏播报由同一个实际结果驱动：没写进剪贴板就不会说「已复制」。 */
  const handleCopy = useCallback(async () => {
    const text = contentRef.current
    const channel = await copyText(text)
    window.clearTimeout(copyTimer.current)
    if (channel === 'failed') {
      setCopyFeedback('err')
      showNotice({
        text: '复制失败，内容没有写入剪贴板',
        kind: 'err',
        sticky: true,
        actions: [
          { label: '重试', onClick: () => copyAllRef.current() },
          { label: '全选正文', onClick: selectAllForManualCopy },
        ],
      })
      return
    }
    setCopyFeedback('ok')
    copyTimer.current = window.setTimeout(() => setCopyFeedback(null), COPY_FEEDBACK_MS)
    if (activeEntryIdRef.current) recordUse(activeEntryIdRef.current)
    const active = libraryRef.current.find((e) => e.id === activeEntryIdRef.current)
    // 命令里还有没替换的占位符：照样复制原文，但就地说明还剩几处
    const remaining = editorKindRef.current === 'command' ? placeholderCount : 0
    showNotice({
      text: '已复制全部内容',
      kind: 'ok',
      note: `${text.length} 字符${!active || active.content !== text ? ' · 尚未保存' : ''}${
        remaining > 0 ? ` · 还有 ${remaining} 处占位符` : ''
      }`,
    })
  }, [placeholderCount, recordUse, selectAllForManualCopy, showNotice])

  /** 从详情页复制该条目的已保存内容（结果同样以实际写入为准） */
  const handleCopyEntry = useCallback(
    async (entry: Snippet) => {
      const channel = await copyText(entry.content)
      if (channel === 'failed') {
        showNotice({
          text: `复制「${entry.title}」失败，内容没有写入剪贴板`,
          kind: 'err',
          sticky: true,
          actions: [{ label: '重试', onClick: () => copyEntryRef.current(entry) }],
        })
        return
      }
      recordUse(entry.id)
      showNotice({
        text: `已复制「${entry.title}」`,
        kind: 'ok',
        note: `${entry.content.length} 字符`,
      })
    },
    [recordUse, showNotice],
  )
  useEffect(() => {
    copyAllRef.current = () => void handleCopy()
    copyEntryRef.current = (entry) => void handleCopyEntry(entry)
  }, [handleCopy, handleCopyEntry])

  /**
   * 填充并复制：只影响复制出去的内容，模板原文不动。
   * 命令与 Prompt 共用：已填的字段全部替换，未填的字段按偏好里的策略处理。
   * 失败时已填的值原样保留（它们在表单状态里），并提供重试与可选中的结果文本；
   * 变量记忆只在复制成功、且用户打开了「记住填写的值」时才写入本机。
   */
  const handleFillAndCopy = useCallback(async () => {
    const text = contentRef.current
    if (text.trim() === '') return
    const fields = collectFillFields(text, editorKindRef.current)
    if (fields.length === 0) return
    const values = varValuesRef.current
    const filled = fillTemplate(text, fields, values, unfilledStrategyRef.current)
    const channel = await copyText(filled)
    if (channel === 'failed') {
      setFillCopy({ state: 'err', text: filled })
      return
    }
    if (rememberVarsRef.current) {
      rememberVarValues(activeEntryIdRef.current ?? '', values)
      setHasVarMemory(true)
    }
    setFillCopy({ state: 'ok' })
    window.setTimeout(
      () => setFillCopy((prev) => (prev.state === 'ok' ? { state: 'idle' } : prev)),
      COPY_FEEDBACK_MS,
    )
    if (activeEntryIdRef.current) recordUse(activeEntryIdRef.current)
    showNotice({ text: '已复制填充后的内容', kind: 'ok', note: `${filled.length} 字符` })
  }, [recordUse, showNotice])

  /**
   * 主按钮「填充并复制 · x/y」：全部填完时直接复制；
   * 还有未填字段时打开面板并把焦点交给第一个未填的字段（面板里可以只填一部分就复制）。
   */
  const handleFillPrimary = useCallback(() => {
    const fields = collectFillFields(contentRef.current, editorKindRef.current)
    if (fields.length === 0) return
    const { unfilled } = fillProgress(fields, varValuesRef.current)
    if (unfilled.length === 0) {
      void handleFillAndCopy()
      return
    }
    setPanel('vars')
    setVarFocus((prev) => ({ key: unfilled[0].key, seq: prev.seq + 1 }))
  }, [handleFillAndCopy])

  const handleVarChange = useCallback((key: string, value: string) => {
    setVarValues((prev) => ({ ...prev, [key]: value }))
  }, [])

  /** 面板里聚焦某个字段：正文里它的所有出现位置一起高亮 */
  const handleVarFieldFocus = useCallback((key: string | null) => {
    editorRef.current?.setFocusedField(key)
  }, [])

  const handleRememberChange = useCallback((remember: boolean) => {
    setRememberVars(remember)
    // 关掉即忘掉：记住的值只在这台设备上，关掉开关就不该再留着
    if (!remember) {
      clearVarValues()
      setHasVarMemory(false)
    }
  }, [])

  // 活动条目切换时恢复该条目各字段上次填写值（仅本地记忆，默认关闭）。
  // 渲染期重置模式：只跟随 entry.id（内容变化不重置，避免清掉正在输入的值）
  const [varEntryId, setVarEntryId] = useState<string | null>(activeEntry?.id ?? null)
  if (varEntryId !== (activeEntry?.id ?? null)) {
    setVarEntryId(activeEntry?.id ?? null)
    const entry = activeEntry
    const keys = entry
      ? collectFillFields(entry.content, entry.kind ?? 'command').map((f) => f.key)
      : []
    setVarValues(lastVarValues(entry?.id ?? '', keys))
  }

  /** 空态里的「粘贴内容」：读剪贴板放进正文；读不到就把焦点交回正文，让用户用系统粘贴 */
  const pasteFromClipboard = useCallback(async () => {
    const view = editorRef.current?.view
    if (!view) return
    try {
      const text = await navigator.clipboard.readText()
      if (!text) {
        focusEditor()
        showNotice({ text: '剪贴板是空的', kind: 'info' })
        return
      }
      const range = view.state.selection.main
      view.dispatch({
        changes: { from: range.from, to: range.to, insert: text },
        selection: { anchor: range.from + text.length },
        scrollIntoView: true,
        userEvent: 'input.paste',
      })
      focusEditor()
    } catch {
      view.focus()
      showNotice({
        text: isDesktopRef.current
          ? '无法读取剪贴板，请按 Ctrl/Cmd+V 粘贴'
          : '无法读取剪贴板，请长按正文，在系统菜单里选择「粘贴」',
        kind: 'err',
      })
    }
  }, [focusEditor, showNotice])

  const jump = useCallback((dir: 1 | -1) => {
    const api = editorRef.current
    if (api) jumpToPlaceholder(api.view, dir)
  }, [])

  const togglePanel = useCallback((which: EditorPanel) => {
    setPanel((prev) => {
      const next = prev === which ? null : which
      if (next !== 'vars') editorRef.current?.setFocusedField(null)
      return next
    })
  }, [])
  const closePanel = useCallback(() => {
    setPanel(null)
    editorRef.current?.setFocusedField(null)
  }, [])

  // 收藏夹计数按全集算（不随当前筛选变化）：面板上的数字必须是「里面有多少条」
  const collectionCounts = useMemo(() => countByCollection(library), [library])

  /**
   * 回收站列表：未登录时全部来自本地墓碑；登录时以服务端墓碑为准，
   * 再并上本地还没送达服务端的那些（离线删的条目服务端根本不知道）。
   */
  const trashEntries = useMemo(
    () =>
      mergeTrashEntries(
        trashedLocal,
        cloudUser !== null ? (serverTrash?.items ?? null) : null,
        localOnlyAliveIds,
      ),
    [trashedLocal, serverTrash, cloudUser, localOnlyAliveIds],
  )
  // 保留天数取服务端配置（自托管可改 TOMBSTONE_RETENTION_DAYS），未登录用同一个默认值
  const trashRetentionDays = serverTrash?.retentionDays ?? TRASH_RETENTION_DAYS

  // 导航上的账号入口：全库同步情况收进它的菜单，不和「当前这一条」的保存状态混在一起
  const accountNav = useMemo<AccountNavState | null>(
    () =>
      cloudBuild
        ? {
            loggedIn,
            email: cloudUser?.email ?? null,
            syncing: syncStatus.state === 'syncing',
            syncSummary: loggedIn
              ? syncStatus.state === 'paused'
                ? '同步暂停，等待重试'
                : syncStatus.state === 'syncing'
                  ? '正在同步…'
                  : syncStatus.lastSyncAt
                    ? `上次同步 ${formatRelativeTime(syncStatus.lastSyncAt)}`
                    : '还没同步过'
              : '未登录，内容只留在这台设备',
            onOpenAccount: () => setAccountOpen(true),
            onRetrySync: handleRetrySync,
          }
        : null,
    [cloudBuild, loggedIn, cloudUser, syncStatus, handleRetrySync],
  )

  // —— 上下文栏里的身份与状态（编辑身份只在这里出现一次）——
  const editingExisting = activeEntry !== null
  const contextTitle = editingExisting
    ? activeEntry.title
    : editorKind === 'prompt'
      ? '新建 Prompt'
      : '新建命令'
  const contextState: { text: string; tone: string; title?: string } | null = (() => {
    if (saveState === 'too-long') {
      return {
        text: '超过保存上限',
        tone: 'danger',
        title: `内容超过单条上限 ${SNIPPET_MAX_CHARS.toLocaleString('en-US')} 字符，无法保存到片段库`,
      }
    }
    if (saveState === 'empty') {
      return editingExisting
        ? { text: '内容已清空', tone: 'draft', title: '编辑器是空的；已保存的片段不受影响' }
        : null
    }
    if (saveState === 'unsaved') {
      return editingExisting
        ? { text: '有未保存的修改', tone: 'dirty' }
        : { text: '未保存', tone: 'dirty' }
    }
    return loggedIn && entrySync
      ? {
          text: `已保存 · ${entrySync}`,
          tone: entrySync === '同步失败' ? 'danger' : entrySync === '已同步' ? 'clean' : 'pending',
        }
      : { text: '已保存', tone: 'clean' }
  })()

  // 已保存时可见文字仍是「保存」并禁用：状态由上下文栏说，按钮不再用文案表达状态
  const saveLabel = saveState === 'saved' ? '保存' : editingExisting ? '保存修改' : '保存到片段库'
  const saveActionName = editingExisting ? `保存修改到「${activeEntry.title}」` : '保存到片段库'
  // 无障碍名称与可见文案同源；已保存态说明「已入库」，超限态说明「存不了」
  const saveAccessibleName =
    saveState === 'saved'
      ? '当前内容已保存到片段库'
      : saveState === 'too-long'
        ? `${saveActionName}（内容超过单条上限，无法保存）`
        : saveActionName
  const saveTip =
    saveState === 'saved'
      ? '当前内容已保存到片段库（无修改时不可点）'
      : saveState === 'too-long'
        ? '内容超过单条上限，无法保存到片段库；可以先复制或下载'
        : `${saveActionName}（Ctrl/Cmd+S）`
  const copyLabel =
    copyFeedback === 'ok' ? '已复制' : copyFeedback === 'err' ? '复制失败，重试' : '复制全部'
  /** 正文为空：主按钮退成中性的描边禁用态，不再是半透明的青色块 */
  const copyTone =
    content.length === 0
      ? 'outline'
      : copyFeedback === 'ok'
        ? 'success'
        : copyFeedback === 'err'
          ? 'failed'
          : 'primary'

  const privacyLabel = loggedIn ? null : PRIVACY_LOCAL
  // 新片段才会遇到清退；编辑已有条目只是写回这一条，不占新名额
  const evictionPreview: EvictionPreview = editingExisting
    ? { kind: 'room' }
    : store.evictionPreview()
  /** 匿名本地路径：清退进回收站（30 天内可恢复）；登录版缓存仍是旧行为（直接丢弃） */
  const evictToTrash = store.evictsToTrash
  const evictionNote =
    evictionPreview.kind === 'room'
      ? null
      : evictionPreview.kind === 'blocked'
        ? `片段库已满（上限 ${store.maxEntries} 条），而且每一条都已置顶，没有可以腾出位置的条目：请先取消置顶，或删除一条。`
        : evictToTrash
          ? `片段库已满（上限 ${store.maxEntries} 条）：保存后会把最久未更新的「${evictionPreview.entry.title}」移入回收站，${TRASH_RETENTION_DAYS} 天内可恢复。`
          : `片段库已满（上限 ${store.maxEntries} 条）：保存后会移除最早的「${evictionPreview.entry.title}」，无法恢复。`
  /** 有可填字段（命令占位符或 Prompt 变量）：「填充变量」入口与主按钮才出现 */
  const hasFillFields = fillFields.length > 0
  /** Prompt 的主任务是「填充并复制」；命令的主按钮仍是「复制全部」 */
  const promptFillPrimary = isPrompt && hasFillFields
  // 导航上常驻的隐私说明：匿名版 / 未登录都说清楚「内容只在这台设备」
  const navPrivacyLabel = cloudBuild && !loggedIn ? '未登录 · 仅本机' : PRIVACY_LOCAL

  const editorPanel = (framed: boolean) =>
    activePanel === 'props' ? (
      <PropertiesPanel
        key={editingExisting ? activeEntry.id : 'draft'}
        framed={framed}
        kind={editorKind}
        onKindChange={(kind) =>
          editingExisting ? handleKindChange(activeEntry.id, kind) : switchDraftKind(kind)
        }
        title={editingExisting ? activeEntry.title : newTitle}
        onTitleLive={editingExisting ? undefined : handleNewTitleChange}
        onTitleCommit={
          editingExisting ? (title) => handleTitleChange(activeEntry.id, title) : undefined
        }
        note={editingExisting ? (activeEntry.note ?? '') : newNote}
        onNoteLive={editingExisting ? undefined : handleNewNoteChange}
        onNoteCommit={
          editingExisting ? (note) => handleNoteChange(activeEntry.id, note) : undefined
        }
        tags={editingExisting ? (activeEntry.tags ?? []).join(', ') : newTags}
        onTagsLive={editingExisting ? undefined : handleNewTagsChange}
        onTagsCommit={
          editingExisting
            ? (tags) => handleTagsChange(activeEntry.id, tags.split(/[,，]/))
            : undefined
        }
        collections={loggedIn ? collections : []}
        collectionId={
          editingExisting
            ? (activeEntry.collectionId ?? null)
            : newCollectionId === 'auto'
              ? defaultCollectionId(collections)
              : newCollectionId
        }
        onCollectionChange={
          editingExisting
            ? (collectionId) => handleCollectionChange(activeEntry.id, collectionId)
            : handleNewCollectionChange
        }
        createdAt={activeEntry?.createdAt}
        updatedAt={activeEntry?.updatedAt}
        langId={langId}
        languageIds={isPrompt ? PROMPT_LANGUAGE_IDS : undefined}
        manualLanguage={manualOverride}
        onLanguageChange={handleLanguageChange}
        onLanguageAuto={isPrompt ? undefined : () => setManualOverride(false)}
        contentChars={content.length}
        overLimit={overLimit}
        evictionNote={evictionNote}
        onClose={closePanel}
      />
    ) : (
      <VariablesPanel
        framed={framed}
        fields={fillFields}
        values={varValues}
        onChange={handleVarChange}
        previewText={fillTemplate(content, fillFields, varValues, unfilledStrategy)}
        fillState={fillCopy}
        onFillAndCopy={() => void handleFillAndCopy()}
        onCopyTemplate={() => void handleCopy()}
        unfilledStrategy={unfilledStrategy}
        onUnfilledStrategyChange={setUnfilledStrategy}
        onFieldFocus={handleVarFieldFocus}
        focusRequest={varFocus}
        remember={rememberVars}
        onRememberChange={handleRememberChange}
        hasMemory={hasVarMemory}
        onClearMemory={() => {
          clearVarValues()
          setHasVarMemory(false)
        }}
        onClose={closePanel}
        firstFieldRef={firstVarFieldRef}
      />
    )

  const languageSelect = (
    <select
      className="select bare"
      aria-label="语言"
      value={langId}
      onChange={(e) => handleLanguageChange(e.target.value as LangId)}
    >
      {LANGUAGES.map((l) => (
        <option key={l.id} value={l.id}>
          {l.label}
        </option>
      ))}
    </select>
  )

  const placeholderNav = (compact: boolean) =>
    placeholderCount > 0 ? (
      <span className={`ph-nav${compact ? ' compact' : ''}`} role="group" aria-label="占位符导航">
        <button
          type="button"
          className="btn ghost icon"
          aria-label="上一个占位符"
          title="上一个占位符（Vim：[v）"
          onClick={() => jump(-1)}
        >
          <IconChevronLeft size={14} />
        </button>
        <span className="ph-count" title="待替换占位符数量">
          {placeholderCount}
          {/* 窄屏的上下文行只留数字：补上单位「处」，不再是一个孤零零的「3」 */}
          <span className={compact ? 'ph-count-unit' : 'ph-count-word'}>
            {compact ? ' 处' : ' 个待替换'}
          </span>
        </span>
        <button
          type="button"
          className="btn ghost icon"
          aria-label="下一个占位符"
          title="下一个占位符（Vim：]v）"
          onClick={() => jump(1)}
        >
          <IconChevronRight size={14} />
        </button>
      </span>
    ) : null

  /** 窄屏上下文行「⋯」里的入口：属性、变量、折行、清空（保存与复制在底部动作条） */
  const mobileMenu: MenuEntry[] = [
    { type: 'item', label: '属性', onSelect: () => setPanel('props') },
    ...(hasFillFields
      ? [{ type: 'item' as const, label: '填充变量', onSelect: () => setPanel('vars') }]
      : []),
    ...(isPrompt
      ? [{ type: 'item' as const, label: '复制原模板', onSelect: () => void handleCopy() }]
      : [
          {
            type: 'checkbox' as const,
            label: '自动折行',
            checked: lineWrap,
            // 勾选 / 取消都记成显式选择：之后不再随屏幕宽度改变
            onSelect: () => setLineWrapPref(!lineWrap),
          },
        ]),
    { type: 'separator' },
    {
      type: 'item',
      label: '清空编辑器',
      onSelect: requestClear,
      danger: content.trim() !== '',
    },
  ]

  return (
    <div className="app" data-view={route.view}>
      <AppNav
        view={route.view === 'editor' ? 'editor' : 'library'}
        savedCount={library.length}
        isDesktop={isDesktop}
        onOpenEditor={() => navigate('/')}
        onOpenLibrary={() => navigate(SAVED_PATH)}
        onNewCommand={() => startNew('command')}
        onNewPrompt={() => startNew('prompt')}
        onClearEditor={requestClear}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenHelp={() => setHelpOpen(true)}
        theme={theme}
        onThemeChange={handleThemeChange}
        account={accountNav}
        privacyLabel={navPrivacyLabel}
      />

      <div className="app-main">
        {/*
          编辑器常驻挂载（切到片段库/回收站时仅隐藏），保住 CodeMirror 的
          光标、撤销历史与滚动位置。
        */}
        <div className="editor-view" hidden={route.view !== 'editor'}>
          {/* 上下文栏：左边是当前片段与状态，右边「保存」「复制」位置固定 */}
          <div className="context-bar">
            <div className="context-identity">
              {/* 类型始终显示：新建时也知道自己在写命令还是 Prompt */}
              <span className={`tag ctx-kind ${isPrompt ? 'kind-prompt' : 'kind-command'}`}>
                {KIND_LABEL[editorKind]}
              </span>
              <span className="ctx-title truncate" title={contextTitle}>
                {contextTitle}
              </span>
              {contextState && (
                <span className={`ctx-state ${contextState.tone}`} title={contextState.title}>
                  {contextState.text}
                </span>
              )}
              {oneOffFill && (
                <span className="ctx-hint truncate" title="看起来是一次性填写：复制后可以放弃修改">
                  看起来是一次性填写：复制后可以放弃修改
                </span>
              )}
            </div>
            {isDesktop ? (
              <>
                <span className="ctx-divider" aria-hidden="true" />
                {oneOffFill && (
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={discardOneOff}
                    title="把正文换回已保存的版本"
                  >
                    放弃修改
                  </button>
                )}
                <span className="save-anchor" ref={saveAnchorRef}>
                  <button
                    type="button"
                    className={`btn save-btn ${oneOffFill ? 'ghost' : 'outline'}`}
                    disabled={!canSave}
                    onClick={handleSave}
                    aria-label={saveAccessibleName}
                    title={saveTip}
                  >
                    <IconSave size={15} />
                    <span aria-hidden="true">{saveLabel}</span>
                  </button>
                  {saveRequest !== null && (
                    <SaveNamePopover
                      suggestedTitle={saveRequest.suggested}
                      initialTitle={saveRequest.initial}
                      loggedIn={loggedIn}
                      localOnly={saveLocalOnly}
                      onLocalOnlyChange={setSaveLocalOnly}
                      evictionNote={evictionNote}
                      blocked={evictionPreview.kind === 'blocked'}
                      willEvict={evictionPreview.kind === 'evict'}
                      evictsToTrash={evictToTrash}
                      onSave={confirmSaveRequest}
                      onCancel={closeSaveRequest}
                      placement="below"
                      anchorRef={saveAnchorRef}
                    />
                  )}
                </span>
                {promptFillPrimary ? (
                  <>
                    {/* Prompt 的主任务是「填充并复制」；复制原模板降为次要按钮 */}
                    <button
                      type="button"
                      className="btn ghost"
                      aria-label="复制原模板"
                      title="复制带占位符的模板原文（不替换变量）"
                      disabled={content.length === 0}
                      onClick={() => void handleCopy()}
                    >
                      <IconCopy size={15} />
                      <span aria-hidden="true">复制原模板</span>
                    </button>
                    <button
                      type="button"
                      className={`btn ${fillCopy.state === 'ok' ? 'success' : 'primary'}`}
                      aria-label={`填充并复制（已填写 ${filledVars}/${fillFields.length}）`}
                      title={
                        unfilledFields.length === 0
                          ? '替换变量后复制，原文不变'
                          : '还有未填的变量：打开面板，可以只填一部分就复制'
                      }
                      onClick={handleFillPrimary}
                    >
                      <span aria-hidden="true">
                        填充并复制 · {filledVars}/{fillFields.length}
                      </span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className={`btn copy-btn ${copyTone}`}
                    disabled={content.length === 0}
                    onClick={() => void handleCopy()}
                    aria-label="复制"
                    title="复制全部内容（Ctrl/Cmd+Enter）"
                  >
                    {copyFeedback === 'ok' ? <IconCheck size={15} /> : <IconCopy size={15} />}
                    <span aria-hidden="true">{copyLabel}</span>
                  </button>
                )}
              </>
            ) : (
              <>
                {/* Prompt 显示变量完成度（点开填充面板）；命令显示占位符前后跳转 */}
                {promptFillPrimary ? (
                  <button
                    type="button"
                    className="ph-nav vars-chip"
                    aria-label={`填充变量，已填写 ${filledVars}/${fillFields.length}`}
                    onClick={() => setPanel('vars')}
                  >
                    <span aria-hidden="true">
                      {/* 很窄的屏幕上只留「已填/总数」（见 app.css） */}
                      <span className="vars-chip-word">变量 </span>
                      {filledVars}/{fillFields.length}
                    </span>
                  </button>
                ) : (
                  placeholderNav(true)
                )}
                <Menu label="更多操作" entries={mobileMenu} />
              </>
            )}
          </div>

          <div className="editor-main">
            <div className="editor-stage">
              {/* 编辑条：语言、占位符导航（为零时收起）、按需面板的入口——紧贴正文 */}
              {isDesktop && (
                <div className="editor-strip">
                  {/* 正文为空时语言、自动识别与折行都没有意义：第一次输入后再出现。
                      「属性」入口始终保留：标题、备注和 Prompt 语言在空文档时也能先设好。 */}
                  {content !== '' && !isPrompt && (
                    <>
                      {/* Prompt 只有「纯文本 / Markdown」两种语言，编辑条上不再放语言下拉与自动/手动徽标：
                          语言在「属性」面板里改（见 editorPanel 的 languageIds） */}
                      <span className="strip-lang">
                        {languageSelect}
                        <span className={`lang-mode ${manualOverride ? 'manual' : 'auto'}`}>
                          {manualOverride ? '手动' : '自动识别'}
                        </span>
                        {manualOverride && (
                          <button
                            type="button"
                            className="btn ghost sm lang-auto"
                            onClick={() => setManualOverride(false)}
                          >
                            恢复自动识别
                          </button>
                        )}
                      </span>
                      {placeholderNav(false)}
                      {placeholderCount > 0 && <span className="strip-sep" aria-hidden="true" />}
                      <button
                        type="button"
                        className={`btn ghost strip-toggle ${lineWrap ? 'on' : ''}`}
                        aria-label="折行"
                        aria-pressed={lineWrap}
                        title="长行在显示上折行，不改内容"
                        onClick={() => setLineWrapPref(!lineWrap)}
                      >
                        <IconWrap size={15} />
                        <span aria-hidden="true">折行</span>
                      </button>
                    </>
                  )}
                  <span className="spacer" />
                  {hasFillFields && (
                    <button
                      type="button"
                      className={`btn ghost strip-toggle ${activePanel === 'vars' ? 'on' : ''}`}
                      aria-label="填充变量"
                      aria-pressed={activePanel === 'vars'}
                      title="打开填充变量面板（填充并复制不修改原文）"
                      onClick={() => togglePanel('vars')}
                    >
                      <IconPanel size={15} />
                      <span aria-hidden="true">填充变量</span>
                      <span className="strip-count" aria-hidden="true">
                        {filledVars}/{fillFields.length}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    className={`btn ghost strip-toggle ${activePanel === 'props' ? 'on' : ''}`}
                    aria-label="属性"
                    aria-pressed={activePanel === 'props'}
                    title="标题、备注、标签与收藏夹"
                    onClick={() => togglePanel('props')}
                  >
                    <IconPanel size={15} />
                    <span aria-hidden="true">属性</span>
                  </button>
                </div>
              )}

              <div className="editor-frame" data-kind={editorKind}>
                {/* 首次提示只出现在空白编辑器里；第一次粘贴或输入后让位给正文 */}
                {content === '' && (
                  <EmptyState
                    isPrompt={isPrompt}
                    vimKeybindings={editorMode === 'vim'}
                    vimNormal={editorMode === 'vim' && (vimMode ?? 'NORMAL') === 'NORMAL'}
                    onSwitchToStandard={switchToStandardMode}
                    hintDismissed={hintDismissed}
                    onDismissHint={() => setHintDismissed(true)}
                    onPaste={() => void pasteFromClipboard()}
                    onSwitchKind={() => switchDraftKind(isPrompt ? 'command' : 'prompt')}
                    clearedEntryTitle={activeEntry?.title ?? null}
                    onRestoreSaved={restoreSavedContent}
                    onDetachEntry={detachEntry}
                    privacyLabel={
                      loggedIn
                        ? '已登录：保存时可以选择只留本机，或同步到你的服务器'
                        : '内容只在这台设备上处理，不上传'
                    }
                  />
                )}
                <CodeMirrorEditor
                  editorMode={editorMode}
                  onReady={handleReady}
                  callbacks={{
                    onDocChanged: handleDocChanged,
                    onCursor: (line, col) => setCursor({ line, col }),
                    onPlaceholderCount: setPlaceholderCount,
                    onVimMode: (mode) => setVimMode((prev) => (prev === mode ? prev : mode)),
                  }}
                />
                {saveFailure && (
                  <SaveAlert
                    failure={saveFailure}
                    onRetry={() => requestSave(null)}
                    onCopy={() => void handleCopy()}
                    onDownload={() =>
                      downloadText(content, `vimpaste-${new Date().toISOString().slice(0, 10)}.txt`)
                    }
                    onDismiss={() => setSaveFailure(null)}
                  />
                )}
              </div>
            </div>

            {/* 右侧停靠面板（桌面）：独立滚动，只在用户打开后出现 */}
            {isDesktop && activePanel && <aside className="side-panel">{editorPanel(true)}</aside>}
          </div>

          <StatusBar
            editorMode={editorMode}
            vimMode={vimMode}
            line={cursor.line}
            col={cursor.col}
            chars={content.length}
            isPrompt={isPrompt}
            words={countWords(content)}
            tokensEstimate={estimateTokens(content.length)}
            onEditorModeChange={handleEditorModeChange}
            privacyLabel={privacyLabel}
          />

          {/* 窄屏：固定底部的一行动作条，贴合安全区。位置不随内容变化 */}
          {!isDesktop && (
            <div className="action-bar">
              {oneOffFill && (
                <button type="button" className="btn ghost" onClick={discardOneOff}>
                  放弃修改
                </button>
              )}
              <span className="save-anchor" ref={saveAnchorRef}>
                <button
                  type="button"
                  className={`btn save-btn ${oneOffFill ? 'ghost' : 'outline'}`}
                  disabled={!canSave}
                  onClick={handleSave}
                  aria-label={saveAccessibleName}
                  title={saveTip}
                >
                  <span aria-hidden="true">
                    {saveState === 'saved' ? '保存' : editingExisting ? '保存修改' : '保存'}
                  </span>
                </button>
                {saveRequest !== null && (
                  <SaveNamePopover
                    suggestedTitle={saveRequest.suggested}
                    initialTitle={saveRequest.initial}
                    loggedIn={loggedIn}
                    localOnly={saveLocalOnly}
                    onLocalOnlyChange={setSaveLocalOnly}
                    evictionNote={evictionNote}
                    blocked={evictionPreview.kind === 'blocked'}
                    willEvict={evictionPreview.kind === 'evict'}
                    evictsToTrash={evictToTrash}
                    onSave={confirmSaveRequest}
                    onCancel={closeSaveRequest}
                    placement="above"
                    anchorRef={saveAnchorRef}
                  />
                )}
              </span>
              {promptFillPrimary ? (
                <button
                  type="button"
                  className="btn primary"
                  aria-label={`填充并复制（已填写 ${filledVars}/${fillFields.length}）`}
                  onClick={handleFillPrimary}
                >
                  <span aria-hidden="true">填充并复制</span>
                </button>
              ) : (
                <button
                  type="button"
                  className={`btn copy-btn ${copyTone}`}
                  disabled={content.length === 0}
                  onClick={() => void handleCopy()}
                  aria-label="复制"
                  title="复制全部内容"
                >
                  {copyFeedback === 'ok' ? <IconCheck size={15} /> : <IconCopy size={15} />}
                  <span aria-hidden="true">{copyLabel}</span>
                </button>
              )}
            </div>
          )}

          {/* 窄屏：属性 / 变量是贴底的独立滚动面板，焦点策略与弹窗一致，兼顾软键盘与安全区 */}
          {!isDesktop && activePanel && (
            <Dialog
              open
              variant="sheet"
              onClose={closePanel}
              title={activePanel === 'props' ? '属性' : '填充变量'}
              initialFocusRef={activePanel === 'vars' ? firstVarFieldRef : undefined}
            >
              {editorPanel(false)}
            </Dialog>
          )}
        </div>

        {/* 片段库同样常驻挂载：从编辑器回来时搜索、筛选与选中都还在 */}
        <div className="library-view" hidden={route.view === 'editor' || route.view === 'trash'}>
          <SavedPage
            key={cloudSession?.user.id ?? 'anonymous'}
            entries={library}
            activeId={activeEntryId}
            detailId={route.view === 'detail' ? route.id : null}
            isDesktop={isDesktop}
            retentionDays={trashRetentionDays}
            onOpenDetail={(id) => navigate(`${SAVED_PATH}/${encodeURIComponent(id)}`)}
            onShowList={() => navigate(SAVED_PATH)}
            onCopy={(snippet) => void handleCopyEntry(snippet)}
            onFillAndCopy={(snippet) => setFillEntry(snippet)}
            onTogglePin={handleTogglePin}
            renderDetail={(entry, embedded) => (
              <SnippetDetailPage
                entry={entry}
                embedded={embedded}
                collections={collections}
                syncLabel={loggedIn ? entrySyncLabel(entry, syncPaused) : null}
                retentionDays={trashRetentionDays}
                lineWrap={lineWrap}
                rememberVars={rememberVars}
                onRememberChange={handleRememberChange}
                onVarMemoryChange={() => setHasVarMemory(hasRememberedVarValues())}
                unfilledStrategy={unfilledStrategy}
                onUnfilledStrategyChange={setUnfilledStrategy}
                onBack={() => navigate(SAVED_PATH)}
                onOpenInEditor={handleOpenEntry}
                onCopy={(snippet) => void handleCopyEntry(snippet)}
                onUsed={recordUse}
                onTogglePin={handleTogglePin}
                onToggleLocalOnly={loggedIn ? handleToggleLocalOnly : undefined}
                onDelete={handleDeleteFromDetail}
                onMoveEntry={loggedIn ? handleCollectionChange : undefined}
                onCreateCollection={loggedIn ? handleCreateCollection : undefined}
                onKindChange={handleKindChange}
                autoTitle={isAutoTitle(entry)}
                onTitleChange={handleTitleChange}
              />
            )}
            onOpenInEditor={handleOpenEntry}
            onDeleteEntry={handleDeleteEntry}
            onClearAll={handleClearHistory}
            kindFilter={kindFilter}
            onKindFilterChange={setKindFilter}
            sort={librarySort}
            onSortChange={setLibrarySort}
            cloudMode={loggedIn}
            collections={collections}
            activeCollectionId={activeCollectionId}
            onSelectCollection={setActiveCollectionId}
            collectionCounts={collectionCounts}
            onCreateCollection={handleCreateCollection}
            onUpdateCollection={handleUpdateCollection}
            onDeleteCollection={handleDeleteCollection}
            onMoveCollection={handleMoveCollection}
            onMoveEntry={handleCollectionChange}
            onOpenTrash={() => navigate(TRASH_PATH)}
            onOpenEditor={() => navigate('/')}
            trashCount={trashEntries.length}
            onExport={handleExport}
            onImport={() => importInputRef.current?.click()}
            onOpenFill={(entry) => setFillEntry(entry)}
          />
        </div>

        {route.view === 'trash' && (
          <TrashPage
            entries={trashEntries}
            retentionDays={trashRetentionDays}
            loadError={cloudUser !== null ? trashError : null}
            cloudMode={cloudUser !== null}
            isDesktop={isDesktop}
            lineWrap={lineWrap}
            onRefresh={cloudUser !== null ? refreshTrash : undefined}
            onBack={() => navigate(SAVED_PATH)}
            onRestore={handleRestoreFromTrash}
            onPurge={handlePurgeFromTrash}
            onEmptyTrash={handleEmptyTrash}
          />
        )}
      </div>

      {notice && <Notice notice={notice} onDismiss={dismissNotice} />}

      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        editorMode={editorMode}
        onEditorModeChange={handleEditorModeChange}
        fontSize={fontSize}
        onFontSizeChange={handleFontSizeChange}
        theme={theme}
        onThemeChange={handleThemeChange}
        onOpenHelp={() => {
          setSettingsOpen(false)
          setHelpOpen(true)
        }}
      />

      <HelpDialog
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
        editorMode={editorMode}
        cloudMode={import.meta.env.VITE_CLOUD_ENABLED === 'true'}
        loggedIn={loggedIn}
        retentionDays={trashRetentionDays}
        touch={!isDesktop}
      />

      {/* 「从 JSON 导入」：文件只在本机读取与解析，原始文件不上传 */}
      <input
        ref={importInputRef}
        type="file"
        accept="application/json,.json"
        className="visually-hidden"
        aria-label="选择要导入的 JSON 文件"
        onChange={(e) => {
          const file = e.currentTarget.files?.[0]
          // 同一个文件再选一次也要能触发 change
          e.currentTarget.value = ''
          if (file) void handleImportFile(file)
        }}
      />
      {importState !== null && (
        <ImportDialog
          state={importState}
          maxEntries={store.maxEntries}
          retentionDays={trashRetentionDays}
          evictsToTrash={store.evictsToTrash}
          onConfirm={confirmImport}
          onClose={() => setImportState(null)}
        />
      )}

      {/* 快速取用：任何位置（含编辑器内）按快捷键都能搜一条片段复制走 */}
      <QuickAccess
        open={quickOpen}
        onClose={() => setQuickOpen(false)}
        entries={library}
        onNewCommand={() => startNew('command')}
        onNewPrompt={() => startNew('prompt')}
        onCopy={(entry) => void handleCopyEntry(entry)}
        onFillAndCopy={(entry) => setFillEntry(entry)}
        onOpenInEditor={handleOpenEntry}
      />

      {/* 填充并复制：只影响复制出去的内容，已保存的片段原文不动 */}
      {fillEntry !== null && (
        <SnippetFillDialog
          key={fillEntry.id}
          entry={fillEntry}
          variant={isDesktop ? 'center' : 'sheet'}
          remember={rememberVars}
          onRememberChange={handleRememberChange}
          hasMemory={hasVarMemory}
          onClearMemory={() => {
            clearVarValues()
            setHasVarMemory(false)
          }}
          unfilledStrategy={unfilledStrategy}
          onUnfilledStrategyChange={setUnfilledStrategy}
          onClose={() => setFillEntry(null)}
          onCopied={(text) => {
            if (fillEntry) recordUse(fillEntry.id)
            showNotice({ text: '已复制填充后的内容', kind: 'ok', note: `${text.length} 字符` })
          }}
          onCopyTemplate={() => void handleCopyEntry(fillEntry)}
          onRemembered={() => setHasVarMemory(true)}
        />
      )}

      {/* 清空编辑器：显式开始新片段的边界。未保存的内容会丢，所以走统一确认框 */}
      {clearConfirm && (
        <ConfirmDialog
          title="清空编辑器？"
          message={
            editingExisting
              ? '编辑器里未保存的修改会丢失。已经保存的片段不受影响。'
              : '编辑器里的内容还没有保存，清空后无法找回。'
          }
          confirmLabel="确认清空全部内容"
          confirmAriaLabel="确认清空全部内容"
          onConfirm={confirmClear}
          onClose={() => setClearConfirm(false)}
        />
      )}

      <Dialog
        open={pendingNav !== null}
        onClose={closePendingNav}
        title="有未保存的修改"
        initialFocusRef={stayRef}
      >
        <p className="confirm-text">编辑器里的内容还没有保存到片段库。</p>
        <div className="dialog-actions">
          <button type="button" className="btn primary" onClick={confirmSaveAndContinue}>
            保存并继续
          </button>
          <button type="button" className="btn destructive" onClick={confirmDiscard}>
            放弃修改
          </button>
          <button ref={stayRef} type="button" className="btn ghost" onClick={continueEditing}>
            继续编辑
          </button>
        </div>
      </Dialog>

      {/* 保存前的疑似凭据确认：原占位符被填了值，或正文里有疑似密钥 */}
      {riskRequest !== null && (
        <SaveRiskDialog
          filled={riskRequest.filled}
          secret={riskRequest.secret}
          canRestore={riskRequest.canRestore}
          loggedIn={loggedIn}
          onRestoreTemplate={confirmRiskAsTemplate}
          onSaveAnyway={confirmRiskSave}
          onCancel={closeRiskRequest}
        />
      )}

      {AccountDialog && accountOpen && (
        <Suspense fallback={null}>
          <AccountDialog
            open
            onClose={() => setAccountOpen(false)}
            session={cloudSession}
            syncStatus={syncStatus}
            onStatus={setSyncStatus}
            onSessionReady={handleSessionReady}
            onLogout={handleLogout}
            onRetrySync={handleRetrySync}
          />
        </Suspense>
      )}
    </div>
  )
}
