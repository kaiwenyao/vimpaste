import { useRef, useState } from 'react'
import type { TrashEntry } from '../utils/trash'
import { formatDaysLeft } from '../utils/trash'
import { formatRelativeTime } from '../utils/time'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { IconChevronLeft, IconSync, IconTrash, IconUndo } from '../components/icons'

export interface TrashPageProps {
  entries: TrashEntry[]
  /** 保留天数：云端用服务端回传值，未登录用默认 30 */
  retentionDays: number
  /** 云端模式下加载服务端回收站失败时的提示（本地模式恒为 null） */
  loadError?: string | null
  /** 是否走云端：说明文案与「未同步」标签只在登录时出现（匿名路径没有服务器） */
  cloudMode?: boolean
  /** 云端模式的「刷新」，未登录不传（本地数据是同步读的，无需刷新） */
  onRefresh?: () => void
  onBack: () => void
  onRestore: (id: string) => void
  onPurge: (id: string) => void
  onEmptyTrash: () => void
}

/**
 * 回收站页面（#/trash）：列出已删除的片段，可恢复或彻底删除，到期自动清除。
 *
 * 这里只说「还剩几天」，不说「30 天」——服务端保留天数可由自托管方配置，
 * 客户端只负责显示服务端告知的值。彻底删除与清空都走统一确认框。
 */
export function TrashPage({
  entries,
  retentionDays,
  loadError = null,
  cloudMode = false,
  onRefresh,
  onBack,
  onRestore,
  onPurge,
  onEmptyTrash,
}: TrashPageProps) {
  /** 等待确认的单条彻底删除 / 清空回收站：入口只负责打开对话框 */
  const [pendingPurge, setPendingPurge] = useState<TrashEntry | null>(null)
  const [pendingEmpty, setPendingEmpty] = useState(false)
  const listRef = useRef<HTMLUListElement | null>(null)
  const backRef = useRef<HTMLButtonElement | null>(null)
  /** 那一行删掉之后焦点去哪：触发按钮随行消失，交给相邻的一行；null = 还没有删除发生 */
  const focusAfterPurge = useRef<string | null>(null)

  const confirmPurge = () => {
    const target = pendingPurge
    if (!target) return
    const index = entries.findIndex((e) => e.id === target.id)
    focusAfterPurge.current = entries[index + 1]?.id ?? entries[index - 1]?.id ?? null
    setPendingPurge(null)
    onPurge(target.id)
  }

  const afterPurgeDialog = () => {
    // 取消 / Esc 关闭时对话框自己会把焦点还给触发按钮；只有真的删掉了那一行才需要另找落点
    const id = focusAfterPurge.current
    if (id === null) return
    focusAfterPurge.current = null
    const next =
      listRef.current?.querySelector<HTMLButtonElement>(
        `.row[data-id="${id.replace(/["\\]/g, '\\$&')}"] .trash-restore`,
      ) ?? listRef.current?.querySelector<HTMLButtonElement>('.trash-restore')
    // 回收站空了：焦点退回「返回片段库」，键盘用户不会掉到页面顶部
    ;(next ?? backRef.current)?.focus()
  }

  return (
    <div className="page trash-page">
      <header className="page-topbar">
        <button
          ref={backRef}
          type="button"
          className="btn ghost"
          aria-label="返回片段库"
          onClick={onBack}
        >
          <IconChevronLeft size={14} />
          片段库
        </button>
        <h1 className="page-title">回收站</h1>
        <span className="page-count">{entries.length} 条</span>
        <span className="spacer" />
        {onRefresh && (
          <button type="button" className="btn ghost" aria-label="刷新回收站" onClick={onRefresh}>
            <IconSync size={14} />
            <span aria-hidden="true">刷新</span>
          </button>
        )}
        <button
          type="button"
          className="btn ghost danger-text"
          aria-label="清空回收站"
          onClick={() => setPendingEmpty(true)}
          disabled={entries.length === 0}
        >
          <IconTrash size={14} />
          <span aria-hidden="true">清空回收站</span>
        </button>
      </header>

      <p className="trash-note">
        删除的片段会在这里保留 {retentionDays} 天，到期自动清除；期间可以随时恢复。
      </p>

      {loadError !== null && (
        <div className="inline-error" role="alert">
          {loadError}
        </div>
      )}

      {entries.length === 0 ? (
        <div className="list-empty">
          <p className="list-empty-title">回收站是空的</p>
          <p className="list-empty-desc">
            在片段库里删除的片段会先来到这里，保留 {retentionDays} 天。
          </p>
        </div>
      ) : (
        <ul className="row-list trash-list" ref={listRef}>
          {entries.map((entry) => (
            <li key={entry.id} className="row trash-row" data-id={entry.id}>
              <div className="row-main row-static">
                <span className="row-title truncate">{entry.title}</span>
                {entry.note && <span className="row-note truncate">{entry.note}</span>}
                <span className="row-meta">
                  <span>删除于 {formatRelativeTime(entry.deletedAt)}</span>
                  <span>
                    <span aria-hidden="true">· </span>
                    {formatDaysLeft(entry.deletedAt, retentionDays)}
                  </span>
                  <span>
                    <span aria-hidden="true">· </span>
                    {entry.content.length} 字符
                  </span>
                  {/* 「未同步」只在登录版有意义：匿名版没有服务器，标了只会让人以为同步出错 */}
                  {cloudMode && entry.pending && (
                    <span className="tag pending" aria-label="尚未同步到服务器">
                      未同步
                    </span>
                  )}
                </span>
              </div>
              <button
                type="button"
                className="btn outline trash-restore"
                aria-label={`恢复「${entry.title}」`}
                onClick={() => onRestore(entry.id)}
              >
                <IconUndo size={13} />
                <span aria-hidden="true">恢复</span>
              </button>
              <button
                type="button"
                className="btn ghost icon trash-delete"
                aria-label={`彻底删除「${entry.title}」`}
                title="彻底删除（不可恢复）"
                onClick={() => setPendingPurge(entry)}
              >
                <IconTrash size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}

      {/* 「不可恢复」是对着列表里的彻底删除 / 清空说的：列表空了就不必再提醒 */}
      {entries.length > 0 && (
        <p className="library-note">
          {cloudMode
            ? '彻底删除与清空回收站不可恢复，会立即从服务器和这台设备上一并删除。'
            : '彻底删除与清空回收站不可恢复。'}
        </p>
      )}

      {/* 彻底删除：统一确认框 */}
      {pendingPurge !== null && (
        <ConfirmDialog
          title={`彻底删除「${pendingPurge.title}」？`}
          message={
            cloudMode
              ? '这条内容会立即从服务器和这台设备上删除，无法恢复。'
              : '这条内容会立即从这台设备上删除，无法恢复。'
          }
          confirmLabel="彻底删除"
          confirmAriaLabel={`确认彻底删除「${pendingPurge.title}」`}
          onConfirm={confirmPurge}
          onClose={() => setPendingPurge(null)}
          onClosed={afterPurgeDialog}
        />
      )}

      {pendingEmpty && (
        <ConfirmDialog
          title="清空回收站？"
          message={`回收站里的 ${entries.length} 条内容会全部删除，无法恢复。`}
          confirmLabel="清空回收站"
          confirmAriaLabel={`确认清空回收站里的 ${entries.length} 条内容`}
          onConfirm={() => {
            setPendingEmpty(false)
            onEmptyTrash()
          }}
          onClose={() => setPendingEmpty(false)}
        />
      )}
    </div>
  )
}
