import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { CodeMirrorEditor } from './components/CodeMirrorEditor'
import { AppNav } from './components/AppNav'
import type { AccountNavState } from './components/AppNav'
import { ConfirmDialog } from './components/ConfirmDialog'
import { ReauthDialog } from './components/ReauthDialog'
import { LegacyMigrationDialog } from './cloud/ui/LegacyMigrationDialog'
import { readLegacySnippets, type LegacySnippet } from './cloud/legacyMigration'
import { ConflictDialog } from './components/ConflictDialog'
import { Dialog } from './components/Dialog'
import { EmptyState } from './components/EmptyState'
import { PropertiesPanel, VariablesPanel } from './components/EditorPanels'
import type { FillCopyState } from './components/EditorPanels'
import { Notice, SaveAlert } from './components/Notice'
import type { NoticeState, SaveFailure } from './components/Notice'
import { SaveNamePopover } from './components/SaveNamePopover'
import { ShareDialog } from './components/ShareDialog'
import { SaveRiskDialog } from './components/SaveRiskDialog'
import { HelpDialog } from './components/HelpDialog'
import { ImportDialog } from './components/ImportDialog'
import type { ImportDialogState } from './components/ImportDialog'
import { QuickAccess } from './components/QuickAccess'
import { Resizer } from './components/Resizer'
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
import {
  DEFAULT_PROMPT_LANG_ID,
  PROMPT_LANGUAGE_IDS,
  detectLanguage,
  languageForKind,
} from './detection/language'
import { LANGUAGES } from './detection/language'
import { collectFillFields, fillProgress, fillTemplate } from './detection/variables'
import type { UnfilledStrategy } from './detection/variables'
import { hasFilledPlaceholders, isOneOffFill, restorePlaceholders } from './detection/oneOffFill'
import { hasNewSuspectedSecret } from './detection/secrets'
import type { EditorApi } from './editor/createEditor'
import { isEditorMode, normalizeFontSize } from './editor/editorMode'
import type { EditorMode } from './editor/editorMode'
import { jumpToPlaceholder } from './editor/navigation'
import { AccountDialog } from './cloud/ui/AccountDialog'
import { startCloudSession } from './cloud/session'
import type { CloudSession } from './cloud/session'
import { CloudApiError } from './cloud/api'
import { apiToSnippet } from './cloud/library'
import type { SnippetDraft, SnippetPatch } from './cloud/library'
import { cloudApi } from './cloud/api'
import type { ApiCollection, ApiSnippet, CloudUser, CollectionPatch } from './cloud/api'
import { countByCollection, planCollectionMove } from './utils/collections'
import type { Snippet, SnippetKind } from './storage/snippets'
import {
  MAX_TAG_CHARS,
  MAX_TAGS_PER_SNIPPET,
  SNIPPET_MAX_CHARS,
  SNIPPET_NOTE_MAX_CHARS,
  SNIPPET_TITLE_MAX_CHARS,
  TRASH_RETENTION_DAYS,
  isAutoTitle,
} from './storage/snippets'
import { loadPrefs, savePrefs, effectiveLineWrap } from './storage/prefs'
import type { LibrarySort } from './storage/prefs'
import { createHistoryId } from './utils/id'
import { suggestTitle } from './utils/suggestTitle'
import { SAVED_PATH, TRASH_PATH, navigate, useHashRoute } from './router'
import { SavedPage } from './pages/SavedPage'
import type { SnippetKindFilter } from './pages/SavedPage'
import { SnippetDetailPage } from './pages/SnippetDetailPage'
import { TrashPage } from './pages/TrashPage'
import { trashEntryFromServer } from './utils/trash'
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
const KIND_LABEL: Record<SnippetKind, string> = { command: '命令', prompt: 'Prompt' }

type EditorPanel = 'props' | 'vars'

/** 编辑器当前这份内容的保存状态 */
type EditorSaveState = 'empty' | 'unsaved' | 'saved' | 'too-long' | 'saving'

/** 新片段入库前的一次确认：命名框里同时选去向、说明会清退哪一条 */
interface SaveRequest {
  /** 保存成功之后要继续的动作（「保存并继续」）；写失败时不会执行 */
  after: (() => void) | null
  /** 建议标题（没改就保存时用它，并记为自动生成） */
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

interface ConflictState {
  id: string
  server: Snippet
  draft: SnippetDraft
  patch: SnippetPatch
  after: (() => void) | null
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

export interface WorkspaceProps {
  initialSession: CloudSession
  onLoggedOut?: () => void
  initialCollections?: ApiCollection[]
}

export function Workspace({ initialSession, onLoggedOut, initialCollections }: WorkspaceProps) {
  const editorRef = useRef<EditorApi | null>(null)
  /** 应用外壳：右侧面板的宽度（--side-panel-w）写在它上面，底部的反馈条也按它居中 */
  const appRef = useRef<HTMLDivElement | null>(null)
  const sidePanelRef = useRef<HTMLElement | null>(null)
  const sidePanelId = useId()
  const [content, setContent] = useState('')
  const [langId, setLangId] = useState<LangId>('plaintext')
  const [manualOverride, setManualOverride] = useState(false)
  const [placeholderCount, setPlaceholderCount] = useState(0)
  const [cursor, setCursor] = useState({ line: 1, col: 1 })
  const [editorMode, setEditorMode] = useState<EditorMode>(() => loadPrefs().editorMode)
  const [fontSize, setFontSize] = useState<number>(() => loadPrefs().fontSize)
  const [hintDismissed, setHintDismissed] = useState(() => loadPrefs().hintDismissed)
  const [theme, setTheme] = useState<ThemePreference>(() => loadPrefs().theme)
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
  /** 两栏之间分隔条拖出来的宽度（px）；null = 从没拖过，用样式表里的默认宽度 */
  const [libraryListWidth, setLibraryListWidth] = useState<number | null>(
    () => loadPrefs().libraryListWidth,
  )
  const [sidePanelWidth, setSidePanelWidth] = useState<number | null>(
    () => loadPrefs().sidePanelWidth,
  )
  const [cloudSession, setCloudSession] = useState(initialSession)
  const cloudLibrary = cloudSession.library
  const cloudUser = cloudSession.user
  const [legacyItems, setLegacyItems] = useState<LegacySnippet[]>(() =>
    readLegacySnippets(cloudUser.id),
  )
  const [legacyUser, setLegacyUser] = useState(cloudUser.id)
  if (legacyUser !== cloudUser.id) {
    setLegacyUser(cloudUser.id)
    setLegacyItems(readLegacySnippets(cloudUser.id))
  }
  const [library, setLibrary] = useState<Snippet[]>(() => alive(cloudLibrary.current()))
  /** 片段库的后台加载状态：首屏不等全库，页面据此区分「加载中 / 空 / 失败」 */
  const [libraryLoad, setLibraryLoad] = useState(() => cloudLibrary.loadState())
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
  const [shareEntry, setShareEntry] = useState<Snippet | null>(null)
  const [saveRequest, setSaveRequest] = useState<SaveRequest | null>(null)
  const [saving, setSaving] = useState(false)
  const [online, setOnline] = useState(() => navigator.onLine !== false)
  const [conflict, setConflict] = useState<ConflictState | null>(null)
  const [reauthOpen, setReauthOpen] = useState(false)
  /** 保存前的疑似凭据确认（命中才弹） */
  const [riskRequest, setRiskRequest] = useState<RiskRequest | null>(null)
  const [clearConfirm, setClearConfirm] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [collections, setCollections] = useState<ApiCollection[]>(initialCollections ?? [])
  const [activeCollectionId, setActiveCollectionId] = useState<number | null>(null)
  /** 登录模式下服务端回收站（权威列表 + 服务端保留天数） */
  const [serverTrash, setServerTrash] = useState<{
    items: ApiSnippet[]
    retentionDays: number
  } | null>(null)
  const [trashError, setTrashError] = useState<string | null>(null)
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
  const reauthResolver = useRef<{
    resolve: (user: CloudUser) => void
    reject: (error: Error) => void
  } | null>(null)
  const reauthPromise = useRef<Promise<CloudUser> | null>(null)

  // 保存/守卫需要读取最新值，用 ref 镜像状态（回调里避免闭包过期）
  const libraryRef = useRef(library)
  const contentRef = useRef(content)
  const langIdRef = useRef(langId)
  const manualOverrideRef = useRef(manualOverride)
  /** 每次手动选语言都递增：只有最后一次请求的失败才能回滚界面，旧请求晚到不能覆盖新选择 */
  const languageSaveSeq = useRef(0)
  /** 任何一次语言状态变化都递增：正文保存结束时不覆盖保存期间用户/自动检测改过的新语言 */
  const languageStateSeq = useRef(0)
  const activeEntryIdRef = useRef<string | null>(activeEntryId)
  const editorKindRef = useRef(editorKind)
  const newTitleRef = useRef('')
  const newNoteRef = useRef('')
  const newTagsRef = useRef('')
  const newCollectionRef = useRef<number | null | 'auto'>('auto')
  const draftIdRef = useRef<string | null>(null)
  const collectionsRef = useRef<ApiCollection[]>([])
  const unfilledStrategyRef = useRef(unfilledStrategy)
  const varValuesRef = useRef(varValues)
  /** 从片段库跳回编辑器时是否自动聚焦（仅导航触发，刷新不聚焦） */
  const pendingFocusRef = useRef(false)
  const pendingSaveRef = useRef<SaveRequest | null>(null)
  const isDesktop = useIsDesktop()
  const isDesktopRef = useRef(isDesktop)
  useViewportHeight()
  /** 实际生效的折行：没选过时窄屏折行（第一行的占位符才看得见），选过就听用户的 */
  const lineWrap = effectiveLineWrap(lineWrapPref, isDesktop)

  useEffect(() => {
    langIdRef.current = langId
  }, [langId])
  useEffect(() => {
    manualOverrideRef.current = manualOverride
  }, [manualOverride])
  useEffect(() => {
    activeEntryIdRef.current = activeEntryId
  }, [activeEntryId])
  useEffect(() => {
    editorKindRef.current = editorKind
  }, [editorKind])
  useEffect(() => {
    collectionsRef.current = collections
  }, [collections])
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
  }, [])

