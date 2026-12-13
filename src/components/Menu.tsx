import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { getTabStops } from '../utils/focus'
import { IconChevronDown, IconMore } from './icons'

/**
 * 弹出菜单（「⋯」「＋ 新建」等）：一个触发按钮 + 一层浮层。
 *
 * 键盘：Enter / 空格 / ↓ 打开并把焦点交给第一项；↑↓ 与 Home / End 在项之间移动；
 * Esc 关闭并把焦点还给触发按钮；Tab / Shift+Tab 关闭菜单，焦点移到菜单之外的下 / 上一个停靠点
 * （菜单项本身不占 Tab 停靠点，与原生菜单一致）。点外部、滚动或缩放时收起。
 *
 * 浮层是原生 Popover（top layer）：不受祖先 overflow / transform 裁剪，点外关闭与 Esc 由浏览器负责。
 * 位置用 CSS anchor positioning（position-area + position-try-fallbacks）贴着触发按钮；
 * 不支持 anchor positioning 的浏览器退回贴底的固定浮层（见 dialog.css 的 @supports）。
 */
export type MenuEntry =
  | {
      type: 'item'
      label: string
      onSelect: () => void
      icon?: ReactNode
      /** 危险动作：红色文字 */
      danger?: boolean
      /** 右侧的补充说明（计数等），不进按钮的主文案 */
      hint?: ReactNode
    }
  /**
   * 外链条目（如仓库入口）：渲染成真正的 <a>，中键 / Ctrl+点击也能用。
   * 仍是 role="menuitem"，所以方向键、Home / End 的既有逻辑不用改。
   */
  | { type: 'link'; label: string; href: string; icon?: ReactNode }
  | {
      type: 'checkbox' | 'radio'
      label: string
      checked: boolean
      onSelect: () => void
      icon?: ReactNode
      hint?: ReactNode
    }
  | { type: 'heading'; label: string }
  | { type: 'separator' }
  /** 只读的信息块（账号邮箱、隐私说明）：不可聚焦，不参与方向键导航 */
  | { type: 'info'; content: ReactNode }
  /** 菜单页脚：小字说明（如云端保存位置），不可聚焦，样式上也不像菜单项 */
  | { type: 'footer'; content: ReactNode }

export interface MenuProps {
  /** 触发按钮的无障碍名称，同时作为菜单的名称（如「更多操作：「curl 命令」」） */
  label: string
  entries: MenuEntry[]
  /** 触发按钮的内容；不传则是一枚「⋯」 */
  trigger?: ReactNode
  triggerClassName?: string
  /** 触发按钮上的 title（补充快捷键或说明） */
  triggerTitle?: string
  /** 浮层自己的名称；不传则与触发按钮同名（触发按钮要念出当前状态时用） */
  menuLabel?: string
  /** 浮层靠左还是靠右对齐触发按钮；默认右对齐（按钮通常在行尾） */
  align?: 'start' | 'end'
  disabled?: boolean
  /**
   * 受控打开状态（长按行打开菜单时用）：传了就由调用方决定开合，
   * 不传则内部自管。不渲染触发按钮时必须配合 open / onOpenChange 使用。
   */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** 不渲染触发按钮（窄屏行尾换成复制按钮，其余操作改长按） */
  hideTrigger?: boolean
  /** 触发按钮不渲染时用来定位浮层与归还焦点的锚点（长按的那一行） */
  anchorRef?: React.RefObject<HTMLElement | null>
}

