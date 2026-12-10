import { test as base, type Page } from '@playwright/test'
import type {
  ApiCollection,
  ApiSnippet,
  SnippetPatchPayload,
  SnippetWritePayload,
} from '../src/cloud/api'

export const E2E_USER = { id: 7, email: 'e2e@example.com', name: null }

export function e2eSnippet(overrides: Partial<ApiSnippet> = {}): ApiSnippet {
  const now = Date.now()
  return {
    id: crypto.randomUUID(),
    kind: 'command',
    title: 'echo test',
    titleAuto: false,
    content: 'echo test',
    note: null,
    langId: 'shell',
    pinned: false,
    usageCount: 0,
    lastUsedAt: null,
    collectionId: null,
    tags: [],
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  }
}

function writeRow(payload: SnippetWritePayload, preserveCreatedAt = false): ApiSnippet {
  const now = Date.now()
  return e2eSnippet({
    ...payload,
    usageCount: payload.usageCount ?? 0,
    lastUsedAt: payload.lastUsedAt ?? null,
    createdAt: preserveCreatedAt ? (payload.createdAt ?? now) : now,
    updatedAt: now,
    deletedAt: null,
  })
}

export class FakeCloudServer {
  rows: ApiSnippet[] = []
  collections: ApiCollection[] = []
  authenticated = true
  broken = false
  user = E2E_USER
  writes: { method: string; path: string; body?: unknown }[] = []

  setBroken(value: boolean): void {
    this.broken = value
  }

  seed(rows: Partial<ApiSnippet>[]): void {
    this.rows.push(...rows.map((row) => e2eSnippet(row)))
  }
}

