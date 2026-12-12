import { randomBytes } from 'node:crypto'
import type { FastifyInstance, FastifyReply } from 'fastify'
import type { PrismaClient, Snippet, SnippetShare } from '@prisma/client'
import { z } from 'zod'
import { createBackoff } from '../auth/backoff.js'
import { hashPassword, verifyPassword } from '../auth/password.js'
import { fail, ok } from '../envelope.js'

const params = z.object({ id: z.string().uuid() })
const password = z
  .string()
  .max(128)
  .refine((value) => value.trim() !== '')
// 只约束新链接，历史短密码仍可验证。保留输入原文，长度按去首尾空白后的码点数计算。
const newPassword = password.refine((value) => [...value.trim()].length >= 8)
const createBody = z
  .object({ baseUpdatedAt: z.number().int(), password: newPassword.optional() })
  .strict()
const tokenBody = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict()
const readBody = tokenBody.extend({ password: password.optional() })
const snapshot = { title: true, content: true, kind: true, langId: true } as const
const missing = () => fail(404, 'SHARE_NOT_FOUND', '分享链接不存在或已撤销')

function describeShare(share: SnippetShare, source: Pick<Snippet, keyof typeof snapshot>) {
  return {
    token: share.token,
    hasPassword: share.passwordHash !== null,
    createdAt: share.createdAt.getTime(),
    current:
      share.title === source.title &&
      share.content === source.content &&
      share.kind === source.kind &&
      share.langId === source.langId,
  }
}

const SHARE_RATE_LIMIT = { max: 60, timeWindow: '1 minute' }
const MAX_PASSWORD_JOBS = 2

function retryLater(reply: FastifyReply, delayMs: number): never {
  const seconds = Math.ceil(delayMs / 1000)
  reply.header('Retry-After', seconds)
  throw fail(429, 'TOO_MANY_REQUESTS', `尝试过于频繁，请 ${seconds} 秒后重试`)
}

export function registerShareRoutes(app: FastifyInstance, prisma: PrismaClient) {
  // 限制整个实例用于分享的 Argon2 工作量，不排队，给登录等其他任务保留容量。
  let jobs = 0
  async function passwordJob<T>(reply: FastifyReply, run: () => Promise<T>): Promise<T> {
    if (jobs >= MAX_PASSWORD_JOBS) retryLater(reply, 1000)
    jobs++
    try {
      return await run()
    } finally {
      jobs--
    }
  }

  const path = '/snippets/:id/share'
  const auth = { preHandler: [app.requireAuth] }
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store')
  })

  app.get(path, auth, async (request) => {
    const { id } = params.parse(request.params)
    const source = await prisma.snippet.findUnique({
      where: { id, ownerId: request.user!.id, deletedAt: null },
      select: { ...snapshot, share: true },
    })
    if (!source) throw fail(404, 'NOT_FOUND', '片段不存在')
    return ok(source.share ? describeShare(source.share, source) : null)
  })

  app.post(path, { ...auth, config: { rateLimit: SHARE_RATE_LIMIT } }, async (request, reply) => {
    const { id } = params.parse(request.params)
    const body = createBody.parse(request.body)
    const { password } = body
    const passwordHash = password ? await passwordJob(reply, () => hashPassword(password)) : null
    const share = await prisma.$transaction(async (tx) => {
      // 与软删除及其他生成请求按同一行串行，避免删除后又写入分享。
      const [source] = await tx.$queryRaw<Pick<Snippet, keyof typeof snapshot | 'updatedAt'>[]>`
        SELECT title, content, kind, "langId", "updatedAt" FROM "Snippet"
        WHERE id = ${id}::uuid AND "ownerId" = ${request.user!.id} AND "deletedAt" IS NULL
        FOR UPDATE`
      if (!source) throw fail(404, 'NOT_FOUND', '片段不存在')
      const { updatedAt, ...fields } = source
      if (updatedAt.getTime() !== body.baseUpdatedAt) {
        throw fail(409, 'UPDATE_CONFLICT', '片段已更新，请刷新并确认内容后再分享')
      }
      if (
        await tx.snippetShare.findUnique({ where: { snippetId: id }, select: { snippetId: true } })
      ) {
        throw fail(409, 'SHARE_EXISTS', '已有分享链接，请重新打开分享窗口')
      }
      return tx.snippetShare.create({
        data: {
          snippetId: id,
          token: randomBytes(32).toString('base64url'),
          passwordHash,
          ...fields,
        },
      })
    })
    return reply.code(201).send(ok(describeShare(share, share)))
  })

  app.delete(path, auth, async (request) => {
    const { id } = params.parse(request.params)
    const { token } = tokenBody.parse(request.body)
    const result = await prisma.snippetShare.deleteMany({
      where: { snippetId: id, token, snippet: { ownerId: request.user!.id } },
    })
    if (!result.count) throw missing()
    return ok({ revoked: true })
  })

  const byClient = createBackoff()
  const bySnippet = createBackoff({ threshold: 5, maxDelayMs: 15_000 })
  app.post(
    '/shares/read',
    { bodyLimit: 4096, config: { rateLimit: SHARE_RATE_LIMIT } },
    async (request, reply) => {
      const { token, password } = readBody.parse(request.body)
      const where = { token, snippet: { deletedAt: null } }
      const share = await prisma.snippetShare.findUnique({
        where,
        select: { passwordHash: true, snippetId: true },
      })
      if (!share) throw missing()
      const { snippetId, passwordHash } = share
      if (passwordHash !== null) {
        if (!password) return ok({ locked: true })
        const key = `${snippetId}:${request.ip}`
        const delay = Math.max(byClient.blockedFor(key), bySnippet.blockedFor(snippetId))
        if (delay > 0) retryLater(reply, delay)
        await passwordJob(reply, async () => {
          const clearClient = byClient.reserve(key)
          const clearSnippet = bySnippet.reserve(snippetId)
          if (!(await verifyPassword(passwordHash, password))) {
            throw fail(403, 'WRONG_PASSWORD', '访问密码错误，请重试')
          }
          clearClient()
          clearSnippet()
        })
      }
      // 验证期间可能被撤销。只在通过后读取公开字段，并再次检查链接。
      const snippet = await prisma.snippetShare.findUnique({ where, select: snapshot })
      if (!snippet) throw missing()
      return ok({ locked: false, snippet })
    },
  )
}
