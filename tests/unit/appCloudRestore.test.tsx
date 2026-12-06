/**
 * 云端构建（VITE_CLOUD_ENABLED）启动时静默恢复会话，恢复是异步的。
 * 这期间用户点了保存：登录状态还没定，就不知道该不该问「仅本机 / 同步到我的服务器」。
 *
 * 这里锁定两件事：
 *   - 恢复期间的保存先挂起（不写匿名存储、不弹窗）；
 *   - 恢复完成后按真正的登录状态重新走一遍保存入口——
 *     登录 → 弹出去向选择，选了才落盘；未登录 / 恢复失败 → 直接存本机。
 */
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** 恢复会话的 deferred：测试里决定它什么时候、以什么结果结束 */
const restore = vi.hoisted(() => ({
  settle: null as ((value: unknown) => void) | null,
}))

vi.mock('../../src/cloud/session', () => ({
  restoreSession: vi.fn(
    () =>
      new Promise((resolve) => {
        restore.settle = resolve
      }),
  ),
}))

vi.mock('../../src/cloud/api', () => ({
  cloudApi: { collections: vi.fn(async () => []) },
}))

import App from '../../src/App'
import { LocalSnippetStore } from '../../src/storage/SnippetStore'
import { cloudCacheStorage } from '../../src/storage/snippets'
import type { Snippet } from '../../src/storage/snippets'

const ANONYMOUS_KEY = 'vimpaste.history.v1'
const USER = { id: 7, email: 'ops@example.com', name: null }

/** 一个已登录的会话：片段库落在该用户的云端缓存键上，同步引擎不打网络 */
function fakeSession() {
  const store = new LocalSnippetStore(cloudCacheStorage(USER.id), {})
  return {
    user: USER,
    store,
    engine: {
      currentStatus: () => ({ state: 'idle', lastSyncAt: null }),
      stop: vi.fn(),
      retryNow: vi.fn(),
      flush: vi.fn(async () => {}),
      enqueueDelete: vi.fn(),
    },
    localUnsynced: [],
    destroy: vi.fn(async () => {}),
  }
}

function stored(): Snippet[] {
  return JSON.parse(localStorage.getItem(ANONYMOUS_KEY) ?? '[]') as Snippet[]
}

const SAVE_BTN_NAME = /^保存(到片段库|修改)/

/** 首次保存的命名框（登录版的去向选择也并在这一个框里） */
async function namePopover() {
  return screen.findByRole('group', { name: '给这条片段起个标题' })
}

/** 输入一段正文并点保存（等按钮真的可点） */
async function typeAndSave(user: ReturnType<typeof userEvent.setup>) {
  await act(async () => {
    window.__vimpaste?.setDoc('echo race')
  })
  const button = screen.getByRole('button', { name: SAVE_BTN_NAME })
  await waitFor(() => expect(button).toBeEnabled())
  await user.click(button)
}

beforeEach(() => {
  localStorage.clear()
  window.location.hash = ''
  restore.settle = null
  vi.stubEnv('VITE_CLOUD_ENABLED', 'true')
})

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})

describe('云端构建：会话恢复期间的保存', () => {
  it('已登录：恢复期间的保存先挂起，恢复后才弹出去向选择，选了才落盘', async () => {
    const user = userEvent.setup()
    render(<App />)
    const nav = screen.getByRole('navigation', { name: '全局导航' })
    // 登录状态未定：账号入口先按「未登录」显示
    expect(within(nav).getByRole('button', { name: '账号' })).toHaveTextContent('登录')

    await typeAndSave(user)
    // 没有立刻存（这时还不知道该存到哪），也没有绕过询问
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(localStorage.getItem(ANONYMOUS_KEY)).toBeNull()

    const session = fakeSession()
    await act(async () => {
      restore.settle?.(session)
    })
    const popover = await namePopover()
    expect(session.store.current()).toHaveLength(0)
    // 默认去向是同步；确认按钮的文案跟着所选的去向走
    expect(within(popover).getByRole('button', { name: '保存并同步' })).toBeInTheDocument()

    await user.click(within(popover).getByRole('radio', { name: /^仅本机/ }))
    await user.click(within(popover).getByRole('button', { name: '仅保存在本机' }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('已保存到本机'))
    // 落在会话的片段库里（不是匿名存储），并且从第一条起就是「仅本机」
    expect(session.store.current()).toHaveLength(1)
    expect(session.store.current()[0]).toMatchObject({ content: 'echo race', localOnly: true })
    expect(localStorage.getItem(ANONYMOUS_KEY)).toBeNull()
  })

  it('未登录：恢复期间的保存先挂起，恢复后直接存本机，不弹去向选择', async () => {
    const user = userEvent.setup()
    render(<App />)

    await typeAndSave(user)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(localStorage.getItem(ANONYMOUS_KEY)).toBeNull()

    await act(async () => {
      restore.settle?.(null)
    })
    // 未登录：不问去向，但仍然弹命名框（回车即保存）
    const popover = await namePopover()
    expect(within(popover).queryByRole('radio')).not.toBeInTheDocument()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('已保存到本机'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(stored()).toHaveLength(1)
    expect(stored()[0]).toMatchObject({ content: 'echo race' })
  })

  it('恢复完成后保存照常：已登录时弹去向选择', async () => {
    const user = userEvent.setup()
    render(<App />)
    // 等恢复流程真正发出（restoreSession 被调用）再让它结束
    await waitFor(() => expect(restore.settle).not.toBeNull())
    await act(async () => {
      restore.settle?.(fakeSession())
    })
    const nav = screen.getByRole('navigation', { name: '全局导航' })
    await waitFor(() =>
      expect(within(nav).getByRole('button', { name: '账号' })).toHaveTextContent('账号'),
    )

    await typeAndSave(user)
    expect(await namePopover()).toBeInTheDocument()
  })

  it('恢复期间编辑匿名片段：即使新片段库有同一个 id，也先选择保存去向', async () => {
    const user = userEvent.setup()
    const source: Snippet = {
      id: 'migrated-id',
      title: '匿名片段',
      content: 'echo anonymous',
      langId: 'shell',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }
    localStorage.setItem(ANONYMOUS_KEY, JSON.stringify([source]))
    const session = fakeSession()
    const accountCopy = { ...source, content: 'echo account version', syncState: 'synced' } as const
    expect(session.store.upsert(accountCopy).ok).toBe(true)
    render(<App />)

    await user.click(screen.getByRole('button', { name: /^片段库/ }))
    await user.click(await screen.findByRole('button', { name: '在编辑器中打开' }))
    await typeAndSave(user)
    await waitFor(() => expect(restore.settle).not.toBeNull())
    await act(async () => restore.settle?.(session))

    const popover = await namePopover()
    expect(session.store.current()).toHaveLength(1)
    expect(session.store.current()[0]).toMatchObject(accountCopy)
    // 命名框预填的是这条草稿原来的标题：回车保存即可，再选去向
    expect(within(popover).getByRole('textbox', { name: '片段标题' })).toHaveValue(source.title)
    await user.click(within(popover).getByRole('radio', { name: /^仅本机/ }))
    await user.click(within(popover).getByRole('button', { name: '仅保存在本机' }))

    expect(stored()).toEqual([source])
    expect(session.store.current()).toHaveLength(2)
    expect(session.store.current().find((entry) => entry.id === source.id)).toMatchObject(
      accountCopy,
    )
    expect(session.store.current().find((entry) => entry.id !== source.id)).toMatchObject({
      title: source.title,
      content: 'echo race',
      localOnly: true,
    })
  })
})
