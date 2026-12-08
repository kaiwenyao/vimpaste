/**
 * 使用计数端点 `POST /api/snippets/:id/usage` 契约测试：
 * 归属校验（缺失 / 他人 / 墓碑一律 404）、usageCount 原子自增、lastUsedAt 刷新、
 * updatedAt 不动、syncedAt 推进（其它设备增量拉取能看到），
 * 以及所有写路径上「使用计数只增不减」的单调性。
 */
import { beforeEach, describe, expect, it } from 'vitest'
import {
  createUserAndLogin,
  databaseAvailable,
  setupTestContext,
  snippetPayload,
  truncateAll,
  uuid,
  type TestContext,
} from './helpers.js'

const dbUp = await databaseAvailable()

describe.skipIf(!dbUp)('POST /api/snippets/:id/usage', () => {
  const ctx: TestContext = setupTestContext()
  let alice: Awaited<ReturnType<typeof createUserAndLogin>>
  let bob: Awaited<ReturnType<typeof createUserAndLogin>>

  beforeEach(async () => {
    await truncateAll(ctx.prisma)
    alice = await createUserAndLogin(ctx, 'alice@example.com')
    bob = await createUserAndLogin(ctx, 'bob@example.com')
  })

  const createAs = (cookie: string, payload: Record<string, unknown> = {}) =>
    ctx.app.inject({
      method: 'POST',
      url: '/api/snippets',
      headers: { cookie },
      payload: snippetPayload(payload),
    })

  const recordUsage = (cookie: string, id: string) =>
    ctx.app.inject({ method: 'POST', url: `/api/snippets/${id}/usage`, headers: { cookie } })

  const deleteAs = (cookie: string, id: string) =>
    ctx.app.inject({ method: 'DELETE', url: `/api/snippets/${id}`, headers: { cookie } })

  const syncAs = (cookie: string, body: Record<string, unknown>) =>
    ctx.app.inject({
      method: 'POST',
      url: '/api/snippets/sync',
      headers: { cookie },
      payload: body,
    })

  /** 等过当前毫秒，保证随后的写入时间戳严格大于此前快照 */
  const tick = () => new Promise((r) => setTimeout(r, 5))

  it('未授权访问返回 401', async () => {
    const res = await ctx.app.inject({ method: 'POST', url: `/api/snippets/${uuid(1)}/usage` })
    expect(res.statusCode).toBe(401)
    expect(res.json().error.code).toBe('UNAUTHORIZED')
  })

  it('owner 记录使用：usageCount +1、lastUsedAt 刷新、updatedAt 不动、syncedAt 推进', async () => {
    const created = await createAs(alice.cookie, { tags: ['运维'] })
    expect(created.statusCode).toBe(201)
    const before = await ctx.prisma.snippet.findUniqueOrThrow({ where: { id: uuid(1) } })
    expect(before.usageCount).toBe(0)
    expect(before.lastUsedAt).toBeNull()

    await tick()
    const startedAt = Date.now()
    const first = await recordUsage(alice.cookie, uuid(1))
    expect(first.statusCode).toBe(200)
    expect(first.json().ok).toBe(true)
    // 标准信封 + serializeSnippet：使用次数、使用时间、标签都回传
    expect(first.json().data).toMatchObject({ id: uuid(1), usageCount: 1, tags: ['运维'] })
    expect(first.json().data.lastUsedAt).toBeGreaterThanOrEqual(startedAt)
    expect(first.json().data.lastUsedAt).toBeLessThanOrEqual(Date.now() + 1000)
    // 使用不是内容变更：updatedAt 保持不变，客户端手里的版本号不会因此过期
    expect(first.json().data.updatedAt).toBe(before.updatedAt.getTime())

    const afterFirst = await ctx.prisma.snippet.findUniqueOrThrow({ where: { id: uuid(1) } })
    expect(afterFirst.usageCount).toBe(1)
    expect(afterFirst.updatedAt.getTime()).toBe(before.updatedAt.getTime())
    // syncedAt 必须推进，否则增量拉取看不到这次计数
    expect(afterFirst.syncedAt.getTime()).toBeGreaterThan(before.syncedAt.getTime())

    // 重复使用继续累加
    const second = await recordUsage(alice.cookie, uuid(1))
    expect(second.statusCode).toBe(200)
    expect(second.json().data.usageCount).toBe(2)
  })

  it('syncedAt 推进：游标停在记录使用之前的其它设备也能增量拉到新计数', async () => {
    await createAs(alice.cookie)
    const created = await ctx.prisma.snippet.findUniqueOrThrow({ where: { id: uuid(1) } })
    // 模拟另一台设备：它的增量游标正好停在条目创建那一刻
    const baseline = created.syncedAt.getTime()

    await tick()
    expect((await recordUsage(alice.cookie, uuid(1))).statusCode).toBe(200)

    const sync = await syncAs(alice.cookie, { since: baseline, changes: [] })
    expect(sync.statusCode).toBe(200)
    const pulled = (sync.json().data.pulled as { id: string; usageCount: number }[]).find(
      (s) => s.id === uuid(1),
    )
    expect(pulled).toBeDefined()
    expect(pulled?.usageCount).toBe(1)
  })

  it('他人条目 / 墓碑 / 未知 id / 非法 uuid 一律 404，且不改动任何数据', async () => {
    await createAs(alice.cookie, { id: uuid(1) })

    expect((await recordUsage(bob.cookie, uuid(1))).statusCode).toBe(404)
    expect((await recordUsage(alice.cookie, uuid(9))).statusCode).toBe(404)
    const malformed = await recordUsage(alice.cookie, 'not-a-uuid')
    expect(malformed.statusCode).toBe(404)

    await deleteAs(alice.cookie, uuid(1))
    const trashed = await recordUsage(alice.cookie, uuid(1))
    expect(trashed.statusCode).toBe(404)
    expect(trashed.json().error.code).toBe('NOT_FOUND')

    const row = await ctx.prisma.snippet.findUniqueOrThrow({ where: { id: uuid(1) } })
    expect(row.usageCount).toBe(0)
    expect(row.lastUsedAt).toBeNull()
    expect(row.deletedAt).not.toBeNull()
  })

  it('过期 sync 负载不降低使用计数，也不把 lastUsedAt 往回拨', async () => {
    await createAs(alice.cookie)
    await recordUsage(alice.cookie, uuid(1))
    await recordUsage(alice.cookie, uuid(1))
    const used = await ctx.prisma.snippet.findUniqueOrThrow({ where: { id: uuid(1) } })
    expect(used.usageCount).toBe(2)

    // 另一台设备离线时的旧快照：内容更新（updatedAt 更新），但计数仍是 0 / 从未使用
    const res = await syncAs(alice.cookie, {
      since: 0,
      changes: [
        snippetPayload({
          content: '离线改过的内容',
          usageCount: 0,
          lastUsedAt: null,
          updatedAt: used.updatedAt.getTime() + 1000,
        }),
      ],
    })
    expect(res.json().data.applied).toEqual([uuid(1)])

    const row = await ctx.prisma.snippet.findUniqueOrThrow({ where: { id: uuid(1) } })
    expect(row.content).toBe('离线改过的内容') // 内容照常接受
    expect(row.usageCount).toBe(2) // 计数取大
    expect(row.lastUsedAt?.getTime()).toBe(used.lastUsedAt?.getTime()) // 时间不倒退
  })

  it('过期 POST upsert 负载不降低使用计数', async () => {
    await createAs(alice.cookie)
    await recordUsage(alice.cookie, uuid(1))
    const used = await ctx.prisma.snippet.findUniqueOrThrow({ where: { id: uuid(1) } })

    const res = await createAs(alice.cookie, {
      title: '另一台设备的旧快照',
      usageCount: 0,
      lastUsedAt: null,
      updatedAt: used.updatedAt.getTime() + 1000,
    })
    expect(res.statusCode).toBe(200)
    expect(res.json().data.usageCount).toBe(1)
    expect(res.json().data.lastUsedAt).toBe(used.lastUsedAt?.getTime())
  })

  it('新建行沿用负载里的使用计数（单调规则不影响首次入库）', async () => {
    const res = await syncAs(alice.cookie, {
      since: 0,
      changes: [snippetPayload({ usageCount: 7, lastUsedAt: Date.now() - 60_000 })],
    })
    expect(res.json().data.applied).toEqual([uuid(1)])
    const row = await ctx.prisma.snippet.findUniqueOrThrow({ where: { id: uuid(1) } })
    expect(row.usageCount).toBe(7)
    expect(row.lastUsedAt).not.toBeNull()
  })
})
