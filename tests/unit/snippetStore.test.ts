import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  LocalSnippetStore,
  StorageWriteError,
  type UpsertResult,
} from '../../src/storage/SnippetStore'
import {
  LOCAL_SNIPPET_STORAGE,
  cloudCacheStorage,
  RestoreCapError,
} from '../../src/storage/snippets'
import type { Snippet } from '../../src/storage/snippets'

// 结果类型的形状是界面契约的一部分：失败只有这三种原因，成功必带落盘条目
const _typeCheck: UpsertResult | null = null
void _typeCheck

const CLOUD_CACHE_STORAGE = cloudCacheStorage(7)
const CLOUD_CACHE_STORAGE_KEY = CLOUD_CACHE_STORAGE.key

function snippet(overrides: Partial<Snippet> = {}): Snippet {
  const now = Date.now()
  return {
    id: 's1',
    title: 't',
    content: 'c',
    langId: 'plaintext',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  }
}

beforeEach(() => {
  localStorage.clear()
})

describe('LocalSnippetStore（SnippetStore 抽象的本地实现）', () => {
  it('upsert 落盘并通知订阅者；remove 生效', () => {
    const store = new LocalSnippetStore(LOCAL_SNIPPET_STORAGE)
    const seen: Snippet[][] = []
    const unsub = store.subscribe((list) => seen.push(list))

    store.upsert(snippet())
    expect(seen).toHaveLength(1)
    expect(store.current()).toHaveLength(1)
    expect(JSON.parse(localStorage.getItem('vimpaste.history.v1') ?? '[]')).toHaveLength(1)

    store.remove('s1')
    expect(store.current()).toHaveLength(0)
    expect(localStorage.getItem('vimpaste.history.v1')).toBeNull()

    unsub()
    store.upsert(snippet())
    expect(seen).toHaveLength(2) // 取消订阅后不再收到通知
  })

  it('recordUse：usageCount +1、lastUsedAt 更新、updatedAt 不变，且不触发 onUpsert', () => {
    const onUpsert = vi.fn()
    const store = new LocalSnippetStore(LOCAL_SNIPPET_STORAGE, { onUpsert })
    const before = Date.now()
    store.upsert(snippet({ updatedAt: 1000 }))
    onUpsert.mockClear()

    store.recordUse('s1')

    const entry = store.current()[0]
    expect(entry.usageCount).toBe(1)
    expect(entry.updatedAt).toBe(1000)
    expect(entry.lastUsedAt).toBeGreaterThanOrEqual(before)
    // 使用记录不是内容写入：不能进同步队列
    expect(onUpsert).not.toHaveBeenCalled()
    const saved = JSON.parse(localStorage.getItem('vimpaste.history.v1') ?? '[]')
    expect(saved[0].usageCount).toBe(1)
    expect(saved[0].updatedAt).toBe(1000)

    // 墓碑不算使用
    store.trash('s1')
    store.recordUse('s1')
    expect(store.current().find((s) => s.id === 's1')?.usageCount).toBe(1)
  })

  it('replaceAll 覆盖并落盘（登录全量拉取 / 登出回退）', () => {
    const store = new LocalSnippetStore(CLOUD_CACHE_STORAGE)
    store.replaceAll([snippet({ id: 'a' }), snippet({ id: 'b' })])
    expect(store.current().map((s) => s.id)).toEqual(['a', 'b'])
    expect(JSON.parse(localStorage.getItem(CLOUD_CACHE_STORAGE_KEY) ?? '[]')).toHaveLength(2)
  })

  it('写透钩子：onUpsert / onRemove 回调触发（云端 store 用它接线同步引擎）', () => {
    const onUpsert = vi.fn()
    const onRemove = vi.fn()
    const store = new LocalSnippetStore(LOCAL_SNIPPET_STORAGE, { onUpsert, onRemove })
    store.upsert(snippet())
    store.remove('s1')
    expect(onUpsert).toHaveBeenCalledWith(expect.objectContaining({ id: 's1' }))
    expect(onRemove).toHaveBeenCalledWith('s1')
  })

  it('构造时从既有存储恢复（模拟刷新后重挂载）', () => {
    localStorage.setItem(
      'vimpaste.history.v1',
      JSON.stringify([
        {
          id: 'old',
          title: '旧',
          content: 'echo old',
          langId: 'shell',
          createdAt: 1,
          updatedAt: 2,
        },
      ]),
    )
    const store = new LocalSnippetStore(LOCAL_SNIPPET_STORAGE)
    expect(store.current()[0]).toMatchObject({ id: 'old', kind: 'command' })
  })
})

