import { useEffect, useMemo, useRef, useState } from 'react'
import { languageLabel } from '../detection/language'
import { collectFillFields, fillTemplate } from '../detection/variables'
import type { UnfilledStrategy } from '../detection/variables'
import type { ApiCollection } from '../cloud/api'
import type { Snippet, SnippetKind } from '../storage/snippets'
import { formatFullTime, formatRelativeTime } from '../utils/time'
import { nextColor } from '../utils/collections'
import { copyText } from '../utils/clipboard'
import {
  clearVarValues,
  hasRememberedVarValues,
  lastVarValues,
  rememberVarValues,
} from '../utils/varfill'
import { CollectionFormDialog, ColorDot } from '../components/CollectionDialogs'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Dialog } from '../components/Dialog'
import { VariablesPanel } from '../components/EditorPanels'
import type { FillCopyState } from '../components/EditorPanels'
import { Menu } from '../components/Menu'
import type { MenuEntry } from '../components/Menu'
import { SnippetPreview } from '../components/SnippetPreview'
import { useIsDesktop } from '../hooks/useMediaQuery'
import { IconChevronLeft, IconCopy, IconLock, IconPin, IconTerminal } from '../components/icons'

/** 复制成功后按钮原位显示「已复制」的时长（与编辑器一致） */
const COPY_FEEDBACK_MS = 3000

export interface SnippetDetailPageProps {
  entry: Snippet
  /**
   * 桌面：作为片段库右侧的预览区（占满剩余高度、正文独立滚动、没有返回按钮）；
   * 窄屏：独立页面，顶部是「返回片段列表」。
   */
  embedded?: boolean
  /** 登录版：收藏夹列表（匿名构建为空数组，相关入口不出现） */
  collections?: ApiCollection[]
  /** 登录版：已保存片段的去向（仅本机 / 待同步 / 已同步 / 同步失败） */
  syncLabel?: string | null
  /** 回收站保留天数：删除确认里如实说明（取自部署配置） */
  retentionDays: number
  /** 「折行」偏好：命令长行在预览里是否折行（窄屏始终折行，Prompt 始终软换行） */
  lineWrap?: boolean
  /** 「在这台设备记住填写的值」偏好（与编辑器共用同一份） */
  rememberVars?: boolean
  onRememberChange?: (remember: boolean) => void
  /** 变量记忆有写入或清除时通知外层刷新「清除记住的值」入口 */
  onVarMemoryChange?: () => void
  /** 「填充并复制」时未填字段的处理方式（与编辑器共用同一份非敏感偏好） */
  unfilledStrategy?: UnfilledStrategy
  onUnfilledStrategyChange?: (strategy: UnfilledStrategy) => void
  onBack?: () => void
  onOpenInEditor: (id: string) => void
  onCopy: (entry: Snippet) => void
  /** 复制成功后记录一次使用（本地 +1，登录版再通知服务端） */
  onUsed?: (id: string) => void
  onTogglePin?: (id: string) => void
  onToggleLocalOnly?: (id: string) => void
  onDelete: (id: string) => void
  onMoveEntry?: (entryId: string, collectionId: number | null) => void
  onCreateCollection?: (name: string, color: string) => Promise<ApiCollection | null>
  onKindChange?: (id: string, kind: SnippetKind) => void
  /** 标题是不是自动生成的（列表里用次要色 + 「点击补一个标题」提示） */
  autoTitle?: boolean
  /** 改标题（立即入库）；留空 = 恢复自动标题 */
  onTitleChange?: (id: string, title: string) => void
}

/**
 * 一条已保存片段的详情：标题、摘要、正文预览与「属性与同步详情」。
 * 动作位置固定：在编辑器中打开、复制（或「复制原文」+「填充并复制」）、⋯（置顶 / 去向 / 收藏夹 / 删除）。
 *
 * 正文是只读的 CodeMirror 实例（SnippetPreview）：与编辑器同一套主题、语言与占位符装饰。
 */
