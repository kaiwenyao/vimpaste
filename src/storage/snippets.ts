/** 片段类型与字段校验；本模块不包含任何浏览器持久化。 */
import { isLangId, languageForKind } from '../detection/language'
import type { LangId } from '../detection/language'
import { deriveTitle } from '../utils/suggestTitle'

export type SnippetKind = 'command' | 'prompt'

export interface Snippet {
  id: string
  title: string
  content: string
  langId: LangId
  createdAt: number
  updatedAt: number
  kind?: SnippetKind
  note?: string
  pinned?: boolean
  collectionId?: number | null
  tags?: string[]
  deletedAt?: number | null
  usageCount?: number
  lastUsedAt?: number | null
  /** 服务端字段；旧导入数据缺省时按标题与首行推断。 */
  titleAuto?: boolean
}

export const SNIPPET_MAX_CHARS = 100_000
export const SNIPPET_TITLE_MAX_CHARS = 200
export const SNIPPET_NOTE_MAX_CHARS = 2000
export const MAX_TAGS_PER_SNIPPET = 20
export const MAX_TAG_CHARS = 64
export const TRASH_RETENTION_DAYS = 30

function toTime(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : Date.now()
}

function toTimeOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

function sanitizeTags(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [
    ...new Set(
      value
        .filter((tag): tag is string => typeof tag === 'string' && tag.trim() !== '')
        .map((tag) => tag.trim().slice(0, MAX_TAG_CHARS)),
    ),
  ].slice(0, MAX_TAGS_PER_SNIPPET)
}

function sanitizeNote(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim().slice(0, SNIPPET_NOTE_MAX_CHARS).trim()
  return trimmed === '' ? undefined : trimmed
}

/** 白名单清洗旧导入/迁移数据；未知字段（包括 localOnly/syncState）不会进入新模型。 */
export function sanitizeSnippet(raw: unknown): Snippet | null {
  if (typeof raw !== 'object' || raw === null) return null
  const source = raw as Record<string, unknown>
  if (typeof source.id !== 'string' || source.id === '') return null
  if (typeof source.content !== 'string') return null
  if (source.content === '' || source.content.length > SNIPPET_MAX_CHARS) return null
  const note = sanitizeNote(source.note)
  const kind: SnippetKind = source.kind === 'prompt' ? 'prompt' : 'command'
  const langId = languageForKind(kind, isLangId(source.langId) ? source.langId : 'plaintext')
  return {
    id: source.id,
    title:
      typeof source.title === 'string' && source.title !== ''
        ? source.title.trim().slice(0, SNIPPET_TITLE_MAX_CHARS) || deriveTitle(source.content)
        : deriveTitle(source.content),
    content: source.content,
    ...(note !== undefined ? { note } : {}),
    langId,
    createdAt: toTime(source.createdAt),
    updatedAt: toTime(source.updatedAt),
    kind,
    pinned: source.pinned === true,
    collectionId: typeof source.collectionId === 'number' ? source.collectionId : null,
    tags: sanitizeTags(source.tags),
    deletedAt: toTimeOrNull(source.deletedAt),
    ...(typeof source.usageCount === 'number' && Number.isFinite(source.usageCount)
      ? { usageCount: Math.max(0, Math.floor(source.usageCount)) }
      : {}),
    ...(typeof source.lastUsedAt === 'number' && Number.isFinite(source.lastUsedAt)
      ? { lastUsedAt: source.lastUsedAt }
      : {}),
    ...(typeof source.titleAuto === 'boolean' ? { titleAuto: source.titleAuto } : {}),
  }
}

export function isAutoTitle(entry: Pick<Snippet, 'title' | 'content' | 'titleAuto'>): boolean {
  return typeof entry.titleAuto === 'boolean'
    ? entry.titleAuto
    : entry.title === deriveTitle(entry.content)
}

export function trashDaysLeft(
  deletedAt: number,
  now = Date.now(),
  retentionDays = TRASH_RETENTION_DAYS,
): number {
  const elapsedDays = Math.floor((now - deletedAt) / (24 * 60 * 60 * 1000))
  return Math.max(0, retentionDays - elapsedDays)
}
