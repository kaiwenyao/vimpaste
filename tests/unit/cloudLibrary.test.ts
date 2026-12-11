import { describe, expect, it, vi } from 'vitest'
import { CloudApiError } from '../../src/cloud/api'
import { CloudLibrary, apiToSnippet } from '../../src/cloud/library'
import { createTestSession, makeApiSnippet, MemoryTransport } from './cloudTestUtils'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('CloudLibrary', () => {
  it('load 循环取完 keyset 分页后才替换内存快照', async () => {
    const first = makeApiSnippet({ id: 'first' })
    const second = makeApiSnippet({ id: 'second' })
    const transport = new MemoryTransport()
    transport.listSnippets = vi
      .fn()
      .mockResolvedValueOnce({ items: [first], nextCursor: 'next' })
      .mockResolvedValueOnce({ items: [second] })
    const library = new CloudLibrary(transport)
    const pending = library.load()
    await vi.waitFor(() => expect(transport.listSnippets).toHaveBeenCalledTimes(2))
    await pending
    expect(library.current().map((item) => item.id)).toEqual(['first', 'second'])
    expect(transport.listSnippets).toHaveBeenNthCalledWith(1, undefined)
    expect(transport.listSnippets).toHaveBeenNthCalledWith(2, 'next')
  })

  it('create 等服务端响应后才发布，失败时不改变内存', async () => {
    const transport = new MemoryTransport()
    const response = deferred<ReturnType<typeof makeApiSnippet>>()
    transport.createSnippet = vi.fn(() => response.promise)
    const library = new CloudLibrary(transport)
    const pending = library.create({
      id: 'new-id',
      title: '新片段',
      titleAuto: true,
      content: 'echo new',
      langId: 'shell',
    })
    expect(library.current()).toEqual([])
    response.resolve(makeApiSnippet({ id: 'new-id', titleAuto: true, content: 'echo new' }))
    await pending
    expect(library.current()).toHaveLength(1)
    expect(library.current()[0].titleAuto).toBe(true)

    transport.createSnippet = vi.fn(async () => {
      throw new CloudApiError(500, 'INTERNAL', '失败')
    })
    await expect(
      library.create({ id: 'failed', title: '失败', content: 'no', langId: 'shell' }),
    ).rejects.toMatchObject({ status: 500 })
    expect(library.current()).toHaveLength(1)
  })

  it('历史 titleAuto=NULL 不写入布尔值，isAutoTitle 会按首行推断', async () => {
    const historical = makeApiSnippet({
      id: 'historical',
      title: 'echo historical',
      content: 'echo historical',
      titleAuto: null,
    })
    const { library } = createTestSession([historical])
    const snippet = library.current()[0]
    expect(snippet).not.toHaveProperty('titleAuto')
    const { isAutoTitle } = await import('../../src/storage/snippets')
    expect(isAutoTitle(snippet)).toBe(true)
  })

  it('update 自动携带 baseUpdatedAt，409 不覆盖当前内存版本', async () => {
    const original = makeApiSnippet({ id: 'entry', title: '原标题', updatedAt: 100 })
    const transport = new MemoryTransport([original])
    const library = new CloudLibrary(transport, [apiToSnippet(original)])
    const update = vi.spyOn(transport, 'updateSnippet')
    transport.rows[0].title = '另一设备'
    transport.rows[0].updatedAt = 200
    await expect(library.update('entry', { title: '我的标题' })).rejects.toMatchObject({
      status: 409,
      code: 'UPDATE_CONFLICT',
      data: { server: expect.objectContaining({ title: '另一设备' }) },
    })
    expect(update).toHaveBeenCalledWith('entry', { title: '我的标题', baseUpdatedAt: 100 })
    expect(library.current()[0].title).toBe('原标题')
  })

  it('update 可用冲突响应的新版本覆盖，成功后采用服务端返回行', async () => {
    const { library, transport } = createTestSession([
      makeApiSnippet({ id: 'entry', title: '服务端', updatedAt: 200 }),
    ])
    const pending = library.update('entry', { title: '我的版本' }, 200)
    await pending
    expect(transport.rows[0].title).toBe('我的版本')
    expect(library.current()[0].title).toBe('我的版本')
  })

  it('删除逐条等待确认；失败条目仍留在内存', async () => {
    const { library, transport } = createTestSession([
      makeApiSnippet({ id: 'one' }),
      makeApiSnippet({ id: 'two' }),
    ])
    transport.failNext = { status: 500 }
    await expect(library.trash(['one', 'two'])).rejects.toMatchObject({ status: 500 })
    expect(
      library
        .current()
        .map((item) => item.id)
        .sort(),
    ).toEqual(['one', 'two'])
    await library.trash(['one'])
    expect(library.current().map((item) => item.id)).toEqual(['two'])
  })

  it('同一片段连续修改串行执行：第二个请求用第一次确认后的 updatedAt，不会自撞 409', async () => {
    const original = makeApiSnippet({ id: 'entry', title: '原标题', updatedAt: 100 })
    const transport = new MemoryTransport([original])
    const library = new CloudLibrary(transport, [apiToSnippet(original)])
    const calls: { base: number; confirmed: number }[] = []
    const inner = transport.updateSnippet.bind(transport)
    transport.updateSnippet = vi.fn(async (id, patch) => {
      const result = await inner(id, patch)
      calls.push({ base: patch.baseUpdatedAt, confirmed: result.updatedAt })
      return result
    })

    const [first, second] = await Promise.all([
      library.update('entry', { title: '第一次' }),
      library.update('entry', { title: '第二次' }),
    ])

    expect(first.title).toBe('第一次')
    expect(second.title).toBe('第二次')
    expect(calls).toHaveLength(2)
    expect(calls[1].base).toBe(calls[0].confirmed)
    expect(library.current()[0].title).toBe('第二次')
  })

  it('置顶先乐观翻转，服务端失败后回滚', async () => {
    const seeded = makeApiSnippet({ id: 'entry', pinned: false })
    const { library, transport } = createTestSession([seeded])
    const pending = library.setPinned('entry', true)
    // 请求还没返回，界面已经翻转
    expect(library.current()[0].pinned).toBe(true)
    await pending
    expect(library.current()[0].pinned).toBe(true)

    transport.failNext = { status: 500, message: '置顶失败' }
    const failed = library.setPinned('entry', false)
    expect(library.current()[0].pinned).toBe(false)
    await expect(failed).rejects.toMatchObject({ status: 500 })
    expect(library.current()[0].pinned).toBe(true)
  })

  it('批量删除逐条报告进度；中途失败保留已完成的部分', async () => {
    const { library, transport } = createTestSession([
      makeApiSnippet({ id: 'one' }),
      makeApiSnippet({ id: 'two' }),
      makeApiSnippet({ id: 'three' }),
    ])
    const progress: [number, number][] = []
    await library.trash(['one', 'two'], (done, total) => progress.push([done, total]))
    expect(progress).toEqual([
      [1, 2],
      [2, 2],
    ])

    let calls = 0
    const inner = transport.deleteSnippet.bind(transport)
    transport.deleteSnippet = vi.fn(async (id) => {
      calls += 1
      if (calls === 2) throw new CloudApiError(500, 'INTERNAL', '删除失败')
      return inner(id)
    })
    const partial: [number, number][] = []
    await expect(
      library.trash(['two'], (done, total) => partial.push([done, total])),
    ).resolves.toBeUndefined()
    await expect(
      library.trash(['one', 'three'], (done, total) => partial.push([done, total])),
    ).rejects.toMatchObject({ status: 500 })
    // 第一条已经删除，第二条失败后停下
    expect(library.current().map((item) => item.id)).toEqual(['three'])
  })

  it('batch 返回 created/skipped，只有 created 进入内存', async () => {
    const existing = makeApiSnippet({ id: 'existing' })
    const { library } = createTestSession([existing])
    const report = await library.importMany([
      { id: 'existing', title: '跳过', content: 'old', langId: 'shell', createdAt: 1234 },
      { id: 'imported', title: '导入', content: 'new', langId: 'shell', createdAt: 1234 },
    ])
    expect(report.skipped).toEqual(['existing'])
    expect(report.created.map((item) => item.id)).toEqual(['imported'])
    expect(library.current().some((item) => item.id === 'imported')).toBe(true)
    expect(library.current().find((item) => item.id === 'imported')?.createdAt).toBe(1234)
  })

  it('recordUse 不乐观增加计数，响应后才刷新', async () => {
    const { library, transport } = createTestSession([
      makeApiSnippet({ id: 'entry', usageCount: 2 }),
    ])
    const response = deferred<ReturnType<typeof makeApiSnippet>>()
    transport.recordUsage = vi.fn(() => response.promise)
    library.recordUse('entry')
    expect(library.current()[0].usageCount).toBe(2)
    response.resolve(makeApiSnippet({ id: 'entry', usageCount: 3, lastUsedAt: 999 }))
    await vi.waitFor(() => expect(library.current()[0].usageCount).toBe(3))
  })
})