  /** 语言状态与 ref 同步落地：事件处理里读到的永远是最新选择，而不是上一次渲染的值 */
  const applyLanguage = useCallback((next: LangId, trackIntent = true) => {
    if (langIdRef.current !== next && trackIntent) languageStateSeq.current += 1
    langIdRef.current = next
    setLangId(next)
  }, [])

  const applyManualOverride = useCallback((next: boolean) => {
    manualOverrideRef.current = next
    setManualOverride(next)
  }, [])

  useEffect(() => {
    applySnippets(cloudLibrary.current())
    return cloudLibrary.subscribe(applySnippets)
  }, [cloudLibrary, applySnippets])

  /** 活动条目（编辑器里打开的那条） */
  const activeEntry = library.find((e) => e.id === activeEntryId) ?? null
  const isPrompt = editorKind === 'prompt'

  // —— 新片段的草稿元信息 ——（refs 供保存时读取，避免闭包过期）
  const resetNewMeta = useCallback(() => {
    draftIdRef.current = null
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

  // —— 手动保存模型 ——
  // 内容只有点「保存」（或 Ctrl/Cmd+S）才进片段库
  const overLimit = content.length > SNIPPET_MAX_CHARS
  const savedMatch = activeEntry !== null && activeEntry.content === content
  const saveState: EditorSaveState = saving
    ? 'saving'
    : overLimit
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
  const canSave = online && (saveState === 'unsaved' || saveState === 'too-long')
  /**
   * 「只是填了值」：编辑已保存片段时，改动只发生在原占位符的位置。
   * 这时正文多半是一次性可用的命令——提示可以复制后放弃修改，保存降为次要动作。
   */
  const oneOffFill =
    activeEntry !== null &&
    saveState === 'unsaved' &&
    isOneOffFill(activeEntry.content, content, editorKind)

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

  const requestReauth = useCallback((): Promise<CloudUser> => {
    if (!reauthPromise.current) {
      reauthPromise.current = new Promise<CloudUser>((resolve, reject) => {
        reauthResolver.current = { resolve, reject }
      })
      setReauthOpen(true)
    }
    return reauthPromise.current
  }, [])

  const finishReauth = useCallback((user?: CloudUser, error?: Error) => {
    const pending = reauthResolver.current
    reauthResolver.current = null
    reauthPromise.current = null
    setReauthOpen(false)
    if (user) pending?.resolve(user)
    else pending?.reject(error ?? new Error('重新登录已取消，操作未重试'))
  }, [])

  const switchAccount = useCallback(
    async (user: CloudUser) => {
      const previous = libraryRef.current.find((entry) => entry.id === activeEntryIdRef.current)
      if (previous) {
        handleNewTitleChange(previous.title)
        handleNewNoteChange(previous.note ?? '')
        handleNewTagsChange((previous.tags ?? []).join(', '))
      }
      activeEntryIdRef.current = null
      setActiveEntryId(null)
      // 会话与收藏夹并行：切换账号也要尽快回到可编辑状态
      const [nextSession, nextCollections] = await Promise.all([
        startCloudSession(user),
        cloudApi.collections(),
      ])
      setCloudSession(nextSession)
      setShareEntry(null)
      // 新会话的片段库是空的且正在后台加载：先同步状态，避免短暂显示「片段库是空的」
      setLibraryLoad(nextSession.library.loadState())
      setCollections(nextCollections)
      setActiveCollectionId(null)
      setServerTrash(null)
      setTrashError(null)
    },
    [handleNewNoteChange, handleNewTagsChange, handleNewTitleChange],
  )

  /** 401 时挂起调用方；同账号重试一次，换账号则保留正文为新草稿并放弃原操作。 */
  const runWithReauth = useCallback(
    async <T,>(operation: () => Promise<T>): Promise<T> => {
      try {
        return await operation()
      } catch (error) {
        if (!(error instanceof CloudApiError) || error.status !== 401) throw error
        const user = await requestReauth()
        if (user.id !== cloudUser.id) {
          await switchAccount(user)
          throw new CloudApiError(
            401,
            'ACCOUNT_SWITCHED',
            '已切换账号；刚才的操作未重试，编辑器内容已保留为新草稿',
          )
        }
        // 第二次请求不再次进入 401 包装；若仍失败会原样抛给调用方。
        return operation()
      }
    },
    [cloudUser.id, requestReauth, switchAccount],
  )

  const reloadLibrary = useCallback(async (): Promise<void> => {
    try {
      await runWithReauth(() => cloudLibrary.load())
    } catch {
      // 失败状态由 cloudLibrary 的 loadState 发布：片段库页显示重试入口，
      // 订阅 effect 负责在编辑器里也提示一次。
    }
  }, [cloudLibrary, runWithReauth])

  // 加载状态订阅：首屏不等全库，所以「加载中 / 失败」都要在这里发布给页面。
  useEffect(() => {
    return cloudLibrary.subscribeState((state) => {
      setLibraryLoad(state)
      if (state.status !== 'error') return
      showNotice({
        text: `片段库加载失败：${state.error ?? '请稍后重试'}`,
        kind: 'err',
        actions: [{ label: '重试', onClick: () => void reloadLibrary() }],
      })
    })
  }, [cloudLibrary, reloadLibrary, showNotice])

  useEffect(() => {
    let lastLoad = Date.now()
    const refresh = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastLoad < 60_000) return
      lastLoad = Date.now()
      void reloadLibrary()
    }
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [reloadLibrary])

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

  // 已恢复会话的收藏夹加载。引擎由会话创建与登出路径管理，避免 StrictMode 误停。
  useEffect(() => {
    if (!initialSession) return
    let disposed = false
    if (initialCollections === undefined) {
      void cloudApi
        .collections()
        .then((items) => {
          if (!disposed) setCollections(items)
        })
        .catch(() => {
          /* 收藏夹加载失败不阻塞编辑，账号对话框中仍可重试 */
        })
    }
    return () => {
      disposed = true
    }
  }, [initialSession, initialCollections])

  // 语言自动检测：防抖；用户手动选择后本次内容不再自动覆盖；prompt 类型关闭识别（§8）
  useEffect(() => {
    if (manualOverride || editorKind === 'prompt') return
    let cancelled = false
    const timer = window.setTimeout(() => {
      const requested = content
      void detectLanguage(requested).then((id) => {
        // 检测是异步的：期间用户可能已手动选语言、切换类型或继续输入。
        // 任何一项变化都让这次结果作废，不能覆盖用户的最新选择。
        if (cancelled || manualOverrideRef.current) return
        if (editorKindRef.current === 'prompt' || contentRef.current !== requested) return
        applyLanguage(id)
      })
    }, DETECT_DEBOUNCE_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [applyLanguage, content, manualOverride, editorKind])

  // 编辑器类型（command / prompt）切换到编辑器实例
  useEffect(() => {
    editorRef.current?.setKind(editorKind)
    // 换了字体（等宽 / 无衬线）要重新量字宽，否则光标与折行会错位
    editorRef.current?.view.requestMeasure()
  }, [editorKind])

  // 语法高亮跟随语言：识别或手动选择变化时把对应语言包装进编辑器。
  // 类型变化也要重算：命令的 shell 语言包与 Prompt 的 Markdown 轻高亮不是同一套规则。
  useEffect(() => {
    void editorRef.current?.setLanguage(langId)
  }, [editorKind, langId])

  // 长行折行跟随偏好（prompt 始终折行，编辑器内部按类型处理）
  useEffect(() => {
    editorRef.current?.setLineWrap(lineWrap)
  }, [lineWrap])

  // 应用编辑器键位模式到编辑器实例（编辑器内部对未变化的 mode 提前返回）
  useEffect(() => {
    editorRef.current?.setEditorMode(editorMode)
  }, [editorMode])

  // 持久化非敏感偏好；片段内容只通过 CloudLibrary 写入服务端。
  useEffect(() => {
    savePrefs({
      ...loadPrefs(),
      editorMode,
      fontSize,
      hintDismissed,
      theme,
      lineWrap: lineWrapPref,
      unfilledStrategy,
      librarySort,
      libraryListWidth,
      sidePanelWidth,
    })
  }, [
    editorMode,
    fontSize,
    hintDismissed,
    theme,
    lineWrapPref,
    unfilledStrategy,
    librarySort,
    libraryListWidth,
    sidePanelWidth,
  ])

  // 离线只允许编辑与复制；恢复在线后保存立即可用。
  useEffect(() => {
    const update = () => setOnline(navigator.onLine !== false)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])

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
    if (!dirty && !saving) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      // 旧浏览器靠 returnValue 字符串判断是否弹窗，新规范只看 preventDefault
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [dirty, saving])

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

  /**
   * 已保存片段的语言立即独立提交：只带 langId，不连带未提交的正文。
   * 每次调用都排一次写：A→B→A 时最后那次 A 必须排在 B 之后，否则 B 的成功响应会把界面翻回 B。
   * CloudLibrary 对同一 id 的写按顺序执行；只有最后一次请求的结果能改界面。
   */
  const persistLanguage = useCallback(
    (
      entryId: string,
      next: LangId,
      kind: SnippetKind,
      rollback: { language: LangId; manual: boolean },
    ) => {
      const seq = ++languageSaveSeq.current
      // 自动识别模式下，请求期间识别可能又给出了新语言（例如恢复自动识别后继续改正文）：
      // 界面以最新识别为准，这次响应不能把它改回旧内容的识别结果。
      // 手动模式下的新选择已由 seq 作废；重新载入同一条时手动标记为真，仍以服务端结果为准。
      const languageState = languageStateSeq.current
      const supersededByDetection = () =>
        !manualOverrideRef.current && languageStateSeq.current !== languageState
      void (async () => {
        try {
          const saved = await runWithReauth(() => cloudLibrary.update(entryId, { langId: next }))
          if (seq !== languageSaveSeq.current || activeEntryIdRef.current !== entryId) return
          if (supersededByDetection()) return
          // 服务端是权威值；若用户在这次请求期间又选了别的语言，上面的 seq 已让本次作废。
          // 即使期间重新载入了同一条，也以这条成功写入的语言为准。
          applyLanguage(languageForKind(saved.kind ?? kind, saved.langId))
        } catch (error) {
          if (seq !== languageSaveSeq.current || activeEntryIdRef.current !== entryId) return
          const reason = error instanceof Error ? error.message : '请求未完成，请重试'
          if (supersededByDetection()) {
            // 界面停在最新识别结果上，正文也已改动：保存正文时会一并提交当前语言
            showNotice({
              text: `语言保存失败：${reason}；保存正文时会一并提交当前语言`,
              kind: 'err',
            })
            return
          }
          const latest = libraryRef.current.find((item) => item.id === entryId)
          const fallback = latest
            ? languageForKind(latest.kind ?? kind, latest.langId)
            : rollback.language
          // 这是失败回滚，不是新的语言意图：若同一时间还有正文保存携带了这次选择，
          // 正文保存成功后会以服务端确认值把它同步回来。
          applyLanguage(fallback, false)
          applyManualOverride(rollback.manual)
          showNotice({
            text: `语言保存失败：${reason}；已恢复为上次保存的语言`,
            kind: 'err',
          })
        }
      })()
    },
    [applyLanguage, applyManualOverride, cloudLibrary, runWithReauth, showNotice],
  )

  const handleLanguageChange = useCallback(
    (rawId: LangId) => {
      const kind = editorKindRef.current
      const next = languageForKind(kind, rawId)
      const rollback = { language: langIdRef.current, manual: manualOverrideRef.current }
      applyManualOverride(true)
      applyLanguage(next)

      // 草稿不写服务端；已保存片段手动改语言立即独立提交
      const entryId = activeEntryIdRef.current
      if (entryId === null) return
      if (!libraryRef.current.some((item) => item.id === entryId)) return
      persistLanguage(entryId, next, kind, rollback)
    },
    [applyLanguage, applyManualOverride, persistLanguage],
  )

  /**
   * 恢复自动识别（只有命令类型有入口）：让待处理的手动语言请求失效，识别重新接管。
   * 已保存片段还要把识别结果写回服务端，否则界面显示新语言、保存按钮却仍是「已保存」，
   * 重新打开又回到旧值。识别期间用户手动选了语言、切了类型、改了正文或换了条目，本次结果作废。
   */
  const handleLanguageAuto = useCallback(() => {
    const seq = ++languageSaveSeq.current
    const rollback = { language: langIdRef.current, manual: manualOverrideRef.current }
    applyManualOverride(false)

    const entryId = activeEntryIdRef.current
    if (entryId === null || editorKindRef.current !== 'command') return
    if (!libraryRef.current.some((item) => item.id === entryId)) return
    const requested = contentRef.current
    void detectLanguage(requested).then((detected) => {
      if (seq !== languageSaveSeq.current || activeEntryIdRef.current !== entryId) return
      if (manualOverrideRef.current || editorKindRef.current !== 'command') return
      if (contentRef.current !== requested) return
      applyLanguage(detected)
      // 即使与本地记录的语言相同也照样提交：此前的手动语言请求可能还在队列里，
      // 这次写必须排在它后面，服务端最终才会是识别结果。
      persistLanguage(entryId, detected, 'command', rollback)
    })
  }, [applyLanguage, applyManualOverride, persistLanguage])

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

  const handleSaveFailure = useCallback((error: unknown, reveal: boolean) => {
    const apiError = error instanceof CloudApiError ? error : null
    const fatal =
      apiError?.code === 'QUOTA_EXCEEDED' ||
      apiError?.code === 'VALIDATION_FAILED' ||
      apiError?.code === 'PAYLOAD_TOO_LARGE'
    setSaveFailure({
      reason: fatal ? 'fatal' : 'retry',
      chars: contentRef.current.length,
      message: error instanceof Error ? error.message : '请求未完成，请重试。',
    })
    if (reveal) {
      pendingFocusRef.current = true
      navigate('/')
    }
  }, [])

  const buildSaveAttempt = useCallback((): {
    draft: SnippetDraft
    patch: SnippetPatch
    existing: Snippet | null
  } => {
    const text = contentRef.current
    const kind = editorKindRef.current
    const langForKind = languageForKind(kind, langIdRef.current)
    const previousId = activeEntryIdRef.current
    const existing = previousId
      ? (libraryRef.current.find((entry) => entry.id === previousId) ?? null)
      : null
    if (existing) {
      return {
        existing,
        draft: { ...existing, content: text, langId: langForKind, kind },
        patch: { content: text, langId: langForKind, kind },
      }
    }

    const draftTitle = newTitleRef.current.trim().slice(0, SNIPPET_TITLE_MAX_CHARS)
    const draftNote = newNoteRef.current.trim().slice(0, SNIPPET_NOTE_MAX_CHARS)
    const draftTags = sanitizeTags(newTagsRef.current.split(/[,，]/))
    const draftCollectionId =
      newCollectionRef.current === 'auto'
        ? defaultCollectionId(collectionsRef.current)
        : newCollectionRef.current
    const suggested = suggestTitle(text, kind)
    const titleAuto = draftTitle === '' || draftTitle === suggested
    const id = draftIdRef.current ?? createHistoryId()
    draftIdRef.current = id
    const draft: SnippetDraft = {
      id,
      title: titleAuto ? suggested : draftTitle,
      titleAuto,
      content: text,
      ...(draftNote !== '' ? { note: draftNote } : {}),
      ...(draftTags.length > 0 ? { tags: draftTags } : {}),
      langId: langForKind,
      collectionId: draftCollectionId,
      kind,
    }
    return { draft, patch: { ...draft }, existing: null }
  }, [])

  const acceptSaved = useCallback(
    (saved: Snippet, created: boolean, after: (() => void) | null, languageState: number) => {
      activeEntryIdRef.current = saved.id
      setActiveEntryId(saved.id)
      if (created) resetNewMeta()
      setSaveFailure(null)
      // 正文保存也会携带语言。只要保存期间语言状态没有发生新变化，
      // 就以这次服务端确认的语言为准，避免「语言请求失败 + 正文保存成功」后界面停在旧值。
      if (languageStateSeq.current === languageState) {
        applyLanguage(languageForKind(saved.kind ?? 'command', saved.langId))
      }
      const stillDirty = contentRef.current !== saved.content
      showNotice({
        text: stillDirty
          ? '已保存服务端确认的版本；当前修改仍未保存'
          : created
            ? '已保存'
            : `已保存对「${saved.title}」的修改`,
        kind: 'ok',
      })
      if (!stillDirty) after?.()
    },
    [applyLanguage, resetNewMeta, showNotice],
  )

  /** 服务端确认后才接纳返回行；正文在失败或保存中继续编辑时始终保留。 */
  const performSave = useCallback(
    async (after: (() => void) | null): Promise<void> => {
      if (saving) return
      if (contentRef.current.length > SNIPPET_MAX_CHARS) {
        setSaveFailure({ reason: 'too-long', chars: contentRef.current.length })
        return
      }
      const attempt = buildSaveAttempt()
      const languageState = languageStateSeq.current
      setSaving(true)
      setSaveFailure(null)
      try {
        const operation = () => {
          const existing = attempt.existing
          return existing
            ? cloudLibrary.update(existing.id, attempt.patch)
            : cloudLibrary.create(attempt.draft)
        }
        const saved = await runWithReauth(operation)
        acceptSaved(saved, attempt.existing === null, after, languageState)
      } catch (error) {
        if (
          attempt.existing &&
          error instanceof CloudApiError &&
          error.code === 'UPDATE_CONFLICT'
        ) {
          const server = (error.data as { server?: Parameters<typeof apiToSnippet>[0] } | undefined)
            ?.server
          if (server) {
            setConflict({
              id: attempt.existing.id,
              server: apiToSnippet(server),
              draft: attempt.draft,
              patch: attempt.patch,
              after,
            })
            return
          }
        }
        handleSaveFailure(error, after !== null)
      } finally {
        setSaving(false)
      }
    },
    [acceptSaved, buildSaveAttempt, cloudLibrary, handleSaveFailure, runWithReauth, saving],
  )

  const proceedSave = useCallback(
    (after: (() => void) | null) => {
      if (libraryRef.current.some((entry) => entry.id === activeEntryIdRef.current)) {
        void performSave(after)
        return
      }
      const suggested = suggestTitle(contentRef.current, editorKindRef.current)
      const request: SaveRequest = {
        after,
        suggested,
        initial: newTitleRef.current.trim() || suggested,
      }
      pendingSaveRef.current = request
      setSaveRequest(request)
    },
    [performSave],
  )

  const requestSave = useCallback(
    (after: (() => void) | null) => {
      if (!online) {
        showNotice({ text: '离线，无法保存；正文仍可编辑和复制', kind: 'err' })
        return
      }
      if (contentRef.current.trim() === '') {
        after?.()
        return
      }
      if (saving || pendingSaveRef.current !== null) return
      const current = contentRef.current
      const kind = editorKindRef.current
      const saved =
        libraryRef.current.find((entry) => entry.id === activeEntryIdRef.current)?.content ?? null
      const filled = saved !== null && hasFilledPlaceholders(saved, current, kind)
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
    [online, proceedSave, saving, showNotice],
  )

  const closeSaveRequest = useCallback(() => {
    pendingSaveRef.current = null
    setSaveRequest(null)
  }, [])

  const confirmSaveRequest = useCallback(
    (title: string) => {
      const request = pendingSaveRef.current
      pendingSaveRef.current = null
      setSaveRequest(null)
      if (!request) return
      handleNewTitleChange(title)
      void performSave(request.after)
    },
    [handleNewTitleChange, performSave],
  )

  const handleConflictSaveAs = useCallback(() => {
    const current = conflict
    if (!current) return
    const draft = { ...current.draft, id: createHistoryId() }
    const languageState = languageStateSeq.current
    setSaving(true)
    void (async () => {
      try {
        const saved = await runWithReauth(() => cloudLibrary.create(draft))
        acceptSaved(saved, true, current.after, languageState)
        setConflict(null)
      } catch (error) {
        handleSaveFailure(error, current.after !== null)
        setConflict(null)
      } finally {
        setSaving(false)
      }
    })()
  }, [acceptSaved, cloudLibrary, conflict, handleSaveFailure, runWithReauth])

  const handleConflictOverwrite = useCallback(() => {
    const current = conflict
    if (!current) return
    const languageState = languageStateSeq.current
    setSaving(true)
    void (async () => {
      try {
        const saved = await runWithReauth(() =>
          cloudLibrary.update(current.id, current.patch, current.server.updatedAt),
        )
        acceptSaved(saved, false, current.after, languageState)
        setConflict(null)
      } catch (error) {
        handleSaveFailure(error, current.after !== null)
        setConflict(null)
      } finally {
        setSaving(false)
      }
    })()
  }, [acceptSaved, cloudLibrary, conflict, handleSaveFailure, runWithReauth])

  const handleConflictDiscard = useCallback(() => {
    const current = conflict
    if (!current) return
    activeEntryIdRef.current = current.server.id
    setActiveEntryId(current.server.id)
    contentRef.current = current.server.content
    const kind = current.server.kind ?? 'command'
    const nextLanguage = languageForKind(kind, current.server.langId)
    editorKindRef.current = kind
    setEditorKind(kind)
    applyLanguage(nextLanguage)
    applyManualOverride(true)
    // 与载入片段相同：先切类型、撤旧语言扩展，再换正文
    editorRef.current?.setKind(kind)
    editorRef.current?.setLanguage(nextLanguage)
    editorRef.current?.setDoc(current.server.content)
    setSaveFailure(null)
    setConflict(null)
    showNotice({ text: '已载入服务端版本', kind: 'info' })
    current.after?.()
  }, [applyLanguage, applyManualOverride, conflict, showNotice])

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
    // 「空」按 ref 里的当前正文判断，而不是闭包里的 saveState：Ctrl/Cmd+S 的监听器在 effect
    // 里注册，闭包可能落后一帧——清空后立刻按保存键也必须得到原因，不能没有反馈
    if (contentRef.current.trim() === '') {
      if (activeEntryIdRef.current !== null) {
        showNotice({ text: '内容为空，没有保存；已保存的片段保持不变', kind: 'info' })
      }
      return
    }
    requestSave(null)
  }, [showNotice, requestSave])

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
      // 已保存 Prompt 的明确选择必须尊重：markdown 保持高亮，plaintext 保持纯文本；
      // 历史/导入异常语言值由 languageForKind 归一为纯文本。
      const nextLanguage = languageForKind(entryKind, entry.langId)
      applyLanguage(nextLanguage)
      applyManualOverride(true)
      // 先撤掉上一条的语言扩展，再换正文：快速切换不同片段时旧高亮不会套在新内容上。
      // 随后的 React effect 会再按最新类型确认一次，多次调用由编辑器内部的请求序号保证最后一次生效。
      editorRef.current?.setKind(entryKind)
      editorRef.current?.setLanguage(nextLanguage)
      editorRef.current?.setDoc(entry.content)
      setPanel(null)
      setSaveFailure(null)
      pendingFocusRef.current = true
      navigate('/')
    },
    [applyLanguage, applyManualOverride, resetNewMeta],
  )

  const handleOpenEntry = useCallback(
    (id: string) => guardUnsaved(() => loadEntryIntoEditor(id)),
    [guardUnsaved, loadEntryIntoEditor],
  )

  const refreshTrash = useCallback(async () => {
    try {
      const result = await runWithReauth(() => cloudLibrary.loadTrash())
      setServerTrash(result)
      setTrashError(null)
    } catch {
      setTrashError('回收站加载失败，请检查网络后重试')
    }
  }, [cloudLibrary, runWithReauth])

  const handleRestoreFromTrash = useCallback(
    async (id: string) => {
      try {
        await runWithReauth(() => cloudLibrary.restore(id))
        await refreshTrash()
        showNotice({ text: '已恢复到片段库', kind: 'ok' })
      } catch (error) {
        showNotice({
          text: error instanceof Error ? error.message : '恢复失败，请稍后重试',
          kind: 'err',
        })
      }
    },
    [cloudLibrary, refreshTrash, runWithReauth, showNotice],
  )

  const handleDeleteEntry = useCallback(
    async (id: string): Promise<boolean> => {
      const entry = libraryRef.current.find((item) => item.id === id)
      try {
        await runWithReauth(() => cloudLibrary.trash([id]))
      } catch (error) {
        showNotice({
          text: error instanceof Error ? error.message : '删除失败，请重试',
          kind: 'err',
          sticky: true,
        })
        return false
      }
      if (activeEntryIdRef.current === id) {
        activeEntryIdRef.current = null
        setActiveEntryId(null)
        resetNewMeta()
      }
      void refreshTrash()
      if (entry) {
        showNotice({
          text: `已把「${entry.title}」移入回收站`,
          kind: 'info',
          keepOnNavigate: true,
          actions: [
            { label: '撤销', onClick: () => void handleRestoreFromTrash(id) },
            { label: '查看回收站', onClick: () => navigate(TRASH_PATH) },
          ],
        })
      }
      return true
    },
    [cloudLibrary, handleRestoreFromTrash, refreshTrash, resetNewMeta, runWithReauth, showNotice],
  )

  const handleDeleteFromDetail = useCallback(
    (id: string) => {
      void handleDeleteEntry(id).then((deleted) => {
        if (deleted) navigate(SAVED_PATH)
      })
    },
    [handleDeleteEntry],
  )

  const handleClearHistory = useCallback(
    (confirmedIds: readonly string[]) => {
      const confirmed = new Set(confirmedIds)
      const ids = libraryRef.current
        .filter((entry) => confirmed.has(entry.id))
        .map((entry) => entry.id)
      if (ids.length === 0) return
      // 进度不必每条都刷新：几百条时均匀取 20 个点即可
      const step = Math.max(1, Math.ceil(ids.length / 20))
      let deleted = 0
      const finishLocally = () => {
        if (activeEntryIdRef.current !== null && ids.includes(activeEntryIdRef.current)) {
          activeEntryIdRef.current = null
          setActiveEntryId(null)
          resetNewMeta()
        }
        void refreshTrash()
      }
      void (async () => {
        showNotice({
          text: `正在移入回收站：0 / ${ids.length}`,
          kind: 'info',
          sticky: true,
          keepOnNavigate: true,
        })
        try {
          await runWithReauth(() =>
            cloudLibrary.trash(ids, (done, total) => {
              deleted = done
              if (done === total || done % step === 0) {
                showNotice({
                  text: `正在移入回收站：${done} / ${total}`,
                  kind: 'info',
                  sticky: true,
                  keepOnNavigate: true,
                })
              }
            }),
          )
        } catch (error) {
          // 如实说明已完成的数量：已删的条目确实进了回收站
          showNotice({
            text:
              deleted === 0
                ? error instanceof Error
                  ? error.message
                  : '清空失败，请重试'
                : `已移入回收站 ${deleted} / ${ids.length} 条；${
                    error instanceof Error ? error.message : '其余未处理，请重试'
                  }`,
            kind: 'err',
            sticky: true,
            keepOnNavigate: true,
          })
          if (deleted > 0) finishLocally()
          return
        }
        finishLocally()
        showNotice({
          text: `已把 ${ids.length} 条片段移入回收站`,
          kind: 'info',
          keepOnNavigate: true,
          actions: [{ label: '查看回收站', onClick: () => navigate(TRASH_PATH) }],
        })
      })()
    },
    [cloudLibrary, refreshTrash, resetNewMeta, runWithReauth, showNotice],
  )

  const handlePurgeFromTrash = useCallback(
    (id: string) => {
      void (async () => {
        try {
          await runWithReauth(() => cloudLibrary.purge(id))
          await refreshTrash()
          showNotice({ text: '已彻底删除', kind: 'ok' })
        } catch (error) {
          showNotice({
            text: error instanceof Error ? error.message : '彻底删除失败，请稍后重试',
            kind: 'err',
          })
        }
      })()
    },
    [cloudLibrary, refreshTrash, runWithReauth, showNotice],
  )

  const handleEmptyTrash = useCallback(() => {
    void (async () => {
      try {
        await runWithReauth(() => cloudLibrary.emptyTrash())
        await refreshTrash()
        showNotice({ text: '回收站已清空', kind: 'ok' })
      } catch (error) {
        showNotice({
          text: error instanceof Error ? error.message : '清空失败，请稍后重试',
          kind: 'err',
        })
      }
    })()
  }, [cloudLibrary, refreshTrash, runWithReauth, showNotice])

  useEffect(() => {
    if (route.view === 'trash') void (async () => await refreshTrash())()
  }, [route.view, refreshTrash])

  useEffect(() => {
    void (async () => await refreshTrash())()
  }, [refreshTrash])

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
          applyLanguage(DEFAULT_PROMPT_LANG_ID)
          applyManualOverride(true)
        } else {
          // 命令形态：解除手动覆盖，语言识别重新接管（内容为空时归位纯文本）
          applyManualOverride(false)
          applyLanguage(langIdRef.current === 'markdown' ? 'plaintext' : langIdRef.current)
        }
        editorRef.current?.setDoc('')
        setPanel(null)
        setSaveFailure(null)
        pendingFocusRef.current = true
        navigate('/')
      })
    },
    [applyLanguage, applyManualOverride, guardUnsaved, resetNewMeta],
  )

  /**
   * 草稿阶段切换类型：正文原样保留，只换编辑器形态
   * （命令 ↔ Prompt 的差别是折行与占位符规则，不是内容）。
   */
  const switchDraftKind = useCallback(
    (kind: SnippetKind) => {
      if (editorKindRef.current === kind) return
      editorKindRef.current = kind
      setEditorKind(kind)
      if (kind === 'prompt') {
        applyLanguage(DEFAULT_PROMPT_LANG_ID)
        applyManualOverride(true)
      } else {
        // 识别 effect 依赖 manualOverride：这里从 true 变回 false，识别立刻重新接管
        applyManualOverride(false)
      }
    },
    [applyLanguage, applyManualOverride],
  )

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

  const commitPatch = useCallback(
    async (id: string, patch: SnippetPatch): Promise<Snippet | null> => {
      try {
        return await runWithReauth(() => cloudLibrary.update(id, patch))
      } catch (error) {
        showNotice({
          text: error instanceof Error ? error.message : '修改失败，请重试',
          kind: 'err',
        })
        return null
      }
    },
    [cloudLibrary, runWithReauth, showNotice],
  )

  const handleTogglePin = useCallback(
    (id: string) => {
      const entry = libraryRef.current.find((item) => item.id === id)
      if (!entry) return
      // 乐观翻转 + 失败回滚：置顶不等一个往返，连点也不会自撞 409
      void cloudLibrary.setPinned(id, !entry.pinned).catch((error: unknown) => {
        showNotice({
          text: error instanceof Error ? error.message : '置顶失败，请重试',
          kind: 'err',
        })
      })
    },
    [cloudLibrary, showNotice],
  )

  const handleTitleChange = useCallback(
    (id: string, rawTitle: string) => {
      const entry = libraryRef.current.find((item) => item.id === id)
      if (!entry) return
      const trimmed = rawTitle.trim().slice(0, SNIPPET_TITLE_MAX_CHARS)
      const suggested = suggestTitle(entry.content, entry.kind ?? 'command')
      const titleAuto = trimmed === '' || trimmed === suggested
      const title = titleAuto ? suggested : trimmed
      if (title === entry.title && titleAuto === isAutoTitle(entry)) return
      void commitPatch(id, { title, titleAuto })
    },
    [commitPatch],
  )

  const handleNoteChange = useCallback(
    (id: string, rawNote: string) => {
      const entry = libraryRef.current.find((item) => item.id === id)
      if (!entry) return
      const note = rawNote.trim().slice(0, SNIPPET_NOTE_MAX_CHARS)
      if (note === (entry.note ?? '')) return
      void commitPatch(id, { note: note === '' ? null : note })
    },
    [commitPatch],
  )

  const handleTagsChange = useCallback(
    (id: string, tags: string[]) => {
      const entry = libraryRef.current.find((item) => item.id === id)
      if (!entry) return
      const sanitized = sanitizeTags(tags)
      if (sanitized.join('\u0000') === (entry.tags ?? []).join('\u0000')) return
      void commitPatch(id, { tags: sanitized })
    },
    [commitPatch],
  )

  const handleCollectionChange = useCallback(
    (id: string, collectionId: number | null) => {
      if (libraryRef.current.some((item) => item.id === id)) {
        void commitPatch(id, { collectionId })
      }
    },
    [commitPatch],
  )

  /** 类型切换也等服务端确认；确认后再同步当前编辑器形态。 */
  const handleKindChange = useCallback(
    (id: string, kind: SnippetKind) => {
      const entry = libraryRef.current.find((item) => item.id === id)
      if (!entry || (entry.kind ?? 'command') === kind) return
      const editing = activeEntryIdRef.current === id
      void (async () => {
        if (kind === 'prompt') {
          // 命令转 Prompt 统一从 Markdown 开始：命令的语言（shell / plaintext…）对 Prompt 没有意义。
          // 已保存 Prompt 自己的明确选择只在重新打开时尊重，不在这里猜测。
          const langId = DEFAULT_PROMPT_LANG_ID
          const updated = await commitPatch(id, { kind, langId })
          if (!updated) return
          if (editing && activeEntryIdRef.current === id) {
            editorKindRef.current = 'prompt'
            setEditorKind('prompt')
            applyLanguage(langId)
            applyManualOverride(true)
          }
          return
        }
        const updated = await commitPatch(id, { kind: 'command' })
        if (!updated) return
        if (editing && activeEntryIdRef.current === id) {
          editorKindRef.current = 'command'
          setEditorKind('command')
          applyManualOverride(false)
        }
        const detected = await detectLanguage(updated.content)
        const latest = libraryRef.current.find((item) => item.id === id)
        if (!latest || (latest.kind ?? 'command') !== 'command') return
        if (activeEntryIdRef.current === id) {
          // 识别期间用户在编辑器里手动选了语言：那次选择已独立提交，识别结果不能覆盖它。
          // 手动标记属于编辑器里正在编辑的条目，只对这一条有意义；
          // 从片段库转换别的条目时不受编辑器状态影响，照常按内容识别并保存。
          if (manualOverrideRef.current) return
          applyLanguage(detected)
        }
        if (latest.langId !== detected) await commitPatch(id, { langId: detected })
      })()
    },
    [applyLanguage, applyManualOverride, commitPatch],
  )

  /** 导出前重新读取服务端全量，确保文件包含最新版本。 */
  const handleExport = useCallback(() => {
    void (async () => {
      // 先把「正在读取」告诉用户：读全量与下载都要时间，静默等待会让人以为没反应
      showNotice({ text: '正在从服务器读取最新内容…', kind: 'info', sticky: true })
      try {
        await runWithReauth(() => cloudLibrary.load())
        const data = cloudLibrary.current().map((snippet) => ({
          id: snippet.id,
          kind: snippet.kind ?? 'command',
          title: snippet.title,
          titleAuto: snippet.titleAuto === true,
          content: snippet.content,
          ...(snippet.note ? { note: snippet.note } : {}),
          langId: snippet.langId,
          pinned: snippet.pinned === true,
          tags: snippet.tags ?? [],
          usageCount: snippet.usageCount ?? 0,
          lastUsedAt: snippet.lastUsedAt ?? null,
          createdAt: new Date(snippet.createdAt).toISOString(),
          updatedAt: new Date(snippet.updatedAt).toISOString(),
        }))
        downloadText(
          JSON.stringify({ exportedAt: new Date().toISOString(), snippets: data }, null, 2),
          `vimpaste-export-${new Date().toISOString().slice(0, 10)}.json`,
        )
        showNotice({ text: '已导出 JSON 文件', kind: 'ok' })
      } catch (error) {
        showNotice({
          text: error instanceof Error ? error.message : '导出失败，请重试',
          kind: 'err',
        })
      }
    })()
  }, [cloudLibrary, runWithReauth, showNotice])

  /**
   * 「从 JSON 导入」：文件只在本机解析，确认后把条目上传服务器。
   * 导入前先给出预览（新增几条、跳过几条重复、超出上限会怎么处理），确认后才落库。
   */
  const handleImportFile = useCallback(
    async (file: File) => {
      if (cloudLibrary.loadState().status === 'loading') {
        setImportState({
          status: 'error',
          fileName: file.name,
          error: '片段库还在加载，加载完成后再导入，才能正确识别重复条目',
        })
        return
      }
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
      if (parsed.entries.length > 500) {
        setImportState({
          status: 'error',
          fileName: file.name,
          error: '每次最多导入 500 条，请拆分文件后重试',
        })
        return
      }
      const plan = planImport(libraryRef.current, parsed.entries, parsed.invalid)
      setImportState({ status: 'ready', fileName: file.name, plan })
    },
    [cloudLibrary],
  )

  const confirmImport = useCallback(() => {
    const state = importState
    if (state === null || (state.status !== 'ready' && state.status !== 'failed')) return
    // 写入期间保留对话框：上传没有反馈时用户会以为没点上
    setImportState({ status: 'importing', fileName: state.fileName, plan: state.plan })
    void (async () => {
      try {
        const result = await runWithReauth(() => cloudLibrary.importMany(state.plan.added))
        setImportState(null)
        showNotice({
          text: `已导入 ${result.created.length} 条`,
          kind: 'ok',
          note:
            result.skipped.length + state.plan.duplicates + state.plan.invalid > 0
              ? `跳过 ${result.skipped.length + state.plan.duplicates + state.plan.invalid} 条`
              : undefined,
        })
      } catch (error) {
        setImportState({
          status: 'failed',
          fileName: state.fileName,
          plan: state.plan,
          error: error instanceof Error ? `${error.message}；整批未导入` : '整批未导入',
        })
      }
    })()
  }, [cloudLibrary, importState, runWithReauth, showNotice])

  // —— 收藏夹管理（云端模式；运行时动态 import 云模块）——
  // 这些回调不再自己 catch + toast：收藏夹的写操作全部发生在对话框里，
  // 失败信息（如重名 409「同名收藏夹已存在」）要就地显示在对话框内，而不是飘一条 toast。
  const refreshCollections = useCallback(async () => {
    const { cloudApi } = await import('./cloud/api')
    setCollections(await runWithReauth(() => cloudApi.collections()))
  }, [runWithReauth])

  const handleCreateCollection = useCallback(
    async (name: string, color: string): Promise<ApiCollection | null> => {
      const { cloudApi } = await import('./cloud/api')
      const created = await runWithReauth(() => cloudApi.createCollection(name, color))
      await refreshCollections()
      return created
    },
    [refreshCollections, runWithReauth],
  )

  const handleUpdateCollection = useCallback(
    async (id: number, patch: CollectionPatch) => {
      const { cloudApi } = await import('./cloud/api')
      await runWithReauth(() => cloudApi.updateCollection(id, patch))
      await refreshCollections()
    },
    [refreshCollections, runWithReauth],
  )

  /**
   * 上移 / 下移收藏夹：order 由 planCollectionMove 算出需要改动的条目（含重值归一下标），
   * 逐条 PATCH 后重新拉列表，界面顺序始终以服务端为准。
   */
  const handleMoveCollection = useCallback(
    async (id: number, dir: -1 | 1) => {
      const patches = planCollectionMove(collectionsRef.current, id, dir)
      if (patches.length === 0) return
      const { cloudApi } = await import('./cloud/api')
      for (const patch of patches) {
        await runWithReauth(() => cloudApi.updateCollection(patch.id, { order: patch.order }))
      }
      await refreshCollections()
    },
    [refreshCollections, runWithReauth],
  )

  const handleDeleteCollection = useCallback(
    async (id: number) => {
      const { cloudApi } = await import('./cloud/api')
      await runWithReauth(() => cloudApi.deleteCollection(id))
      await refreshCollections()
      setActiveCollectionId((prev) => (prev === id ? null : prev))
    },
    [refreshCollections, runWithReauth],
  )

  const handleLogout = useCallback(async () => {
    await cloudSession.destroy()
    setServerTrash(null)
    setTrashError(null)
    onLoggedOut?.()
  }, [cloudSession, onLoggedOut])

  // 反馈条上的「重试」要再调一次复制本身：回调不该在定义里引用自己，用 ref 转发
  const copyAllRef = useRef<() => void>(() => {})
  const copyEntryRef = useRef<(entry: Snippet) => void>(() => {})

  /** 复制成功后尽力记录一次使用；计数响应回来才刷新内存。 */
  const recordUse = useCallback(
    (id: string) => {
      if (libraryRef.current.some((entry) => entry.id === id)) cloudLibrary.recordUse(id)
    },
    [cloudLibrary],
  )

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
   * 变量值只用于本次内存中的替换与复制，不做浏览器持久化。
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

  // 变量值只存在当前编辑会话的内存中，切换片段即清空。
  const [varEntryId, setVarEntryId] = useState<string | null>(activeEntry?.id ?? null)
  if (varEntryId !== (activeEntry?.id ?? null)) {
    setVarEntryId(activeEntry?.id ?? null)
    setVarValues({})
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

  const trashEntries = useMemo(
    () =>
      (serverTrash?.items ?? [])
        .map(trashEntryFromServer)
        .filter((entry): entry is NonNullable<typeof entry> => entry !== null),
    [serverTrash],
  )
  // 保留天数取服务端配置（自托管可改 TOMBSTONE_RETENTION_DAYS），未登录用同一个默认值
  const trashRetentionDays = serverTrash?.retentionDays ?? TRASH_RETENTION_DAYS

  const accountNav = useMemo<AccountNavState>(
    () => ({ email: cloudUser.email, onOpenAccount: () => setAccountOpen(true) }),
    [cloudUser.email],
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
    if (saveState === 'saving') return { text: '保存中…', tone: 'pending' }
    if (saveState === 'empty') {
      return editingExisting
        ? { text: '内容已清空', tone: 'draft', title: '编辑器是空的；已保存的片段不受影响' }
        : null
    }
    if (!online) return { text: '离线 · 无法保存', tone: 'danger' }
    if (saveFailure && saveState === 'unsaved') {
      return {
        text: saveFailure.reason === 'retry' ? '保存失败 · 可重试' : '保存失败',
        tone: 'danger',
      }
    }
    if (saveState === 'unsaved') {
      return editingExisting
        ? { text: '有未保存的修改', tone: 'dirty' }
        : { text: '未保存', tone: 'dirty' }
    }
    return { text: '已保存', tone: 'clean' }
  })()

  const saveLabel =
    saveState === 'saving'
      ? '保存中…'
      : saveState === 'saved'
        ? '保存'
        : editingExisting
          ? '保存修改'
          : '保存到片段库'
  const saveActionName = editingExisting ? `保存修改到「${activeEntry.title}」` : '保存到片段库'
  const saveAccessibleName =
    saveState === 'saving'
      ? '正在保存到服务器'
      : !online
        ? '离线，无法保存'
        : saveState === 'saved'
          ? '当前内容已保存到片段库'
          : saveState === 'too-long'
            ? `${saveActionName}（内容超过单条上限，无法保存）`
            : saveActionName
  const saveTip =
    saveState === 'saving'
      ? '等待服务端确认'
      : !online
        ? '离线，无法保存；正文仍可编辑和复制'
        : saveState === 'saved'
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

  const evictionNote = null
  /** 有可填字段（命令占位符或 Prompt 变量）：「填充变量」入口与主按钮才出现 */
  const hasFillFields = fillFields.length > 0
  /** Prompt 的主任务是「填充并复制」；命令的主按钮仍是「复制全部」 */
  const promptFillPrimary = isPrompt && hasFillFields
  const navPrivacyLabel = '已登录 · 片段保存在你的服务器'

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
        collections={collections}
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
        onLanguageAuto={isPrompt ? undefined : handleLanguageAuto}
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

  const shareLabel = dirty ? '保存并分享' : '分享'
  const canShare = online && (saveState === 'saved' || saveState === 'unsaved')
  const shareEditor = () => {
    if (activeEntry && savedMatch) {
      setShareEntry(activeEntry)
      return
    }
    requestSave(() => {
      const saved = libraryRef.current.find((entry) => entry.id === activeEntryIdRef.current)
      if (saved && saved.content === contentRef.current) setShareEntry(saved)
    })
  }

  /** 窄屏上下文行「⋯」里的入口：属性、变量、折行、清空（保存与复制在底部动作条） */
  const mobileMenu: MenuEntry[] = [
    { type: 'item', label: '属性', onSelect: () => setPanel('props') },
    ...(canShare ? [{ type: 'item' as const, label: shareLabel, onSelect: shareEditor }] : []),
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
    <div className="app" data-view={route.view} ref={appRef}>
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
                <button
                  type="button"
                  className="btn ghost"
                  disabled={!canShare}
                  onClick={shareEditor}
                >
                  {shareLabel}
                </button>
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
                            onClick={handleLanguageAuto}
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
                    privacyLabel="编辑在浏览器中完成；保存会直接写入你的服务器"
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

            {/* 右侧停靠面板（桌面）：独立滚动，只在用户打开后出现；左缘的分隔条可以拖宽 */}
            {isDesktop && activePanel && (
              <aside className="side-panel" id={sidePanelId} ref={sidePanelRef}>
                <Resizer
                  className="side-panel-resizer"
                  containerRef={appRef}
                  variable="--side-panel-w"
                  pane="right"
                  paneRef={sidePanelRef}
                  controls={sidePanelId}
                  label="调整面板宽度"
                  value={sidePanelWidth}
                  onCommit={setSidePanelWidth}
                />
                {editorPanel(true)}
              </aside>
            )}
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
            connectionLabel={!online ? '离线' : saving ? '保存中…' : '已连接 · 云端保存'}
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
                    {saveState === 'saving'
                      ? '保存中…'
                      : saveState === 'saved'
                        ? '保存'
                        : editingExisting
                          ? '保存修改'
                          : '保存'}
                  </span>
                </button>
                {saveRequest !== null && (
                  <SaveNamePopover
                    suggestedTitle={saveRequest.suggested}
                    initialTitle={saveRequest.initial}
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
            onShare={setShareEntry}
            onCopy={(snippet) => void handleCopyEntry(snippet)}
            onFillAndCopy={(snippet) => setFillEntry(snippet)}
            onTogglePin={handleTogglePin}
            canRename
            renderDetail={(entry, embedded, renameRequest, onRenameHandled) => (
              <SnippetDetailPage
                entry={entry}
                embedded={embedded}
                onShare={setShareEntry}
                collections={collections}
                retentionDays={trashRetentionDays}
                lineWrap={lineWrap}
                unfilledStrategy={unfilledStrategy}
                onUnfilledStrategyChange={setUnfilledStrategy}
                onBack={() => navigate(SAVED_PATH)}
                onOpenInEditor={handleOpenEntry}
                onCopy={(snippet) => void handleCopyEntry(snippet)}
                onUsed={recordUse}
                onTogglePin={handleTogglePin}
                onDelete={handleDeleteFromDetail}
                onMoveEntry={handleCollectionChange}
                onCreateCollection={handleCreateCollection}
                onKindChange={handleKindChange}
                autoTitle={isAutoTitle(entry)}
                onTitleChange={handleTitleChange}
                renameRequest={renameRequest}
                onRenameHandled={onRenameHandled}
              />
            )}
            onOpenInEditor={handleOpenEntry}
            onDeleteEntry={handleDeleteEntry}
            onClearAll={handleClearHistory}
            kindFilter={kindFilter}
            onKindFilterChange={setKindFilter}
            sort={librarySort}
            onSortChange={setLibrarySort}
            listWidth={libraryListWidth}
            onListWidthChange={setLibraryListWidth}
            cloudMode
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
            loading={libraryLoad.status === 'loading'}
            loadError={libraryLoad.status === 'error' ? libraryLoad.error : null}
            onRetryLoad={() => void reloadLibrary()}
            onExport={handleExport}
            onImport={() => importInputRef.current?.click()}
            onOpenFill={(entry) => setFillEntry(entry)}
          />
        </div>

        {route.view === 'trash' && (
          <TrashPage
            entries={trashEntries}
            retentionDays={trashRetentionDays}
            loadError={trashError}
            isDesktop={isDesktop}
            lineWrap={lineWrap}
            onRefresh={refreshTrash}
            onBack={() => navigate(SAVED_PATH)}
            onRestore={handleRestoreFromTrash}
            onPurge={handlePurgeFromTrash}
            onEmptyTrash={handleEmptyTrash}
          />
        )}
      </div>

      {notice && <Notice notice={notice} onDismiss={dismissNotice} />}

      {shareEntry && (
        <ShareDialog
          entry={shareEntry}
          runWithReauth={runWithReauth}
          onClose={() => setShareEntry(null)}
        />
      )}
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
        retentionDays={trashRetentionDays}
        touch={!isDesktop}
      />

      {/* 「从 JSON 导入」：文件在本机解析，确认后条目上传服务器 */}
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
          unfilledStrategy={unfilledStrategy}
          onUnfilledStrategyChange={setUnfilledStrategy}
          onClose={() => setFillEntry(null)}
          onCopied={(text) => {
            if (fillEntry) recordUse(fillEntry.id)
            showNotice({ text: '已复制填充后的内容', kind: 'ok', note: `${text.length} 字符` })
          }}
          onCopyTemplate={() => void handleCopyEntry(fillEntry)}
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
          onRestoreTemplate={confirmRiskAsTemplate}
          onSaveAnyway={confirmRiskSave}
          onCancel={closeRiskRequest}
        />
      )}

      {/* 去重依赖已有片段：片段库加载完成后再问 */}
      {legacyItems.length > 0 && libraryLoad.status === 'ready' && (
        <LegacyMigrationDialog
          key={cloudUser.id}
          userId={cloudUser.id}
          items={legacyItems}
          library={cloudLibrary}
          runWithReauth={runWithReauth}
          onComplete={() => setLegacyItems([])}
          onClose={() => setLegacyItems([])}
        />
      )}

      {reauthOpen && (
        <ReauthDialog
          email={cloudUser.email}
          onAuthenticated={(user) => finishReauth(user)}
          onClose={() => finishReauth()}
        />
      )}

      {conflict && (
        <ConflictDialog
          server={conflict.server}
          busy={saving}
          onSaveAsNew={handleConflictSaveAs}
          onOverwrite={handleConflictOverwrite}
          onDiscard={handleConflictDiscard}
          onClose={() => setConflict(null)}
        />
      )}

      {accountOpen && (
        <AccountDialog
          open
          onClose={() => setAccountOpen(false)}
          session={cloudSession}
          onLogout={handleLogout}
        />
      )}
    </div>
  )
}

export default Workspace
