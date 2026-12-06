import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { getTabStops } from './Dialog'
import { IconChevronDown, IconMore } from './icons'

/**
 * 弹出菜单（「⋯」「＋ 新建」等）：一个触发按钮 + 一层浮层。
 *
 * 键盘：Enter / 空格 / ↓ 打开并把焦点交给第一项；↑↓ 与 Home / End 在项之间移动；
 * Esc 关闭并把焦点还给触发按钮；Tab / Shift+Tab 关闭菜单，焦点移到菜单之外的下 / 上一个停靠点
 * （菜单项本身不占 Tab 停靠点，与原生菜单一致）。点外部、滚动或缩放时收起。
 *
 * 浮层用 position: fixed，按触发按钮的矩形定位：列表是 overflow: auto 的滚动区，
 * 绝对定位会被裁掉；fixed 不受祖先 overflow 裁剪（祖先没有 transform）。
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
  /** 菜单页脚：小字说明（如「仅本机 · 不上传」），不可聚焦，样式上也不像菜单项 */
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

const estimateHeight = (count: number) => 40 + count * 36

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
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  /** 定位与归还焦点用的锚点：优先触发按钮，长按场景用传入的那一行 */
  const anchor = () => triggerRef.current ?? anchorRef?.current ?? null

  useLayoutEffect(() => {
    if (!open) return
    const triggerEl = anchor()
    const menu = menuRef.current
    if (!triggerEl || !menu) return
    const rect = triggerEl.getBoundingClientRect()
    const width = menu.offsetWidth || 220
    const height = menu.offsetHeight || estimateHeight(entries.length)
    const left =
      align === 'end'
        ? Math.min(Math.max(8, rect.right - width), Math.max(8, window.innerWidth - width - 8))
        : Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - width - 8))
    const below = rect.bottom + 6
    // 贴近视口底部时向上翻，浮层不会被窗口切掉
    const top = below + height > window.innerHeight - 8 ? Math.max(8, rect.top - height - 6) : below
    setPos({ top, left })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, entries.length, align])

  // 打开时把焦点送进菜单。浮层定位前是 visibility:hidden（不可聚焦），
  // 所以要等位置算出来（pos 就绪）再聚焦，否则 .focus() 会静默失败、焦点留在触发按钮上
  useEffect(() => {
    if (!open || pos === null) return
    menuRef.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus()
  }, [open, pos])

  // 点外部 / 滚动 / 缩放即收起
  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (menuRef.current?.contains(target) || anchor()?.contains(target)) return
      setOpen(false)
    }
    const close = () => setOpen(false)
    // 菜单自己内部滚动（收藏夹很多时）不算：只有页面在动才需要收起
    const onScroll = (e: Event) => {
      if (menuRef.current?.contains(e.target as Node)) return
      setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', onScroll, true)
    }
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
    const stops = getTabStops(document.body).filter((el) => !menuRef.current?.contains(el))
    const index = trigger ? stops.indexOf(trigger) : -1
    const next = backwards ? stops[index - 1] : index >= 0 ? stops[index + 1] : undefined
    ;(next ?? trigger)?.focus()
  }

  const pick = (onSelect: () => void) => {
    onSelect()
    close(true)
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
          onClick={() => setOpen((prev) => !prev)}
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
          className="menu"
          role="menu"
          aria-label={menuLabel ?? label}
          style={{
            top: pos?.top ?? 0,
            left: pos?.left ?? 0,
            visibility: pos ? 'visible' : 'hidden',
          }}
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
