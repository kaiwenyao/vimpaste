import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { SNIPPET_TITLE_MAX_CHARS } from '../storage/snippets'

export interface SaveNamePopoverProps {
  /** 建议标题（Esc 或没改就保存时用它，并记为自动生成） */
  suggestedTitle: string
  /** 输入框的初值：属性面板里已经起过草稿标题就优先用它；默认同建议标题 */
  initialTitle?: string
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
  onSave,
  onCancel,
  placement,
  anchorRef,
}: SaveNamePopoverProps) {
  const [value, setValue] = useState(initialTitle ?? suggestedTitle)
  const boxRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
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
    inputRef.current?.focus()
    inputRef.current?.select()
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
  }, [anchorName])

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
        finish('save', suggestedTitle)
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

      <div className="popover-actions">
        <button type="button" className="btn primary sm" onClick={() => finish('save', value)}>
          保存
        </button>
        <button type="button" className="btn ghost sm" onClick={() => finish('cancel')}>
          取消
        </button>
      </div>
    </div>
  )
}
