import { Dialog } from './Dialog'
import type { ImportPlan } from '../utils/importSnippets'

export type ImportDialogState =
  | { status: 'error'; fileName: string; error: string }
  | { status: 'ready'; fileName: string; plan: ImportPlan }

export interface ImportDialogProps {
  state: ImportDialogState
  /** 片段库在用上限（说明文案里如实写出） */
  maxEntries: number
  /** 回收站保留天数 */
  retentionDays: number
  /** 匿名版超出上限移入回收站、置顶受保护；登录版只是移出本机缓存（按时间，置顶不例外） */
  evictsToTrash: boolean
  onConfirm: () => void
  onClose: () => void
}

/** 导入前先把结果说清楚：新增几条、跳过几条重复、超出上限会怎么处理 */
export function ImportDialog({
  state,
  maxEntries,
  retentionDays,
  evictsToTrash,
  onConfirm,
  onClose,
}: ImportDialogProps) {
  const plan = state.status === 'ready' ? state.plan : null
  const blocked = plan?.blocked === true
  return (
    <Dialog open onClose={onClose} title="从 JSON 导入" closeLabel="关闭导入">
      <p className="confirm-text">文件：{state.fileName}（只在本机解析，原始文件不会上传）</p>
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
          {blocked ? (
            <p className="warn-note" role="note">
              片段库上限 {maxEntries} 条，而置顶的 {plan.pinnedCount}{' '}
              条不会被清退：剩下的位置放不下要导入的内容。请先取消置顶或删除一条再导入。
            </p>
          ) : (
            plan.overflow > 0 &&
            (evictsToTrash ? (
              <p className="warn-note" role="note">
                片段库上限 {maxEntries} 条：超出 {plan.overflow}{' '}
                条。置顶条目不会被清退；最久未更新的 {plan.overflow} 条会移入回收站，{retentionDays}{' '}
                天内仍可恢复。
                {plan.evictedTitles.length > 0 && `例如「${plan.evictedTitles[0]}」。`}
                {plan.importedEvicted > 0 &&
                  `其中 ${plan.importedEvicted} 条是这次导入的条目（时间戳最旧），导入后会直接出现在回收站里。`}
              </p>
            ) : (
              <p className="warn-note" role="note">
                本机缓存上限 {maxEntries} 条：超出 {plan.overflow} 条。最久未更新的 {plan.overflow}{' '}
                条会移出本机缓存（不会因此从云端删除）。
                {plan.evictedTitles.length > 0 && `例如「${plan.evictedTitles[0]}」。`}
                {plan.importedEvicted > 0 &&
                  `其中 ${plan.importedEvicted} 条是这次导入的条目（时间戳最旧），不会被导入。`}
              </p>
            ))
          )}
        </>
      )}
      <div className="dialog-actions">
        <button
          type="button"
          className="btn primary"
          disabled={plan === null || blocked || plan.added.length === 0}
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
