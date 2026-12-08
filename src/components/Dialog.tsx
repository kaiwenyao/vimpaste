import {
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useReducer,
  useRef,
} from 'react'
import { createPortal } from 'react-dom'
import { getTabStops } from '../utils/focus'
import { IconClose } from './icons'

export interface DialogProps {
  open: boolean
  onClose: () => void
  title: string
  closeLabel?: string
  children: ReactNode
  /**
   * 打开时的初始焦点（「按任务设置初始焦点」）：危险确认指向「取消」，
   * 表单指向第一个字段。不传则落在正文区的第一个可聚焦元素。
   */
  initialFocusRef?: RefObject<HTMLElement | null>
  /** 对话框完全关闭之后的通知：触发元素已不存在时，调用方在这里决定焦点去哪 */
  onClosed?: () => void
  /**
   * sheet = 贴底部的面板（窄屏上的「属性」「填充变量」）：焦点策略与居中弹窗完全一致，
   * 只是贴着安全区、独立滚动，方便软键盘出现时继续填写。
   */
  variant?: 'center' | 'sheet'
  /** 额外挂在弹窗容器上的类名 */
  className?: string
}

/** 浏览器是否支持让 top-layer 元素播放退场动画（不支持时立即卸载，测试环境也走这条路） */
function supportsDiscreteTopLayer(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('transition-behavior', 'allow-discrete')
  )
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/**
 * 通用对话框：原生 `<dialog>` + `showModal()`。
 *
 * 平台负责的部分（不再手写）：
 * - top layer、`::backdrop`、背景 inert、焦点限制在弹窗内；
 * - `Esc` / 返回手势的关闭请求（`cancel` 事件）；
 * - 关闭后把焦点交还给打开它的元素。
 *
 * 这里只负责：把 React 的 `open` 映射到 `showModal()` / `close()`、初始焦点、
 * 点遮罩关闭（`closedby="any"`，Safari 用指针位置兜底）以及退场动画结束后的卸载。
 *
 * 一律 portal 到 <body>：遮罩天然铺满视口，也不受调用位置的内容列布局影响。
 */
