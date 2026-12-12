/**
 * Snippet 路由（plan-v2-accounts.md §6、§7.1）：
 * - 全部挂在 requireAuth 之后，ownerId 只取自会话，请求体不可指定；
 * - 直接 POST 幂等且由服务端计时，PATCH 用 baseUpdatedAt 做严格版本校验；
 * - POST /batch 在单个事务中导入，只有原始 createdAt 可由客户端提供；
 * - POST /sync 暂时保留 v2 上行推送 + 下行拉取行为，Phase 4 才下线。
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Prisma, PrismaClient, Snippet, Tag } from '@prisma/client'
import { fail, ok } from '../envelope.js'
import type { Env } from '../env.js'
import {
  makeSnippetPatchSchema,
  makeSnippetBatchSchema,
  makeSnippetCreateSchema,
  snippetQuerySchema,
  syncSchema,
} from '../schemas/snippet.js'
import { clampSnippetTimestamps, clampTimestamp } from '../schemas/timestamps.js'
import { connectTags } from './tags.js'
import { serializeSnippet, type ApiSnippet } from './serialize.js'

type SnippetWithTags = Snippet & { tags: Tag[] }
type DbClient = PrismaClient | Prisma.TransactionClient

/** 回收站列表单页上限：回收站是「最近删的东西」，不值得翻页 */
const TRASH_PAGE_LIMIT = 200

/** cursor 编解码：base64url("<updatedAt>:<id>") */
function encodeCursor(row: { updatedAt: Date; id: string }): string {
  return Buffer.from(`${row.updatedAt.getTime()}:${row.id}`).toString('base64url')
}

function decodeCursor(raw: string): { updatedAt: Date; id: string } | null {
  let decoded: string
  try {
    decoded = Buffer.from(raw, 'base64url').toString('utf8')
  } catch {
    return null
  }
  const sep = decoded.indexOf(':')
  if (sep <= 0) return null
  const ms = Number(decoded.slice(0, sep))
  const id = decoded.slice(sep + 1)
  if (!Number.isFinite(ms) || !/^[0-9a-f-]{36}$/i.test(id)) return null
  return { updatedAt: new Date(ms), id }
}

/** 校验 collectionId 归属；非法时抛 400 */
async function assertCollectionOwned(
  prisma: DbClient,
  ownerId: number,
  collectionId: number,
): Promise<void> {
  const collection = await prisma.collection.findUnique({ where: { id: collectionId } })
  if (!collection || collection.ownerId !== ownerId) {
    throw fail(400, 'VALIDATION_FAILED', 'collectionId 不存在或不属于当前用户')
  }
}

/**
 * sync 端点的 collectionId 归属解析：非法（不存在或属于他人）一律置 null，
 * 不让整批 sync 400/500——收藏夹归属只是元数据，内容必须照常同步，
 * 否则一条失效引用会把客户端队列永远堵住。直接 CRUD 路由仍走 assertCollectionOwned 报 400。
 */
async function resolveOwnedCollectionId(
  prisma: DbClient,
  ownerId: number,
  collectionId: number | null,
): Promise<number | null> {
  if (collectionId === null) return null
  const collection = await prisma.collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  })
  return collection && collection.ownerId === ownerId ? collectionId : null
}

