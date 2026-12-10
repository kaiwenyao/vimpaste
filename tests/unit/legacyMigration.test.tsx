import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LegacyMigrationDialog } from '../../src/cloud/ui/LegacyMigrationDialog'
import {
  legacyKeysFor,
  prepareLegacyUpload,
  readLegacySnippets,
} from '../../src/cloud/legacyMigration'
import { createTestSession, makeApiSnippet } from './cloudTestUtils'
import { apiToSnippet } from '../../src/cloud/library'

const USER_ID = 7
const KEYS = legacyKeysFor(USER_ID)
const NOW = Date.now()

function seedLegacy() {
  localStorage.setItem(
    KEYS.anonymous,
    JSON.stringify([
      {
        id: 'anonymous',
        title: '匿名片段',
        content: 'echo anonymous',
        langId: 'shell',
        createdAt: NOW - 3000,
        updatedAt: NOW - 3000,
      },
    ]),
  )
  localStorage.setItem(
    KEYS.cache,
    JSON.stringify([
      {
        id: 'pending',
        title: '待同步',
        content: 'echo pending',
        langId: 'shell',
        syncState: 'pending',
        createdAt: NOW - 2000,
        updatedAt: NOW - 2000,
      },
      {
        id: 'local',
        title: '仅本机',
        content: 'echo local',
        langId: 'shell',
        localOnly: true,
        syncState: 'local',
        createdAt: NOW - 1000,
        updatedAt: NOW - 1000,
      },
      {
        id: 'synced',
        title: '已同步',
        content: 'echo synced',
        langId: 'shell',
        syncState: 'synced',
        createdAt: NOW,
        updatedAt: NOW,
      },
    ]),
  )
  localStorage.setItem(KEYS.queue, JSON.stringify({ upserts: [], deletes: [] }))
  localStorage.setItem('vimpaste.varfill.v1', JSON.stringify({ secret: 'value' }))
  localStorage.setItem('vimpaste.mergeasked.v1.7', '1')
}

