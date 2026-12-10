import { Dialog } from './Dialog'
import type { ImportPlan } from '../utils/importSnippets'

export type ImportDialogState =
  | { status: 'error'; fileName: string; error: string }
  | { status: 'ready'; fileName: string; plan: ImportPlan }

export interface ImportDialogProps {
  state: ImportDialogState
  onConfirm: () => void
  onClose: () => void
}

/** 导入前说明新增与跳过数量；确认后整批写入服务端。 */
export function ImportDialog({ state, onConfirm, onClose }: ImportDialogProps) {
  const plan = state.status === 'ready' ? state.plan : null
  return (
    <Dialog open onClose={onClose} title="从 JSON 导入" closeLabel="关闭导入">
      <p className="confirm-text">
        文件：{state.fileName}（只在本机解析；确认后将条目写入服务器，失败则整批不写）
      </p>
      {plan === null ? (
        <p className="inline-error" role="alert">
          {state.status === 'error' ? state.error : ''}
        </p>
      ) : (
        <>
          <p className="confirm-text">
            将新增 <strong>{plan.added.length}</strong> 条，跳过 <strong>{plan.duplicates}</strong>{' '}
            条重复
            {plan.invalid > 0 ? `，另有 ${plan.invalid} 条格式不对已跳过` : ''}。
          </p>
          {plan.duplicates > 0 && (
            <p className="field-hint">重复指 id 相同，或 id 不同但正文完全相同。</p>
          )}
        </>
      )}
      <div className="dialog-actions">
        <button
          type="button"
          className="btn primary"
          disabled={plan === null || plan.added.length === 0}
          onClick={onConfirm}
        >
          导入 {plan ? `${plan.added.length} 条` : ''}
        </button>
        <button type="button" className="btn ghost" onClick={onClose}>
          取消
        </button>
      </div>
    </Dialog>
  )
}