describe('LocalSnippetStore（回收站：墓碑保留 30 天）', () => {
  const DAY = 24 * 60 * 60 * 1000
  const KEY = LOCAL_SNIPPET_STORAGE.key

  function stored(): Snippet[] {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as Snippet[]
  }

  it('trash：条目从片段库消失但仍在 localStorage 里，deletedAt 非空', () => {
    const store = new LocalSnippetStore(LOCAL_SNIPPET_STORAGE)
    store.upsert(snippet({ id: 'a', content: 'echo hi' }))
    store.trash('a')

    expect(store.current()).toHaveLength(1) // 快照仍含墓碑（UI 用它派生回收站视图）
    expect(store.trashEntries()).toHaveLength(1)
    expect(stored()).toHaveLength(1)
    expect(stored()[0].deletedAt).toBeGreaterThan(0)
    expect(stored()[0].content).toBe('echo hi')
    expect(JSON.parse(JSON.stringify(store.current()[0]))).toMatchObject({ id: 'a' })
  })

  it('restore：墓碑清零、条目回到片段库', () => {
    const store = new LocalSnippetStore(LOCAL_SNIPPET_STORAGE)
    store.upsert(snippet({ id: 'a' }))
    store.trash('a')
    store.restore('a')

    expect(store.trashEntries()).toHaveLength(0)
    expect(stored()[0].deletedAt).toBeNull()
    // 恢复后的条目置顶（updatedAt 推到当前时刻）
    store.upsert(snippet({ id: 'b', updatedAt: Date.now() - 10_000 }))
    store.restore('a')
    expect(store.current()[0].id).toBe('a')
  })

  it('purge：只对回收站里的条目生效，硬删后不再回到存储', () => {
    const store = new LocalSnippetStore(LOCAL_SNIPPET_STORAGE)
    store.upsert(snippet({ id: 'live' }))
    store.purge('live') // 误传在用条目：不动
    expect(store.current()).toHaveLength(1)

    store.upsert(snippet({ id: 'gone' }))
    store.trash('gone')
    store.purge('gone')
    expect(store.current().map((s) => s.id)).toEqual(['live'])
    expect(stored().map((s) => s.id)).toEqual(['live'])
  })

  it('emptyTrash：硬删全部墓碑，在用条目不受影响', () => {
    const store = new LocalSnippetStore(LOCAL_SNIPPET_STORAGE)
    store.upsert(snippet({ id: 'live' }))
    store.upsert(snippet({ id: 't1' }))
    store.upsert(snippet({ id: 't2' }))
    store.trash('t1')
    store.trash('t2')

    store.emptyTrash()
    expect(store.trashEntries()).toHaveLength(0)
    expect(store.current().map((s) => s.id)).toEqual(['live'])
  })

  it('purgeExpired：清掉到期墓碑并返回条数，未到期的保留', () => {
    const now = Date.now()
    const store = new LocalSnippetStore(LOCAL_SNIPPET_STORAGE)
    store.upsert(snippet({ id: 'a' }))
    store.trash('a')

    // 尚未到期：不动
    expect(store.purgeExpired(now)).toBe(0)
    expect(store.trashEntries()).toHaveLength(1)

    // 模拟 31 天后重新打开应用
    expect(store.purgeExpired(now + 31 * DAY)).toBe(1)
    expect(store.current()).toHaveLength(0)
    expect(stored()).toHaveLength(0)
    expect(store.purgeExpired(now + 31 * DAY)).toBe(0) // 幂等
  })

  it('构造时就把到期墓碑挡在外面（惰性清理，不靠定时器）', () => {
    const now = Date.now()
    localStorage.setItem(
      KEY,
      JSON.stringify([
        { ...snippet({ id: 'fresh' }), deletedAt: now - 1 * DAY },
        { ...snippet({ id: 'expired' }), deletedAt: now - 40 * DAY },
      ]),
    )
    const store = new LocalSnippetStore(LOCAL_SNIPPET_STORAGE)
    expect(store.current().map((s) => s.id)).toEqual(['fresh'])
  })

  it('写透钩子：trash 触发 onRemove（入队服务端软删除）；purge/emptyTrash 不触发', () => {
    const onRemove = vi.fn()
    const store = new LocalSnippetStore(LOCAL_SNIPPET_STORAGE, { onRemove })
    store.upsert(snippet({ id: 'a' }))
    store.trash('a')
    expect(onRemove).toHaveBeenCalledTimes(1)
    expect(onRemove).toHaveBeenCalledWith('a')

    // 彻底删除是本地回收站的终点，不该再往服务端入队一次「软删除」
    store.purge('a')
    expect(onRemove).toHaveBeenCalledTimes(1)

    store.upsert(snippet({ id: 'b' }))
    store.trash('b')
    expect(onRemove).toHaveBeenCalledTimes(2)
    store.emptyTrash()
    expect(onRemove).toHaveBeenCalledTimes(2)
  })

  it('trash 幂等：重复删除不刷新删除时间（保留期不被无限延长）', () => {
    const store = new LocalSnippetStore(LOCAL_SNIPPET_STORAGE)
    store.upsert(snippet({ id: 'a' }))
    store.trash('a')
    const first = stored()[0].deletedAt
    store.trash('a')
    expect(stored()[0].deletedAt).toBe(first)
  })

  it('active 已满时 restore 抛错，不挤掉在用条目、墓碑仍在', () => {
    const storage = { key: 'vimpaste.cap.restore', maxEntries: 2, maxTrashEntries: 2 }
    const store = new LocalSnippetStore(storage)
    store.upsert(snippet({ id: 'trashed', content: 'keep-me', updatedAt: 1 }))
    store.trash('trashed')
    store.upsert(snippet({ id: 'keep-new', updatedAt: 3 }))
    store.upsert(snippet({ id: 'keep-old', updatedAt: 2 }))

    expect(() => store.restore('trashed')).toThrow(RestoreCapError)
    const alive = store
      .current()
      .filter((s) => s.deletedAt == null)
      .map((s) => s.id)
    expect(alive.sort()).toEqual(['keep-new', 'keep-old'])
    expect(store.trashEntries().map((s) => s.id)).toEqual(['trashed'])
    expect(store.trashEntries()[0].content).toBe('keep-me')
  })

  it('persist 后内存与磁盘一致：超出上限的条目进回收站，current() 里仍能看到它们', () => {
    const storage = {
      key: 'vimpaste.cap.mem',
      maxEntries: 2,
      maxTrashEntries: 2,
      evictToTrash: true,
    }
    const store = new LocalSnippetStore(storage)
    store.upsert(snippet({ id: 'a', updatedAt: 1 }))
    store.upsert(snippet({ id: 'b', updatedAt: 2 }))
    store.upsert(snippet({ id: 'c', updatedAt: 3 }))
    expect(store.current().map((s) => s.id)).toEqual(['c', 'b', 'a'])
    expect(store.current().find((s) => s.id === 'a')?.deletedAt).not.toBeNull()
    expect(
      JSON.parse(localStorage.getItem(storage.key) ?? '[]').map((s: { id: string }) => s.id),
    ).toEqual(['c', 'b', 'a'])
  })

  it('存储彻底写失败时不把内存快照换成空列表', () => {
    const storage = { key: 'vimpaste.cap.wipe', maxEntries: 2, maxTrashEntries: 2 }
    const store = new LocalSnippetStore(storage)
    store.upsert(snippet({ id: 'a', content: 'keep' }))
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    try {
      store.upsert(snippet({ id: 'b', content: 'also' }))
      expect(store.current().some((s) => s.id === 'a' && s.content === 'keep')).toBe(true)
    } finally {
      setItem.mockRestore()
    }
  })
})