beforeEach(() => {
  localStorage.clear()
  seedLegacy()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const directReauth = <T,>(operation: () => Promise<T>): Promise<T> => operation()

describe('旧版本一次性迁移', () => {
  it('读出三组来源，排除已同步和墓碑，并清理无内容价值的状态', () => {
    const items = readLegacySnippets(USER_ID)
    expect(items.map((item) => [item.snippet.id, item.source]).sort()).toEqual([
      ['anonymous', 'anonymous'],
      ['local', 'localOnly'],
      ['pending', 'pending'],
    ])
    expect(localStorage.getItem('vimpaste.varfill.v1')).toBeNull()
    expect(localStorage.getItem('vimpaste.mergeasked.v1.7')).toBeNull()
    expect(localStorage.getItem(KEYS.cache)).not.toBeNull()
  })

  it('仅本机默认不勾选；直接关闭不删除任何旧正文键', async () => {
    const user = userEvent.setup()
    const items = readLegacySnippets(USER_ID)
    const { library } = createTestSession()
    const onClose = vi.fn()
    render(
      <LegacyMigrationDialog
        userId={USER_ID}
        items={items}
        library={library}
        runWithReauth={directReauth}
        onComplete={vi.fn()}
        onClose={onClose}
      />,
    )
    expect(screen.getByRole('checkbox', { name: /待同步/ })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: /匿名片段/ })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: /仅本机/ })).not.toBeChecked()
    await user.click(screen.getByRole('button', { name: /^关闭$/ }))
    expect(onClose).toHaveBeenCalledOnce()
    expect(localStorage.getItem(KEYS.anonymous)).not.toBeNull()
    expect(localStorage.getItem(KEYS.cache)).not.toBeNull()
    expect(localStorage.getItem(KEYS.queue)).not.toBeNull()
  })

  it('云端同 id 更新更晚时换新 id 并标注本机旧版，不覆盖云端', () => {
    const [item] = readLegacySnippets(USER_ID).filter((entry) => entry.snippet.id === 'pending')
    const remote = makeApiSnippet({ id: 'pending', title: '云端新版', updatedAt: NOW })
    const [draft] = prepareLegacyUpload([item], [apiToSnippet(remote)])
    expect(draft.id).not.toBe('pending')
    expect(draft.title).toBe('待同步（本机旧版）')
    expect(draft.titleAuto).toBe(false)
  })

  it('部分上传只清掉已上传条目，未勾选的仅本机内容保留且不会重复迁移', async () => {
    const user = userEvent.setup()
    const items = readLegacySnippets(USER_ID)
    const { library } = createTestSession()
    render(
      <LegacyMigrationDialog
        userId={USER_ID}
        items={items}
        library={library}
        runWithReauth={directReauth}
        onComplete={vi.fn()}
        onClose={vi.fn()}
      />,
    )
    await user.click(screen.getByRole('button', { name: '上传勾选的 2 条' }))
    expect(await screen.findByRole('status')).toHaveTextContent('未勾选或未上传的片段不会被删除')
    expect(localStorage.getItem(KEYS.anonymous)).toBeNull()
    const remaining = readLegacySnippets(USER_ID)
    expect(remaining.map((item) => item.snippet.id)).toEqual(['local'])
    expect(JSON.parse(localStorage.getItem(KEYS.cache) ?? '[]')).toHaveLength(1)
  })

  it('迁移上传遇到 401 时通过统一重试器重试同一批数据', async () => {
    const user = userEvent.setup()
    const items = readLegacySnippets(USER_ID)
    const { library, transport } = createTestSession()
    transport.failNext = { status: 401, code: 'UNAUTHORIZED' }
    const reauth = vi.fn()
    const runWithReauth = async <T,>(operation: () => Promise<T>): Promise<T> => {
      reauth()
      try {
        return await operation()
      } catch (error) {
        if ((error as { status?: number }).status === 401) return operation()
        throw error
      }
    }
    render(
      <LegacyMigrationDialog
        userId={USER_ID}
        items={items}
        library={library}
        runWithReauth={runWithReauth}
        onComplete={vi.fn()}
        onClose={vi.fn()}
      />,
    )
    await user.click(screen.getByRole('button', { name: '上传勾选的 2 条' }))
    expect(await screen.findByRole('status')).toHaveTextContent('已上传 2 条')
    expect(reauth).toHaveBeenCalledOnce()
    expect(transport.rows).toHaveLength(2)
  })

  it('batch skipped 表示未上传：即使全选也保留该旧条目，绝不静默丢弃较新的本机修改', async () => {
    const user = userEvent.setup()
    const items = readLegacySnippets(USER_ID)
    const remote = makeApiSnippet({
      id: 'pending',
      title: '云端旧版',
      content: 'echo cloud older',
      updatedAt: NOW - 5000,
    })
    const { library, transport } = createTestSession([remote])
    const onComplete = vi.fn()
    render(
      <LegacyMigrationDialog
        userId={USER_ID}
        items={items}
        library={library}
        runWithReauth={directReauth}
        onComplete={onComplete}
        onClose={vi.fn()}
      />,
    )
    await user.click(screen.getByRole('checkbox', { name: /仅本机/ }))
    await user.click(screen.getByRole('button', { name: '上传勾选的 3 条' }))
    expect(await screen.findByRole('status')).toHaveTextContent('1 条因服务端已有同 id 而未上传')
    expect(onComplete).not.toHaveBeenCalled()
    const remaining = readLegacySnippets(USER_ID)
    expect(remaining.map((item) => item.snippet.id)).toEqual(['pending'])
    expect(remaining[0].snippet.content).toBe('echo pending')
    expect(transport.rows.find((row) => row.id === 'pending')?.content).toBe('echo cloud older')
    expect(localStorage.getItem(KEYS.anonymous)).toBeNull()
  })

  it('全部上传成功后删旧键；服务端失败时保留', async () => {
    const user = userEvent.setup()
    const items = readLegacySnippets(USER_ID)
    const { library, transport } = createTestSession()
    const onComplete = vi.fn()
    render(
      <LegacyMigrationDialog
        userId={USER_ID}
        items={items}
        library={library}
        runWithReauth={directReauth}
        onComplete={onComplete}
        onClose={vi.fn()}
      />,
    )
    await user.click(screen.getByRole('checkbox', { name: /仅本机/ }))
    transport.failNext = { status: 500, message: 'batch 失败' }
    await user.click(screen.getByRole('button', { name: '上传勾选的 3 条' }))
    expect(await screen.findByRole('status')).toHaveTextContent('旧片段仍保留')
    expect(localStorage.getItem(KEYS.cache)).not.toBeNull()

    await user.click(screen.getByRole('button', { name: '上传勾选的 3 条' }))
    await vi.waitFor(() => expect(onComplete).toHaveBeenCalledOnce())
    expect(transport.rows).toHaveLength(3)
    expect(localStorage.getItem(KEYS.anonymous)).toBeNull()
    expect(localStorage.getItem(KEYS.cache)).toBeNull()
    expect(localStorage.getItem(KEYS.queue)).toBeNull()
  })

  it('丢弃必须二次确认，确认后才删除', async () => {
    const user = userEvent.setup()
    const items = readLegacySnippets(USER_ID)
    const { library } = createTestSession()
    const onComplete = vi.fn()
    render(
      <LegacyMigrationDialog
        userId={USER_ID}
        items={items}
        library={library}
        runWithReauth={directReauth}
        onComplete={onComplete}
        onClose={vi.fn()}
      />,
    )
    await user.click(screen.getByRole('button', { name: /^丢弃$/ }))
    expect(localStorage.getItem(KEYS.cache)).not.toBeNull()
    await user.click(screen.getByRole('button', { name: '确认丢弃，无法恢复' }))
    expect(onComplete).toHaveBeenCalledOnce()
    expect(localStorage.getItem(KEYS.cache)).toBeNull()
  })
})
