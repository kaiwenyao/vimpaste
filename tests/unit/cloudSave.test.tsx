import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../src/App'
import { cloudApi, CloudApiError, type SnippetWritePayload } from '../../src/cloud/api'
import { createTestSession, makeApiSnippet, TEST_USER } from './cloudTestUtils'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function setDoc(text: string) {
  act(() => window.__vimpaste?.setDoc(text))
}

function renderWorkspace(
  seed = [makeApiSnippet({ id: 'entry', title: '原片段', content: 'echo old' })],
) {
  const context = createTestSession(seed)
  render(<App initialSession={context.session} initialCollections={[]} />)
  return context
}

async function saveNew(user: ReturnType<typeof userEvent.setup>) {
  const button = screen.getByRole('button', { name: '保存到片段库' })
  await waitFor(() => expect(button).toBeEnabled())
  await user.click(button)
  const popover = await screen.findByRole('group', { name: '给这条片段起个标题' })
  await user.keyboard('{Enter}')
  return popover
}

async function openEntry(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: /^片段库/ }))
  await user.click(await screen.findByRole('button', { name: /^原片段/ }))
  await user.click(screen.getByRole('button', { name: '在编辑器中打开' }))
}

beforeEach(() => {
  localStorage.clear()
  window.location.hash = ''
  vi.spyOn(cloudApi, 'collections').mockResolvedValue([])
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('云端保存状态与恢复', () => {
  it('服务端确认前一直保存中，返回后才显示已保存', async () => {
    const user = userEvent.setup()
    const { transport } = renderWorkspace([])
    const response = deferred<ReturnType<typeof makeApiSnippet>>()
    let payload!: SnippetWritePayload
    transport.createSnippet = vi.fn((body) => {
      payload = body
      return response.promise
    })
    setDoc('echo pending')
    await saveNew(user)
    expect(await screen.findByText('保存中…', { selector: '.ctx-state' })).toBeInTheDocument()
    expect(transport.rows).toHaveLength(0)
    response.resolve(makeApiSnippet({ ...payload, createdAt: Date.now(), updatedAt: Date.now() }))
    expect(await screen.findByRole('status')).toHaveTextContent('已保存')
    expect(screen.queryByText('保存中…', { selector: '.ctx-state' })).not.toBeInTheDocument()
  })

  it('离线禁用保存，online 后恢复', async () => {
    const user = userEvent.setup()
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false })
    renderWorkspace([])
    setDoc('echo offline')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '离线，无法保存' })).toBeDisabled(),
    )
    expect(document.querySelector('.context-bar')).toHaveTextContent('离线 · 无法保存')
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true })
    act(() => window.dispatchEvent(new Event('online')))
    await waitFor(() => expect(screen.getByRole('button', { name: '保存到片段库' })).toBeEnabled())
    await saveNew(user)
    expect(await screen.findByRole('status')).toHaveTextContent('已保存')
  })

  it('401 原地重新登录后，用同一个 id 自动重试一次', async () => {
    const user = userEvent.setup()
    const { transport } = renderWorkspace([])
    const create = vi.spyOn(transport, 'createSnippet')
    vi.spyOn(cloudApi, 'login').mockResolvedValue(TEST_USER)
    transport.failNext = { status: 401, code: 'UNAUTHORIZED' }
    setDoc('echo reauth')
    await saveNew(user)
    const dialog = await screen.findByRole('dialog', { name: '登录已过期' })
    expect(screen.getByRole('button', { name: '正在保存到服务器' })).toBeDisabled()
    expect(window.__vimpaste?.getDoc()).toBe('echo reauth')
    await user.type(screen.getByLabelText('密码'), 'password-123')
    await user.click(screen.getByRole('button', { name: '重新登录' }))
    expect(await screen.findByRole('status')).toHaveTextContent('已保存')
    expect(dialog).not.toBeInTheDocument()
    expect(create).toHaveBeenCalledTimes(2)
    expect(create.mock.calls[0][0].id).toBe(create.mock.calls[1][0].id)
  })

  it('超时后手动重试沿用同一 UUID，响应丢失也不会重复创建', async () => {
    const user = userEvent.setup()
    const { transport } = renderWorkspace([])
    const create = transport.createSnippet.bind(transport)
    let first = true
    const spy = vi.spyOn(transport, 'createSnippet').mockImplementation(async (payload) => {
      const row = await create(payload)
      if (first) {
        first = false
        throw new CloudApiError(0, 'TIMEOUT', '请求超时，请重试')
      }
      return row
    })
    setDoc('echo idempotent-retry')
    await saveNew(user)
    expect(await screen.findByRole('alert')).toHaveTextContent('请求超时')
    await user.click(screen.getByRole('button', { name: '重试保存' }))
    await user.keyboard('{Enter}')
    expect(await screen.findByRole('status')).toHaveTextContent('已保存')
    expect(transport.rows).toHaveLength(1)
    expect(spy.mock.calls[0][0].id).toBe(spy.mock.calls[1][0].id)
  })

  it('保存中继续编辑仍保持未保存，saving 也触发 beforeunload', async () => {
    const user = userEvent.setup()
    const original = makeApiSnippet({
      id: 'entry',
      title: '原片段',
      content: 'echo old',
      updatedAt: 100,
    })
    const { transport } = renderWorkspace([original])
    const response = deferred<ReturnType<typeof makeApiSnippet>>()
    transport.updateSnippet = vi.fn(() => response.promise)
    await openEntry(user)
    setDoc('echo version one')
    await user.click(screen.getByRole('button', { name: /保存修改到/ }))
    await screen.findByText('保存中…', { selector: '.ctx-state' })
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    setDoc('echo version two')
    response.resolve(makeApiSnippet({ ...original, content: 'echo version one', updatedAt: 200 }))
    expect(await screen.findByRole('status')).toHaveTextContent('当前修改仍未保存')
    expect(window.__vimpaste?.getDoc()).toBe('echo version two')
    expect(transport.rows[0].content).toBe('echo old')
    expect(screen.getByRole('button', { name: /保存修改到/ })).toBeEnabled()
  })
})

