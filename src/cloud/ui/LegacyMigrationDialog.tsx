import { useState } from 'react'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { Dialog } from '../../components/Dialog'
import type { CloudLibrary } from '../library'
import {
  clearLegacySnippets,
  prepareLegacyUpload,
  removeUploadedLegacySnippets,
  type LegacySnippet,
  type LegacySource,
} from '../legacyMigration'

const SOURCE_LABEL: Record<LegacySource, string> = {
  pending: '未同步的修改',
  localOnly: '标为仅本机的片段',
  anonymous: '未登录时保存的片段',
}

function downloadLegacy(items: LegacySnippet[]): void {
  const snippets = items.map(({ snippet }) => ({
    ...snippet,
    createdAt: new Date(snippet.createdAt).toISOString(),
    updatedAt: new Date(snippet.updatedAt).toISOString(),
    deletedAt: null,
  }))
  const blob = new Blob(
    [JSON.stringify({ exportedAt: new Date().toISOString(), snippets }, null, 2)],
    {
      type: 'application/json',
    },
  )
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `vimpaste-legacy-${new Date().toISOString().slice(0, 10)}.json`
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function LegacyMigrationDialog({
  userId,
  items,
  library,
  runWithReauth,
  onComplete,
  onClose,
}: {
  userId: number
  items: LegacySnippet[]
  library: CloudLibrary
  runWithReauth: <T>(operation: () => Promise<T>) => Promise<T>
  onComplete: () => void
  onClose: () => void
}) {
  const [selected, setSelected] = useState(
    () =>
      new Set(items.filter((item) => item.source !== 'localOnly').map((item) => item.snippet.id)),
  )
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [confirmDiscard, setConfirmDiscard] = useState(false)

  if (confirmDiscard) {
    return (
      <ConfirmDialog
        title="丢弃本机旧片段？"
        message={`这会删除这台浏览器里的 ${items.length} 条旧片段，无法恢复；云端已有片段不受影响。`}
        confirmLabel="确认丢弃，无法恢复"
        onConfirm={() => {
          clearLegacySnippets(userId)
          onComplete()
        }}
        onClose={() => setConfirmDiscard(false)}
      />
    )
  }

  const upload = async () => {
    const chosen = items.filter((item) => selected.has(item.snippet.id))
    if (chosen.length === 0) return
    setBusy(true)
    setMessage(null)
    try {
      const drafts = prepareLegacyUpload(chosen, library.current())
      const report = await runWithReauth(() => library.importMany(drafts))
      const skipped = new Set(report.skipped)
      const uploadedIds = new Set(
        chosen.map((item) => item.snippet.id).filter((id) => !skipped.has(id)),
      )
      if (selected.size === items.length && skipped.size === 0) {
        clearLegacySnippets(userId)
        onComplete()
        return
      }
      // skipped 代表服务端没有写入这条，旧键必须保留；绝不能把「跳过」当上传成功。
      if (uploadedIds.size > 0) removeUploadedLegacySnippets(userId, uploadedIds)
      setMessage(
        `已上传 ${report.created.length} 条；${skipped.size} 条因服务端已有同 id 而未上传，旧内容已保留。未勾选或未上传的片段不会被删除，请导出、重试或明确丢弃。`,
      )
    } catch (error) {
      setMessage(`${error instanceof Error ? error.message : '上传失败'}；旧片段仍保留，可以重试。`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onClose={onClose} title={`这台浏览器上还有 ${items.length} 条没上云的片段`}>
      <p className="account-hint">
        选择上传、导出或丢弃。直接关闭不会删除任何旧片段，下次登录还会再问。
      </p>
      <div className="legacy-groups">
        {(['pending', 'localOnly', 'anonymous'] as LegacySource[]).map((source) => {
          const group = items.filter((item) => item.source === source)
          if (group.length === 0) return null
          return (
            <fieldset key={source} className="legacy-group">
              <legend>
                {SOURCE_LABEL[source]}（{group.length}）
              </legend>
              {group.map(({ snippet }) => (
                <label key={snippet.id} className="legacy-item">
                  <input
                    type="checkbox"
                    checked={selected.has(snippet.id)}
                    onChange={() => {
                      setSelected((previous) => {
                        const next = new Set(previous)
                        if (next.has(snippet.id)) next.delete(snippet.id)
                        else next.add(snippet.id)
                        return next
                      })
                    }}
                  />
                  <span>{snippet.title}</span>
                  <time dateTime={new Date(snippet.updatedAt).toISOString()}>
                    {new Date(snippet.updatedAt).toLocaleString('zh-CN')}
                  </time>
                </label>
              ))}
            </fieldset>
          )
        })}
      </div>
      {message && (
        <p className="account-hint" role="status">
          {message}
        </p>
      )}
      <div className="dialog-actions legacy-actions">
        <button
          type="button"
          className="btn primary"
          disabled={busy || selected.size === 0}
          onClick={() => void upload()}
        >
          {busy ? '上传中…' : `上传勾选的 ${selected.size} 条`}
        </button>
        <button
          type="button"
          className="btn outline"
          disabled={busy}
          onClick={() => downloadLegacy(items)}
        >
          导出为 JSON
        </button>
        <button
          type="button"
          className="btn destructive"
          disabled={busy}
          onClick={() => setConfirmDiscard(true)}
        >
          丢弃
        </button>
      </div>
    </Dialog>
  )
}
