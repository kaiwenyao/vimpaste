import { useRef, type ReactNode } from 'react'
import { Dialog } from './Dialog'

export interface ConfirmDialogProps {
  /** 对话框标题，同时作为 role="dialog" 的可访问名称 */
  title: string
  /** 说明这次确认会造成什么（用 .confirm-text 排版） */
  message: ReactNode
  /** 确认按钮文案：写明具体动作（默认「确认删除」） */
  confirmLabel?: string
  /** 取消按钮文案：默认「取消」 */
  cancelLabel?: string
  /** 确认按钮的无障碍名称（按钮上可能只写短文案，这里补全上下文） */
  confirmAriaLabel?: string
  /** 确认中（异步操作未完成）：确认与取消都暂不可点，避免重复提交 */
  busy?: boolean
  onConfirm: () => void
  onClose: () => void
  /** 关闭后的焦点兜底：触发按钮已不在页面时（例如那一行被删掉了）由调用方决定焦点去哪 */
  onClosed?: () => void
}

/**
 * 通用危险确认：删除、彻底删除、清空这一类不可随手撤销的操作都用它，
 * 不再用「限定时间内再点一次」的两段式按钮。
 *
 * - 初始焦点落在「取消」：误按回车不会触发危险动作；
 * - 确认按钮是红色文字 + 具体动作名，一眼看懂这一下会发生什么；
 * - Esc / 点遮罩 / 取消都只关闭对话框，绝不会触发 onConfirm。
 */
export function ConfirmDialog({
  title,
  message,
  confirmLabel = '确认删除',
  cancelLabel = '取消',
  confirmAriaLabel,
  busy = false,
  onConfirm,
  onClose,
  onClosed,
}: ConfirmDialogProps) {
  const cancelRef = useRef<HTMLButtonElement | null>(null)
  return (
    <Dialog open onClose={onClose} onClosed={onClosed} title={title} initialFocusRef={cancelRef}>
      <p className="confirm-text">{message}</p>
      <div className="dialog-actions">
        <button
          type="button"
          className="btn destructive"
          aria-label={confirmAriaLabel}
          disabled={busy}
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
        <button
          ref={cancelRef}
          type="button"
          className="btn ghost"
          disabled={busy}
          onClick={onClose}
        >
          {cancelLabel}
        </button>
      </div>
    </Dialog>
  )
}
