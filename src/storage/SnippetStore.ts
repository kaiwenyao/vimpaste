/**
 * SnippetStore 抽象（plan-v2-accounts.md §4.3）：UI 不关心数据在哪。
 * - LocalSnippetStore：localStorage（匿名路径，也是登录后的本地缓存底层）；
 * - CloudSnippetStore：包一层同步队列——读走本地（瞬时响应），写先落本地再入队推送。
 *
 * 删除语义（回收站）：`trash()` 写墓碑、保留内容 30 天；`restore()` 清墓碑回到片段库；
 * `purge()` / `emptyTrash()` 才是不可恢复的硬删；`purgeExpired()` 清掉到期墓碑。
 * `remove()` 仍是「立即硬删」——它服务于回收站自身的清空路径与同步引擎的下行墓碑落地，
 * 不再是 UI 上「删除条目」的入口（那是 trash）。
 *
 * 与计划中接口的差异：list/upsert/remove 之外增加了 subscribe（React 状态同步用）
 * 与 replaceAll（登录全量拉取 / 登出回退用），均为实现同步引擎所需的最小扩展。
 */
import type { Snippet } from './snippets'
import {
  dropSnippets,
  evictionCandidateOf,
  isTrashExpired,
  isTrashed,
  loadSnippetsFrom,
  markRestored,
  markTrashed,
  RestoreCapError,
  restoreBlockedByCap,
  saveSnippetsTo,
  SNIPPET_MAX_CHARS,
  storedEntryCount,
  trashedSnippets,
  upsertSnippet,
  type SnippetStorageConfig,
} from './snippets'

/**
 * upsert 的实际结果。界面只认它，不认「调用过 upsert」：
 * 只有 ok 时条目才真的在磁盘上；失败时内存与磁盘都停在写入之前。
 */
export type UpsertResult =
  { ok: true; snippet: Snippet; evicted: Snippet[] } | { ok: false; reason: UpsertFailure }

export type UpsertFailure = 'empty' | 'too-long' | 'storage' | 'full'

/** importMany 的实际结果：只有 ok 时条目才真的在磁盘上 */
export type ImportResult =
  { ok: true; added: Snippet[]; evicted: Snippet[] } | { ok: false; reason: 'storage' | 'full' }

/**
 * 片段库已满时，再存一条新片段会发生什么（保存前据此提前告知用户）：
 * - room：还有名额，直接存；
 * - evict：会清退 entry 这一条（匿名本地路径：置顶不参与，清退进回收站）；
 * - blocked：满了，但没有任何可清退的条目（匿名本地路径下全部条目都已置顶）——这次存不进去。
 */
export type EvictionPreview =
  { kind: 'room' } | { kind: 'evict'; entry: Snippet } | { kind: 'blocked' }

/** 写盘失败时抛给调用方的错误（文案面向用户） */
export const STORAGE_WRITE_MESSAGE = '本机存储空间不足，改动没有写入'
export class StorageWriteError extends Error {
  constructor() {
    super(STORAGE_WRITE_MESSAGE)
    this.name = 'StorageWriteError'
  }
}

