import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  me: vi.fn(),
  list: vi.fn(),
  logout: vi.fn(),
}))

vi.mock('../../src/cloud/api', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown> & {
    cloudApi: Record<string, unknown>
  }
  return {
    ...actual,
    cloudApi: {
      ...actual.cloudApi,
      me: mocks.me,
      listSnippets: mocks.list,
      logout: mocks.logout,
    },
  }
})

import { CloudApiError } from '../../src/cloud/api'
import { restoreSession, startCloudSession } from '../../src/cloud/session'
import { makeApiSnippet, TEST_USER } from './cloudTestUtils'

beforeEach(() => {
  localStorage.clear()
  mocks.me.mockReset()
  mocks.list.mockReset()
  mocks.logout.mockReset()
  mocks.list.mockResolvedValue({ items: [makeApiSnippet({ id: 'remote' })] })
})

describe('CloudSession（纯内存）', () => {
  it('登录后从 REST 加载片段，不写任何浏览器片段存储', async () => {
    const session = await startCloudSession(TEST_USER)
    expect(session.user).toBe(TEST_USER)
    expect(session.library.current().map((item) => item.id)).toEqual(['remote'])
    expect(localStorage.length).toBe(0)
    expect(session).not.toHaveProperty('store')
    expect(session).not.toHaveProperty('engine')
  })

  it('401 恢复返回 null，有效会话恢复账号和库', async () => {
    mocks.me.mockRejectedValueOnce(new CloudApiError(401, 'UNAUTHORIZED', '未登录'))
    await expect(restoreSession()).resolves.toBeNull()
    mocks.me.mockResolvedValueOnce(TEST_USER)
    const restored = await restoreSession()
    expect(restored?.user).toBe(TEST_USER)
    expect(restored?.library.current()).toHaveLength(1)
  })

  it('登出即使服务端吊销失败也正常清理调用方', async () => {
    mocks.logout.mockRejectedValue(new Error('网络失败'))
    const session = await startCloudSession(TEST_USER)
    await expect(session.destroy()).resolves.toBeUndefined()
  })
})