export function registerSnippetRoutes(app: FastifyInstance, prisma: PrismaClient, env: Env): void {
  const snippetCreateSchema = makeSnippetCreateSchema(env.MAX_CONTENT_CHARS)
  const snippetPatchSchema = makeSnippetPatchSchema(env.MAX_CONTENT_CHARS)
  const snippetBatchSchema = makeSnippetBatchSchema(env.MAX_CONTENT_CHARS)
  const syncBodySchema = syncSchema(env.MAX_CONTENT_CHARS)

  app.get(
    '/',
    { preHandler: [app.requireAuth] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const query = snippetQuerySchema.parse(request.query)
      const ownerId = request.user!.id
      const where: Prisma.SnippetWhereInput = {
        ownerId,
        deletedAt: null,
        ...(query.kind ? { kind: query.kind } : {}),
        ...(query.collectionId ? { collectionId: query.collectionId } : {}),
        ...(query.tag ? { tags: { some: { name: query.tag, ownerId } } } : {}),
        ...(query.q
          ? {
              OR: [
                { title: { contains: query.q, mode: 'insensitive' } },
                { content: { contains: query.q, mode: 'insensitive' } },
                { note: { contains: query.q, mode: 'insensitive' } },
              ],
            }
          : {}),
      }
      const cursor = query.cursor ? decodeCursor(query.cursor) : null
      if (query.cursor && !cursor) {
        throw fail(400, 'VALIDATION_FAILED', 'cursor 非法')
      }
      const rows = await prisma.snippet.findMany({
        where: {
          ...where,
          ...(cursor
            ? {
                OR: [
                  { updatedAt: { lt: cursor.updatedAt } },
                  { updatedAt: cursor.updatedAt, id: { lt: cursor.id } },
                ],
              }
            : {}),
        },
        include: { tags: true },
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: query.limit + 1,
      })
      const hasMore = rows.length > query.limit
      const page = hasMore ? rows.slice(0, query.limit) : rows
      const total = await prisma.snippet.count({ where })
      const nextCursor = hasMore ? encodeCursor(page[page.length - 1]) : undefined
      return reply.send({
        ok: true,
        data: page.map(serializeSnippet),
        meta: nextCursor ? { total, cursor: nextCursor } : { total },
      })
    },
  )

  /** 创建（严格幂等）：同一用户的 id 已存在时原样返回，绝不覆盖。 */
  app.post(
    '/',
    { preHandler: [app.requireAuth] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const payload = snippetCreateSchema.parse(request.body)
      const ownerId = request.user!.id
      const existing = await prisma.snippet.findUnique({
        where: { id: payload.id },
        include: { tags: true },
      })
      if (existing && existing.ownerId !== ownerId) {
        // UUID 撞上他人条目：绝不覆盖、不回传对方数据，按冲突处理
        throw fail(409, 'ID_CONFLICT', '条目 id 已被占用')
      }
      if (existing) {
        return reply.send(ok(serializeSnippet(existing)))
      }
      if (payload.collectionId !== null) {
        await assertCollectionOwned(prisma, ownerId, payload.collectionId)
      }
      await assertQuota(prisma, ownerId, env.MAX_SNIPPETS_PER_USER)
      const now = new Date()
      const created = await prisma.snippet.create({
        data: dataForNewSnippet(ownerId, payload, now),
      })
      await connectTags(prisma, ownerId, payload.tags, created.id)
      const row = await prisma.snippet.findUniqueOrThrow({
        where: { id: created.id },
        include: { tags: true },
      })
      return reply.code(201).send(ok(serializeSnippet(row)))
    },
  )

  /** JSON 导入与旧数据迁移：最多 500 条，要么全部可创建条目落库，要么整批回滚。 */
  app.post(
    '/batch',
    { preHandler: [app.requireAuth] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const { items } = snippetBatchSchema.parse(request.body)
      const ownerId = request.user!.id
      const result = await prisma.$transaction(
        async (tx) => {
          const existingRows = await tx.snippet.findMany({
            where: { id: { in: items.map((item) => item.id) } },
            select: { id: true },
          })
          const existingIds = new Set(existingRows.map((row) => row.id))
          const seen = new Set<string>()
          const skipped: string[] = []
          const creatable: typeof items = []
          for (const item of items) {
            if (existingIds.has(item.id) || seen.has(item.id)) {
              skipped.push(item.id)
              continue
            }
            seen.add(item.id)
            creatable.push(item)
          }

          const currentCount = await tx.snippet.count({ where: { ownerId, deletedAt: null } })
          if (currentCount + creatable.length > env.MAX_SNIPPETS_PER_USER) {
            throw fail(409, 'QUOTA_EXCEEDED', `条目数超出上限（${env.MAX_SNIPPETS_PER_USER}）`)
          }

          const created: ApiSnippet[] = []
          for (const item of creatable) {
            // 校验与创建放在同一事务里；后续条目失败时，前面已写入的条目也回滚。
            if (item.collectionId !== null) {
              await assertCollectionOwned(tx, ownerId, item.collectionId)
            }
            const now = new Date()
            const row = await tx.snippet.create({
              data: dataForNewSnippet(ownerId, item, now, true),
              include: { tags: true },
            })
            if (item.tags.length === 0) {
              created.push(serializeSnippet(row))
              continue
            }
            await connectTags(tx, ownerId, item.tags, row.id)
            const withTags = await tx.snippet.findUniqueOrThrow({
              where: { id: row.id },
              include: { tags: true },
            })
            created.push(serializeSnippet(withTags))
          }
          return { created, skipped }
        },
        { timeout: 30_000 },
      )
      return reply.send(ok(result))
    },
  )

  app.patch(
    '/:id',
    { preHandler: [app.requireAuth] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const ownerId = request.user!.id
      const id = parseUuidParam(request)
      const patch = snippetPatchSchema.parse(request.body)
      const existing = await prisma.snippet.findUnique({
        where: { id },
        include: { tags: true },
      })
      if (!existing || existing.ownerId !== ownerId || existing.deletedAt) {
        throw fail(404, 'NOT_FOUND', '条目不存在')
      }
      if (patch.baseUpdatedAt !== existing.updatedAt.getTime()) {
        throw fail(409, 'UPDATE_CONFLICT', '条目已在其他设备上被更新', {
          server: serializeSnippet(existing),
        })
      }
      if (patch.collectionId !== undefined && patch.collectionId !== null) {
        await assertCollectionOwned(prisma, ownerId, patch.collectionId)
      }

      // 版本必须随每次成功更新前进；同毫秒内的连续 PATCH 也不能复用旧版本。
      const updatedAt = new Date(Math.max(Date.now(), existing.updatedAt.getTime() + 1))
      const row = await prisma.$transaction(async (tx) => {
        const updated = await tx.snippet.updateMany({
          where: {
            id,
            ownerId,
            deletedAt: null,
            updatedAt: existing.updatedAt,
          },
          data: {
            ...(patch.title !== undefined ? { title: patch.title } : {}),
            ...(patch.titleAuto !== undefined ? { titleAuto: patch.titleAuto } : {}),
            ...(patch.content !== undefined ? { content: patch.content } : {}),
            ...(patch.note !== undefined ? { note: patch.note } : {}),
            ...(patch.langId !== undefined ? { langId: patch.langId } : {}),
            ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
            ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
            ...(patch.collectionId !== undefined ? { collectionId: patch.collectionId } : {}),
            updatedAt,
            syncedAt: updatedAt,
          },
        })
        if (updated.count === 0) {
          const current = await tx.snippet.findUnique({ where: { id }, include: { tags: true } })
          if (!current || current.ownerId !== ownerId || current.deletedAt) {
            throw fail(404, 'NOT_FOUND', '条目不存在')
          }
          throw fail(409, 'UPDATE_CONFLICT', '条目已在其他设备上被更新', {
            server: serializeSnippet(current),
          })
        }
        if (patch.tags !== undefined) {
          await connectTags(tx, ownerId, patch.tags, id)
        }
        return tx.snippet.findUniqueOrThrow({ where: { id }, include: { tags: true } })
      })
      return reply.send(ok(serializeSnippet(row)))
    },
  )

  /** 软删除（写墓碑）；重复删除幂等 */
  app.delete(
    '/:id',
    { preHandler: [app.requireAuth] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const ownerId = request.user!.id
      const id = parseUuidParam(request)
      const existing = await prisma.snippet.findUnique({ where: { id } })
      if (!existing || existing.ownerId !== ownerId) {
        // 对不属于自己的 id 返回 404，不泄露存在性
        throw fail(404, 'NOT_FOUND', '条目不存在')
      }
      if (!existing.deletedAt) {
        const now = new Date()
        await prisma.$transaction([
          prisma.snippet.update({
            where: { id },
            // 墓碑必须同步推进 updatedAt / syncedAt：增量拉取按这两个游标过滤，
            // 不推进的话游标较新的设备永远收不到这条删除
            data: { deletedAt: now, updatedAt: now, syncedAt: now },
          }),
          prisma.snippetShare.deleteMany({ where: { snippetId: id } }),
        ])
      }
      return reply.send(ok({ id, deleted: true }))
    },
  )

  /**
   * 回收站列表：只列墓碑，按删除时间倒序（最近删的在最前）。
   * `meta.retentionDays` 回传部署实际配置的保留天数（自托管可改
   * TOMBSTONE_RETENTION_DAYS），客户端不硬编码 30。
   */
  app.get(
    '/trash',
    { preHandler: [app.requireAuth] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const ownerId = request.user!.id
      const where: Prisma.SnippetWhereInput = { ownerId, deletedAt: { not: null } }
      const [rows, total] = await Promise.all([
        prisma.snippet.findMany({
          where,
          include: { tags: true },
          orderBy: [{ deletedAt: 'desc' }, { id: 'desc' }],
          take: TRASH_PAGE_LIMIT,
        }),
        prisma.snippet.count({ where }),
      ])
      return reply.send({
        ok: true,
        data: rows.map(serializeSnippet),
        meta: { total, retentionDays: env.TOMBSTONE_RETENTION_DAYS },
      })
    },
  )

  /**
   * 清空回收站：硬删当前用户的全部墓碑（不可恢复）。
   *
   * 静态段 `/trash` 与 `DELETE /:id` 同层：find-my-way 静态优先，
   * 所以这里不会被 `/:id` 处理器当作「id 为 trash 的条目」而 404（有专门用例锁定）。
   */
  app.delete(
    '/trash',
    { preHandler: [app.requireAuth] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const ownerId = request.user!.id
      const result = await prisma.snippet.deleteMany({
        where: { ownerId, deletedAt: { not: null } },
      })
      return reply.send(ok({ count: result.count }))
    },
  )

  /**
   * 从回收站恢复（与软删除对称）：清墓碑并**同时推进** updatedAt / syncedAt。
   * 两个游标缺一不可——增量拉取按 syncedAt 过滤，只看 updatedAt 的话
   * 游标较新的设备永远拉不到这条「恢复」，条目会在那台机器上永久消失。
   * 已不在回收站里的条目幂等返回当前状态。
   */
  app.post(
    '/:id/restore',
    { preHandler: [app.requireAuth] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const ownerId = request.user!.id
      const id = parseUuidParam(request)
      const existing = await prisma.snippet.findUnique({ where: { id }, include: { tags: true } })
      if (!existing || existing.ownerId !== ownerId) {
        throw fail(404, 'NOT_FOUND', '条目不存在')
      }
      if (!existing.deletedAt) {
        return reply.send(ok(serializeSnippet(existing)))
      }
      // 不做配额校验：条目本来就是该用户的、且此前已占过名额，
      // 因为「额度满了」而拒绝恢复自己的数据比短暂超额更糟
      const now = new Date()
      const row = await prisma.snippet.update({
        where: { id },
        data: { deletedAt: null, updatedAt: now, syncedAt: now },
        include: { tags: true },
      })
      return reply.send(ok(serializeSnippet(row)))
    },
  )

  /**
   * 记录一次使用（自托管 API 的显式计数端点）：usageCount 原子 +1、lastUsedAt
   * 置为服务器当前时间，并推进 syncedAt 让其它设备的增量拉取看到新计数。
   *
   * 刻意**不碰 updatedAt**：使用不是内容变更，推进它会让客户端手里的 updatedAt
   * 变成「过期版本」，下一次 PATCH 标题之类的编辑被误判成 409 冲突。
   * 归属校验与回收站一致：缺失 / 他人 / 墓碑一律 404，不泄露存在性。
   */
  app.post(
    '/:id/usage',
    { preHandler: [app.requireAuth] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const ownerId = request.user!.id
      const id = parseUuidParam(request)
      const existing = await prisma.snippet.findUnique({
        where: { id },
        select: { ownerId: true, deletedAt: true },
      })
      if (!existing || existing.ownerId !== ownerId || existing.deletedAt) {
        throw fail(404, 'NOT_FOUND', '条目不存在')
      }
      const now = new Date()
      const row = await prisma.snippet.update({
        where: { id },
        data: { usageCount: { increment: 1 }, lastUsedAt: now, syncedAt: now },
        include: { tags: true },
      })
      return reply.send(ok(serializeSnippet(row)))
    },
  )

  /**
   * 彻底删除单条墓碑（不可恢复）。只对回收站里的条目生效：
   * 在用条目必须先软删——否则一次误调就把用户的条目永久抹掉。
   */
  app.delete(
    '/:id/purge',
    { preHandler: [app.requireAuth] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const ownerId = request.user!.id
      const id = parseUuidParam(request)
      const existing = await prisma.snippet.findUnique({
        where: { id },
        select: { ownerId: true, deletedAt: true },
      })
      if (!existing || existing.ownerId !== ownerId) {
        throw fail(404, 'NOT_FOUND', '条目不存在')
      }
      if (!existing.deletedAt) {
        throw fail(409, 'NOT_TRASHED', '条目不在回收站中，请先删除再彻底清除')
      }
      await prisma.snippet.delete({ where: { id } })
      return reply.send(ok({ id, purged: true }))
    },
  )

  /**
   * 批量同步（§7.1）：上行 changes + 下行 pulled。
   * 冲突（客户端 updatedAt 早于服务端）不覆盖，放进 conflicts 回传服务端版本，
   * 由客户端另存「（冲突副本）」——绝不静默丢弃用户写过的字。
   */
  app.post(
    '/sync',
    { preHandler: [app.requireAuth] },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const ownerId = request.user!.id
      const body = syncBodySchema.parse(request.body)
      const now = Date.now()

      const applied: string[] = []
      const conflicts: { id: string; server: ApiSnippet | null }[] = []

      // 配额：一次性检查「新增条数 + 现有条数」是否超限
      const newIds: string[] = []
      for (const change of body.changes) newIds.push(change.id)
      const existingRows = await prisma.snippet.findMany({
        where: { id: { in: newIds } },
        // usageCount / lastUsedAt 一并取出：更新路径要用它们保证使用计数单调不降
        select: {
          id: true,
          ownerId: true,
          updatedAt: true,
          deletedAt: true,
          usageCount: true,
          lastUsedAt: true,
        },
      })
      const existingById = new Map(existingRows.map((r) => [r.id, r]))
      const creates = body.changes.filter((c) => {
        const row = existingById.get(c.id)
        return !row || row.ownerId !== ownerId
      })
      // 他人占用的 id 按「不可创建」处理，不计配额
      const foreignIds = new Set(
        creates
          .filter((c) => {
            const row = existingById.get(c.id)
            return row !== undefined && row.ownerId !== ownerId
          })
          .map((c) => c.id),
      )
      const creatableCount = creates.length - foreignIds.size
      const currentCount = await prisma.snippet.count({ where: { ownerId, deletedAt: null } })
      if (currentCount + creatableCount > env.MAX_SNIPPETS_PER_USER) {
        throw fail(409, 'QUOTA_EXCEEDED', `条目数超出上限（${env.MAX_SNIPPETS_PER_USER}）`)
      }

      for (const raw of body.changes) {
        const change = clampSnippetTimestamps(raw, now)
        const existing = existingById.get(change.id)
        if (existing && existing.ownerId !== ownerId) {
          // UUID 撞上他人的条目：不覆盖也不回传对方数据
          conflicts.push({ id: change.id, server: null })
          continue
        }
        if (!existing) {
          const created = await prisma.snippet.create({
            data: {
              id: change.id,
              ownerId,
              kind: change.kind,
              title: change.title,
              content: change.content,
              note: change.note ?? null,
              langId: change.langId,
              pinned: change.pinned,
              usageCount: change.usageCount,
              lastUsedAt: change.lastUsedAt === null ? null : new Date(change.lastUsedAt),
              collectionId: await resolveOwnedCollectionId(prisma, ownerId, change.collectionId),
              createdAt: new Date(change.createdAt),
              updatedAt: new Date(change.updatedAt),
              syncedAt: new Date(),
              deletedAt: null,
            },
          })
          if (change.tags.length > 0) {
            await connectTags(prisma, ownerId, change.tags, created.id)
          }
          applied.push(created.id)
          continue
        }
        if (change.updatedAt > existing.updatedAt.getTime()) {
          await prisma.snippet.update({
            where: { id: change.id },
            data: {
              kind: change.kind,
              title: change.title,
              content: change.content,
              // 旧版客户端不送 note 时不得覆盖服务端已有备注：省略 ≠ 显式 null
              ...(change.note !== undefined ? { note: change.note } : {}),
              langId: change.langId,
              pinned: change.pinned,
              // 过期负载（例如另一台设备离线时的旧快照）不能把使用计数改小
              ...monotonicUsage(existing, change),
              collectionId: await resolveOwnedCollectionId(prisma, ownerId, change.collectionId),
              updatedAt: new Date(change.updatedAt),
              syncedAt: new Date(),
            },
          })
          await connectTags(prisma, ownerId, change.tags, change.id)
          applied.push(change.id)
          continue
        }
        const serverRow = await prisma.snippet.findUnique({
          where: { id: change.id },
          include: { tags: true },
        })
        if (serverRow) conflicts.push({ id: change.id, server: serializeSnippet(serverRow) })
      }

      // 下行基线在本轮写入全部落库后取值：本轮刚应用的条目 syncedAt ≤ 基线，
      // 不会在下一轮被重复拉回。基线必须早于拉取查询本身（并发写入只可能重复、不能漏）。
      const servedAt = Date.now()

      // 下行：syncedAt > since 的全部条目（含墓碑，供其它设备执行删除）。
      // 游标用服务端写入时间而不是客户端 updatedAt：离线修改会带着旧时钟
      // 时间戳被后补推送，按 updatedAt 过滤会被其它设备的游标永久越过。
      const pulledRows: SnippetWithTags[] = await prisma.snippet.findMany({
        where: { ownerId, syncedAt: { gt: new Date(body.since) } },
        include: { tags: true },
        orderBy: { syncedAt: 'asc' },
      })

      return reply.send(
        ok(
          {
            applied,
            conflicts,
            pulled: pulledRows.map(serializeSnippet),
            now: servedAt,
          },
          { total: pulledRows.length },
        ),
      )
    },
  )
}