export interface SnippetStore {
  /** 当前快照（同步返回，便于 React 初始化）。含回收站墓碑，UI 用 alive/trash 视图取子集 */
  current(): Snippet[]
  /**
   * 写入或更新一条，返回实际落盘结果：
   * - 内容为空 / 超过单条上限：直接拒绝，不碰存储；
   * - 片段库已满且没有任何可清退的条目（全是置顶）：返回 full，不碰存储；
   * - 存储写不进去：返回 storage，内存与磁盘都回到写入之前；
   * - 成功：evicted 是因条数上限被移入回收站的条目（通常为空）。
   *   匿名本地路径下它们只是被移入回收站（仍可恢复），登录版缓存里则是真的被丢弃。
   */
  upsert(snippet: Snippet): UpsertResult
  /** 片段库已满时，再存一条新片段会发生什么；未满返回 { kind: 'room' } */
  evictionPreview(): EvictionPreview
  /** 兼容旧入口：已满且能清退时返回那一条；未满 / 全是置顶时返回 null */
  evictionCandidate(): Snippet | null
  /** 在用条目是否已达上限 */
  isFull(): boolean
  /**
   * 批量写入（JSON 导入）：一次性落盘，超出上限的条目按同一规则移入回收站。
   * 写盘失败时内存与磁盘都停在写入之前。
   */
  importMany(snippets: readonly Snippet[]): ImportResult
  /**
   * 删除进回收站：写墓碑（deletedAt = now），内容原样保留，保留期内可恢复。
   * 云端模式下会触发 onRemove 钩子 → 入队服务端软删除。写盘失败时返回 false（条目原地不动）。
   */
  trash(id: string): boolean
  /** 批量删除进回收站（「清空全部片段」用）：只落盘一次，回调逐条触发 */
  trashMany(ids: readonly string[]): boolean
  /** 在用条目上限：恢复前要查，满了再恢复会挤掉别的条目 */
  readonly maxEntries: number
  /** 清退是否走回收站（匿名本地路径 true；登录版缓存 false，直接丢弃） */
  readonly evictsToTrash: boolean
  /**
   * 从回收站恢复：墓碑清零、updatedAt 推到当前时刻。
   * 在用条目已达上限时抛 RestoreCapError，写盘失败时抛 StorageWriteError，两者都不改任何数据。
   */
  restore(id: string): void
  /** 彻底删除单条（不可恢复）；仅对回收站里的墓碑生效 */
  purge(id: string): void
  /** 清空回收站：硬删全部墓碑 */
  emptyTrash(): void
  /** 清理到期墓碑（打开应用时惰性执行），返回清理条数 */
  purgeExpired(now?: number): number
  /** 立即硬删（回收站清空路径 / 同步引擎下行墓碑落地用） */
  remove(id: string): void
  /** 回收站视图：墓碑条目，按删除时间倒序，已排除到期未清理的 */
  trashEntries(now?: number): Snippet[]
  /** 全量替换（登录全量拉取、合并向导、登出回退） */
  replaceAll(snippets: Snippet[]): void
  /** 订阅变更；返回取消订阅函数 */
  subscribe(listener: (snippets: Snippet[]) => void): () => void
  /**
   * 记录一次复制使用：usageCount +1、lastUsedAt = now。
   * 刻意不改 updatedAt、不触发 onUpsert——使用不是内容变更，不应进入同步队列。
   */
  recordUse(id: string): void
}

export interface LocalWriteHooks {
  /** 写透本地缓存后触发（云端 store 用它把变更推入同步队列） */
  onUpsert?: (snippet: Snippet) => void
  /** 本地删除后触发（云端 store 用它入队软删除） */
  onRemove?: (id: string) => void
}

export class LocalSnippetStore implements SnippetStore {
  private list: Snippet[]
  private readonly listeners = new Set<(snippets: Snippet[]) => void>()

  constructor(
    private readonly storage: SnippetStorageConfig,
    private readonly hooks: LocalWriteHooks = {},
  ) {
    const onDisk = storedEntryCount(storage)
    this.list = loadSnippetsFrom(storage)
    // 读取时清掉了到期墓碑（或被上限截断 / 丢掉损坏条目）：把清理结果写回磁盘，
    // 否则过期数据会一直占着额度——「到期自动删除」得真的把数据删掉，
    // 而不只是让它看不见。条数相等时不重写，启动不白花一次序列化。
    if (onDisk !== null && onDisk > this.list.length) this.persist()
  }

  get maxEntries(): number {
    return this.storage.maxEntries
  }

  get evictsToTrash(): boolean {
    return this.storage.evictToTrash === true
  }

  current(): Snippet[] {
    return this.list
  }

