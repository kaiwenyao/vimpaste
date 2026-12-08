import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { SNIPPET_TITLE_MAX_CHARS } from '../storage/snippets'

export interface SaveNamePopoverProps {
  /** 建议标题（Esc 或没改就保存时用它，并记为自动生成） */
  suggestedTitle: string
  /** 输入框的初值：属性面板里已经起过草稿标题就优先用它；默认同建议标题 */
  initialTitle?: string
  /** 登录版：同一次保存里选去向，不再另起一个弹窗 */
  loggedIn: boolean
  localOnly: boolean
  onLocalOnlyChange: (localOnly: boolean) => void
  /** 片段库已满时的说明（会清退哪条 / 全部置顶所以无法保存）；未满为 null */
  evictionNote: string | null
  /** 片段库已满且全部置顶：这次存不进去，只留取消 */
  blocked: boolean
  /** 片段库已满、这次保存会清退一条：按钮才说「移入回收站并保存」；没满就只是「保存」 */
  willEvict: boolean
  /** 匿名版清退会移入回收站（30 天内可恢复）；登录版缓存仍是直接丢弃 */
  evictsToTrash: boolean
  /** 回车 / 点「保存」：按输入框里的标题保存 */
  onSave: (title: string) => void
  /** 点「取消」或点在别处：不保存，回到编辑 */
  onCancel: () => void
  /** below = 桌面上下文栏的保存按钮下方；above = 窄屏底部动作条的上方 */
  placement: 'below' | 'above'
  /** 保存按钮外层的定位容器：popover 用它作为 anchor */
  anchorRef: RefObject<HTMLElement | null>
}

/**
 * 首次保存时的轻量命名框（docs/ui-ux-optimization.md §8）：
 * 贴在保存按钮旁，不遮挡正文、不做必填弹窗。
 *
 * - 预填建议标题，打开即全选；
 * - 回车保存；Esc 也保存——用的是建议标题（不打断「存了就走」的节奏）；
 * - 点「取消」或点在框外：不保存，继续编辑。
 * 登录版的保存去向与片段库已满的提示都并进这一个框，不再连弹两次。
 */
export function SaveNamePopover({
  suggestedTitle,
  initialTitle,
  loggedIn,
  localOnly,
  onLocalOnlyChange,
  evictionNote,
  blocked,
  willEvict,
  evictsToTrash,
  onSave,
  onCancel,
  placement,
  anchorRef,
}: SaveNamePopoverProps) {
  const [value, setValue] = useState(initialTitle ?? suggestedTitle)
  const boxRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const cancelRef = useRef<HTMLButtonElement | null>(null)
  const anchorName = `--vp-save-name-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  /** 保存 / 取消 / Esc 引起的关闭不再当成「点在外面」 */
  const dismissedByAction = useRef(false)

  const isPopoverOpen = (el: HTMLElement): boolean => {
    try {
      return el.matches(':popover-open')
    } catch {
      return el.hasAttribute('data-popover-open')
    }
  }

  // 打开：锚定保存按钮 → showPopover → 聚焦输入框（全部置顶时聚焦取消）
  useLayoutEffect(() => {
    const anchor = anchorRef.current
    const box = boxRef.current
    if (!box) return
    anchor?.style.setProperty('anchor-name', anchorName)
    box.style.setProperty('position-anchor', anchorName)
    if (typeof box.showPopover === 'function' && !isPopoverOpen(box)) {
      try {
        box.showPopover()
      } catch {
        /* 已经在 top layer 里：忽略 */
      }
    }
    if (blocked) {
      cancelRef.current?.focus()
    } else {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
    return () => {
      if (typeof box.hidePopover === 'function') {
        try {
          box.hidePopover()
        } catch {
          /* 已关闭：忽略 */
        }
      }
      anchor?.style.removeProperty('anchor-name')
    }
    // 只在挂载 / blocked 变化时执行
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocked, anchorName])

  // 点击框外：popover 自动关闭；同步 onCancel
  useEffect(() => {
    const box = boxRef.current
    if (!box) return
    const onToggle = (event: Event) => {
      const newState = (event as Event & { newState?: string }).newState
      if (newState !== 'closed' && isPopoverOpen(box)) return
      if (!dismissedByAction.current) {
        dismissedByAction.current = true
        onCancel()
      }
    }
    box.addEventListener('toggle', onToggle)
    return () => box.removeEventListener('toggle', onToggle)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const finish = (action: 'save' | 'cancel', title?: string) => {
    dismissedByAction.current = true
    if (action === 'save' && title !== undefined) onSave(title)
    else onCancel()
  }

  return (
    <div
      className="save-name-popover"
      ref={boxRef}
      role="group"
      aria-label="给这条片段起个标题"
      data-placement={placement}
      {...({ popover: 'auto' } as Record<string, string>)}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.preventDefault()
        e.stopPropagation()
        if (blocked) finish('cancel')
        else finish('save', suggestedTitle)
      }}
    >
      <label className="field-label" htmlFor="save-name-input">
        标题
      </label>
      <input
        id="save-name-input"
        ref={inputRef}
        type="text"
        className="input"
        aria-label="片段标题"
        maxLength={SNIPPET_TITLE_MAX_CHARS}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (blocked) {
            // 全部置顶时没有可清退的条目：回车不保存，Esc 收起
            if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              finish('cancel')
            }
            return
          }
          if (e.key === 'Enter') {
            e.preventDefault()
            e.stopPropagation()
            finish('save', value)
            return
          }
          if (e.key === 'Escape') {
            // Esc 也保存：用的是建议标题
            e.preventDefault()
            e.stopPropagation()
            finish('save', suggestedTitle)
          }
        }}
      />
      <p className="field-hint">回车保存 · Esc 用建议标题保存</p>

      {loggedIn && (
        <fieldset className="choice-group compact">
          <legend className="field-hint">保存去向（之后可在详情里改成「仅本机」）</legend>
          <label className="choice">
            <input
              type="radio"
              name="save-destination"
              value="sync"
              checked={!localOnly}
              onChange={() => onLocalOnlyChange(false)}
            />
            <span className="choice-text">
              <span className="choice-label">同步到我的服务器</span>
            </span>
          </label>
          <label className="choice">
            <input
              type="radio"
              name="save-destination"
              value="local"
              checked={localOnly}
              onChange={() => onLocalOnlyChange(true)}
            />
            <span className="choice-text">
              <span className="choice-label">仅本机</span>
            </span>
          </label>
        </fieldset>
      )}

      {evictionNote !== null && (
        <p className="warn-note" role="note">
          {evictionNote}
        </p>
      )}

      <div className="popover-actions">
        {!blocked && (
          <button type="button" className="btn primary sm" onClick={() => finish('save', value)}>
            {loggedIn
              ? localOnly
                ? '仅保存在本机'
                : '保存并同步'
              : !willEvict
                ? '保存'
                : evictsToTrash
                  ? '移入回收站并保存'
                  : '移除最早的一条并保存'}
          </button>
        )}
        <button
          ref={cancelRef}
          type="button"
          className="btn ghost sm"
          onClick={() => finish('cancel')}
        >
          取消
        </button>
      </div>
    </div>
  )
}
