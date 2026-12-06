import { useRef } from 'react'
import { Dialog } from './Dialog'

export interface SaveRiskDialogProps {
  /** 原占位符的位置被填进了值（与已保存版本对照得出） */
  filled: boolean
  /** 正文里出现了疑似密钥 */
  secret: boolean
  /** 有已保存版本可以对照：才提供「保存为模板（还原占位符）」 */
  canRestore: boolean
  /** 登录版：保存后还会同步到服务器 */
  loggedIn: boolean
  onRestoreTemplate: () => void
  onSaveAnyway: () => void
  onCancel: () => void
}

/**
 * 保存前的疑似凭据确认（docs/ui-ux-optimization.md §4）。
 *
 * 检测只在本机完成，命中的内容不写日志、不上报——这里也只说「哪一类」，不把值再抄一遍。
 * 初始焦点落在「取消」：误按回车不会把凭据写进片段库。
 */
export function SaveRiskDialog({
  filled,
  secret,
  canRestore,
  loggedIn,
  onRestoreTemplate,
  onSaveAnyway,
  onCancel,
}: SaveRiskDialogProps) {
  const cancelRef = useRef<HTMLButtonElement | null>(null)
  return (
    <Dialog open onClose={onCancel} title="保存前确认" initialFocusRef={cancelRef}>
      <p className="confirm-text">保存会把这些值写进片段库{loggedIn ? '，并同步到服务器' : ''}。</p>
      <ul className="risk-list">
        {filled && <li>原占位符的位置被填进了值</li>}
        {secret && <li>正文里有疑似密钥（API Key / Token / 长串凭据）</li>}
      </ul>
      <p className="field-hint">检测只在这台设备上完成，命中的内容不会写入日志。</p>
      <div className="dialog-actions">
        {canRestore && (
          <button type="button" className="btn primary" onClick={onRestoreTemplate}>
            保存为模板（还原占位符）
          </button>
        )}
        <button type="button" className="btn outline" onClick={onSaveAnyway}>
          仍然保存
        </button>
        <button ref={cancelRef} type="button" className="btn ghost" onClick={onCancel}>
          取消
        </button>
      </div>
    </Dialog>
  )
}
