import { describe, expect, it } from 'vitest'
import { isAutoTitle, sanitizeSnippet, trashDaysLeft } from '../../src/storage/snippets'

describe('Snippet 纯数据模型', () => {
  it('白名单清洗旧数据，不保留 localOnly / syncState 等旧存储字段', () => {
    const snippet = sanitizeSnippet({
      id: 'old',
      title: '旧片段',
      content: 'echo old',
      langId: 'shell',
      createdAt: 100,
      updatedAt: 200,
      localOnly: true,
      syncState: 'pending',
      unknown: 'drop',
    })
    expect(snippet).toMatchObject({ id: 'old', title: '旧片段', content: 'echo old' })
    expect(snippet).not.toHaveProperty('localOnly')
    expect(snippet).not.toHaveProperty('syncState')
    expect(snippet).not.toHaveProperty('unknown')
  })

  it('titleAuto 优先，旧数据缺省时按首行标题推断', () => {
    expect(isAutoTitle({ title: 'echo hi', content: 'echo hi' })).toBe(true)
    expect(isAutoTitle({ title: '自定义', content: 'echo hi' })).toBe(false)
    expect(isAutoTitle({ title: '自定义', content: 'echo hi', titleAuto: true })).toBe(true)
  })

  it('回收站剩余天数只按服务端墓碑计算', () => {
    const day = 24 * 60 * 60 * 1000
    expect(trashDaysLeft(10 * day, 10 * day, 30)).toBe(30)
    expect(trashDaysLeft(10 * day, 11 * day, 30)).toBe(29)
    expect(trashDaysLeft(0, 100 * day, 30)).toBe(0)
  })
})