describe('LocalSnippetStore（保存结果以实际落盘为准）', () => {
  const KEY = 'vimpaste.history.v1'
  const onUpsert = vi.fn()

  function newStore() {
    onUpsert.mockClear()
    return new LocalSnippetStore(LOCAL_SNIPPET_STORAGE, { onUpsert })
  }

  function failWrites() {
    return vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError')
    })
  }

  it('upsert 成功：返回落盘的条目，evicted 为空，写透钩子触发一次', () => {
    const store = newStore()
    const result = store.upsert(snippet({ id: 'a', content: 'echo hi' }))
    expect(result).toMatchObject({ ok: true, evicted: [] })
    expect(result.ok && result.snippet.id).toBe('a')
    expect(JSON.parse(localStorage.getItem(KEY) ?? '[]')[0].id).toBe('a')
    expect(onUpsert).toHaveBeenCalledTimes(1)
  })

  it('内容为空直接拒绝：不碰存储、不触发钩子', () => {
    const store = newStore()
    expect(store.upsert(snippet({ id: 'a', content: '' }))).toEqual({ ok: false, reason: 'empty' })
    expect(localStorage.getItem(KEY)).toBeNull()
    expect(onUpsert).not.toHaveBeenCalled()
  })

  it('超过单条上限直接拒绝：内容一个字都不落盘', () => {
    const store = newStore()
    const tooLong = snippet({ id: 'big', content: 'x'.repeat(100_001) })
    expect(store.upsert(tooLong)).toEqual({ ok: false, reason: 'too-long' })
    expect(localStorage.getItem(KEY)).toBeNull()
    expect(store.current()).toHaveLength(0)
    expect(onUpsert).not.toHaveBeenCalled()
  })

  it('写盘失败：返回 storage，内存与磁盘都停在写入之前，也不触发写透钩子', () => {
    const store = newStore()
    store.upsert(snippet({ id: 'a', content: 'keep' }))
    const diskBefore = localStorage.getItem(KEY)
    onUpsert.mockClear()

    const setItem = failWrites()
    try {
      expect(store.upsert(snippet({ id: 'b', content: 'new' }))).toEqual({
        ok: false,
        reason: 'storage',
      })
    } finally {
      setItem.mockRestore()
    }
    // 界面据此只能说「没存上」：这条新内容在内存和磁盘上都不存在
    expect(store.current().map((s) => s.id)).toEqual(['a'])
    expect(localStorage.getItem(KEY)).toBe(diskBefore)
    expect(onUpsert).not.toHaveBeenCalled()
  })

  it('写盘失败不会为了给新条目腾地方而挤掉已有条目', () => {
    const store = newStore()
    store.upsert(snippet({ id: 'old-1', content: 'a' }))
    store.upsert(snippet({ id: 'old-2', content: 'b' }))
    const setItem = failWrites()
    try {
      store.upsert(snippet({ id: 'new', content: 'c'.repeat(1000) }))
    } finally {
      setItem.mockRestore()
    }
    expect(
      store
        .current()
        .map((s) => s.id)
        .sort(),
    ).toEqual(['old-1', 'old-2'])
  })

  it('写盘失败后存储恢复：再次 upsert 正常落盘', () => {
    const store = newStore()
    const setItem = failWrites()
    try {
      store.upsert(snippet({ id: 'a' }))
    } finally {
      setItem.mockRestore()
    }
    expect(store.upsert(snippet({ id: 'a' })).ok).toBe(true)
    expect(store.current().map((s) => s.id)).toEqual(['a'])
  })

  it('片段库已满：evictionPreview 指出将被挤掉的那一条；未满时为 room', () => {
    const storage = {
      key: 'vimpaste.cap.preview',
      maxEntries: 2,
      maxTrashEntries: 2,
      evictToTrash: true,
    }
    const store = new LocalSnippetStore(storage)
    expect(store.evictionPreview()).toEqual({ kind: 'room' })

    store.upsert(snippet({ id: 'older', content: 'a', updatedAt: 1 }))
    expect(store.evictionPreview()).toEqual({ kind: 'room' })

    store.upsert(snippet({ id: 'newer', content: 'b', updatedAt: 2 }))
    // 满了：再存一条新的，最早更新的「older」会被清退
    expect(store.evictionPreview()).toMatchObject({ kind: 'evict', entry: { id: 'older' } })
    // 墓碑不占在用名额：删掉一条后就不满了
    store.trash('newer')
    expect(store.evictionPreview()).toEqual({ kind: 'room' })
  })

  it('片段库已满时保存新条目：最久未更新的在用条目被移入回收站，结果里如实报告', () => {
    const storage = {
      key: 'vimpaste.cap.evict',
      maxEntries: 2,
      maxTrashEntries: 2,
      evictToTrash: true,
    }
    const store = new LocalSnippetStore(storage)
    store.upsert(snippet({ id: 'older', title: '最早的', content: 'a', updatedAt: 1 }))
    store.upsert(snippet({ id: 'newer', content: 'b', updatedAt: 2 }))

    const result = store.upsert(snippet({ id: 'fresh', content: 'c', updatedAt: 3 }))
    expect(result.ok).toBe(true)
    expect(result.ok && result.evicted.map((s) => s.id)).toEqual(['older'])
    expect(
      store
        .current()
        .filter((s) => s.deletedAt == null)
        .map((s) => s.id)
        .sort(),
    ).toEqual(['fresh', 'newer'])
    // 被清退的条目没有消失：它在回收站里，内容一字不少
    const trashed = store.trashEntries()
    expect(trashed.map((s) => s.id)).toEqual(['older'])
    expect(trashed[0].content).toBe('a')
  })

  it('置顶条目不参与清退：全部置顶时保存被拒绝（full），库里一条都不少', () => {
    const storage = {
      key: 'vimpaste.cap.pinned',
      maxEntries: 2,
      maxTrashEntries: 2,
      evictToTrash: true,
    }
    const store = new LocalSnippetStore(storage)
    store.upsert(snippet({ id: 'p1', content: 'a', updatedAt: 1, pinned: true }))
    store.upsert(snippet({ id: 'p2', content: 'b', updatedAt: 2, pinned: true }))

    expect(store.isFull()).toBe(true)
    expect(store.evictionCandidate()).toBeNull()
    expect(store.upsert(snippet({ id: 'fresh', content: 'c', updatedAt: 3 }))).toEqual({
      ok: false,
      reason: 'full',
    })
    expect(
      store
        .current()
        .map((s) => s.id)
        .sort(),
    ).toEqual(['p1', 'p2'])
    expect(store.trashEntries()).toHaveLength(0)
  })

  it('片段库已满但有未置顶条目时，置顶的那条不会被清退', () => {
    const storage = {
      key: 'vimpaste.cap.pinned2',
      maxEntries: 2,
      maxTrashEntries: 2,
      evictToTrash: true,
    }
    const store = new LocalSnippetStore(storage)
    store.upsert(snippet({ id: 'pinned-old', content: 'a', updatedAt: 1, pinned: true }))
    store.upsert(snippet({ id: 'plain', content: 'b', updatedAt: 2 }))

    expect(store.evictionCandidate()?.id).toBe('plain')
    const result = store.upsert(snippet({ id: 'fresh', content: 'c', updatedAt: 3 }))
    expect(result.ok && result.evicted.map((s) => s.id)).toEqual(['plain'])
    expect(
      store
        .current()
        .filter((s) => s.deletedAt == null)
        .map((s) => s.id)
        .sort(),
    ).toEqual(['fresh', 'pinned-old'])
  })

  it('更新已有条目不触发清退（即使在用条目已满）', () => {
    const storage = {
      key: 'vimpaste.cap.update',
      maxEntries: 2,
      maxTrashEntries: 2,
      evictToTrash: true,
    }
    const store = new LocalSnippetStore(storage)
    store.upsert(snippet({ id: 'a', content: 'a', updatedAt: 1 }))
    store.upsert(snippet({ id: 'b', content: 'b', updatedAt: 2 }))
    const result = store.upsert(snippet({ id: 'a', content: 'a2', updatedAt: 3 }))
    expect(result).toMatchObject({ ok: true, evicted: [] })
    expect(
      store
        .current()
        .map((s) => s.id)
        .sort(),
    ).toEqual(['a', 'b'])
  })

  it('写盘失败时 trash / restore / purge 不改内存，并如实返回失败', () => {
    const store = newStore()
    store.upsert(snippet({ id: 'live', content: 'keep' }))
    store.upsert(snippet({ id: 'a' }))
    const setItem = failWrites()
    try {
      expect(store.trash('a')).toBe(false)
      expect(store.current().find((s) => s.id === 'a')?.deletedAt).toBeNull()
    } finally {
      setItem.mockRestore()
    }
    store.trash('a')
    const diskBefore = localStorage.getItem(KEY)
    const fail = failWrites()
    try {
      expect(() => store.restore('a')).toThrow(StorageWriteError)
      expect(store.trashEntries()).toHaveLength(1)
      // 还有一条在用条目，所以这次写入必须真的落盘（而不是只删键）：失败则墓碑原地不动
      store.purge('a')
      expect(store.trashEntries()).toHaveLength(1)
    } finally {
      fail.mockRestore()
    }
    expect(localStorage.getItem(KEY)).toBe(diskBefore)
  })
})

