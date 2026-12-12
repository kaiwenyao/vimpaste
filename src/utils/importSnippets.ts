/** JSON 在本机解析与校验；确认后由 CloudLibrary 整批写入服务端。 */
import { isLangId, languageForKind } from '../detection/language'
import type { LangId } from '../detection/language'
import { deriveTitle } from './suggestTitle'
import type { Snippet, SnippetKind } from '../storage/snippets'
import {
  MAX_TAGS_PER_SNIPPET,
  MAX_TAG_CHARS,
  SNIPPET_MAX_CHARS,
  SNIPPET_NOTE_MAX_CHARS,
  SNIPPET_TITLE_MAX_CHARS,
} from '../storage/snippets'

export type ImportParseResult =
  { ok: true; entries: Snippet[]; invalid: number; total: number } | { ok: false; error: string }

export const IMPORT_FORMAT_ERROR =
  '文件格式不对：需要「导出全部为 JSON」产生的文件（含 snippets 数组）'
export const IMPORT_JSON_ERROR = '这不是合法的 JSON 文件'
export const IMPORT_EMPTY_ERROR = '文件里没有可导入的片段'

function toTime(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  return fallback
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

export function parseImportEntry(raw: unknown, now = Date.now()): Snippet | null {
  if (typeof raw !== 'object' || raw === null) return null
  const source = raw as Record<string, unknown>
  if (typeof source.id !== 'string' || source.id.trim() === '') return null
  if (typeof source.content !== 'string') return null
  if (source.content === '' || source.content.length > SNIPPET_MAX_CHARS) return null
  const createdAt = toTime(source.createdAt, now)
  const kind: SnippetKind = source.kind === 'prompt' ? 'prompt' : 'command'
  const title =
    typeof source.title === 'string' && source.title.trim() !== ''
      ? source.title.trim().slice(0, SNIPPET_TITLE_MAX_CHARS)
      : deriveTitle(source.content)
  const note =
    typeof source.note === 'string'
      ? source.note.trim().slice(0, SNIPPET_NOTE_MAX_CHARS).trim()
      : ''
  const tags = sanitizeTags(source.tags)
  const rawLangId: LangId = isLangId(source.langId) ? source.langId : 'plaintext'
  return {
    id: source.id,
    title,
    ...(typeof source.titleAuto === 'boolean' ? { titleAuto: source.titleAuto } : {}),
    content: source.content,
    ...(note !== '' ? { note } : {}),
    // Prompt 只接受 Markdown / 纯文本；历史导出里的其他语言按纯文本处理，不猜成 Markdown。
    langId: languageForKind(kind, rawLangId),
    createdAt,
    updatedAt: toTime(source.updatedAt, createdAt),
    kind,
    pinned: source.pinned === true,
    collectionId: null,
    ...(tags.length > 0 ? { tags } : {}),
    ...(typeof source.usageCount === 'number' && source.usageCount >= 0
      ? { usageCount: Math.floor(source.usageCount) }
      : {}),
    ...(typeof source.lastUsedAt === 'number' && source.lastUsedAt > 0
      ? { lastUsedAt: source.lastUsedAt }
      : {}),
  }
}

export function parseImportJson(text: string, now = Date.now()): ImportParseResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, error: IMPORT_JSON_ERROR }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, error: IMPORT_FORMAT_ERROR }
  }
  const raw = (parsed as Record<string, unknown>).snippets
  if (!Array.isArray(raw)) return { ok: false, error: IMPORT_FORMAT_ERROR }
  let invalid = 0
  const entries: Snippet[] = []
  for (const item of raw) {
    const entry = parseImportEntry(item, now)
    if (entry === null) invalid += 1
    else entries.push(entry)
  }
  if (entries.length === 0) {
    return { ok: false, error: invalid > 0 ? IMPORT_FORMAT_ERROR : IMPORT_EMPTY_ERROR }
  }
  return { ok: true, entries, invalid, total: raw.length }
}

export interface ImportPlan {
  added: Snippet[]
  duplicates: number
  invalid: number
}

export function planImport(
  existing: readonly Snippet[],
  incoming: readonly Snippet[],
  invalid = 0,
): ImportPlan {
  const knownIds = new Set(existing.map((snippet) => snippet.id))
  const knownContents = new Set(existing.map((snippet) => snippet.content))
  const added: Snippet[] = []
  let duplicates = 0
  for (const entry of incoming) {
    if (knownIds.has(entry.id) || knownContents.has(entry.content)) {
      duplicates += 1
      continue
    }
    knownIds.add(entry.id)
    knownContents.add(entry.content)
    added.push(entry)
  }
  return { added, duplicates, invalid }
}
