import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  restore: vi.fn(),
  start: vi.fn(),
  login: vi.fn(),
  register: vi.fn(),
  collections: vi.fn(),
}))

vi.mock('../../src/cloud/session', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return {
    ...actual,
    restoreSession: (...args: unknown[]) => mocks.restore(...args),
    startCloudSession: (...args: unknown[]) => mocks.start(...args),
  }
})

vi.mock('../../src/cloud/api', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown> & {
    cloudApi: Record<string, unknown>
  }
  return {
    ...actual,
    cloudApi: {
      ...actual.cloudApi,
      login: mocks.login,
      register: mocks.register,
      collections: mocks.collections,
      logout: vi.fn(async () => {}),
    },
  }
})

import { CloudGate } from '../../src/cloud/CloudGate'
import type { CloudSession } from '../../src/cloud/session'
import { createTestSession, TEST_USER } from './cloudTestUtils'

beforeEach(() => {
  localStorage.clear()
  window.location.hash = ''
  mocks.restore.mockResolvedValue(null)
  mocks.login.mockResolvedValue(TEST_USER)
  mocks.register.mockResolvedValue(TEST_USER)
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
  })

  it('恢复期间不挂载编辑器；恢复成功后进入该账号工作区', async () => {
    let settle: ((session: CloudSession | null) => void) | null = null
    mocks.restore.mockReturnValue(
      new Promise((resolve) => {
        settle = resolve
      }),
    )
    const { session } = createTestSession()
    render(<CloudGate />)
    expect(screen.getByRole('status')).toHaveTextContent('正在检查登录状态')
    expect(document.querySelector('.cm-content')).toBeNull()
    await act(async () => settle?.(session))
    expect(await screen.findByRole('navigation', { name: '全局导航' })).toBeInTheDocument()
  })

  it('恢复失败（5xx / 断网）显示无法连接服务器，可重试', async () => {
    const user = userEvent.setup()
    const { session } = createTestSession()
    mocks.restore.mockRejectedValueOnce(new Error('服务器暂时不可用'))

    render(<CloudGate />)
    expect(await screen.findByRole('heading', { name: '无法连接服务器' })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('服务器暂时不可用')
    // 不能把已登录用户当成未登录：不显示邮箱 / 密码表单
    expect(screen.queryByRole('textbox', { name: '邮箱' })).not.toBeInTheDocument()

    mocks.restore.mockResolvedValueOnce(session)
    await user.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByRole('navigation', { name: '全局导航' })).toBeInTheDocument()
  })

  it('登录成功后建立纯内存会话并进入工作区', async () => {
    const user = userEvent.setup()
    const { session } = createTestSession()
    mocks.start.mockResolvedValue(session)
    render(<CloudGate />)
    await user.type(await screen.findByRole('textbox', { name: '邮箱' }), TEST_USER.email)
    await user.type(screen.getByLabelText('密码'), 'password-123')
    await user.click(screen.getByRole('button', { name: /^登录$/ }))
    expect(await screen.findByRole('navigation', { name: '全局导航' })).toBeInTheDocument()
    expect(mocks.start).toHaveBeenCalledWith(TEST_USER)
  })

  it('退出登录后回到登录门，不保留工作区', async () => {
    const user = userEvent.setup()
    const { session } = createTestSession()
    mocks.restore.mockResolvedValue(session)
    render(<CloudGate />)
    await user.click(await screen.findByRole('button', { name: /^账号$/ }))
    await user.click(screen.getByRole('menuitem', { name: '账号设置' }))
    await user.click(screen.getByRole('button', { name: '退出登录' }))
    expect(await screen.findByRole('heading', { name: '登录 VimPaste' })).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: '全局导航' })).not.toBeInTheDocument()
  })
})