  evictionPreview(): EvictionPreview {
    const active = this.list.filter((s) => s.deletedAt == null)
    if (active.length < this.storage.maxEntries) return { kind: 'room' }
    if (this.storage.evictToTrash !== true) {
      // 登录版缓存沿用旧规则：按 updatedAt 选最旧的一条，置顶也不例外，被挤掉后直接丢弃
      return {
        kind: 'evict',
        entry: active.reduce((oldest, s) => (s.updatedAt < oldest.updatedAt ? s : oldest)),
      }
    }
    const candidate = evictionCandidateOf(active, this.storage.maxEntries)
    return candidate === null ? { kind: 'blocked' } : { kind: 'evict', entry: candidate }
  }

  evictionCandidate(): Snippet | null {
    const preview = this.evictionPreview()
    return preview.kind === 'evict' ? preview.entry : null
  }

  isFull(): boolean {
    return this.list.filter((s) => s.deletedAt == null).length >= this.storage.maxEntries
  }

  upsert(snippet: Snippet): UpsertResult {
    // 这两种拒绝不碰存储：磁盘与内存都停在写入之前
    if (snippet.content === '') return { ok: false, reason: 'empty' }
    if (snippet.content.length > SNIPPET_MAX_CHARS) return { ok: false, reason: 'too-long' }
    const before = this.list
    const isNew = !before.some((s) => s.id === snippet.id)
    // 新条目 + 全部置顶：没有任何可清退的条目。提前拒绝，绝不把刚存的这条挤进回收站
    if (isNew && this.storage.evictToTrash === true && this.evictionPreview().kind === 'blocked') {
      return { ok: false, reason: 'full' }
    }
    this.list = upsertSnippet(before, snippet)
    if (!this.persist()) {
      this.list = before
      return { ok: false, reason: 'storage' }
    }
    // 写进去了但这条自己被容量规则清退了（它比库里其它条目都旧）：把磁盘也恢复原样
    const stored = this.list.find((s) => s.id === snippet.id)
    if (!stored || stored.deletedAt != null) {
      this.list = before
      this.persist()
      return { ok: false, reason: 'storage' }
    }
    const evicted = this.evictedSince(before)
    this.hooks.onUpsert?.(stored)
    // 容量清退只是腾出本机的位置，绝不触发 onRemove：登录版里 onRemove 会入队服务端删除，
    // 本机缓存满了不等于用户删了它（匿名版没有钩子，被清退的条目已在本机回收站里）
    this.emit()
    return { ok: true, snippet: stored, evicted }
  }

  importMany(snippets: readonly Snippet[]): ImportResult {
    const incoming = snippets.filter(
      (s) => s.content !== '' && s.content.length <= SNIPPET_MAX_CHARS,
    )
    if (incoming.length === 0) return { ok: true, added: [], evicted: [] }
    const before = this.list
    let next = before
    for (const snippet of incoming) next = upsertSnippet(next, snippet)
    this.list = next
    if (!this.persist()) {
      this.list = before
      return { ok: false, reason: 'storage' }
    }
    // 落盘后仍留在片段库里的才算「新增」；被容量规则清退的进回收站（下面统一报告）
    const added = incoming
      .map((s) => this.list.find((kept) => kept.id === s.id))
      .filter((s): s is Snippet => s !== undefined && s.deletedAt == null)
    const evicted = this.evictedSince(before)
    for (const entry of added) {
      if (!entry.localOnly) this.hooks.onUpsert?.(entry)
    }
    // 同 upsert：容量清退不入队服务端删除
    this.emit()
    return { ok: true, added, evicted }
  }

  /** 写入之前在用、写入之后不再在用的条目（容量清退 / 登录缓存直接丢弃的结果） */
  private evictedSince(before: Snippet[]): Snippet[] {
    return before.filter(
      (s) =>
        s.deletedAt == null &&
        !this.list.some((kept) => kept.id === s.id && kept.deletedAt == null),
    )
  }

  trash(id: string): boolean {
    return this.trashMany([id])
  }

