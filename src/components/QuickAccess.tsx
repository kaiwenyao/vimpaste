import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Dialog } from './Dialog'
import type { Snippet } from '../storage/snippets'
import { hasFillFields } from '../utils/fill'
import { IconPlus, IconSearch } from './icons'

export interface QuickAccessProps {
  open: boolean
  onClose: () => void
  /** 全部已保存片段（不做类型 / 收藏夹筛选：快速取用要的是「随手拿到」） */
  entries: Snippet[]
  onNewCommand: () => void
  onNewPrompt: () => void
  /** 直接复制原文（没有可填占位符时） */
  onCopy: (entry: Snippet) => void
  /** 有占位符：进入「填充并复制」 */
  onFillAndCopy: (entry: Snippet) => void
  onOpenInEditor: (id: string) => void
}

/** 面板里最多列出这么多条结果：关键词已经把范围收窄了，再多也只是拖慢渲染 */
const MAX_RESULTS = 50

type NewItem = { kind: 'new'; label: string; run: () => void }
type QuickItem = NewItem | { kind: 'snippet'; entry: Snippet }

/**
 * 快速取用面板（Ctrl/Cmd+K）：不离开当前页面就能搜一条片段并复制走。
 *
 * - 输入关键词按标题、正文、备注过滤；
 * - 第一行固定是「新建命令」和「新建 Prompt」，不随关键词消失；
 * - ↑ / ↓ 选择，Enter 复制（有可填占位符时进入「填充并复制」），Shift+Enter 在编辑器中打开。
 *
 * 焦点始终留在输入框里：选项用 aria-activedescendant 指向，读屏会播报当前选中项。
 */
export function QuickAccess({
  open,
  onClose,
  entries,
  onNewCommand,
  onNewPrompt,
  onCopy,
  onFillAndCopy,
  onOpenInEditor,
}: QuickAccessProps) {
  const listId = useId()
  const inputRef = useRef<HTMLInputElement | null>(null)
  // 每次打开都从空关键词开始（渲染期按 open 重置，不多一次 effect）。
  // active = null 表示「还没手动移动过」，选中项跟随默认位置。
  const [state, setState] = useState<{ open: boolean; query: string; active: number | null }>({
    open: false,
    query: '',
    active: null,
  })
  if (state.open !== open) setState({ open, query: '', active: null })
  const { query, active } = state

  const newItems: NewItem[] = useMemo(
    () => [
      { kind: 'new', label: '新建命令', run: onNewCommand },
      { kind: 'new', label: '新建 Prompt', run: onNewPrompt },
    ],
    [onNewCommand, onNewPrompt],
  )

  /** 最近用过的在前（置顶仍优先）：快速取用要的是「随手拿到刚才那条」 */
  const recent = useMemo(() => {
    const compare = (a: Snippet, b: Snippet) =>
      (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0) || b.updatedAt - a.updatedAt
    return [
      ...entries.filter((e) => e.pinned).sort(compare),
      ...entries.filter((e) => !e.pinned).sort(compare),
    ]
  }, [entries])

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list =
      q === ''
        ? recent
        : recent.filter(
            (e) =>
              e.title.toLowerCase().includes(q) ||
              e.content.toLowerCase().includes(q) ||
              (e.note ?? '').toLowerCase().includes(q),
          )
    return list.slice(0, MAX_RESULTS)
  }, [recent, query])

  const items: QuickItem[] = useMemo(
    () => [...newItems, ...matches.map((entry): QuickItem => ({ kind: 'snippet', entry }))],
    [newItems, matches],
  )
  /**
   * 默认选中项：空关键词时停在第一行的「新建命令」；
   * 输了关键词就落到第一条匹配结果上——「搜完直接回车」拿到的应该是那条片段，而不是新建。
   */
  const defaultIndex = query.trim() !== '' && matches.length > 0 ? newItems.length : 0
  const activeIndex = Math.min(active ?? defaultIndex, items.length - 1)
  const activeId = `${listId}-opt-${activeIndex}`

  // 选中项滚进可视区（列表比面板高时）
  useEffect(() => {
    if (!open) return
    document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' })
  }, [open, activeId])

  const activate = (item: QuickItem | undefined, openInEditor: boolean) => {
    if (!item) return
    // 先收起面板：后续动作可能自己再开对话框（填充 / 未保存确认）
    onClose()
    if (item.kind === 'new') {
      item.run()
      return
    }
    if (openInEditor) {
      onOpenInEditor(item.entry.id)
      return
    }
    const kind = item.entry.kind ?? 'command'
    if (hasFillFields(kind, item.entry.content)) onFillAndCopy(item.entry)
    else onCopy(item.entry)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setState((prev) => ({ ...prev, active: (activeIndex + 1) % items.length }))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setState((prev) => ({ ...prev, active: (activeIndex - 1 + items.length) % items.length }))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      activate(items[activeIndex], e.shiftKey)
    }
  }
  const optionId = (index: number) => `${listId}-opt-${index}`

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="快速取用"
      closeLabel="关闭快速取用"
      initialFocusRef={inputRef}
      className="quick-access"
    >
      <div className="quick-field">
        <IconSearch size={14} />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={activeId}
          aria-autocomplete="list"
          aria-label="搜索片段"
          placeholder="搜索标题、正文、备注"
          value={query}
          onChange={(e) => setState({ open, query: e.target.value, active: null })}
          onKeyDown={onKeyDown}
        />
      </div>

      <ul id={listId} role="listbox" aria-label="快速取用结果" className="quick-list">
        {/* 第一行固定：新建命令 / 新建 Prompt（role=presentation 让两个选项直接归 listbox 所有） */}
        <li role="presentation" className="quick-new-row">
          {newItems.map((item, index) => (
            <div
              key={item.label}
              id={optionId(index)}
              role="option"
              aria-selected={activeIndex === index}
              className={`quick-option quick-new ${activeIndex === index ? 'active' : ''}`}
              // mousedown 上拦默认行为：焦点留在输入框里，方向键与回车接着用
              onMouseDown={(e) => {
                e.preventDefault()
                activate(item, e.shiftKey)
              }}
            >
              <IconPlus size={13} />
              <span className="quick-label">{item.label}</span>
            </div>
          ))}
        </li>

        {matches.length === 0 ? (
          <li role="presentation" className="quick-empty">
            没有匹配「{query.trim()}」的片段
          </li>
        ) : (
          matches.map((entry, i) => {
            const index = newItems.length + i
            const kind = entry.kind ?? 'command'
            return (
              <li
                key={entry.id}
                id={optionId(index)}
                role="option"
                aria-selected={activeIndex === index}
                className={`quick-option ${activeIndex === index ? 'active' : ''}`}
                onMouseDown={(e) => {
                  e.preventDefault()
                  activate({ kind: 'snippet', entry }, e.shiftKey)
                }}
              >
                <span className={`tag ${kind === 'prompt' ? 'kind-prompt' : 'kind-command'}`}>
                  {kind === 'prompt' ? 'Prompt' : '命令'}
                </span>
                <span className="quick-label">
                  <span className="quick-title truncate">{entry.title}</span>
                  <span className="quick-preview truncate">
                    {entry.note ?? entry.content.split('\n')[0]}
                  </span>
                </span>
              </li>
            )
          })
        )}
      </ul>

      <p className="quick-hint">
        <kbd>↑</kbd>
        <kbd>↓</kbd> 选择 · <kbd>Enter</kbd> 复制 · <kbd>Shift+Enter</kbd> 在编辑器中打开 ·{' '}
        <kbd>Esc</kbd> 关闭
      </p>
    </Dialog>
  )
}