describe('匿名本地路径的清退（置顶豁免 + 移入回收站）', () => {
  /** 匿名路径的存储形状：与 LOCAL_SNIPPET_STORAGE 同一套规则，只是把上限调小便于测试 */
  const storage = {
    key: 'vimpaste.evict.trash',
    maxEntries: 2,
    maxTrashEntries: 5,
    evictToTrash: true,
  }

  function stored(): Snippet[] {
    return JSON.parse(localStorage.getItem(storage.key) ?? '[]') as Snippet[]
  }

  it('置顶条目不参与清退：候选是最久未更新的非置顶条目', () => {
    const store = new LocalSnippetStore(storage)
    store.upsert(snippet({ id: 'pinned-old', content: 'a', updatedAt: 1, pinned: true }))
    store.upsert(snippet({ id: 'plain', content: 'b', updatedAt: 2 }))

    // 满了：最旧的是置顶的那条，但它不参与清退
    expect(store.evictionPreview()).toMatchObject({ kind: 'evict', entry: { id: 'plain' } })
  })

  it('被清退的条目进回收站（写墓碑、内容一字不少），腾出位置后可以恢复', () => {
    const store = new LocalSnippetStore(storage)
    store.upsert(
      snippet({ id: 'pinned', title: '置顶的', content: 'keep-me', updatedAt: 1, pinned: true }),
    )
    store.upsert(snippet({ id: 'oldest', title: '最早的', content: 'evict-me', updatedAt: 2 }))

    const result = store.upsert(snippet({ id: 'fresh', content: 'new', updatedAt: 3 }))
    expect(result.ok).toBe(true)
    expect(result.ok && result.evicted.map((s) => s.id)).toEqual(['oldest'])

    // 在用条目仍是 2 条，置顶的还在
    const alive = store.current().filter((s) => s.deletedAt == null)
    expect(alive.map((s) => s.id).sort()).toEqual(['fresh', 'pinned'])

    // 被清退的那条在回收站里，内容与标题原样保留，磁盘上也有墓碑
    const trash = store.trashEntries()
    expect(trash.map((s) => s.id)).toEqual(['oldest'])
    expect(trash[0]).toMatchObject({ title: '最早的', content: 'evict-me' })
    expect(trash[0].deletedAt).toBeGreaterThan(0)
    expect(stored().find((s) => s.id === 'oldest')?.deletedAt).toBeGreaterThan(0)

    // 片段库满着时恢复会被拒绝（不挤掉另一条）；腾出位置后恢复成功
    expect(() => store.restore('oldest')).toThrow(RestoreCapError)
    store.trash('fresh')
    store.restore('oldest')
    // 回收站里只剩刚手动删掉的 fresh；被清退的 oldest 回到了片段库
    expect(store.trashEntries().map((s) => s.id)).toEqual(['fresh'])
    expect(store.current().find((s) => s.id === 'oldest')).toMatchObject({
      content: 'evict-me',
      deletedAt: null,
    })
  })

  it('全部条目都已置顶：不清退，保存被拒绝且不碰存储', () => {
    const store = new LocalSnippetStore(storage)
    store.upsert(snippet({ id: 'p1', content: 'a', updatedAt: 1, pinned: true }))
    store.upsert(snippet({ id: 'p2', content: 'b', updatedAt: 2, pinned: true }))

    expect(store.evictionPreview()).toEqual({ kind: 'blocked' })

    const diskBefore = localStorage.getItem(storage.key)
    const result = store.upsert(snippet({ id: 'fresh', content: 'c', updatedAt: 3 }))
    expect(result).toEqual({ ok: false, reason: 'full' })
    // 一条都没动：新条目没落盘，置顶的两条也没进回收站
    expect(
      store
        .current()
        .map((s) => s.id)
        .sort(),
    ).toEqual(['p1', 'p2'])
    expect(store.trashEntries()).toHaveLength(0)
    expect(localStorage.getItem(storage.key)).toBe(diskBefore)
  })

  it('更新已置顶的条目不受影响（不是新条目，不触发清退）', () => {
    const store = new LocalSnippetStore(storage)
    store.upsert(snippet({ id: 'p1', content: 'a', updatedAt: 1, pinned: true }))
    store.upsert(snippet({ id: 'p2', content: 'b', updatedAt: 2, pinned: true }))

    const result = store.upsert(snippet({ id: 'p1', content: 'a2', updatedAt: 3, pinned: true }))
    expect(result).toMatchObject({ ok: true, evicted: [] })
    expect(store.current().find((s) => s.id === 'p1')?.content).toBe('a2')
  })
})

