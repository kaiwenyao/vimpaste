import type { ApiSnippet } from '../cloud/api'
import { isLangId, languageForKind } from '../detection/language'
import type { SnippetKind } from '../storage/snippets'
import { TRASH_RETENTION_DAYS, trashDaysLeft } from '../storage/snippets'

export interface TrashEntry {
  id: string
  title: string
  note?: string
  content: string
  langId: string
  kind?: SnippetKind
  deletedAt: number
}

/** 回收站只有服务端墓碑一个来源。 */
export function trashEntryFromServer(snippet: ApiSnippet): TrashEntry | null {
  if (snippet.deletedAt == null) return null
  const kind = snippet.kind === 'prompt' ? 'prompt' : 'command'
  return {
    id: snippet.id,
    title: snippet.title,
    ...(snippet.note ? { note: snippet.note } : {}),
    content: snippet.content,
    langId: languageForKind(kind, isLangId(snippet.langId) ? snippet.langId : 'plaintext'),
    kind,
    deletedAt: snippet.deletedAt,
  }
}

export function formatDaysLeft(
  deletedAt: number,
  retentionDays = TRASH_RETENTION_DAYS,
  now = Date.now(),
): string {
  const days = trashDaysLeft(deletedAt, now, retentionDays)
  return days <= 0 ? '今天到期' : `剩余 ${days} 天`
}
