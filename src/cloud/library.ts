import { isLangId } from '../detection/language'
import type { Snippet } from '../storage/snippets'
import {
  cloudApi,
  CloudApiError,
  type ApiSnippet,
  type BatchResult,
  type SnippetPatchPayload,
  type SnippetWritePayload,
} from './api'

export type SnippetDraft = Omit<Snippet, 'createdAt' | 'updatedAt'> & {
  createdAt?: number
  updatedAt?: number
}

export type SnippetPatch = Partial<Omit<SnippetDraft, 'id' | 'note'>> & {
  note?: string | null
}

export interface ImportReport {
  created: Snippet[]
  skipped: string[]
}

export interface CloudLibraryTransport {
  listSnippets(cursor?: string): Promise<{ items: ApiSnippet[]; nextCursor?: string }>
  createSnippet(payload: SnippetWritePayload): Promise<ApiSnippet>
  updateSnippet(id: string, patch: SnippetPatchPayload): Promise<ApiSnippet>
  batchSnippets(items: SnippetWritePayload[]): Promise<BatchResult>
  trash(): Promise<{ items: ApiSnippet[]; retentionDays: number }>
  deleteSnippet(id: string): Promise<void>
  restoreSnippet(id: string): Promise<ApiSnippet>
  purgeSnippet(id: string): Promise<void>
  emptyTrash(): Promise<number>
  recordUsage(id: string): Promise<ApiSnippet>
}

export function apiToSnippet(api: ApiSnippet): Snippet {
  return {
    id: api.id,
    kind: api.kind,
    title: api.title,
    ...(api.titleAuto !== null ? { titleAuto: api.titleAuto } : {}),
    content: api.content,
    ...(api.note ? { note: api.note } : {}),
    langId: isLangId(api.langId) ? api.langId : 'plaintext',
    pinned: api.pinned,
    collectionId: api.collectionId,
    tags: api.tags,
    createdAt: api.createdAt,
    updatedAt: api.updatedAt,
    usageCount: api.usageCount,
    lastUsedAt: api.lastUsedAt,
    deletedAt: api.deletedAt,
  }
}

export function snippetToApi(snippet: SnippetDraft): SnippetWritePayload {
  return {
    id: snippet.id,
    kind: snippet.kind ?? 'command',
    title: snippet.title,
    titleAuto: snippet.titleAuto === true,
    content: snippet.content,
    note: snippet.note ?? null,
    langId: snippet.langId,
    pinned: snippet.pinned === true,
    usageCount: snippet.usageCount ?? 0,
    lastUsedAt: snippet.lastUsedAt ?? null,
    collectionId: snippet.collectionId ?? null,
    tags: snippet.tags ?? [],
    ...(snippet.createdAt !== undefined ? { createdAt: snippet.createdAt } : {}),
    ...(snippet.updatedAt !== undefined ? { updatedAt: snippet.updatedAt } : {}),
  }
}

/**
 * 登录后的唯一片段数据源。快照只存在内存中，且只有服务端确认后才发布。
 * 不进行本地持久化、乐观更新、同步排队或冲突副本创建。
 */
export class CloudLibrary {
  private list: Snippet[] = []
  private readonly listeners = new Set<(list: Snippet[]) => void>()

  constructor(
    private readonly api: CloudLibraryTransport = cloudApi,
    initial: Snippet[] = [],
  ) {
    this.list = initial
  }

  current(): Snippet[] {
    return this.list
  }

  subscribe(listener: (list: Snippet[]) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async load(): Promise<void> {
    const items: Snippet[] = []
    let cursor: string | undefined
    do {
      const page: { items: ApiSnippet[]; nextCursor?: string } = await this.api.listSnippets(cursor)
      items.push(...page.items.map(apiToSnippet))
      cursor = page.nextCursor
    } while (cursor)
    this.list = items
    this.emit()
  }

  async create(draft: SnippetDraft): Promise<Snippet> {
    const created = apiToSnippet(await this.api.createSnippet(snippetToApi(draft)))
    this.upsertConfirmed(created)
    return created
  }

  async update(id: string, patch: SnippetPatch, baseUpdatedAt?: number): Promise<Snippet> {
    const current = this.list.find((item) => item.id === id)
    const base = baseUpdatedAt ?? current?.updatedAt
    if (base === undefined) {
      throw new CloudApiError(404, 'NOT_FOUND', '条目不存在，请刷新后重试')
    }
    const request: SnippetPatchPayload = {
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.titleAuto !== undefined ? { titleAuto: patch.titleAuto } : {}),
      ...(patch.content !== undefined ? { content: patch.content } : {}),
      ...(patch.note !== undefined ? { note: patch.note ?? null } : {}),
      ...(patch.langId !== undefined ? { langId: patch.langId } : {}),
      ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
      ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
      ...(patch.collectionId !== undefined ? { collectionId: patch.collectionId ?? null } : {}),
      ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
      baseUpdatedAt: base,
    }
    const updated = apiToSnippet(await this.api.updateSnippet(id, request))
    this.upsertConfirmed(updated)
    return updated
  }

  async trash(ids: string[]): Promise<void> {
    for (const id of ids) {
      await this.api.deleteSnippet(id)
      this.list = this.list.filter((item) => item.id !== id)
      this.emit()
    }
  }

  async loadTrash(): Promise<{ items: ApiSnippet[]; retentionDays: number }> {
    return this.api.trash()
  }

  async restore(id: string): Promise<Snippet> {
    const restored = apiToSnippet(await this.api.restoreSnippet(id))
    this.upsertConfirmed(restored)
    return restored
  }

  async purge(id: string): Promise<void> {
    await this.api.purgeSnippet(id)
  }

  async emptyTrash(): Promise<number> {
    return this.api.emptyTrash()
  }

  recordUse(id: string): void {
    void this.api.recordUsage(id).then(
      (row) => this.upsertConfirmed(apiToSnippet(row)),
      () => {
        // 使用计数是尽力而为；失败不影响正文或复制结果。
      },
    )
  }

  async importMany(items: SnippetDraft[]): Promise<ImportReport> {
    const result = await this.api.batchSnippets(items.map(snippetToApi))
    const created = result.created.map(apiToSnippet)
    if (created.length > 0) {
      const byId = new Map(this.list.map((item) => [item.id, item]))
      for (const item of created) byId.set(item.id, item)
      this.list = [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt)
      this.emit()
    }
    return { created, skipped: result.skipped }
  }

  private upsertConfirmed(item: Snippet): void {
    const byId = new Map(this.list.map((current) => [current.id, current]))
    if (item.deletedAt == null) byId.set(item.id, item)
    else byId.delete(item.id)
    this.list = [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt)
    this.emit()
  }

  private emit(): void {
    for (const listener of this.listeners) listener(this.list)
  }
}