export function Menu({
  label,
  entries,
  trigger,
  triggerClassName = 'btn ghost icon',
  triggerTitle,
  menuLabel,
  align = 'end',
  disabled = false,
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
  anchorRef,
}: MenuProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false)
  const open = controlledOpen ?? uncontrolledOpen
  const setOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const value = typeof next === 'function' ? next(open) : next
    if (controlledOpen === undefined) setUncontrolledOpen(value)
    onOpenChange?.(value)
  }
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  /** 定位与归还焦点用的锚点：优先触发按钮，长按场景用传入的那一行 */
  const anchor = () => triggerRef.current ?? anchorRef?.current ?? null

  /** 每个菜单一个唯一的 anchor-name（useId 可能带冒号，CSS ident 里要洗掉） */
  const menuId = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const anchorName = `--vp-menu-${menuId}`
  /** 灯箱关闭如果是「再次点触发按钮」造成的，onClick 不要再把它打开 */
  const pointerInsideTrigger = useRef(false)
  const closedByTrigger = useRef(false)

  const isPopoverOpen = (menu: HTMLElement): boolean => {
    try {
      return menu.matches(':popover-open')
    } catch {
      // jsdom 没有 :popover-open；桩用 data-popover-open 记录状态
      return menu.hasAttribute('data-popover-open')
    }
  }

  // 打开：把锚点与浮层关联起来，然后 showPopover + 焦点交给第一项
  useLayoutEffect(() => {
    if (!open) return
    const triggerEl = anchor()
    const menu = menuRef.current
    if (!menu) return
    triggerEl?.style.setProperty('anchor-name', anchorName)
    menu.style.setProperty('position-anchor', anchorName)
    if (typeof menu.showPopover === 'function' && !isPopoverOpen(menu)) {
      try {
        menu.showPopover()
      } catch {
        /* 已经在 top layer 里：忽略 */
      }
    }
    menu.querySelector<HTMLElement>('[role^="menuitem"]')?.focus()
    return () => {
      if (typeof menu.hidePopover === 'function') {
        try {
          menu.hidePopover()
        } catch {
          /* 已关闭：忽略 */
        }
      }
      triggerEl?.style.removeProperty('anchor-name')
    }
    // 只在打开 / 关闭时执行：entries 变化不重新 showPopover
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, anchorName])

  // 浏览器灯箱关闭（点外 / Esc）后同步 React 状态
  useEffect(() => {
    if (!open) return
    const menu = menuRef.current
    if (!menu) return
    const onToggle = (event: Event) => {
      const newState = (event as Event & { newState?: string }).newState
      // jsdom 的桩没有 newState，用 data-popover-open 判断是否真的关上了
      if (newState !== 'closed' && isPopoverOpen(menu)) return
      if (pointerInsideTrigger.current) {
        closedByTrigger.current = true
        window.setTimeout(() => {
          closedByTrigger.current = false
        }, 400)
      }
      // 焦点还在菜单里（Esc）才还给触发按钮；点外关闭时焦点在用户点的地方
      const active = document.activeElement
      const focusInside = active instanceof HTMLElement && menu.contains(active)
      setOpen(false)
      if (focusInside) anchor()?.focus()
    }
    menu.addEventListener('toggle', onToggle)
    return () => menu.removeEventListener('toggle', onToggle)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const items = () =>
    Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])

  const close = (refocusTrigger: boolean) => {
    setOpen(false)
    if (refocusTrigger) anchor()?.focus()
  }

  /** 关闭并把焦点移到菜单之外：Tab 去下一个停靠点，Shift+Tab 去上一个（也就是触发按钮） */
  const tabOut = (backwards: boolean) => {
    const trigger = anchor()
    setOpen(false)
    // 菜单在 dialog 里时，Tab 只应在 dialog 内部循环；否则会落到被 inert 的背景上
    const scope = menuRef.current?.closest<HTMLElement>('dialog[open]') ?? document.body
    const stops = getTabStops(scope).filter((el) => !menuRef.current?.contains(el))
    const index = trigger ? stops.indexOf(trigger) : -1
    const next = backwards ? stops[index - 1] : index >= 0 ? stops[index + 1] : undefined
    ;(next ?? trigger)?.focus()
  }

  const pick = (onSelect: () => void) => {
    // 先把焦点还给触发按钮，再执行动作：如果动作会打开原生 dialog，
    // showModal() 记下的「打开前焦点」就是触发按钮，关闭后浏览器会正确归还。
    // 反过来做的话记下的是即将被卸载的菜单项，关闭后焦点会掉到 body。
    close(true)
    onSelect()
  }

  return (
    <span className="menu-wrap">
      {!hideTrigger && (
        <button
          ref={triggerRef}
          type="button"
          className={triggerClassName}
          aria-label={label}
          aria-haspopup="menu"
          aria-expanded={open}
          title={triggerTitle}
          disabled={disabled}
          onPointerEnter={() => {
            pointerInsideTrigger.current = true
          }}
          onPointerLeave={() => {
            pointerInsideTrigger.current = false
          }}
          onClick={() => {
            // 刚被这个触发按钮点外关闭：这次 click 不再重新打开
            if (closedByTrigger.current) {
              closedByTrigger.current = false
              return
            }
            setOpen((prev) => !prev)
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || (e.key === 'ArrowUp' && !open)) {
              e.preventDefault()
              setOpen(true)
            }
          }}
        >
          {trigger ?? <IconMore size={16} />}
        </button>
      )}
      {open && (
        <div
          ref={menuRef}
          id={menuId}
          className="menu"
          role="menu"
          aria-label={menuLabel ?? label}
          data-align={align}
          {...({ popover: 'auto' } as Record<string, string>)}
          onKeyDown={(e) => {
            const all = items()
            const current = all.indexOf(document.activeElement as HTMLElement)
            if (e.key === 'Escape') {
              e.stopPropagation()
              close(true)
              return
            }
            if (e.key === 'Tab') {
              e.preventDefault()
              tabOut(e.shiftKey)
              return
            }
            let next = -1
            if (e.key === 'ArrowDown') next = (current + 1) % all.length
            else if (e.key === 'ArrowUp') next = (current - 1 + all.length) % all.length
            else if (e.key === 'Home') next = 0
            else if (e.key === 'End') next = all.length - 1
            if (next >= 0) {
              e.preventDefault()
              all[next]?.focus()
            }
          }}
          // 焦点以别的方式离开菜单时也收起（不抢回焦点）
          onBlur={(e) => {
            const to = e.relatedTarget as Node | null
            if (to && !e.currentTarget.contains(to) && to !== triggerRef.current) setOpen(false)
          }}
        >
          {entries.map((entry, i) => {
            if (entry.type === 'separator')
              return <div key={i} className="menu-sep" role="separator" />
            if (entry.type === 'heading')
              return (
                <div key={i} className="menu-heading">
                  {entry.label}
                </div>
              )
            if (entry.type === 'info')
              return (
                <div key={i} className="menu-info">
                  {entry.content}
                </div>
              )
            if (entry.type === 'footer')
              return (
                <div key={i} className="menu-foot">
                  {entry.content}
                </div>
              )
            if (entry.type === 'link') {
              return (
                <a
                  key={i}
                  role="menuitem"
                  tabIndex={-1}
                  className="menu-item"
                  href={entry.href}
                  target="_blank"
                  rel="noreferrer noopener"
                  // 先把焦点还给触发按钮，再让浏览器执行默认动作（新窗口）
                  onClick={() => close(true)}
                >
                  {entry.icon && <span className="menu-icon">{entry.icon}</span>}
                  <span className="menu-label">{entry.label}</span>
                </a>
              )
            }
            if (entry.type === 'item') {
              return (
                <button
                  key={i}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  className={`menu-item ${entry.danger ? 'danger' : ''}`}
                  onClick={() => pick(entry.onSelect)}
                >
                  {entry.icon && <span className="menu-icon">{entry.icon}</span>}
                  <span className="menu-label">{entry.label}</span>
                  {entry.hint !== undefined && <span className="menu-hint">{entry.hint}</span>}
                </button>
              )
            }
            return (
              <button
                key={i}
                type="button"
                role={`menuitem${entry.type}`}
                aria-checked={entry.checked}
                tabIndex={-1}
                className={`menu-item checkable ${entry.checked ? 'on' : ''}`}
                onClick={() => pick(entry.onSelect)}
              >
                <span className="menu-icon" aria-hidden="true">
                  {entry.icon ?? (
                    <span className={`menu-check ${entry.type === 'radio' ? 'radio' : ''}`} />
                  )}
                </span>
                <span className="menu-label">{entry.label}</span>
                {entry.hint !== undefined && <span className="menu-hint">{entry.hint}</span>}
              </button>
            )
          })}
        </div>
      )}
    </span>
  )
}

