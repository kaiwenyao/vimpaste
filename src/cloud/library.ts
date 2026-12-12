import { isLangId, languageForKind } from '../detection/language'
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

/** 片段库的加载状态：首屏不等全库，所以「加载中 / 空 / 失败」必须分开表达。 */
export type LibraryStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface LibraryLoadState {
  status: LibraryStatus
  /** status = 'error' 时面向用户的失败原因 */
  error: string | null
}

interface PinIntent {
  pinned: boolean
  /** 最近一次服务端确认的置顶状态：最后一次点击失败时回滚到它 */
  serverPinned: boolean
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
  const kind = api.kind === 'prompt' ? 'prompt' : 'command'
  return {
    id: api.id,
    kind,
    title: api.title,
    ...(api.titleAuto !== null ? { titleAuto: api.titleAuto } : {}),
    content: api.content,
    ...(api.note ? { note: api.note } : {}),
    // 服务端历史行可能带着命令时代的语言；Prompt 只保留 Markdown / 纯文本。
    langId: languageForKind(kind, isLangId(api.langId) ? api.langId : 'plaintext'),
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
 * 不进行本地持久化、同步排队或冲突副本创建。
 *
 * 同一条目的写操作在客户端串行排队：后一个请求使用前一个确认后的 updatedAt，
 * 避免用户自己连点两次就被误判成「其他设备更新」。
 */
export class CloudLibrary {
  private list: Snippet[] = []
  private status: LibraryStatus = 'idle'
  private loadError: string | null = null
  private readonly listeners = new Set<(list: Snippet[]) => void>()
  private readonly statusListeners = new Set<(state: LibraryLoadState) => void>()
  /** 每条片段一条写队列：前一个请求结束（成功或失败）后才发下一个 */
  private readonly writes = new Map<string, Promise<unknown>>()
  /** 进行中的每次 load() 各一份：加载期间确认的写入（null = 已移入回收站） */
  private readonly loadWrites = new Set<Map<string, Snippet | null>>()
  /** 置顶请求进行中的用户意图：确认行回来时不把界面翻回旧状态 */
  private readonly pinIntents = new Map<string, PinIntent>()

  constructor(
    private readonly api: CloudLibraryTransport = cloudApi,
    initial?: Snippet[],
  ) {
    this.list = initial ?? []
    // 传入初值即视为已就绪（测试与账号切换用）；没有初值则等待 load()
    if (initial !== undefined) this.status = 'ready'
  }

  current(): Snippet[] {
    return this.list
  }

  loadState(): LibraryLoadState {
    return { status: this.status, error: this.loadError }
  }

  subscribe(listener: (list: Snippet[]) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  subscribeState(listener: (state: LibraryLoadState) => void): () => void {
    this.statusListeners.add(listener)
    // 订阅即拿到当前状态：后台加载可能在订阅之前就结束了
    listener(this.loadState())
    return () => this.statusListeners.delete(listener)
  }

  async load(): Promise<void> {
    this.setLoadState({ status: 'loading', error: null })
    const writes = new Map<string, Snippet | null>()
    this.loadWrites.add(writes)
    try {
      const items: Snippet[] = []
      let cursor: string | undefined
      do {
        const page: { items: ApiSnippet[]; nextCursor?: string } =
          await this.api.listSnippets(cursor)
        items.push(...page.items.map(apiToSnippet))
        cursor = page.nextCursor
      } while (cursor)
      this.loadWrites.delete(writes)
      this.list = this.mergeLoadWrites(items, writes)
      this.setLoadState({ status: 'ready', error: null })
      this.emit()
    } catch (error) {
      this.setLoadState({
        status: 'error',
        error: error instanceof Error ? error.message : '片段库加载失败，请重试',
      })
      throw error
    } finally {
      this.loadWrites.delete(writes)
    }
  }

  async create(draft: SnippetDraft): Promise<Snippet> {
    const created = apiToSnippet(await this.api.createSnippet(snippetToApi(draft)))
    this.upsertConfirmed(created)
    return created
  }

  async update(id: string, patch: SnippetPatch, baseUpdatedAt?: number): Promise<Snippet> {
    // 同一 id 串行：前一个请求（成功或失败）结束后才发下一个，
    // performUpdate 再取那一刻内存里的 updatedAt 作为 base。
    const previous = this.writes.get(id)
    const run = (previous === undefined ? Promise.resolve() : previous.catch(() => {})).then(() =>
      this.performUpdate(id, patch, baseUpdatedAt),
    )
    this.writes.set(id, run)
    try {
      return await run
    } finally {
      if (this.writes.get(id) === run) this.writes.delete(id)
    }
  }

  private async performUpdate(
    id: string,
    patch: SnippetPatch,
    baseUpdatedAt?: number,
  ): Promise<Snippet> {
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

  /**
   * 置顶是低风险操作：先在内存里翻转让界面立刻响应，失败再回滚。
   * 仍然走 update 的写队列，后续修改会拿到这次确认后的版本号。
   */
  async setPinned(id: string, pinned: boolean): Promise<Snippet> {
    const current = this.list.find((item) => item.id === id)
    if (!current) {
      throw new CloudApiError(404, 'NOT_FOUND', '条目不存在，请刷新后重试')
    }
    if (current.pinned === pinned) return current
    const intent: PinIntent = {
      pinned,
      serverPinned: this.pinIntents.get(id)?.serverPinned ?? current.pinned === true,
    }
    this.pinIntents.set(id, intent)
    this.upsertLocal({ ...current, pinned })
    try {
      return await this.update(id, { pinned })
    } catch (error) {
      // 只有最后一次点击失败才回滚；更早的失败交给后面的请求覆盖
      if (this.pinIntents.get(id) === intent) {
        this.pinIntents.delete(id)
        const latest = this.list.find((item) => item.id === id)
        if (latest) this.upsertLocal({ ...latest, pinned: intent.serverPinned })
      }
      throw error
    } finally {
      if (this.pinIntents.get(id) === intent) this.pinIntents.delete(id)
    }
  }

  /**
   * 逐条移入回收站。批量清空时传 onProgress 以便界面显示「已处理 n / N」；
   * 中途失败会抛出，已完成的条目保持已删除——调用方据此如实说明进度。
   */
  async trash(ids: string[], onProgress?: (done: number, total: number) => void): Promise<void> {
    let done = 0
    for (const id of ids) {
      try {
        await this.api.deleteSnippet(id)
      } catch (error) {
        // 已经不在服务端（例如 401 重登后重试整批）：算作已完成，让批量操作可重入
        if (!(error instanceof CloudApiError && error.status === 404)) throw error
      }
      this.list = this.list.filter((item) => item.id !== id)
      this.track(id, null)
      this.emit()
      done += 1
      onProgress?.(done, ids.length)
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
      for (const item of created) {
        byId.set(item.id, item)
        this.track(item.id, item)
      }
      this.list = [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt)
      this.emit()
    }
    return { created, skipped: result.skipped }
  }

  /** 服务端确认后的行；置顶请求还没结束时保留用户最后一次点击的置顶状态 */
  private upsertConfirmed(item: Snippet): void {
    const intent = this.pinIntents.get(item.id)
    if (intent) {
      intent.serverPinned = item.pinned === true
      this.upsertLocal({ ...item, pinned: intent.pinned })
      return
    }
    this.upsertLocal(item)
  }

  /** 发布一行到内存快照（乐观更新与确认后的行都走这里） */
  private upsertLocal(item: Snippet): void {
    const byId = new Map(this.list.map((current) => [current.id, current]))
    if (item.deletedAt == null) byId.set(item.id, item)
    else byId.delete(item.id)
    this.list = [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt)
    this.track(item.id, item.deletedAt == null ? item : null)
    this.emit()
  }

  /** 记下加载进行期间的本地写入：load() 结束时据此合并，不让旧快照盖掉新写入 */
  private track(id: string, item: Snippet | null): void {
    for (const writes of this.loadWrites) writes.set(id, item)
  }

  private mergeLoadWrites(items: Snippet[], writes: Map<string, Snippet | null>): Snippet[] {
    if (writes.size === 0) return items
    const byId = new Map(items.map((item) => [item.id, item]))
    for (const [id, local] of writes) {
      if (local === null) {
        byId.delete(id)
        continue
      }
      const loaded = byId.get(id)
      if (!loaded || loaded.updatedAt <= local.updatedAt) byId.set(id, local)
    }
    return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt)
  }

  private setLoadState(next: LibraryLoadState): void {
    this.status = next.status
    this.loadError = next.error
    for (const listener of this.statusListeners) listener({ ...next })
  }

  private emit(): void {
    for (const listener of this.listeners) listener(this.list)
  }
}