function parseUuidParam(request: FastifyRequest): string {
  const { id } = request.params as { id?: string }
  if (!id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw fail(404, 'NOT_FOUND', '条目不存在')
  }
  return id
}

function dataForNewSnippet(
  ownerId: number,
  snippet: {
    id: string
    kind: 'command' | 'prompt'
    title: string
    titleAuto: boolean
    content: string
    note?: string | null
    langId: string
    pinned: boolean
    usageCount: number
    lastUsedAt: number | null
    collectionId: number | null
    createdAt?: number
  },
  now: Date,
  preserveCreatedAt = false,
): Prisma.SnippetUncheckedCreateInput {
  const nowMs = now.getTime()
  const createdAt =
    preserveCreatedAt && snippet.createdAt !== undefined
      ? clampTimestamp(snippet.createdAt, nowMs)
      : nowMs
  return {
    id: snippet.id,
    ownerId,
    kind: snippet.kind,
    title: snippet.title,
    titleAuto: snippet.titleAuto,
    content: snippet.content,
    note: snippet.note ?? null,
    langId: snippet.langId,
    pinned: snippet.pinned,
    usageCount: snippet.usageCount,
    lastUsedAt:
      snippet.lastUsedAt === null ? null : new Date(clampTimestamp(snippet.lastUsedAt, nowMs)),
    collectionId: snippet.collectionId,
    createdAt: new Date(createdAt),
    updatedAt: now,
    syncedAt: now,
    deletedAt: null,
  }
}

