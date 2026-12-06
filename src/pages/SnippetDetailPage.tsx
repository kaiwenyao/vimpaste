import { useMemo, useRef, useState, type ReactNode } from 'react'
import { languageLabel } from '../detection/language'
import type { ApiCollection } from '../cloud/api'
import type { Snippet, SnippetKind } from '../storage/snippets'
import { formatFullTime, formatRelativeTime } from '../utils/time'
import { nextColor } from '../utils/collections'
import { CollectionFormDialog, ColorDot } from '../components/CollectionDialogs'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Menu } from '../components/Menu'
import type { MenuEntry } from '../components/Menu'
import { IconChevronLeft, IconCopy, IconLock, IconPin, IconTerminal } from '../components/icons'

/**
 * Prompt 预览里的变量名（{{host}}）与行内代码（`code`）用等宽：与编辑器里的显示一致。
 * 按这两类记号切片，其余原样输出；纯文本不会被当成 HTML。
 */
function renderLine(line: string, isPrompt: boolean): ReactNode {
  if (!isPrompt) return line
  const parts = line.split(/(\{\{[^{}]+\}\}|`[^`]+`)/g)
  if (parts.length === 1) return line
  return parts.map((part, i) =>
    /^\{\{|^`/.test(part) ? (
      <code key={i} className="detail-code">
        {part}
      </code>
    ) : (
      part
    ),
  )
}

/** 正文只渲染前这么多行：超长片段在编辑器里看，详情页不铺几千行 DOM */
const PREVIEW_MAX_LINES = 500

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
  onBack?: () => void
  onOpenInEditor: (id: string) => void
  onCopy: (entry: Snippet) => void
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
 * 动作只有三个位置固定的入口：复制、在编辑器中打开、⋯（置顶 / 去向 / 收藏夹 / 删除）。
 */
export function SnippetDetailPage({
  entry,
  embedded = false,
  collections = [],
  syncLabel = null,
  retentionDays,
  onBack,
  onOpenInEditor,
  onCopy,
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
  /** 自动标题：点一下就地补一个标题（回车 / 失焦提交，Esc 放弃） */
  const [renaming, setRenaming] = useState(false)
  const [titleDraft, setTitleDraft] = useState('')
  const cancelRename = useRef(false)
  const canRename = autoTitle && onTitleChange !== undefined

  const kind = entry.kind ?? 'command'
  const isPrompt = kind === 'prompt'
  const kindWord = isPrompt ? 'Prompt' : '命令'
  // 行数按逻辑行算：末尾那个换行是「这一行结束了」，不再多算一个空行
  const lines = useMemo(() => {
    const all = entry.content.replace(/\r\n/g, '\n').split('\n')
    return all.length > 1 && all[all.length - 1] === '' ? all.slice(0, -1) : all
  }, [entry.content])
  const truncated = lines.length > PREVIEW_MAX_LINES
  const shown = truncated ? lines.slice(0, PREVIEW_MAX_LINES) : lines
  const collection = collections.find((c) => c.id === entry.collectionId) ?? null
  const cloudMode = onMoveEntry !== undefined && onCreateCollection !== undefined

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
              onClick={() => {
                setTitleDraft(entry.title)
                setRenaming(true)
              }}
            >
              {entry.title}
            </button>
          ) : (
            <h1 className="detail-title" title={entry.title}>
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
            <button type="button" className="btn primary" onClick={() => onCopy(entry)}>
              <IconCopy size={15} />
              复制
            </button>
            <Menu label={`片段操作：「${entry.title}」`} entries={menuEntries} />
          </div>
        </div>
        <p className="detail-meta">
          {formatRelativeTime(entry.updatedAt)} · {languageLabel(entry.langId)} ·{' '}
          {entry.content.length} 字符 · {lines.length} 行
        </p>
        {(entry.pinned === true || entry.localOnly === true || syncLabel) && (
          <div className="detail-tags">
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

      {/* 正文预览：命令 = 等宽 + 行号；Prompt = 无衬线 + 自动折行（不显示行号） */}
      <section className="detail-body-wrap" aria-label="片段内容">
        <div className={`detail-body ${isPrompt ? 'is-prompt' : 'is-command'}`} tabIndex={0}>
          {shown.map((line, i) => (
            <span key={i} className="detail-line">
              {!isPrompt && (
                <span className="detail-ln" aria-hidden="true">
                  {i + 1}
                </span>
              )}
              <span className="detail-text">
                {line === '' ? '\u200b' : renderLine(line, isPrompt)}
              </span>
            </span>
          ))}
        </div>
        {truncated && (
          <p className="detail-truncated">
            仅显示前 {PREVIEW_MAX_LINES} 行（共 {lines.length} 行）。
            <button type="button" className="btn ghost sm" onClick={() => onOpenInEditor(entry.id)}>
              在编辑器中查看全部
            </button>
          </p>
        )}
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
        </dl>
      </details>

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
