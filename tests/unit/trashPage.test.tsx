import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TrashPage } from '../../src/pages/TrashPage'
import { formatDaysLeft, trashEntryFromServer } from '../../src/utils/trash'
import { makeApiSnippet } from './cloudTestUtils'

const NOW = Date.now()

afterEach(cleanup)
const row = makeApiSnippet({
  id: 'trashed',
  title: '服务端墓碑',
  content: 'echo gone',
  deletedAt: NOW - 1000,
  updatedAt: NOW - 1000,
})

function renderTrashPage(overrides: Record<string, unknown> = {}) {
  const props = {
    entries: [trashEntryFromServer(row)!],
    retentionDays: 30,
    onBack: vi.fn(),
    onRefresh: vi.fn(),
    onRestore: vi.fn(),
    onPurge: vi.fn(),
    onEmptyTrash: vi.fn(),
    ...overrides,
  }
  render(<TrashPage {...props} />)
  return props
}

describe('TrashPage（仅服务端回收站）', () => {
  it('展示服务端墓碑、删除时间与剩余天数，不显示未同步标签', () => {
    renderTrashPage()
    expect(screen.getAllByText('服务端墓碑').length).toBeGreaterThan(0)
    expect(screen.getAllByText(/删除于/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/剩余 30 天/).length).toBeGreaterThan(0)
    expect(screen.queryByText('未同步')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('尚未同步到服务器')).not.toBeInTheDocument()
  })

  it('刷新、恢复、彻底删除与清空都调用对应云端操作', async () => {
    const user = userEvent.setup()
    const props = renderTrashPage({ onRefresh: vi.fn() })
    await user.click(screen.getByRole('button', { name: '刷新回收站' }))
    expect(props.onRefresh).toHaveBeenCalledOnce()
    const list = screen.getByRole('region', { name: '回收站列表' })
    await user.click(within(list).getByRole('button', { name: /^恢复「服务端墓碑」/ }))
    expect(props.onRestore).toHaveBeenCalledWith('trashed')

    await user.click(within(list).getByRole('button', { name: /^彻底删除「服务端墓碑」/ }))
    const purge = screen.getByRole('dialog', { name: /彻底删除「服务端墓碑」/ })
    expect(purge).toHaveTextContent('从服务器永久删除')
    await user.click(within(purge).getByRole('button', { name: /^确认彻底删除/ }))
    expect(props.onPurge).toHaveBeenCalledWith('trashed')

    await user.click(screen.getByRole('button', { name: '清空回收站' }))
    const empty = screen.getByRole('dialog', { name: '清空回收站？' })
    await user.click(within(empty).getByRole('button', { name: /^确认清空回收站/ }))
    expect(props.onEmptyTrash).toHaveBeenCalledOnce()
  })

  it('加载失败不能把空列表当作成功空态', () => {
    renderTrashPage({ entries: [], loadError: '回收站加载失败，请检查网络后重试' })
    expect(screen.getByRole('alert')).toHaveTextContent('回收站加载失败')
  })
})

describe('trashEntryFromServer / formatDaysLeft', () => {
  it('非墓碑不展示，墓碑映射不携带 pending/localOnly', () => {
    expect(trashEntryFromServer(makeApiSnippet({ deletedAt: null }))).toBeNull()
    const entry = trashEntryFromServer(row)!
    expect(entry).toMatchObject({ id: 'trashed', deletedAt: row.deletedAt })
    expect(entry).not.toHaveProperty('pending')
    expect(entry).not.toHaveProperty('localOnly')
  })

  it('按保留期格式化剩余天数', () => {
    expect(formatDaysLeft(NOW, 30, NOW)).toBe('剩余 30 天')
    expect(formatDaysLeft(NOW - 31 * 24 * 60 * 60 * 1000, 30, NOW)).toBe('今天到期')
  })
})
