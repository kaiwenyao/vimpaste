/** 唯一入口：会话恢复前/未登录只显示登录页，登录与旧数据合并完成后才挂载工作区。 */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  restore: vi.fn(),
  start: vi.fn(),
  login: vi.fn(),
  register: vi.fn(),
  collections: vi.fn(),
}))

vi.mock('../../src/cloud/session', () => ({
  restoreSession: (...args: unknown[]) => mocks.restore(...args),
  startCloudSession: (...args: unknown[]) => mocks.start(...args),
  localStoreAfterLogout: vi.fn(),
}))

vi.mock('../../src/cloud/api', () => ({
  cloudApi: {
    login: (...args: unknown[]) => mocks.login(...args),
    register: (...args: unknown[]) => mocks.register(...args),
    collections: (...args: unknown[]) => mocks.collections(...args),
  },
}))

import { CloudGate } from '../../src/cloud/CloudGate'
import type { CloudSession } from '../../src/cloud/session'
import { LocalSnippetStore } from '../../src/storage/SnippetStore'
import { LOCAL_SNIPPET_STORAGE, type Snippet } from '../../src/storage/snippets'

const USER = { id: 7, email: 'ops@example.com', name: null }

function fakeSession(localUnsynced: Snippet[] = []) {
  const store = new LocalSnippetStore(LOCAL_SNIPPET_STORAGE)
  return {
    user: USER,
    store,
    localUnsynced,
    mergeLocal: vi.fn(),
    keepLocal: vi.fn(),
    engine: {
      currentStatus: () => ({ state: 'idle' as const, lastSyncAt: null }),
      stop: vi.fn(),
      retryNow: vi.fn(),
    },
    destroy: vi.fn(async () => {}),
  }
}

function asSession(session: ReturnType<typeof fakeSession>): CloudSession {
  return session as unknown as CloudSession
}

beforeEach(() => {
  localStorage.clear()
  window.location.hash = ''
  mocks.restore.mockResolvedValue(null)
  mocks.login.mockResolvedValue(USER)
  mocks.register.mockResolvedValue(USER)
  mocks.collections.mockResolvedValue([])
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('CloudGate', () => {
  it('未登录只显示整页登录表单，没有工作区或关闭出口', async () => {
    render(<CloudGate />)
    expect(await screen.findByRole('heading', { name: '登录 VimPaste' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: '邮箱' })).toHaveAttribute(
      'autocomplete',
      'username',
    )
    expect(screen.getByLabelText('密码')).toHaveAttribute('autocomplete', 'current-password')
    expect(screen.queryByRole('navigation', { name: '全局导航' })).not.toBeInTheDocument()
    expect(document.querySelector('.cm-content')).toBeNull()
    expect(screen.queryByRole('button', { name: '关闭' })).not.toBeInTheDocument()
  })

  it('恢复期间不挂载编辑器；恢复成功后进入该账号的工作区', async () => {
    let settle: ((session: CloudSession | null) => void) | null = null
    mocks.restore.mockReturnValue(
      new Promise((resolve) => {
        settle = resolve
      }),
    )
    const session = fakeSession()
    render(<CloudGate />)
    expect(screen.getByRole('status')).toHaveTextContent('正在检查登录状态')
    expect(document.querySelector('.cm-content')).toBeNull()

    await act(async () => settle?.(asSession(session)))
    expect(await screen.findByRole('navigation', { name: '全局导航' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '登录 VimPaste' })).not.toBeInTheDocument()
  })

  it('登录成功后建立会话并进入工作区', async () => {
    const user = userEvent.setup()
    const session = fakeSession()
    mocks.start.mockResolvedValue(asSession(session))
    render(<CloudGate />)
    await user.type(await screen.findByRole('textbox', { name: '邮箱' }), USER.email)
    await user.type(screen.getByLabelText('密码'), 'password-123')
    await user.click(screen.getByRole('button', { name: /^登录$/ }))

    expect(await screen.findByRole('navigation', { name: '全局导航' })).toBeInTheDocument()
    expect(mocks.login).toHaveBeenCalledWith(USER.email, 'password-123')
    expect(mocks.start).toHaveBeenCalledOnce()
  })

  it('有匿名片段时先完成合并选择，不会提前显示工作区', async () => {
    const user = userEvent.setup()
    const now = Date.now()
    const local: Snippet = {
      id: 'local-only-id',
      title: '匿名片段',
      content: 'echo local',
      langId: 'plaintext',
      createdAt: now,
      updatedAt: now,
    }
    const session = fakeSession([local])
    mocks.start.mockResolvedValue(asSession(session))
    render(<CloudGate />)
    await user.type(await screen.findByRole('textbox', { name: '邮箱' }), USER.email)
    await user.type(screen.getByLabelText('密码'), 'password-123')
    await user.click(screen.getByRole('button', { name: /^登录$/ }))

    expect(await screen.findByRole('heading', { name: '本机片段尚未合并' })).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: '全局导航' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '暂不合并' }))
    await waitFor(() =>
      expect(screen.getByRole('navigation', { name: '全局导航' })).toBeInTheDocument(),
    )
    expect(session.keepLocal).toHaveBeenCalledOnce()
    expect(session.mergeLocal).not.toHaveBeenCalled()
  })
})
