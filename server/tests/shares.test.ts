import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as passwords from '../src/auth/password.js'
import {
  createUserAndLogin,
  databaseAvailable,
  setupTestContext,
  snippetPayload,
  truncateAll,
} from './helpers.js'

describe.skipIf(!(await databaseAvailable()))('分享链接', () => {
  const ctx = setupTestContext()
  let id: string
  let path: string
  let cookie: string
  let baseUpdatedAt: number
  const headers = () => ({ cookie })
  const create = (password?: string) =>
    ctx.app.inject({
      method: 'POST',
      url: path,
      headers: headers(),
      payload: { baseUpdatedAt, password },
    })
  const read = (token: string, password?: string) =>
    ctx.app.inject({
      method: 'POST',
      url: '/api/shares/read',
      payload: { token, password },
    })
  const revoke = (token: string) =>
    ctx.app.inject({
      method: 'DELETE',
      url: path,
      headers: headers(),
      payload: { token },
    })
  const status = () => ctx.app.inject({ method: 'GET', url: path, headers: headers() })
  const fields = { title: '翻译', kind: 'prompt', langId: 'markdown', content: '翻译 {{text}}' }
  afterEach(() => vi.restoreAllMocks())
  beforeEach(async () => {
    id = crypto.randomUUID()
    path = `/api/snippets/${id}/share`
    await truncateAll(ctx.prisma)
    cookie = (await createUserAndLogin(ctx, 'owner@example.test')).cookie
    const saved = await ctx.app.inject({
      method: 'POST',
      url: '/api/snippets',
      headers: headers(),
      payload: snippetPayload({ id, ...fields, note: '私人备注', tags: ['private'] }),
    })
    baseUpdatedAt = saved.json().data.updatedAt
  })

  it('匿名仅返回快照，原文更新不影响旧链接，撤销后重新生成不同令牌', async () => {
    expect((await status()).json().data).toBeNull()
    const res = await create()
    expect(res.statusCode).toBe(201)
    const { token } = res.json().data
    expect(token).toMatch(/^[a-zA-Z0-9_-]{43}$/)
    expect((await status()).json().data).toEqual({
      token,
      hasPassword: false,
      createdAt: expect.any(Number),
      current: true,
    })
    await ctx.prisma.snippet.update({ where: { id: id }, data: { content: '不分享的编辑' } })
    expect((await status()).json().data.current).toBe(false)
    for (let i = 0; i < 12; i++) {
      const result = await read(token)
      expect(result.headers['cache-control']).toBe('no-store')
      expect(result.json()).toEqual({ ok: true, data: { locked: false, snippet: fields } })
    }
    expect((await revoke(token)).statusCode).toBe(200)
    expect((await read(token)).statusCode).toBe(404)
    const next = (await create()).json().data.token
    expect(next).not.toBe(token)
    expect((await revoke(token)).statusCode).toBe(404)
    expect((await read(next)).json().data.snippet.content).toBe('不分享的编辑')
  })

  it('校验密码后才读取内容，错误响应不泄露标题或正文，限制密集验证', async () => {
    expect((await create('   ')).statusCode).toBe(400)
    expect((await create('x'.repeat(129))).statusCode).toBe(400)
    expect((await create('  1234567  ')).statusCode).toBe(400)
    expect((await create('🙂'.repeat(4))).statusCode).toBe(400)
    const password = '  分享口令2026  '
    const { token, hasPassword } = (await create(password)).json().data
    expect(hasPassword).toBe(true)
    const row = await ctx.prisma.snippetShare.findUniqueOrThrow({ where: { token } })
    expect(row.passwordHash).toMatch(/^\$argon2id\$/)
    expect((await read(token)).json()).toEqual({ ok: true, data: { locked: true } })
    const wrong = await read(token, password.trim())
    expect(wrong.statusCode).toBe(403)
    expect(wrong.body).not.toContain('翻译')
    for (let i = 0; i < 12; i++) {
      expect((await read(token, password)).json().data.snippet).toEqual(fields)
    }
    for (let i = 0; i < 2; i++) expect((await read(token, 'wrong')).statusCode).toBe(403)
    expect((await read(token, 'wrong')).statusCode).toBe(429)
    expect((await read(token)).statusCode).toBe(200)
  })

  it('历史短密码仍需通过验证，新建链接拒绝短密码', async () => {
    expect((await create('x')).statusCode).toBe(400)
    const { token } = (await create('long-enough')).json().data
    await ctx.prisma.snippetShare.update({
      where: { token },
      data: { passwordHash: await passwords.hashPassword('x') },
    })
    expect((await read(token, 'wrong')).statusCode).toBe(403)
    expect((await read(token, 'x')).json().data.snippet).toEqual(fields)
  })

  it('直连请求变更转发头不会重置等待时间', async () => {
    const { token } = (await create('test-password')).json().data
    const verify = vi.spyOn(passwords, 'verifyPassword')
    for (let i = 1; i <= 10; i++) {
      const result = await ctx.app.inject({
        method: 'POST',
        url: '/api/shares/read',
        remoteAddress: '192.0.2.2',
        headers: { 'x-forwarded-for': `198.51.100.${i}` },
        payload: { token, password: 'wrong' },
      })
      expect(result.statusCode).toBe(i <= 2 ? 403 : 429)
    }
    expect(verify).toHaveBeenCalledTimes(2)
  })

  it('并发请求在验证前即占用额度', async () => {
    const { token } = (await create('test-password')).json().data
    const verify = vi.spyOn(passwords, 'verifyPassword')
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        ctx.app.inject({
          method: 'POST',
          url: '/api/shares/read',
          remoteAddress: '192.0.2.1',
          headers: { 'x-forwarded-for': `198.51.100.${i + 1}` },
          payload: { token, password: 'wrong' },
        }),
      ),
    )
    expect(verify).toHaveBeenCalledTimes(2)
    expect(results.filter((result) => result.statusCode === 403)).toHaveLength(2)
    expect(results.filter((result) => result.statusCode === 429)).toHaveLength(18)
    const next = await ctx.app.inject({
      method: 'POST',
      url: '/api/shares/read',
      remoteAddress: '192.0.2.1',
      payload: { token, password: 'wrong' },
    })
    expect(next.statusCode).toBe(429)
    expect(next.headers['retry-after']).toBe('1')
    expect(verify).toHaveBeenCalledTimes(2)
  })

  it('不同来源的失败也按片段累计，等待期间不调用 Argon2', async () => {
    const { token } = (await create('test-password')).json().data
    const verify = vi.spyOn(passwords, 'verifyPassword')
    for (let i = 1; i <= 6; i++) {
      const result = await ctx.app.inject({
        method: 'POST',
        url: '/api/shares/read',
        remoteAddress: `192.0.2.${i}`,
        payload: { token, password: 'wrong' },
      })
      expect(result.statusCode).toBe(i < 6 ? 403 : 429)
    }
    expect(verify).toHaveBeenCalledTimes(5)
    expect((await read(token)).json().data).toEqual({ locked: true })
  })

  it('不同片段共用两个验证名额，繁忙时快速返回且释放后可重试', async () => {
    const first = (await create('test-password')).json().data.token
    const share = await ctx.prisma.snippetShare.findUniqueOrThrow({ where: { token: first } })
    const snippet = await ctx.prisma.snippet.findUniqueOrThrow({ where: { id } })
    const tokens = [first, 'a'.repeat(43), 'b'.repeat(43)]
    for (const token of tokens.slice(1)) {
      const snippetId = crypto.randomUUID()
      await ctx.prisma.snippet.create({ data: { ...snippet, id: snippetId } })
      await ctx.prisma.snippetShare.create({ data: { ...share, token, snippetId } })
    }
    let release!: () => void
    const pending = new Promise<boolean>((resolve) => {
      release = () => resolve(false)
    })
    const verify = vi.spyOn(passwords, 'verifyPassword').mockImplementation(() => pending)
    const busy = Promise.all(
      tokens.slice(0, 2).map((token) => read(token, 'wrong').then((r) => r.statusCode)),
    )
    try {
      await vi.waitFor(() => expect(verify).toHaveBeenCalledTimes(2))
      expect((await read(tokens[2], 'wrong')).statusCode).toBe(429)
      expect(verify).toHaveBeenCalledTimes(2)
    } finally {
      release()
      await busy
    }
    verify.mockRestore()
    expect((await read(tokens[2], 'test-password')).statusCode).toBe(200)
  })

  it('公开接口在查询分享之前按来源限流', async () => {
    const request = () =>
      ctx.app.inject({
        method: 'POST',
        url: '/api/shares/read',
        remoteAddress: '203.0.113.8',
        payload: { token: 'bad' },
      })
    for (let i = 0; i < 60; i++) expect((await request()).statusCode).toBe(400)
    const blocked = await request()
    expect(blocked.statusCode).toBe(429)
    expect(blocked.json().error.code).toBe('TOO_MANY_REQUESTS')
  })

  it('仅所有者可管理，拒绝旧版本和并发重复创建', async () => {
    for (const method of ['GET', 'POST', 'DELETE'] as const) {
      expect((await ctx.app.inject({ method, url: path })).statusCode).toBe(401)
    }
    baseUpdatedAt--
    expect((await create()).statusCode).toBe(409)
    baseUpdatedAt++
    const results = await Promise.all([create(), create('test-password')])
    expect(results.map((r) => r.statusCode).sort()).toEqual([201, 409])
    const { token } = (await status()).json().data
    cookie = (await createUserAndLogin(ctx, 'other@example.test')).cookie
    expect((await status()).statusCode).toBe(404)
    expect((await create()).statusCode).toBe(404)
    expect((await revoke(token)).statusCode).toBe(404)
    expect((await read(token)).statusCode).toBe(200)
  })

  it('移入回收站即撤销，恢复不复活，硬删除级联清理', async () => {
    const { token } = (await create()).json().data
    const url = `/api/snippets/${id}`
    await ctx.app.inject({ method: 'DELETE', url, headers: headers() })
    expect((await read(token)).statusCode).toBe(404)
    expect((await create()).statusCode).toBe(404)
    const restored = await ctx.app.inject({
      method: 'POST',
      url: url + '/restore',
      headers: headers(),
    })
    baseUpdatedAt = restored.json().data.updatedAt
    expect((await read(token)).statusCode).toBe(404)
    expect((await create()).statusCode).toBe(201)
    await ctx.prisma.snippet.delete({ where: { id: id } })
    expect(await ctx.prisma.snippetShare.count()).toBe(0)
  })
})
