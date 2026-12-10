import { test as base } from '@playwright/test'

/**
 * 所有普通 E2E 默认以 user 7 登录；服务端仍由请求拦截模拟。
 * cloud.spec 可注册更具体的 route（后注册者优先）覆盖登录、失败与回收站场景。
 */
export const test = base.extend({
  page: async ({ page }, run) => {
    await page.route('**/api/**', async (route) => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      const ok = (data: unknown, meta?: Record<string, unknown>) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, data, ...(meta ? { meta } : {}) }),
        })
      const user = { id: 7, email: 'e2e@example.com', name: null }

      if (path === '/api/auth/me') return ok({ user })
      if (path === '/api/auth/login' || path === '/api/auth/register') return ok({ user })
      if (path === '/api/snippets/sync' && request.method() === 'POST') {
        const body = request.postDataJSON() as { changes?: { id: string }[] }
        return ok({
          applied: (body.changes ?? []).map((change) => change.id),
          conflicts: [],
          pulled: [],
          now: Date.now(),
        })
      }
      if (path === '/api/collections' && request.method() === 'GET') return ok([])
      if (path === '/api/snippets/trash' && request.method() === 'GET') {
        return ok([], { total: 0, retentionDays: 30 })
      }
      if (path === '/api/snippets/trash' && request.method() === 'DELETE') return ok({ count: 0 })
      if (request.method() === 'DELETE') return ok({ deleted: true, purged: true, count: 1 })
      return route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: false,
          error: { code: 'NOT_FOUND', message: `e2e mock: ${request.method()} ${path}` },
        }),
      })
    })
    await run(page)
  },
})

export { expect } from '@playwright/test'
export type { Locator, Page } from '@playwright/test'