/**
 * 使用计数单调不降：更新路径一律取 max(库内, 负载)。
 *
 * 计数的真相在服务端（`POST /:id/usage` 原子自增）与各设备的本地计数之间，
 * 一台设备离线期间攒下的旧计数一旦推送就会把别的设备用出来的次数抹掉，
 * 因此 usageCount 只能取大、lastUsedAt 只能往后走。新建行走 payload 原值。
 */
function monotonicUsage(
  existing: { usageCount: number; lastUsedAt: Date | null },
  payload: { usageCount: number; lastUsedAt: number | null },
): { usageCount: number; lastUsedAt: Date | null } {
  const payloadLastUsedAt = payload.lastUsedAt === null ? null : new Date(payload.lastUsedAt)
  const keepExistingLastUsed =
    existing.lastUsedAt !== null &&
    (payloadLastUsedAt === null || payloadLastUsedAt.getTime() < existing.lastUsedAt.getTime())
  return {
    usageCount: Math.max(existing.usageCount, payload.usageCount),
    lastUsedAt: keepExistingLastUsed ? existing.lastUsedAt : payloadLastUsedAt,
  }
}

async function assertQuota(prisma: PrismaClient, ownerId: number, max: number): Promise<void> {
  const count = await prisma.snippet.count({ where: { ownerId, deletedAt: null } })
  if (count >= max) {
    throw fail(409, 'QUOTA_EXCEEDED', `条目数超出上限（${max}）`)
  }
}