describe('409 冲突三个选项', () => {
  async function setupConflict(user: ReturnType<typeof userEvent.setup>) {
    const original = makeApiSnippet({
      id: 'entry',
      title: '原片段',
      content: 'echo old',
      updatedAt: 100,
    })
    const context = renderWorkspace([original])
    await openEntry(user)
    context.transport.rows[0] = makeApiSnippet({
      ...original,
      title: '服务端新版',
      content: 'echo server',
      updatedAt: 200,
    })
    setDoc('echo mine')
    await user.click(screen.getByRole('button', { name: /保存修改到/ }))
    const dialog = await screen.findByRole('dialog', { name: '这条片段已在别处更新' })
    expect(screen.getByRole('button', { name: '另存为新片段' })).toHaveFocus()
    return { ...context, dialog }
  }

  it('另存为新片段：原条目不动，本地版本使用新 id', async () => {
    const user = userEvent.setup()
    const { transport } = await setupConflict(user)
    await user.click(screen.getByRole('button', { name: '另存为新片段' }))
    await vi.waitFor(() => expect(transport.rows).toHaveLength(2))
    expect(transport.rows.find((row) => row.id === 'entry')?.content).toBe('echo server')
    expect(transport.rows.some((row) => row.id !== 'entry' && row.content === 'echo mine')).toBe(
      true,
    )
  })

  it('用我的版本覆盖：以服务端新版本号重试 PATCH', async () => {
    const user = userEvent.setup()
    const { transport } = await setupConflict(user)
    const update = vi.spyOn(transport, 'updateSnippet')
    await user.click(screen.getByRole('button', { name: '用我的版本覆盖' }))
    await vi.waitFor(() => expect(transport.rows[0].content).toBe('echo mine'))
    expect(update.mock.calls.at(-1)?.[1].baseUpdatedAt).toBe(200)
  })

  it('另存为新片段遇到 401 时重新登录并自动重试', async () => {
    const user = userEvent.setup()
    const { transport } = await setupConflict(user)
    vi.spyOn(cloudApi, 'login').mockResolvedValue(TEST_USER)
    const create = vi.spyOn(transport, 'createSnippet')
    transport.failNext = { status: 401, code: 'UNAUTHORIZED' }
    await user.click(screen.getByRole('button', { name: '另存为新片段' }))
    expect(await screen.findByRole('dialog', { name: '登录已过期' })).toBeInTheDocument()
    await user.type(screen.getByLabelText('密码'), 'password-123')
    await user.click(screen.getByRole('button', { name: '重新登录' }))
    await vi.waitFor(() => expect(transport.rows).toHaveLength(2))
    expect(transport.rows.some((row) => row.content === 'echo mine')).toBe(true)
    expect(create).toHaveBeenCalledTimes(2)
    expect(create.mock.calls[0][0].id).toBe(create.mock.calls[1][0].id)
  })

  it('覆盖冲突遇到 401 时重新登录并自动重试同一个 PATCH', async () => {
    const user = userEvent.setup()
    const { transport } = await setupConflict(user)
    vi.spyOn(cloudApi, 'login').mockResolvedValue(TEST_USER)
    transport.failNext = { status: 401, code: 'UNAUTHORIZED' }
    const update = vi.spyOn(transport, 'updateSnippet')
    await user.click(screen.getByRole('button', { name: '用我的版本覆盖' }))
    expect(await screen.findByRole('dialog', { name: '登录已过期' })).toBeInTheDocument()
    await user.type(screen.getByLabelText('密码'), 'password-123')
    await user.click(screen.getByRole('button', { name: '重新登录' }))
    await vi.waitFor(() => expect(transport.rows[0].content).toBe('echo mine'))
    expect(update).toHaveBeenCalledTimes(2)
    expect(update.mock.calls[0][1].baseUpdatedAt).toBe(200)
    expect(update.mock.calls[1][1].baseUpdatedAt).toBe(200)
  })

  it('放弃我的修改：载入服务端正文', async () => {
    const user = userEvent.setup()
    const { transport } = await setupConflict(user)
    await user.click(screen.getByRole('button', { name: '放弃我的修改' }))
    await waitFor(() => expect(window.__vimpaste?.getDoc()).toBe('echo server'))
    expect(transport.rows).toHaveLength(1)
    expect(screen.queryByRole('dialog', { name: '这条片段已在别处更新' })).not.toBeInTheDocument()
  })
})