/** 「＋ 新建」：新建命令 / 新建 Prompt 共用的入口（全局导航用它） */
export function NewMenu({
  onNewCommand,
  onNewPrompt,
  onClearEditor,
  withLabel = true,
}: {
  onNewCommand: () => void
  onNewPrompt: () => void
  /** 「清空编辑器」放在分隔线之后：破坏性动作离开主操作区，仍走确认框 */
  onClearEditor?: () => void
  /** 窄屏导航里只放不下文字时关掉 */
  withLabel?: boolean
}) {
  return (
    <Menu
      label="新建"
      triggerClassName={withLabel ? 'btn outline menu-trigger has-text' : 'btn ghost icon'}
      trigger={
        withLabel ? (
          <>
            新建
            <IconChevronDown size={12} />
          </>
        ) : undefined
      }
      triggerTitle="新建命令或 Prompt"
      entries={[
        { type: 'item', label: '新建命令', onSelect: onNewCommand },
        { type: 'item', label: '新建 Prompt', onSelect: onNewPrompt },
        ...(onClearEditor
          ? [
              { type: 'separator' as const },
              {
                type: 'item' as const,
                label: '清空编辑器',
                danger: true,
                onSelect: onClearEditor,
              },
            ]
          : []),
      ]}
    />
  )
}