async function routeApi(page: Page, server: FakeCloudServer): Promise<void> {
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const method = request.method()
    const body = (() => {
      try {
        return request.postDataJSON() as unknown
      } catch {
        return undefined
      }
    })()
    const json = (status: number, payload: unknown) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) })
    const ok = (data: unknown, meta?: Record<string, unknown>, status = 200) =>
      json(status, { ok: true, data, ...(meta ? { meta } : {}) })
    const fail = (status: number, code: string, message: string, data?: unknown) =>
      json(status, { ok: false, error: { code, message }, ...(data ? { data } : {}) })

    if (path === '/api/auth/me') {
      return server.authenticated ? ok({ user: server.user }) : fail(401, 'UNAUTHORIZED', '未登录')
    }
    if (path === '/api/auth/login' || path === '/api/auth/register') {
      server.authenticated = true
      return ok({ user: server.user })
    }
    if (path === '/api/auth/logout') {
      server.authenticated = false
      return ok({ loggedOut: true })
    }
    if (!server.authenticated) return fail(401, 'UNAUTHORIZED', '登录已过期')
    if (server.broken && method !== 'GET') return fail(500, 'INTERNAL', '服务器开小差')

    if (['POST', 'PATCH', 'DELETE'].includes(method)) {
      server.writes.push({ method, path, body })
    }

    if (path === '/api/snippets' && method === 'GET') {
      const url = new URL(request.url())
      const limit = Math.min(200, Number(url.searchParams.get('limit') ?? 100))
      const start = Number(url.searchParams.get('cursor') ?? 0)
      const active = server.rows
        .filter((row) => row.deletedAt == null)
        .sort((a, b) => b.updatedAt - a.updatedAt || b.id.localeCompare(a.id))
      const items = active.slice(start, start + limit)
      const next = start + limit < active.length ? String(start + limit) : undefined
      return ok(items, { total: active.length, ...(next ? { cursor: next } : {}) })
    }
    if (path === '/api/snippets' && method === 'POST') {
      const payload = body as SnippetWritePayload
      const existing = server.rows.find((row) => row.id === payload.id)
      if (existing) return ok(existing)
      const row = writeRow(payload)
      server.rows.push(row)
      return ok(row, undefined, 201)
    }
    if (path === '/api/snippets/batch' && method === 'POST') {
      const items = (body as { items: SnippetWritePayload[] }).items
      if (items.length > 500) return fail(400, 'VALIDATION_FAILED', '最多 500 条')
      const created: ApiSnippet[] = []
      const skipped: string[] = []
      for (const payload of items) {
        if (server.rows.some((row) => row.id === payload.id)) {
          skipped.push(payload.id)
          continue
        }
        const row = writeRow(payload, true)
        server.rows.push(row)
        created.push(row)
      }
      return ok({ created, skipped })
    }
    if (path === '/api/snippets/trash' && method === 'GET') {
      const items = server.rows.filter((row) => row.deletedAt != null)
      return ok(items, { total: items.length, retentionDays: 30 })
    }
    if (path === '/api/snippets/trash' && method === 'DELETE') {
      const count = server.rows.filter((row) => row.deletedAt != null).length
      server.rows = server.rows.filter((row) => row.deletedAt == null)
      return ok({ count })
    }

    const patchMatch = path.match(/^\/api\/snippets\/([^/]+)$/)
    if (patchMatch && method === 'PATCH') {
      const row = server.rows.find((item) => item.id === patchMatch[1] && item.deletedAt == null)
      if (!row) return fail(404, 'NOT_FOUND', '条目不存在')
      const patch = body as SnippetPatchPayload
      if (patch.baseUpdatedAt !== row.updatedAt) {
        return fail(409, 'UPDATE_CONFLICT', '条目已在其他设备上被更新', { server: row })
      }
      const { baseUpdatedAt: _baseUpdatedAt, ...fields } = patch
      Object.assign(row, fields, { updatedAt: Math.max(Date.now(), row.updatedAt + 1) })
      return ok(row)
    }
    if (patchMatch && method === 'DELETE') {
      const row = server.rows.find((item) => item.id === patchMatch[1])
      if (!row) return fail(404, 'NOT_FOUND', '条目不存在')
      const now = Date.now()
      row.deletedAt = now
      row.updatedAt = now
      return ok({ id: row.id, deleted: true })
    }

    const action = path.match(/^\/api\/snippets\/([^/]+)\/(restore|usage|purge)$/)
    if (action) {
      const row = server.rows.find((item) => item.id === action[1])
      if (!row) return fail(404, 'NOT_FOUND', '条目不存在')
      if (action[2] === 'restore' && method === 'POST') {
        row.deletedAt = null
        row.updatedAt = Date.now()
        return ok(row)
      }
      if (action[2] === 'usage' && method === 'POST') {
        row.usageCount += 1
        row.lastUsedAt = Date.now()
        return ok(row)
      }
      if (action[2] === 'purge' && method === 'DELETE') {
        server.rows = server.rows.filter((item) => item.id !== row.id)
        return ok({ id: row.id, purged: true })
      }
    }

    if (path === '/api/collections' && method === 'GET') return ok(server.collections)
    if (path === '/api/collections' && method === 'POST') {
      const payload = body as { name: string; color?: string }
      const row: ApiCollection = {
        id: Math.max(0, ...server.collections.map((item) => item.id)) + 1,
        name: payload.name,
        color: payload.color ?? '#c96442',
        order: server.collections.length,
      }
      server.collections.push(row)
      return ok(row, undefined, 201)
    }
    const collection = path.match(/^\/api\/collections\/(\d+)$/)
    if (collection) {
      const row = server.collections.find((item) => item.id === Number(collection[1]))
      if (!row) return fail(404, 'NOT_FOUND', '收藏夹不存在')
      if (method === 'PATCH') {
        Object.assign(row, body)
        return ok(row)
      }
      if (method === 'DELETE') {
        server.collections = server.collections.filter((item) => item.id !== row.id)
        for (const snippet of server.rows) {
          if (snippet.collectionId === row.id) snippet.collectionId = null
        }
        return ok({ deleted: true })
      }
    }
    if (path === '/api/tags' && method === 'GET') return ok([])
    return fail(404, 'NOT_FOUND', `mock: ${method} ${path}`)
  })
}

const pageServers = new WeakMap<Page, FakeCloudServer>()

export const test = base.extend<{ server: FakeCloudServer }>({
  // Playwright 要求参数为对象解构；server 不依赖其它 fixture。
  // eslint-disable-next-line no-empty-pattern
  server: async ({}, run) => {
    await run(new FakeCloudServer())
  },
  page: async ({ page, server }, run) => {
    pageServers.set(page, server)
    await routeApi(page, server)
    await run(page)
  },
})

export function serverFor(page: Page): FakeCloudServer {
  const server = pageServers.get(page)
  if (!server) throw new Error('当前 page 没有 FakeCloudServer')
  return server
}

export { expect } from '@playwright/test'
export type { Locator, Page } from '@playwright/test'