export function Dialog({
  open,
  onClose,
  title,
  closeLabel = '关闭',
  children,
  initialFocusRef,
  onClosed,
  variant = 'center',
  className = '',
}: DialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const titleId = useId()
  // 最新回调的镜像：监听器只在挂载时重新绑定，回调换了也不必重挂
  const onCloseRef = useRef(onClose)
  const onClosedRef = useRef(onClosed)
  useEffect(() => {
    onCloseRef.current = onClose
    onClosedRef.current = onClosed
  })

  /**
   * 关闭动画期间继续保留节点；真正卸载由 close effect 决定。
   * 用 reducer 而不是 setState：这是「打开 → 挂载」的派生状态，
   * react-hooks 的 set-state-in-effect 规则会把 effect 里的 setMounted 标红。
   */
  const [mounted, dispatchMount] = useReducer(
    (_state: boolean, action: 'open' | 'close') => action === 'open',
    open,
  )
  /** close() 是 React 状态驱动的，close 事件不应再回调一次 onClose */
  const programmaticClose = useRef(false)
  const unmountTimer = useRef<number | null>(null)
  /** 打开前的焦点元素：原生归还在某些菜单路径下会掉到 body，这里做兜底 */
  const openerRef = useRef<HTMLElement | null>(null)
  /** onClosed 只通知一次：正常关闭与「父组件直接卸载」两条路径共用它 */
  const closedNotified = useRef(false)
  const wasOpened = useRef(open)

  // open=true → 挂载；open=false 的卸载交给下面的 close effect（可能等退场动画）
  useEffect(() => {
    if (open) {
      wasOpened.current = true
      closedNotified.current = false
      dispatchMount('open')
    }
  }, [open])

  // 打开：showModal + 初始焦点。showModal 必须在元素已经渲染之后调用
  useLayoutEffect(() => {
    if (!open || !mounted) return
    const dialog = dialogRef.current
    if (!dialog) return
    programmaticClose.current = false
    if (unmountTimer.current !== null) {
      window.clearTimeout(unmountTimer.current)
      unmountTimer.current = null
    }
    if (!dialog.open) {
      // 只在真正打开的那一次记下触发元素；StrictMode 的第二次 layout effect
      // 里焦点已经在弹窗内，不能再把它当成 opener
      openerRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null
      dialog.showModal()
    }
    const body = dialog.querySelector<HTMLElement>('.dialog-body')
    const target =
      initialFocusRef?.current ?? (body ? getTabStops(body)[0] : null) ?? getTabStops(dialog)[0]
    target?.focus()
    // initialFocusRef 是节点引用：只在打开 / 挂载时搬一次焦点
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mounted])

  // 关闭：close() +（支持时）等退场动画结束再卸载
  useEffect(() => {
    if (open || !mounted) return
    const dialog = dialogRef.current
    if (!dialog) return
    programmaticClose.current = true
    if (dialog.open) dialog.close()

    let finished = false
    const finish = () => {
      if (finished) return
      finished = true
      closedNotified.current = true
      dispatchMount('close')
      onClosedRef.current?.()
      // 原生焦点归还偶尔会落到 body（例如从菜单项打开、菜单项随即卸载）。
      // 放到下一个任务里检查，避免和浏览器自己的归还顺序打架；只在真的丢失焦点时补。
      window.setTimeout(() => {
        const active = document.activeElement
        if ((active === null || active === document.body) && openerRef.current?.isConnected) {
          openerRef.current.focus()
        }
      }, 0)
    }

    // jsdom / 旧浏览器没有 discrete top-layer 过渡：同步卸载，单测的同步断言不会被拖红
    if (prefersReducedMotion() || !supportsDiscreteTopLayer()) {
      finish()
      return
    }

    const onTransitionEnd = (event: TransitionEvent) => {
      if (event.target === dialog) finish()
    }
    dialog.addEventListener('transitionend', onTransitionEnd)
    unmountTimer.current = window.setTimeout(finish, 240)
    return () => {
      dialog.removeEventListener('transitionend', onTransitionEnd)
      if (unmountTimer.current !== null) {
        window.clearTimeout(unmountTimer.current)
        unmountTimer.current = null
      }
    }
  }, [open, mounted])

  // 原生事件：Esc / 返回手势（cancel）与灯箱关闭（close）
  useEffect(() => {
    const dialog = dialogRef.current
    if (!mounted || !dialog) return

    // Esc / 返回手势：先阻止浏览器直接关闭，统一走 React 状态，关闭动画与 onClosed 只发生一次
    const onCancel = (event: Event) => {
      event.preventDefault()
      onCloseRef.current()
    }
    // closedby="any" 的点外关闭 / 浏览器直接 close()：同步 React 状态
    const onNativeClose = () => {
      if (programmaticClose.current) {
        programmaticClose.current = false
        return
      }
      onCloseRef.current()
    }

    dialog.addEventListener('cancel', onCancel)
    dialog.addEventListener('close', onNativeClose)
    return () => {
      dialog.removeEventListener('cancel', onCancel)
      dialog.removeEventListener('close', onNativeClose)
    }
  }, [mounted])

  // Safari 还没有 closedby：按指针位置兜底点外关闭（按下与抬起都在外面才算）
  useEffect(() => {
    const dialog = dialogRef.current
    if (!mounted || !dialog) return
    if ('closedBy' in HTMLDialogElement.prototype) return

    const outside = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect()
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      )
    }
    let pressedOutside = false
    const onPointerDown = (event: PointerEvent) => {
      pressedOutside = outside(event)
    }
    const onPointerUp = (event: PointerEvent) => {
      if (pressedOutside && outside(event)) dialog.close()
    }
    dialog.addEventListener('pointerdown', onPointerDown)
    dialog.addEventListener('pointerup', onPointerUp)
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown)
      dialog.removeEventListener('pointerup', onPointerUp)
    }
  }, [mounted])

  // 父组件直接卸载弹窗（例如确认后立刻移除 <ConfirmDialog />）时也要通知 onClosed。
  // StrictMode 的「挂载 → 清理 → 再挂载」里节点仍然连着，不能当成真的关闭。
  useEffect(
    () => () => {
      if (!wasOpened.current || closedNotified.current) return
      const dialog = dialogRef.current
      if (dialog?.isConnected) return
      closedNotified.current = true
      onClosedRef.current?.()
      const opener = openerRef.current
      if (opener?.isConnected) {
        window.setTimeout(() => {
          const active = document.activeElement
          if ((active === null || active === document.body) && opener.isConnected) opener.focus()
        }, 0)
      }
    },
    [],
  )

  if (!mounted) return null

  /**
   * 原生 modal 会把背景 inert，但 Chromium 在最后一个可聚焦元素之后按 Tab 仍会
   * 先把焦点交给 document.body，再转回弹窗——那一步焦点环会消失。
   * 这里只在首尾接管一次，把循环闭合；Tab 的其余行为仍由浏览器负责。
   */
  const trapTabEdges = (event: React.KeyboardEvent<HTMLDialogElement>) => {
    if (event.key !== 'Tab' || event.defaultPrevented) return
    const dialog = dialogRef.current
    if (!dialog) return
    const stops = getTabStops(dialog)
    if (stops.length === 0) return
    const active = document.activeElement
    const index = active instanceof HTMLElement ? stops.indexOf(active) : -1
    const last = stops.length - 1
    if (event.shiftKey && index <= 0) {
      event.preventDefault()
      stops[last]?.focus()
    } else if (!event.shiftKey && (index === -1 || index === last)) {
      event.preventDefault()
      stops[0]?.focus()
    }
  }

  return createPortal(
    <dialog
      ref={dialogRef}
      className={`dialog ${variant === 'sheet' ? 'dialog-sheet' : ''} ${className}`.trim()}
      aria-labelledby={titleId}
      onKeyDown={trapTabEdges}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="dialog-header">
        <h2 className="dialog-title" id={titleId}>
          {title}
        </h2>
        <button
          type="button"
          className="btn ghost icon dialog-close"
          aria-label={closeLabel}
          onClick={onClose}
        >
          <IconClose size={13} />
        </button>
      </div>
      <div className="dialog-body">{children}</div>
    </dialog>,
    document.body,
  )
}
