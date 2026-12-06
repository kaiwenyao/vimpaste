/**
 * 「从 JSON 导入」的纯逻辑：解析、校验、去重与容量预估。
 *
 * 读的是「导出全部为 JSON」产生的格式（{ exportedAt, snippets: [...] }），
 * 全程只在本机解析文件内容——原始文件不会上传，导入的条目按正常保存路径落库。
 *
 * 去重规则（两条都算重复）：
 * - id 与库里已有条目相同（含回收站里的墓碑）；
 * - id 不同但正文完全相同。
 * 导入文件内部同样按这两条去重。
 */
import { isLangId } from '../detection/language'
import type { LangId } from '../detection/language'
import { deriveTitle } from '../storage/history'
import type { Snippet, SnippetKind } from '../storage/snippets'
import {
  planCapacity,
  SNIPPET_MAX_CHARS,
  SNIPPET_NOTE_MAX_CHARS,
  SNIPPET_TITLE_MAX_CHARS,
} from '../storage/snippets'
import { MAX_TAGS_PER_SNIPPET, MAX_TAG_CHARS } from '../storage/snippets'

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
        .filter((t): t is string => typeof t === 'string' && t.trim() !== '')
        .map((t) => t.trim().slice(0, MAX_TAG_CHARS)),
    ),
  ].slice(0, MAX_TAGS_PER_SNIPPET)
}

/** 单条校验：不合规返回 null（调用方计数后跳过，绝不半条入库） */
export function parseImportEntry(raw: unknown, now = Date.now()): Snippet | null {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  if (typeof r.id !== 'string' || r.id.trim() === '') return null
  if (typeof r.content !== 'string') return null
  if (r.content === '' || r.content.length > SNIPPET_MAX_CHARS) return null

  const createdAt = toTime(r.createdAt, now)
  const updatedAt = toTime(r.updatedAt, createdAt)
  const kind: SnippetKind = r.kind === 'prompt' ? 'prompt' : 'command'
  const title =
    typeof r.title === 'string' && r.title.trim() !== ''
      ? r.title.trim().slice(0, SNIPPET_TITLE_MAX_CHARS)
      : deriveTitle(r.content)
  const note =
    typeof r.note === 'string' ? r.note.trim().slice(0, SNIPPET_NOTE_MAX_CHARS).trim() : ''
  const tags = sanitizeTags(r.tags)

  return {
    id: r.id,
    title,
    content: r.content,
    ...(note !== '' ? { note } : {}),
    langId: (isLangId(r.langId) ? r.langId : 'plaintext') as LangId,
    createdAt,
    updatedAt,
    kind,
    pinned: r.pinned === true,
    localOnly: r.localOnly === true,
    // 收藏夹 id 只在登录版的服务端有意义：导入不猜它，一律「未分类」
    collectionId: null,
    ...(tags.length > 0 ? { tags } : {}),
    deletedAt: null,
    syncState: 'local',
  }
}

/** 解析整份导出文件；格式不对直接给出可读的原因 */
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
  /** 真正会新增的条目 */
  added: Snippet[]
  /** 重复被跳过的条数（id 相同或正文相同，含文件内部重复） */
  duplicates: number
  /** 格式不对被跳过的条数 */
  invalid: number
  /** 超出在用上限、需要清退的条数（匿名版移入回收站；登录版移出本机缓存） */
  overflow: number
  /** 其中属于「这次导入的条目」的条数：它们的时间戳最旧，导入后会直接进回收站 */
  importedEvicted: number
  /** 将被清退的条目标题（最多列几条，界面自己截断） */
  evictedTitles: string[]
  /** 置顶条目本身就已超出上限：一条也清退不掉，无法导入 */
  blocked: boolean
  /** 置顶条目的条数（说明文案里如实写出） */
  pinnedCount: number
}

/**
 * 导入前的预览计算：不写任何数据。
 * existing 传库里的全部条目（含回收站墓碑），maxEntries 是在用上限。
 */
export function planImport(
  existing: readonly Snippet[],
  incoming: readonly Snippet[],
  maxEntries: number,
  invalid = 0,
  /** 与 store.evictsToTrash 一致：false 是登录版缓存规则（按时间截断、置顶不例外、不进回收站） */
  evictToTrash = true,
): ImportPlan {
  const knownIds = new Set(existing.map((s) => s.id))
  const knownContents = new Set(existing.map((s) => s.content))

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

  const active = [...existing.filter((s) => s.deletedAt == null), ...added]
  const { keep, evict } = evictToTrash
    ? planCapacity(active, maxEntries)
    : truncateByAge(active, maxEntries)
  const pinnedCount = active.filter((s) => s.pinned === true).length
  const evictedIds = new Set(evict.map((s) => s.id))

  return {
    added,
    duplicates,
    invalid,
    overflow: evict.length,
    // 导入保留原始时间戳：库里更旧的条目先被清退；时间戳最旧的导入条目也可能直接进回收站
    importedEvicted: added.filter((s) => evictedIds.has(s.id)).length,
    evictedTitles: evict.map((s) => s.title),
    // 置顶不参与清退：只有置顶条目自己就超出上限时才真的无处可放
    blocked: keep.length > maxEntries,
    pinnedCount,
  }
}

/** 登录版缓存的容量规则：按 updatedAt 从新到旧留满上限，其余移出本机缓存（置顶不例外） */
function truncateByAge(
  active: readonly Snippet[],
  maxEntries: number,
): { keep: Snippet[]; evict: Snippet[] } {
  const sorted = [...active].sort((a, b) => b.updatedAt - a.updatedAt)
  return { keep: sorted.slice(0, maxEntries), evict: sorted.slice(maxEntries) }
}