export function SnippetDetailPage({
  entry,
  embedded = false,
  collections = [],
  syncLabel = null,
  retentionDays,
  lineWrap,
  rememberVars = false,
  onRememberChange,
  onVarMemoryChange,
  unfilledStrategy,
  onUnfilledStrategyChange,
  onBack,
  onOpenInEditor,
  onCopy,
  onUsed,
  onTogglePin,
  onToggleLocalOnly,
  onDelete,
  onMoveEntry,
  onCreateCollection,
  onKindChange,
  autoTitle = false,
  onTitleChange,
}: SnippetDetailPageProps) {
  const [pendingDelete, setPendingDelete] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  /** 「填充并复制」面板：片段库里直接打开，不必跳到编辑器 */
  const [fillOpen, setFillOpen] = useState(false)
  const [fillState, setFillState] = useState<FillCopyState>({ state: 'idle' })
  const [hasMemory, setHasMemory] = useState(() => hasRememberedVarValues())
  const firstFieldRef = useRef<HTMLInputElement | null>(null)
  const fillTimer = useRef(0)
  const isDesktop = useIsDesktop()
  const [localStrategy, setLocalStrategy] = useState<UnfilledStrategy>('keep')
  const activeStrategy = unfilledStrategy ?? localStrategy
  const changeStrategy = onUnfilledStrategyChange ?? setLocalStrategy
  /** 自动标题：点一下就地补一个标题（回车 / 失焦提交，Esc 放弃） */
  const [renaming, setRenaming] = useState(false)
  const [titleDraft, setTitleDraft] = useState('')
  const cancelRename = useRef(false)
  const canRename = autoTitle && onTitleChange !== undefined
  /** 窄屏详情是独立页面：进入后把焦点交给标题，读屏会先播报这是哪一条 */
  const titleRef = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (embedded) return
    titleRef.current?.focus()
  }, [embedded, entry.id])

  const kind = entry.kind ?? 'command'
  const isPrompt = kind === 'prompt'
  const kindWord = isPrompt ? 'Prompt' : '命令'
  // 行数与预览一致：只读实例如实保留正文，尾随换行就是多出一个空行（与编辑器相同）
  const lineCount = useMemo(
    () => entry.content.replace(/\r\n/g, '\n').split('\n').length,
    [entry.content],
  )
  const fillFields = useMemo(() => collectFillFields(entry.content, kind), [entry.content, kind])
  /** 待替换的处数：有占位符时主按钮换成「填充并复制」 */
  const pendingCount = useMemo(
    () => fillFields.reduce((sum, field) => sum + field.occurrences.length, 0),
    [fillFields],
  )
  const collection = collections.find((c) => c.id === entry.collectionId) ?? null
  const cloudMode = onMoveEntry !== undefined && onCreateCollection !== undefined

  // 换条目时重置表单与结果（渲染期重置模式：只跟随 entry.id）
  const [fillEntryId, setFillEntryId] = useState(entry.id)
  const [fillValues, setFillValues] = useState<Record<string, string>>(() =>
    lastVarValues(
      entry.id,
      fillFields.map((field) => field.key),
    ),
  )
  if (fillEntryId !== entry.id) {
    setFillEntryId(entry.id)
    setFillValues(
      lastVarValues(
        entry.id,
        fillFields.map((field) => field.key),
      ),
    )
    setFillState({ state: 'idle' })
    setFillOpen(false)
  }

  /**
   * 填充并复制：只影响复制出去的内容，条目原文与「已保存」状态都不动。
   * 失败时已填的值原样保留，并提供重试与可选中的结果文本。
   */
  const handleFillAndCopy = async () => {
    const filled = fillTemplate(entry.content, fillFields, fillValues, activeStrategy)
    const channel = await copyText(filled)
    if (channel === 'failed') {
      setFillState({ state: 'err', text: filled })
      return
    }
    if (rememberVars) {
      rememberVarValues(entry.id, fillValues)
      setHasMemory(true)
      onVarMemoryChange?.()
    }
    onUsed?.(entry.id)
    setFillState({ state: 'ok' })
    window.clearTimeout(fillTimer.current)
    fillTimer.current = window.setTimeout(
      () => setFillState((prev) => (prev.state === 'ok' ? { state: 'idle' } : prev)),
      COPY_FEEDBACK_MS,
    )
  }

  const menuEntries: MenuEntry[] = [
    {
      type: 'item',
      label: entry.pinned === true ? '取消置顶' : '置顶',
      onSelect: () => onTogglePin?.(entry.id),
    },
    ...(onToggleLocalOnly
      ? [
          {
            type: 'checkbox' as const,
            label: '仅本机（不同步）',
            checked: entry.localOnly === true,
            onSelect: () => onToggleLocalOnly(entry.id),
          },
        ]
      : []),
    ...(onKindChange
      ? [
          {
            type: 'item' as const,
            label: isPrompt ? '改为命令' : '改为 Prompt',
            onSelect: () => onKindChange(entry.id, isPrompt ? 'command' : 'prompt'),
          },
        ]
      : []),
    ...(cloudMode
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
          { type: 'item' as const, label: '新建收藏夹…', onSelect: () => setCreateOpen(true) },
        ]
      : []),
    { type: 'separator' },
    { type: 'item', label: '删除', danger: true, onSelect: () => setPendingDelete(true) },
  ]

  return (
    <article
      className={`detail ${embedded ? 'detail-embedded' : 'detail-page'}`}
      aria-label={`片段「${entry.title}」`}
    >
      {!embedded && (
        <header className="page-topbar">
          <button type="button" className="btn ghost" aria-label="返回片段列表" onClick={onBack}>
            <IconChevronLeft size={14} />
            片段库
          </button>
        </header>
      )}

      <header className="detail-head">
        <div className="detail-heading">
          <span className={`tag ${isPrompt ? 'kind-prompt' : 'kind-command'}`}>{kindWord}</span>
          {renaming ? (
            <input
              className="input detail-title-input"
              aria-label="片段标题"
              autoFocus
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => {
                if (cancelRename.current) {
                  cancelRename.current = false
                  return
                }
                setRenaming(false)
                onTitleChange?.(entry.id, titleDraft)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  e.currentTarget.blur()
                  return
                }
                if (e.key === 'Escape') {
                  e.preventDefault()
                  e.stopPropagation()
                  // Esc 只收起输入框，不提交（元素卸载时可能补发一次 blur）
                  cancelRename.current = true
                  setRenaming(false)
                }
              }}
            />
          ) : canRename ? (
            <button
              type="button"
              className="detail-title auto"
              title="点击补一个标题"
              aria-label={`点击补一个标题：${entry.title}`}
              ref={(el) => {
                titleRef.current = el
              }}
              onClick={() => {
                setTitleDraft(entry.title)
                setRenaming(true)
              }}
            >
              {entry.title}
            </button>
          ) : (
            <h1
              className="detail-title"
              title={entry.title}
              tabIndex={-1}
              ref={(el) => {
                titleRef.current = el
              }}
            >
              {entry.title}
            </h1>
          )}
          {/* 动作位置固定在标题行右侧：复制（主操作）、在编辑器中打开、⋯ */}
          <div className="detail-actions">
            <button
              type="button"
              className="btn ghost"
              aria-label="在编辑器中打开"
              onClick={() => onOpenInEditor(entry.id)}
              title="把这条片段放回编辑器（未保存的修改会先确认）"
            >
              <IconTerminal size={15} />
              <span className="detail-action-long" aria-hidden="true">
                在编辑器中打开
              </span>
              <span className="detail-action-short" aria-hidden="true">
                打开编辑器
              </span>
            </button>
            {pendingCount > 0 ? (
              <>
                <button type="button" className="btn ghost" onClick={() => onCopy(entry)}>
                  <IconCopy size={15} />
                  复制原文
                </button>
                <button type="button" className="btn primary" onClick={() => setFillOpen(true)}>
                  填充并复制
                </button>
              </>
            ) : (
              <button type="button" className="btn primary" onClick={() => onCopy(entry)}>
                <IconCopy size={15} />
                复制
              </button>
            )}
            <Menu label={`片段操作：「${entry.title}」`} entries={menuEntries} />
          </div>
        </div>
        <p className="detail-meta">
          {formatRelativeTime(entry.updatedAt)} · {languageLabel(entry.langId)} ·{' '}
          {entry.content.length} 字符 · {lineCount} 行
        </p>
        {(pendingCount > 0 || entry.pinned === true || entry.localOnly === true || syncLabel) && (
          <div className="detail-tags">
            {pendingCount > 0 && (
              <span className="tag pending" title="正文里还没替换的占位符">
                {pendingCount} 个待替换
              </span>
            )}
            {entry.pinned === true && (
              <span className="tag pinned">
                <IconPin size={10} />
                已置顶
              </span>
            )}
            {entry.localOnly === true && (
              <span className="tag local-only">
                <IconLock size={10} />
                仅本机
              </span>
            )}
            {entry.localOnly !== true && syncLabel && (
              <span
                className={`tag sync-tag ${
                  syncLabel === '已同步'
                    ? 'success'
                    : syncLabel === '同步失败'
                      ? 'danger'
                      : 'pending'
                }`}
              >
                {syncLabel}
              </span>
            )}
          </div>
        )}
        {entry.note && <p className="detail-note">{entry.note}</p>}
      </header>

      {/* 正文预览：只读 CodeMirror——语法高亮、占位符装饰、字号与折行都跟编辑器一致 */}
      <section className="detail-body-wrap" aria-label="片段内容">
        <div className="detail-body" tabIndex={0}>
          <SnippetPreview
            content={entry.content}
            kind={kind}
            langId={entry.langId}
            wrap={lineWrap ?? !isDesktop}
          />
        </div>
      </section>

      {/* 属性与同步详情默认折叠：绝大多数时候只需要标题、正文和复制 */}
      <details className="detail-props">
        <summary>属性与同步详情</summary>
        <dl className="props-grid">
          <div>
            <dt>类型</dt>
            <dd>{kindWord}</dd>
          </div>
          <div>
            <dt>语言</dt>
            <dd>{languageLabel(entry.langId)}</dd>
          </div>
          {cloudMode && (
            <div>
              <dt>收藏夹</dt>
              <dd>
                {collection ? (
                  <span className="collection-inline">
                    <ColorDot color={collection.color} size={8} />
                    {collection.name}
                  </span>
                ) : (
                  '未分类'
                )}
              </dd>
            </div>
          )}
          <div>
            <dt>标签</dt>
            <dd>
              {entry.tags && entry.tags.length > 0
                ? entry.tags.map((t) => `#${t}`).join('  ')
                : '无'}
            </dd>
          </div>
          <div>
            <dt>字符数</dt>
            <dd>{entry.content.length.toLocaleString('en-US')}</dd>
          </div>
          {syncLabel && entry.localOnly !== true && (
            <div>
              <dt>同步</dt>
              <dd>{syncLabel}</dd>
            </div>
          )}
          <div>
            <dt>创建</dt>
            <dd title={formatFullTime(entry.createdAt)}>{formatRelativeTime(entry.createdAt)}</dd>
          </div>
          <div>
            <dt>更新</dt>
            <dd title={formatFullTime(entry.updatedAt)}>{formatRelativeTime(entry.updatedAt)}</dd>
          </div>
          {(entry.usageCount ?? 0) > 0 && (
            <div>
              <dt>使用</dt>
              <dd>
                用过 {entry.usageCount} 次
                {entry.lastUsedAt ? ` · 最近 ${formatRelativeTime(entry.lastUsedAt)}` : ''}
              </dd>
            </div>
          )}
        </dl>
      </details>

      {/* 「填充并复制」：通用变量面板，片段库里直接打开；也可以从这里跳到编辑器继续填 */}
      {fillOpen && (
        <Dialog
          open
          onClose={() => setFillOpen(false)}
          title="填充变量"
          variant={isDesktop ? 'center' : 'sheet'}
          initialFocusRef={firstFieldRef}
        >
          <VariablesPanel
            framed={false}
            fields={fillFields}
            values={fillValues}
            onChange={(key, value) => setFillValues((prev) => ({ ...prev, [key]: value }))}
            previewText={fillTemplate(entry.content, fillFields, fillValues, activeStrategy)}
            fillState={fillState}
            onFillAndCopy={() => void handleFillAndCopy()}
            onCopyTemplate={() => onCopy(entry)}
            onOpenInEditor={() => {
              setFillOpen(false)
              onOpenInEditor(entry.id)
            }}
            unfilledStrategy={activeStrategy}
            onUnfilledStrategyChange={changeStrategy}
            remember={rememberVars}
            onRememberChange={(remember) => onRememberChange?.(remember)}
            hasMemory={hasMemory}
            onClearMemory={() => {
              clearVarValues()
              setHasMemory(false)
              onVarMemoryChange?.()
            }}
            onClose={() => setFillOpen(false)}
            firstFieldRef={firstFieldRef}
          />
        </Dialog>
      )}

      {/* 删除进回收站：统一确认框，保留天数来自部署配置 */}
      {pendingDelete && (
        <ConfirmDialog
          title={`删除「${entry.title}」？`}
          message={`这条${isPrompt ? ' Prompt ' : '命令'}会移入回收站，${retentionDays} 天内仍可恢复。`}
          confirmLabel="移入回收站"
          confirmAriaLabel={`确认删除「${entry.title}」`}
          onConfirm={() => {
            setPendingDelete(false)
            onDelete(entry.id)
          }}
          onClose={() => setPendingDelete(false)}
        />
      )}

      {/* 「新建收藏夹…」：创建成功后把这条片段直接移进去 */}
      {createOpen && (
        <CollectionFormDialog
          collection={null}
          defaultColor={nextColor(collections)}
          onClose={() => setCreateOpen(false)}
          onSubmit={async ({ name, color }) => {
            const created = await onCreateCollection?.(name, color)
            if (created) onMoveEntry?.(entry.id, created.id)
          }}
        />
      )}
    </article>
  )
}
