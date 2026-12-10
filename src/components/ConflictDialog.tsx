import { useRef } from 'react'
import { Dialog } from './Dialog'
import type { Snippet } from '../storage/snippets'
import { formatFullTime } from '../utils/time'

export function ConflictDialog({
  server,
  busy,
  onSaveAsNew,
  onOverwrite,
  onDiscard,
  onClose,
}: {
  server: Snippet
  busy: boolean
  onSaveAsNew: () => void
  onOverwrite: () => void
  onDiscard: () => void
  onClose: () => void
}) {
  const safeRef = useRef<HTMLButtonElement | null>(null)
  return (
    <Dialog open onClose={onClose} title="这条片段已在别处更新" initialFocusRef={safeRef}>
      <p className="confirm-text">
        服务端版本「{server.title}」更新于 {formatFullTime(server.updatedAt)}
        。选择如何处理你编辑器里的版本，不会自动创建冲突副本。
      </p>
      <div className="dialog-actions conflict-actions">
        <button
          ref={safeRef}
          type="button"
          className="btn primary"
          disabled={busy}
          onClick={onSaveAsNew}
        >
          另存为新片段
        </button>
        <button type="button" className="btn destructive" disabled={busy} onClick={onOverwrite}>
          用我的版本覆盖
        </button>
        <button type="button" className="btn ghost" disabled={busy} onClick={onDiscard}>
          放弃我的修改
        </button>
      </div>
      <p className="field-hint">关闭此对话框会保留编辑器里的未保存修改，可以稍后再处理。</p>
    </Dialog>
  )
}
