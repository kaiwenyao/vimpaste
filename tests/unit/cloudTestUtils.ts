import {
  CloudApiError,
  type ApiSnippet,
  type SnippetPatchPayload,
  type SnippetWritePayload,
} from '../../src/cloud/api'
import { CloudLibrary, apiToSnippet, type CloudLibraryTransport } from '../../src/cloud/library'
import { CloudSession } from '../../src/cloud/session'
import type { Snippet } from '../../src/storage/snippets'

export const TEST_USER = { id: 7, email: 'ops@example.com', name: null }

export function makeApiSnippet(overrides: Partial<ApiSnippet> = {}): ApiSnippet {
  const now = Date.now()
  return {
    id: crypto.randomUUID(),
    kind: 'command',
    title: 'echo test',
    titleAuto: false,
    content: 'echo test',
    note: null,
    langId: 'shell',
    pinned: false,
    usageCount: 0,
    lastUsedAt: null,
    collectionId: null,
    tags: [],
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  }
}

export function writeToRow(payload: SnippetWritePayload, now = Date.now()): ApiSnippet {
  return makeApiSnippet({
    id: payload.id,
    kind: payload.kind,
    title: payload.title,
    titleAuto: payload.titleAuto,
    content: payload.content,
    note: payload.note,
    langId: payload.langId,
    pinned: payload.pinned,
    usageCount: payload.usageCount ?? 0,
    lastUsedAt: payload.lastUsedAt ?? null,
    collectionId: payload.collectionId,
    tags: payload.tags,
    createdAt: payload.createdAt ?? now,
    updatedAt: now,
  })
}

export class MemoryTransport implements CloudLibraryTransport {
  rows: ApiSnippet[]
  failNext: { code?: string; status?: number; message?: string } | null = null

  constructor(seed: ApiSnippet[] = []) {
    this.rows = seed.map((row) => ({ ...row, tags: [...row.tags] }))
  }

  private maybeFail(): void {
    if (!this.failNext) return
    const failure = this.failNext
    this.failNext = null
    throw new CloudApiError(
      failure.status ?? 500,
      failure.code ?? 'INTERNAL',
      failure.message ?? '模拟服务端失败',
    )
  }

  private row(id: string): ApiSnippet {
    const row = this.rows.find((item) => item.id === id)
    if (!row) throw new CloudApiError(404, 'NOT_FOUND', '条目不存在')
    return row
  }

  async listSnippets(): Promise<{ items: ApiSnippet[]; nextCursor?: string }> {
    this.maybeFail()
    return {
      items: this.rows
        .filter((row) => row.deletedAt == null)
        .sort((a, b) => b.updatedAt - a.updatedAt),
    }
  }

  async createSnippet(payload: SnippetWritePayload): Promise<ApiSnippet> {
    this.maybeFail()
    const existing = this.rows.find((row) => row.id === payload.id)
    if (existing) return existing
    const row = writeToRow({ ...payload, createdAt: undefined })
    this.rows.push(row)
    return row
  }

  async updateSnippet(id: string, patch: SnippetPatchPayload): Promise<ApiSnippet> {
    this.maybeFail()
    const row = this.row(id)
    if (row.updatedAt !== patch.baseUpdatedAt) {
      throw new CloudApiError(409, 'UPDATE_CONFLICT', '条目已在其他设备上被更新', {
        server: row,
      })
    }
    const { baseUpdatedAt: _baseUpdatedAt, ...fields } = patch
    Object.assign(row, fields, { updatedAt: Date.now() })
    return row
  }

  async batchSnippets(items: SnippetWritePayload[]) {
    this.maybeFail()
    const created: ApiSnippet[] = []
    const skipped: string[] = []
    for (const payload of items) {
      if (this.rows.some((row) => row.id === payload.id)) {
        skipped.push(payload.id)
        continue
      }
      const row = writeToRow(payload)
      this.rows.push(row)
      created.push(row)
    }
    return { created, skipped }
  }

  async trash(): Promise<{ items: ApiSnippet[]; retentionDays: number }> {
    this.maybeFail()
    return {
      items: this.rows.filter((row) => row.deletedAt != null),
      retentionDays: 30,
    }
  }

  async deleteSnippet(id: string): Promise<void> {
    this.maybeFail()
    const row = this.row(id)
    const now = Date.now()
    row.deletedAt = now
    row.updatedAt = now
  }

  async restoreSnippet(id: string): Promise<ApiSnippet> {
    this.maybeFail()
    const row = this.row(id)
    row.deletedAt = null
    row.updatedAt = Date.now()
    return row
  }

  async purgeSnippet(id: string): Promise<void> {
    this.maybeFail()
    this.row(id)
    this.rows = this.rows.filter((row) => row.id !== id)
  }

  async emptyTrash(): Promise<number> {
    this.maybeFail()
    const count = this.rows.filter((row) => row.deletedAt != null).length
    this.rows = this.rows.filter((row) => row.deletedAt == null)
    return count
  }

  async recordUsage(id: string): Promise<ApiSnippet> {
    const row = this.row(id)
    row.usageCount += 1
    row.lastUsedAt = Date.now()
    return row
  }

  snippets(): Snippet[] {
    return this.rows.map(apiToSnippet)
  }
}

export function createTestSession(seed: ApiSnippet[] = []) {
  const transport = new MemoryTransport(seed)
  const library = new CloudLibrary(
    transport,
    seed.filter((row) => row.deletedAt == null).map(apiToSnippet),
  )
  const session = new CloudSession(TEST_USER, library)
  return { session, library, transport }
}
