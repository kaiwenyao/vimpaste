/** POST /api/snippets/batch：导入创建、幂等跳过、服务端计时、配额与事务回滚。 */
import { beforeEach, describe, expect, it } from 'vitest'
import {
  createUserAndLogin,
  databaseAvailable,
  setupTestContext,
  snippetPayload,
  testEnv,
  truncateAll,
  uuid,
  type TestContext,
} from './helpers.js'

const dbUp = await databaseAvailable()

describe.skipIf(!dbUp)('POST /api/snippets/batch', () => {
  const ctx: TestContext = setupTestContext()
  let alice: Awaited<ReturnType<typeof createUserAndLogin>>
  let bob: Awaited<ReturnType<typeof createUserAndLogin>>

  beforeEach(async () => {
    await truncateAll(ctx.prisma)
    alice = await createUserAndLogin(ctx, 'alice@example.com')
    bob = await createUserAndLogin(ctx, 'bob@example.com')
  })

  const batchAs = (cookie: string, items: Record<string, unknown>[]) =>
    ctx.app.inject({
      method: 'POST',
      url: '/api/snippets/batch',
      headers: { cookie },
      payload: { items },
    })

  const createAs = (cookie: string, payload: Record<string, unknown> = {}) =>
    ctx.app.inject({
      method: 'POST',
      url: '/api/snippets',
      headers: { cookie },
      payload: snippetPayload(payload),
    })

  it('未授权返回 401', async () => {
    const res = await batchAs('', [snippetPayload()])
    expect(res.statusCode).toBe(401)
  })

  it('创建条目并保留原始 createdAt；updatedAt 由服务端生成，titleAuto 与标签落库', async () => {
    const originalCreatedAt = Date.UTC(2020, 2, 3, 4, 5, 6)
    const withoutTimestamp = snippetPayload({ id: uuid(2), title: '没有原始创建时间' })
    delete withoutTimestamp.createdAt
    delete withoutTimestamp.updatedAt
    const before = Date.now()
    const res = await batchAs(alice.cookie, [
      snippetPayload({
        id: uuid(1),
        title: '导入的自动标题',
        titleAuto: true,
        tags: ['导入', '旧版'],
        createdAt: originalCreatedAt,
        updatedAt: Date.now() + 60 * 60 * 1000,
      }),
      withoutTimestamp,
    ])
    const after = Date.now()
    expect(res.statusCode).toBe(200)
    expect(res.json().data.skipped).toEqual([])
    expect(res.json().data.created.map((item: { id: string }) => item.id)).toEqual([
      uuid(1),
      uuid(2),
    ])
    const [imported, withoutCreatedAt] = res.json().data.created
    expect(imported.createdAt).toBe(originalCreatedAt)
    expect(imported.updatedAt).toBeGreaterThanOrEqual(before)
    expect(imported.updatedAt).toBeLessThanOrEqual(after)
    expect(imported.titleAuto).toBe(true)
    expect(imported.tags.sort()).toEqual(['导入', '旧版'].sort())
    expect(withoutCreatedAt.createdAt).toBe(withoutCreatedAt.updatedAt)
  })

  it('已存在及批内重复 id 都放进 skipped，不覆盖任何用户的数据', async () => {
    const original = await createAs(alice.cookie, { title: 'Alice 的原条目' })
    await createAs(bob.cookie, { id: uuid(3), title: 'Bob 的秘密' })
    const res = await batchAs(alice.cookie, [
      snippetPayload({ id: uuid(1), title: '不应覆盖 Alice' }),
      snippetPayload({ id: uuid(2), title: '真正的新条目' }),
      snippetPayload({ id: uuid(2), title: '批内重复' }),
      snippetPayload({ id: uuid(3), title: '不应覆盖 Bob' }),
    ])
    expect(res.statusCode).toBe(200)
    expect(res.json().data.created.map((item: { id: string }) => item.id)).toEqual([uuid(2)])
    expect(res.json().data.skipped).toEqual([uuid(1), uuid(2), uuid(3)])
    expect(res.body).not.toContain('Bob 的秘密')
    expect((await ctx.prisma.snippet.findUniqueOrThrow({ where: { id: uuid(1) } })).title).toBe(
      original.json().data.title,
    )
    expect((await ctx.prisma.snippet.findUniqueOrThrow({ where: { id: uuid(3) } })).ownerId).toBe(
      bob.id,
    )
  })

  it('后续条目失败时整批事务回滚，包括已创建的标签', async () => {
    const res = await batchAs(alice.cookie, [
      snippetPayload({ id: uuid(1), tags: ['也应回滚'] }),
      snippetPayload({ id: uuid(2), collectionId: 999_999 }),
    ])
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('VALIDATION_FAILED')
    expect(await ctx.prisma.snippet.count()).toBe(0)
    expect(await ctx.prisma.tag.count()).toBe(0)
  })

  it('超过 500 条返回 400，不写任何条目', async () => {
    const items = Array.from({ length: 501 }, (_, index) => snippetPayload({ id: uuid(index + 1) }))
    const res = await batchAs(alice.cookie, items)
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('VALIDATION_FAILED')
    expect(await ctx.prisma.snippet.count()).toBe(0)
  })
})

describe.skipIf(!dbUp)('POST /api/snippets/batch · 配额', () => {
  const ctx: TestContext = setupTestContext(testEnv({ MAX_SNIPPETS_PER_USER: 2 }))

  beforeEach(async () => {
    await truncateAll(ctx.prisma)
  })

  it('配额一次性检查，超限时不写入批内任何新条目', async () => {
    const user = await createUserAndLogin(ctx, 'quota@example.com')
    await ctx.app.inject({
      method: 'POST',
      url: '/api/snippets',
      headers: { cookie: user.cookie },
      payload: snippetPayload({ id: uuid(1) }),
    })
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/snippets/batch',
      headers: { cookie: user.cookie },
      payload: {
        items: [snippetPayload({ id: uuid(2) }), snippetPayload({ id: uuid(3) })],
      },
    })
    expect(res.statusCode).toBe(409)
    expect(res.json().error.code).toBe('QUOTA_EXCEEDED')
    const rows = await ctx.prisma.snippet.findMany()
    expect(rows.map((row) => row.id)).toEqual([uuid(1)])
  })
})
