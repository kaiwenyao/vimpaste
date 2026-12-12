import { describe, expect, it } from 'vitest'
import { createBackoff } from '../src/auth/backoff.js'
import { setupTestContext, testEnv } from './helpers.js'

describe('密码验证退避', () => {
  it('早先的成功不能抹掉后来的失败，最新成功则清零', () => {
    const attempts = createBackoff()
    const first = attempts.reserve('key', 0)
    const second = attempts.reserve('key', 1)
    first()
    expect(attempts.blockedFor('key', 1)).toBe(1000)
    second()
    expect(attempts.blockedFor('key', 1)).toBe(0)
  })

  it('片段级等待封顶且空闲后恢复', () => {
    const attempts = createBackoff({ threshold: 5, maxDelayMs: 15_000 })
    let now = 0
    for (const expected of [0, 0, 0, 0, 1000, 2000, 4000, 8000, 15000, 15000]) {
      attempts.reserve('key', now)
      expect(attempts.blockedFor('key', now)).toBe(expected)
      now += expected
    }
    now += 30 * 60_000
    attempts.reserve('key', now)
    expect(attempts.blockedFor('key', now)).toBe(0)
  })
})

describe('登录接口只信任直连的指定代理', () => {
  const ctx = setupTestContext(testEnv({ TRUST_PROXY: ['10.42.0.0/16'] }), {
    authRateLimit: { max: 5, timeWindow: '1 minute' },
  })
  // 无效表单在限流后、数据库查询前返回 401，测试不依赖外部服务。
  const login = (remoteAddress: string, forwarded: string) =>
    ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress,
      headers: { 'x-forwarded-for': forwarded },
      payload: {},
    })

  it('非代理提供的转发主机不能替代 Origin 校验中的 Host', async () => {
    const response = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress: '192.0.2.3',
      headers: { host: 'app.test', origin: 'https://other.test', 'x-forwarded-host': 'other.test' },
      payload: {},
    })
    expect(response.statusCode).toBe(403)
  })

  it('非代理来源始终按连接地址限流', async () => {
    for (let i = 1; i <= 6; i++) {
      const result = await login('192.0.2.1', `198.51.100.${i}`)
      expect(result.statusCode).toBe(i <= 5 ? 401 : 429)
    }
  })

  it('可信代理仅取最右一项，其他客户端有独立额度', async () => {
    for (let i = 1; i <= 6; i++) {
      const result = await login('10.42.0.2', `198.51.100.${i}, 10.42.0.10`)
      expect(result.statusCode).toBe(i <= 5 ? 401 : 429)
    }
    expect((await login('10.42.0.2', '10.42.0.11')).statusCode).toBe(401)
  })
})
