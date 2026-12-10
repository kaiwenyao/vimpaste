import { sanitizeSnippet, type Snippet } from '../storage/snippets'
import { deriveTitle } from '../utils/suggestTitle'
import { createHistoryId } from '../utils/id'
import type { SnippetDraft } from './library'

/** Phase 4（迁移上线至少 30 天后，2027-01-10 起）删除整个迁移模块。 */
export const LEGACY_MIGRATION_REMOVE_AFTER = '2027-01-10'

export type LegacySource = 'pending' | 'localOnly' | 'anonymous'

export interface LegacySnippet {
  snippet: Snippet
  source: LegacySource
}

const ANONYMOUS_KEY = 'vimpaste.history.v1'
const VARFILL_KEY = 'vimpaste.varfill.v1'
const MERGE_ASKED_PREFIX = 'vimpaste.mergeasked.v1'

export const legacyKeysFor = (userId: number) => ({
  anonymous: ANONYMOUS_KEY,
  cache: `vimpaste.snippets.v2.${userId}`,
  queue: `vimpaste.syncqueue.v1.${userId}`,
})

function parseArray(raw: string | null): unknown[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function toLegacy(raw: unknown, source: LegacySource): LegacySnippet | null {
  const snippet = sanitizeSnippet(raw)
  if (!snippet || snippet.deletedAt != null) return null
  if (snippet.titleAuto === undefined) {
    snippet.titleAuto = snippet.title === deriveTitle(snippet.content)
  }
  return { snippet, source }
}

/** 只读旧版本遗留内容；调用方未作出选择前绝不调用清理函数。 */
export function readLegacySnippets(userId: number): LegacySnippet[] {
  const keys = legacyKeysFor(userId)
  // 无内容价值的状态按方案直接清理；正文相关键保持原样。
  localStorage.removeItem(VARFILL_KEY)
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(MERGE_ASKED_PREFIX)) localStorage.removeItem(key)
  }
  const byId = new Map<string, LegacySnippet>()
  for (const raw of parseArray(localStorage.getItem(keys.anonymous))) {
    const item = toLegacy(raw, 'anonymous')
    if (item) byId.set(item.snippet.id, item)
  }
  let queueUpserts: unknown[] = []
  try {
    const queue = JSON.parse(localStorage.getItem(keys.queue) ?? '{}') as { upserts?: unknown }
    queueUpserts = Array.isArray(queue.upserts) ? queue.upserts : []
  } catch {
    // 损坏队列没有可迁移内容，但原键仍保留到用户明确选择。
  }
  const pendingRaw = [
    ...parseArray(localStorage.getItem(keys.cache)).filter((raw) => {
      if (typeof raw !== 'object' || raw === null) return false
      const record = raw as Record<string, unknown>
      return record.localOnly !== true && record.syncState !== 'synced'
    }),
    ...queueUpserts,
  ]
  for (const raw of pendingRaw) {
    const item = toLegacy(raw, 'pending')
    if (item) byId.set(item.snippet.id, item)
  }
  for (const raw of parseArray(localStorage.getItem(keys.cache))) {
    if (typeof raw !== 'object' || raw === null) continue
    if ((raw as Record<string, unknown>).localOnly !== true) continue
    const item = toLegacy(raw, 'localOnly')
    if (item) byId.set(item.snippet.id, item)
  }
  return [...byId.values()].sort((a, b) => b.snippet.updatedAt - a.snippet.updatedAt)
}

export function prepareLegacyUpload(items: LegacySnippet[], remote: Snippet[]): SnippetDraft[] {
  const remoteById = new Map(remote.map((snippet) => [snippet.id, snippet]))
  return items.map(({ snippet }) => {
    const current = remoteById.get(snippet.id)
    if (current && current.updatedAt > snippet.updatedAt) {
      return {
        ...snippet,
        id: createHistoryId(),
        title: `${snippet.title}（本机旧版）`,
        titleAuto: false,
        deletedAt: null,
      }
    }
    return { ...snippet, deletedAt: null }
  })
}

/** 部分上传成功：只移除用户已选择上传的条目，未勾选内容原样保留。 */
export function removeUploadedLegacySnippets(userId: number, uploadedIds: Set<string>): void {
  const keys = legacyKeysFor(userId)
  const filterIds = (raw: unknown[]): unknown[] =>
    raw.filter((item) => {
      if (typeof item !== 'object' || item === null) return true
      return !uploadedIds.has(String((item as Record<string, unknown>).id ?? ''))
    })
  const anonymous = filterIds(parseArray(localStorage.getItem(keys.anonymous)))
  if (anonymous.length > 0) localStorage.setItem(keys.anonymous, JSON.stringify(anonymous))
  else localStorage.removeItem(keys.anonymous)

  const cache = filterIds(parseArray(localStorage.getItem(keys.cache))).filter((raw) => {
    if (typeof raw !== 'object' || raw === null) return false
    const record = raw as Record<string, unknown>
    return record.localOnly === true || record.syncState !== 'synced'
  })
  if (cache.length > 0) localStorage.setItem(keys.cache, JSON.stringify(cache))
  else localStorage.removeItem(keys.cache)

  try {
    const queue = JSON.parse(localStorage.getItem(keys.queue) ?? '{}') as {
      upserts?: unknown[]
      deletes?: unknown[]
    }
    const next = {
      ...queue,
      upserts: filterIds(Array.isArray(queue.upserts) ? queue.upserts : []),
    }
    if (next.upserts.length === 0 && (!Array.isArray(next.deletes) || next.deletes.length === 0)) {
      localStorage.removeItem(keys.queue)
    } else {
      localStorage.setItem(keys.queue, JSON.stringify(next))
    }
  } catch {
    // 损坏队列无法安全重写，保留原键；下次仍由用户决定导出或丢弃。
  }
}

/** 只有全部上传成功或用户二次确认丢弃后才允许调用。 */
export function clearLegacySnippets(userId: number): void {
  const keys = legacyKeysFor(userId)
  localStorage.removeItem(keys.anonymous)
  localStorage.removeItem(keys.cache)
  localStorage.removeItem(keys.queue)
  localStorage.removeItem(VARFILL_KEY)
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(MERGE_ASKED_PREFIX)) localStorage.removeItem(key)
  }
}
