import { type ReactNode, type RefObject, useEffect, useId, useInsertionEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { IconClose } from './icons'

const FOCUSABLE = [
  'a[href]',
  'area[href]',
  'input:not([type="hidden"])',
  'select',
  'textarea',
  'button',
  'summary',
  'iframe',
  'object',
  'embed',
  'audio[controls]',
  'video[controls]',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable]:not([contenteditable="false"])',
].join(',')

function isActuallyHidden(el: HTMLElement): boolean {
  if (el.hidden || el.getAttribute('aria-hidden') === 'true') return true
  // 收起的 <details> 里只有 <summary> 可达；用类名折叠的区域在真实浏览器里由计算样式兜底
  const closedDetails = el.closest('details:not([open])')
  if (closedDetails && !el.closest('summary')) return true
  for (let node: HTMLElement | null = el; node; node = node.parentElement) {
    const style = getComputedStyle(node)
    if (style.display === 'none' || style.visibility === 'hidden') return true
  }
  return false
}

/** 属性选择器里的字符串转义（name 可能含 useId 生成的冒号） */
function attrValue(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

/**
 * 容器里的 Tab 停靠点：跳过禁用、隐藏与 tabindex=-1 的元素；
 * 单选组与 native Tab 一致，只停靠选中的那一个（全未选中时停靠第一个）。
 */
export function getTabStops(container: HTMLElement): HTMLElement[] {
  const stops: HTMLElement[] = []
  const seenRadioGroups = new Set<string>()
  for (const el of Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE))) {
    if (el.matches(':disabled') || el.getAttribute('tabindex') === '-1') continue
    if (isActuallyHidden(el)) continue
    if (el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'radio') {
      const group = (el as HTMLInputElement).name
      const checked = (el as HTMLInputElement).checked
      if (group !== '') {
        const groupChecked = container.querySelector<HTMLInputElement>(
          `input[type="radio"][name=${attrValue(group)}]:checked`,
        )
        // 组里已有选中项：只停靠它；否则只停靠组里第一个
        if (groupChecked ? !checked : seenRadioGroups.has(group)) continue
        seenRadioGroups.add(group)
      } else if (!checked) {
        continue
      }
    }
    stops.push(el)
  }
  return stops
}

/** 当前打开的对话框数量：它归零时背景才恢复可交互（对话框可以叠放） */
let openDialogs = 0
/** 被本模块置为 inert 的背景节点：只撤销自己设过的，不碰应用自己管理的 inert */
const inertedBackground = new WeakSet<HTMLElement>()

/** 背景不可交互：指针被遮罩挡住，键盘与读屏由 inert 负责 */
function setBackgroundInert(backdrop: HTMLElement | null, inert: boolean) {
  if (inert) {
    openDialogs += 1
    for (const node of Array.from(document.body.children)) {
      if (!(node instanceof HTMLElement) || node === backdrop) continue
      if (node.tagName === 'SCRIPT' || node.tagName === 'STYLE') continue
      if (!node.hasAttribute('inert')) {
        node.setAttribute('inert', '')
        inertedBackground.add(node)
      }
    }
    return
  }
  openDialogs = Math.max(0, openDialogs - 1)
  if (openDialogs > 0) return
  for (const node of Array.from(document.body.children)) {
    if (node instanceof HTMLElement && inertedBackground.has(node)) {
      node.removeAttribute('inert')
      inertedBackground.delete(node)
    }
  }
}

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
  /** 关闭后把焦点交还触发元素（默认开）。关闭即跳转的场景关掉它，由调用方把焦点移到新页面 */
  restoreFocus?: boolean
  /** 对话框关闭之后的通知：触发元素已不存在时，调用方在这里决定焦点去哪 */
  onClosed?: () => void
  /**
   * sheet = 贴底部的面板（窄屏上的「属性」「填充变量」）：焦点策略与居中弹窗完全一致，
   * 只是贴着安全区、独立滚动，方便软键盘出现时继续填写。
   */
  variant?: 'center' | 'sheet'
  /** 额外挂在弹窗容器上的类名 */
  className?: string
}