describe('登录版缓存的清退行为保持不变（云端缓存是服务端数据的镜像）', () => {
  /** 与 cloudCacheStorage 同一形状（不开启 evictToTrash），只是把上限调小便于测试 */
  const storage = { key: 'vimpaste.snippets.v2.7', maxEntries: 2, maxTrashEntries: 5 }

  it('登录版缓存不开启「清退进回收站」：规则仍由服务端与同步引擎决定', () => {
    expect(cloudCacheStorage(7).evictToTrash).toBeUndefined()
    expect(LOCAL_SNIPPET_STORAGE.evictToTrash).toBe(true)
    expect(new LocalSnippetStore(storage).evictsToTrash).toBe(false)
    expect(new LocalSnippetStore(LOCAL_SNIPPET_STORAGE).evictsToTrash).toBe(true)
  })

  it('置顶不豁免：仍然按 updatedAt 清退最旧的一条，且直接丢弃（不进回收站）', () => {
    const store = new LocalSnippetStore(storage)
    store.upsert(snippet({ id: 'pinned-old', content: 'a', updatedAt: 1, pinned: true }))
    store.upsert(snippet({ id: 'newer', content: 'b', updatedAt: 2 }))

    expect(store.evictionPreview()).toMatchObject({ kind: 'evict', entry: { id: 'pinned-old' } })

    const result = store.upsert(snippet({ id: 'fresh', content: 'c', updatedAt: 3 }))
    expect(result.ok && result.evicted.map((s) => s.id)).toEqual(['pinned-old'])
    // 被挤掉的那条彻底消失：既不在在用列表里，也不在回收站里
    expect(
      store
        .current()
        .map((s) => s.id)
        .sort(),
    ).toEqual(['fresh', 'newer'])
    expect(store.trashEntries()).toHaveLength(0)
    expect(JSON.parse(localStorage.getItem(storage.key) ?? '[]')).toHaveLength(2)
  })

  it('云端缓存不会因为「全部置顶」而拒绝写入', () => {
    const store = new LocalSnippetStore(storage)
    store.upsert(snippet({ id: 'p1', content: 'a', updatedAt: 1, pinned: true }))
    store.upsert(snippet({ id: 'p2', content: 'b', updatedAt: 2, pinned: true }))
    expect(store.evictionPreview().kind).not.toBe('blocked')

    const result = store.upsert(snippet({ id: 'fresh', content: 'c', updatedAt: 3 }))
    expect(result.ok).toBe(true)
  })

  it('缓存满了被挤掉的条目不触发 onRemove：本机腾位置不等于用户删了它（不入队服务端删除）', () => {
    const onRemove = vi.fn()
    const onUpsert = vi.fn()
    const store = new LocalSnippetStore(storage, { onUpsert, onRemove })
    store.upsert(snippet({ id: 'old', content: 'a', updatedAt: 1 }))
    store.upsert(snippet({ id: 'mid', content: 'b', updatedAt: 2 }))

    const result = store.upsert(snippet({ id: 'fresh', content: 'c', updatedAt: 3 }))
    expect(result.ok && result.evicted.map((s) => s.id)).toEqual(['old'])
    expect(onRemove).not.toHaveBeenCalled()

    // 批量导入同理：只上行新增的条目，被挤出缓存的条目不入队删除
    const imported = store.importMany([
      snippet({ id: 'i1', content: 'd', updatedAt: 4 }),
      snippet({ id: 'i2', content: 'e', updatedAt: 5 }),
    ])
    expect(imported.ok && imported.evicted.map((s) => s.id).sort()).toEqual(['fresh', 'mid'])
    expect(onRemove).not.toHaveBeenCalled()
    expect(onUpsert).toHaveBeenCalledWith(expect.objectContaining({ id: 'i2' }))
  })
})
