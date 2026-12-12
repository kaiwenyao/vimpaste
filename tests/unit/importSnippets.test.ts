import { describe, expect, it } from 'vitest'
import {
  IMPORT_EMPTY_ERROR,
  IMPORT_FORMAT_ERROR,
  IMPORT_JSON_ERROR,
  parseImportEntry,
  parseImportJson,
  planImport,
} from '../../src/utils/importSnippets'
import type { Snippet } from '../../src/storage/snippets'

const NOW = Date.UTC(2026, 0, 2, 3, 4, 5)

function exportItem(overrides: Record<string, unknown> = {}) {
  return {
    id: 'e1',
    kind: 'command',
    title: 'curl 命令',
    content: 'curl example.com',
    langId: 'shell',
    pinned: false,
    tags: [],
    createdAt: new Date(NOW - 1000).toISOString(),
    updatedAt: new Date(NOW).toISOString(),
    ...overrides,
  }
}

function exportFile(items: unknown[]) {
  return JSON.stringify({ exportedAt: new Date(NOW).toISOString(), snippets: items })
}

function snippet(overrides: Partial<Snippet> = {}): Snippet {
  return {
    id: 'a',
    title: '已有',
    content: 'echo hi',
    langId: 'shell',
    createdAt: NOW - 5000,
    updatedAt: NOW - 5000,
    kind: 'command',
    ...overrides,
  }
}

describe('JSON 导入解析', () => {
  it('还原创建时间、正文、备注、标签与 titleAuto，不带旧同步字段', () => {
    const result = parseImportJson(
      exportFile([exportItem({ note: ' 备注 ', tags: ['a', 'a', ' b '], titleAuto: true })]),
      NOW,
    )
    expect(result).toMatchObject({ ok: true, invalid: 0 })
    if (!result.ok) return
    expect(result.entries[0]).toMatchObject({
      id: 'e1',
      titleAuto: true,
      note: '备注',
      tags: ['a', 'b'],
      createdAt: NOW - 1000,
      updatedAt: NOW,
      collectionId: null,
    })
    expect(result.entries[0]).not.toHaveProperty('localOnly')
    expect(result.entries[0]).not.toHaveProperty('syncState')
  })

  it('非法 JSON、错误结构、空文件分别给出原因', () => {
    expect(parseImportJson('{no')).toEqual({ ok: false, error: IMPORT_JSON_ERROR })
    expect(parseImportJson('{}')).toEqual({ ok: false, error: IMPORT_FORMAT_ERROR })
    expect(parseImportJson(exportFile([]))).toEqual({ ok: false, error: IMPORT_EMPTY_ERROR })
  })

  it('非法条目跳过并计数；缺标题取首行，未知字段不透传', () => {
    const result = parseImportJson(
      exportFile([exportItem({ id: 'ok' }), exportItem({ id: '', content: 'bad' }), null]),
      NOW,
    )
    expect(result).toMatchObject({ ok: true, invalid: 2, total: 3 })
    const entry = parseImportEntry(
      { id: 'x', content: 'first line\nsecond', evil: 'secret', langId: 'nope' },
      NOW,
    )
    expect(entry).toMatchObject({ title: 'first line', langId: 'plaintext' })
    expect(JSON.stringify(entry)).not.toContain('secret')
  })

  it('导入 Prompt 时语言只保留 Markdown / 纯文本；历史 shell 不猜成 Markdown', () => {
    const prompt = (langId: string | undefined) =>
      parseImportEntry({ id: 'p', content: '## 标题', kind: 'prompt', langId }, NOW)
    expect(prompt('shell')?.langId).toBe('plaintext')
    expect(prompt(undefined)?.langId).toBe('plaintext')
    expect(prompt('plaintext')?.langId).toBe('plaintext')
    expect(prompt('markdown')?.langId).toBe('markdown')
    // 命令的识别语言保持原值
    expect(
      parseImportEntry({ id: 'c', content: 'echo hi', kind: 'command', langId: 'shell' }, NOW)
        ?.langId,
    ).toBe('shell')
  })

  it('ISO 与数字时间可导入，非法创建时间回落到当前时间', () => {
    const iso = parseImportEntry(
      { id: 'x', content: 'c', createdAt: '2026-01-02T03:04:05.000Z' },
      NOW,
    )
    expect(iso?.createdAt).toBe(NOW)
    expect(parseImportEntry({ id: 'x', content: 'c', createdAt: 12345 }, NOW)?.createdAt).toBe(
      12345,
    )
  })
})

describe('planImport（只去重，不做本机容量清退）', () => {
  const existing = [snippet({ id: 'a', content: 'echo hi' })]

  it('id 或正文相同都跳过，文件内部也去重', () => {
    const plan = planImport(existing, [
      snippet({ id: 'a', content: 'new' }),
      snippet({ id: 'b', content: 'echo hi' }),
      snippet({ id: 'fresh', content: 'fresh' }),
      snippet({ id: 'fresh-2', content: 'fresh' }),
    ])
    expect(plan.added.map((item) => item.id)).toEqual(['fresh'])
    expect(plan.duplicates).toBe(3)
  })

  it('不做本机清退或置顶容量计算', () => {
    const plan = planImport(existing, [snippet({ id: 'new', content: 'new' })], 2)
    expect(plan).toEqual({
      added: [expect.objectContaining({ id: 'new' })],
      duplicates: 0,
      invalid: 2,
    })
    expect(plan).not.toHaveProperty('overflow')
    expect(plan).not.toHaveProperty('blocked')
  })
})