/**
 * 通用对话框：Esc 关闭、点击遮罩关闭。
 *
 * 焦点策略（所有弹窗共用一套）：
 * - 打开后焦点进入弹窗，Tab / Shift+Tab 在弹窗内循环，背景 inert（不可聚焦、不可点击、不进读屏）；
 * - 关闭后焦点回到打开前的触发元素；触发元素已不在页面时交给 onClosed 的调用方处理。
 *
 * Tab 由这里全权接管（而不只是在首尾兜底）：只靠 inert 的浏览器实现与测试环境行为不一，
 * 全接管后无论背景是否支持 inert，焦点都不会漏到弹窗外面。
 *
 * 一律 portal 到 <body>：遮罩是 `position: fixed; inset: 0`，若原地渲染在页面容器里，
 * 会被内容列布局（如 `.page > *` 的限宽 + 居中）和带 transform/overflow 的祖先约束，
 * 变成只盖住中间一列的暗条。挂到 body 后遮罩天然铺满视口，也不受调用位置影响。
 */
export function Dialog({
  open,
  onClose,
  title,
  closeLabel = '关闭',
  children,
  initialFocusRef,
  restoreFocus = true,
  onClosed,
  variant = 'center',
  className = '',
}: DialogProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const titleId = useId()
  // 最新回调的镜像：监听器只在 open 变化时重新绑定，回调换了也不必重挂
  const onCloseRef = useRef(onClose)
  const onClosedRef = useRef(onClosed)
  useEffect(() => {
    onCloseRef.current = onClose
    onClosedRef.current = onClosed
  })

  const triggerRef = useRef<HTMLElement | null>(null)

  /**
   * 记下触发元素：必须在提交阶段里表单的 autoFocus 抢走焦点之前读到它。
   * 插入 effect 在所有布局 effect（包括子元素的 autoFocus 聚焦）之前运行，
   * 此时 activeElement 还是用户刚才点的那个按钮。
   */
  useInsertionEffect(() => {
    if (!open) return
    triggerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
  }, [open])

  // Esc：capture 阶段先于编辑器 / 浏览器默认行为
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      onCloseRef.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open])

  // 焦点进出与背景 inert。依赖只有 open：onClose 等回调变化不应重新搬动焦点
  useEffect(() => {
    if (!open) return
    const dialog = dialogRef.current
    if (!dialog) return
    const trigger = triggerRef.current
    setBackgroundInert(dialog.parentElement, true)
    // 调用方指定 > 表单自己的 autoFocus 已把焦点放进弹窗 > 正文区第一个停靠点（与视线落点一致）
    // > 关闭按钮 > 弹窗本身
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const alreadyInside = focused !== null && dialog.contains(focused)
    const body = dialog.querySelector<HTMLElement>('.dialog-body')
    const target =
      initialFocusRef?.current ??
      (alreadyInside ? focused : (body && getTabStops(body)[0]) || getTabStops(dialog)[0] || dialog)
    target.focus()
    return () => {
      setBackgroundInert(dialog.parentElement, false)
      // StrictMode 的开发环境会把 effect 多跑一遍（挂载 → 清理 → 再挂载）：那次清理不是
      // 真的关闭，弹窗节点还在文档里。只有节点已被移除（真的关了）才归还焦点并通知 onClosed
      if (dialog.isConnected) return
      if (restoreFocus && trigger && trigger.isConnected) trigger.focus()
      onClosedRef.current?.()
    }
    // 只在打开 / 关闭时搬动焦点：initialFocusRef 是节点引用，不在依赖里
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, restoreFocus])

  if (!open) return null
  return createPortal(
    <div
      className={`dialog-backdrop ${variant === 'sheet' ? 'sheet' : ''}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={dialogRef}
        className={`dialog ${variant === 'sheet' ? 'dialog-sheet' : ''} ${className}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key !== 'Tab') return
          const stops = getTabStops(e.currentTarget)
          if (stops.length === 0) {
            e.preventDefault()
            return
          }
          const active = document.activeElement
          const index = active instanceof HTMLElement ? stops.indexOf(active) : -1
          const last = stops.length - 1
          const next = e.shiftKey
            ? index <= 0
              ? last
              : index - 1
            : index === -1 || index === last
              ? 0
              : index + 1
          // 每次都由这里接管：只放一个停靠点在弹窗里时，默认的 Tab 会直接跳到背景
          e.preventDefault()
          stops[next]?.focus()
        }}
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
      </div>
    </div>,
    document.body,
  )
}