  trashMany(ids: readonly string[]): boolean {
    const before = this.list
    let next = before
    const affected: string[] = []
    for (const id of ids) {
      const entry = next.find((s) => s.id === id)
      // 已在回收站里再删一次：幂等，不重复入队也不刷新删除时间
      if (!entry || isTrashed(entry)) continue
      next = markTrashed(next, id)
      affected.push(id)
    }
    if (affected.length === 0) return true
    this.list = next
    if (!this.persist()) {
      this.list = before
      return false
    }
    for (const id of affected) {
      // 仅本地条目连 id 都不离开浏览器（「永不离开浏览器」的承诺）；
      // 服务端根本没这条，入队一条 DELETE 只会白跑一趟
      if (this.list.find((s) => s.id === id)?.localOnly) continue
      this.hooks.onRemove?.(id)
    }
    this.emit()
    return true
  }

  restore(id: string): void {
    const entry = this.list.find((s) => s.id === id)
    if (!entry || !isTrashed(entry)) return
    if (restoreBlockedByCap(this.list, this.storage.maxEntries)) {
      throw new RestoreCapError()
    }
    const before = this.list
    this.list = markRestored(this.list, id)
    if (!this.persist()) {
      this.list = before
      throw new StorageWriteError()
    }
    this.emit()
  }

  purge(id: string): void {
    const entry = this.list.find((s) => s.id === id)
    // 只对回收站里的条目生效：误传一个在用条目的 id 不该把它抹掉
    if (!entry || !isTrashed(entry)) return
    this.hardRemove([id])
    this.emit()
  }

  emptyTrash(): void {
    const ids = this.list.filter(isTrashed).map((s) => s.id)
    if (ids.length === 0) return
    this.hardRemove(ids)
    this.emit()
  }

  purgeExpired(now = Date.now()): number {
    const expired = this.list.filter((s) => isTrashExpired(s, now)).map((s) => s.id)
    if (expired.length === 0) return 0
    if (!this.hardRemove(expired)) return 0
    this.emit()
    return expired.length
  }

  remove(id: string): void {
    const before = this.list
    this.hardRemove([id])
    if (this.list === before) return
    this.hooks.onRemove?.(id)
    this.emit()
  }

  trashEntries(now = Date.now()): Snippet[] {
    return trashedSnippets(this.list, now)
  }

  replaceAll(snippets: Snippet[]): void {
    // 全量替换的内容来自服务端（或登出回退）：即使暂时写不进磁盘，内存也以这份为准
    this.list = snippets
    this.persist()
    this.emit()
  }

  subscribe(listener: (snippets: Snippet[]) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  recordUse(id: string): void {
    const index = this.list.findIndex((s) => s.id === id)
    if (index < 0) return
    const entry = this.list[index]
    // 墓碑不算「用过」；计数只为仍在库里的条目增长
    if (entry.deletedAt != null) return
    const before = this.list
    const next = [...before]
    next[index] = {
      ...entry,
      usageCount: (entry.usageCount ?? 0) + 1,
      lastUsedAt: Date.now(),
    }
    this.list = next
    if (!this.persist()) {
      this.list = before
      return
    }
    this.emit()
  }

  /** 硬删且不触发写透钩子：回收站的彻底删除/清空不需要再往服务端入队软删除 */
  private hardRemove(ids: readonly string[]): boolean {
    const before = this.list
    this.list = dropSnippets(before, ids)
    if (!this.persist()) {
      this.list = before
      return false
    }
    return true
  }

  /**
   * 写盘并回读。失败时磁盘保持原样，返回 false（内存由调用方恢复到写入之前）。
   * 成功后内存里只有「确实在磁盘上」的条目——界面不会展示一条其实没存上的片段。
   */
  private persist(): boolean {
    if (!saveSnippetsTo(this.storage, this.list)) return false
    this.list = loadSnippetsFrom(this.storage)
    return true
  }

  private emit(): void {
    for (const listener of this.listeners) listener(this.list)
  }
}
