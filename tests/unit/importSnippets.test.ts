/**
 * 「从 JSON 导入」的校验与去重（纯逻辑，不碰 DOM 与存储）。
 * 关注点：格式不对要说清原因；id 相同或正文相同都算重复；超出上限时先说明会怎么处理
 * （置顶不被清退、被清退的进回收站）。
 */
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
    localOnly: false,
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
    pinned: false,
    localOnly: false,
    collectionId: null,
    deletedAt: null,
    syncState: 'local',
    ...overrides,
  }
}

describe('parseImportJson（格式校验）', () => {
  it('读取「导出全部为 JSON」产生的格式：字段与时间都还原', () => {
    const result = parseImportJson(
      exportFile([exportItem({ note: '  备注  ', tags: ['a', 'a', ' b '] })]),
      NOW,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entries).toHaveLength(1)
    expect(result.invalid).toBe(0)
    expect(result.entries[0]).toMatchObject({
      id: 'e1',
      kind: 'command',
      title: 'curl 命令',
      content: 'curl example.com',
      note: '备注',
      langId: 'shell',
      pinned: false,
      localOnly: false,
      tags: ['a', 'b'],
      createdAt: NOW - 1000,
      updatedAt: NOW,
      // 收藏夹 id 只在服务端有意义：导入不猜它
      collectionId: null,
      syncState: 'local',
    })
  })

  it('不是 JSON、缺 snippets 数组、不是对象：各自给出可读的原因', () => {
    expect(parseImportJson('{not json')).toEqual({ ok: false, error: IMPORT_JSON_ERROR })
    expect(parseImportJson(JSON.stringify([exportItem()]))).toEqual({
      ok: false,
      error: IMPORT_FORMAT_ERROR,
    })
    expect(parseImportJson(JSON.stringify({ exportedAt: NOW }))).toEqual({
      ok: false,
      error: IMPORT_FORMAT_ERROR,
    })
  })

  it('空数组：说清「没有可导入的片段」', () => {
    expect(parseImportJson(exportFile([]))).toEqual({ ok: false, error: IMPORT_EMPTY_ERROR })
  })

  it('不合规的条目被跳过并计数，绝不半条入库', () => {
    const result = parseImportJson(
      exportFile([
        exportItem({ id: 'ok' }),
        exportItem({ id: '' }),
        exportItem({ id: 'no-content', content: undefined }),
        exportItem({ id: 'empty-content', content: '' }),
        exportItem({ id: 'too-long', content: 'x'.repeat(100_001) }),
        'junk',
        null,
      ]),
      NOW,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.entries.map((e) => e.id)).toEqual(['ok'])
    expect(result.invalid).toBe(6)
    expect(result.total).toBe(7)
  })

  it('全部条目都不合规：按格式错误处理，而不是说「没有可导入的片段」', () => {
    const result = parseImportJson(exportFile([{ id: '' }, 'junk']), NOW)
    expect(result).toEqual({ ok: false, error: IMPORT_FORMAT_ERROR })
  })

  it('缺标题取正文首行；未知字段一律不透传', () => {
    const entry = parseImportEntry(
      { id: 'x', content: 'first line\nsecond', evil: 'secret', langId: 'nope' },
      NOW,
    )
    expect(entry).toMatchObject({ title: 'first line', langId: 'plaintext' })
    expect(JSON.stringify(entry)).not.toContain('secret')
  })

  it('时间戳：ISO 串与数字都认，非法值回落当前时间', () => {
    const iso = parseImportEntry(
      { id: 'x', content: 'c', createdAt: '2026-01-02T03:04:05.000Z' },
      NOW,
    )
    expect(iso?.createdAt).toBe(NOW)
    const num = parseImportEntry({ id: 'x', content: 'c', createdAt: 12345, updatedAt: 999 }, NOW)
    expect(num).toMatchObject({ createdAt: 12345, updatedAt: 999 })
    const bad = parseImportEntry({ id: 'x', content: 'c', createdAt: 'not-a-date' }, NOW)
    expect(bad?.createdAt).toBe(NOW)
  })
})

describe('planImport（去重与容量预估）', () => {
  const existing = [
    snippet({ id: 'a', content: 'echo hi', updatedAt: NOW - 3000 }),
    snippet({ id: 'b', content: 'echo bye', updatedAt: NOW - 2000 }),
  ]

  it('按 id 去重：库里已有这个 id 就跳过', () => {
    const plan = planImport(existing, [snippet({ id: 'a', content: 'brand new' })], 30)
    expect(plan.added).toHaveLength(0)
    expect(plan.duplicates).toBe(1)
  })

  it('id 不同但正文相同也算重复', () => {
    const plan = planImport(existing, [snippet({ id: 'zzz', content: 'echo hi' })], 30)
    expect(plan.added).toHaveLength(0)
    expect(plan.duplicates).toBe(1)
  })

  it('回收站里的墓碑同样参与去重（不会把刚删掉的内容原样复活）', () => {
    const withTombstone = [
      ...existing,
      snippet({ id: 't', content: 'deleted', deletedAt: NOW - 10 }),
    ]
    const plan = planImport(withTombstone, [snippet({ id: 'new-id', content: 'deleted' })], 30)
    expect(plan.added).toHaveLength(0)
    expect(plan.duplicates).toBe(1)
  })

  it('文件内部的重复（id 或正文）也只算一条', () => {
    const plan = planImport(
      existing,
      [
        snippet({ id: 'n1', content: 'fresh' }),
        snippet({ id: 'n1', content: 'fresh again' }),
        snippet({ id: 'n2', content: 'fresh' }),
      ],
      30,
    )
    expect(plan.added.map((s) => s.id)).toEqual(['n1'])
    expect(plan.duplicates).toBe(2)
  })

  it('未超上限：只报告新增与重复', () => {
    const plan = planImport(existing, [snippet({ id: 'n1', content: 'fresh' })], 30)
    expect(plan.added).toHaveLength(1)
    expect(plan.duplicates).toBe(0)
    expect(plan.overflow).toBe(0)
    expect(plan.blocked).toBe(false)
  })

  it('超上限：报告会清退几条，且清退的是最久未更新的未置顶条目', () => {
    const plan = planImport(existing, [snippet({ id: 'n1', content: 'fresh', updatedAt: NOW })], 2)
    expect(plan.added).toHaveLength(1)
    expect(plan.overflow).toBe(1)
    expect(plan.evictedTitles).toEqual(['已有'])
    expect(plan.blocked).toBe(false)
  })

  it('置顶占满位置：导入的条目时间戳最旧，会直接进回收站（如实报告，不假装新增成功）', () => {
    const pinned = [
      snippet({ id: 'p1', content: 'a', pinned: true, updatedAt: NOW - 9000 }),
      snippet({ id: 'p2', content: 'b', pinned: true, updatedAt: NOW - 8000 }),
    ]
    const plan = planImport(
      pinned,
      [snippet({ id: 'n1', content: 'fresh', updatedAt: NOW - 7000 })],
      2,
    )
    expect(plan.blocked).toBe(false)
    expect(plan.pinnedCount).toBe(2)
    expect(plan.overflow).toBe(1)
    expect(plan.importedEvicted).toBe(1)
  })

  it('置顶条目本身超出上限：同样说明无法导入', () => {
    const pinned = [
      snippet({ id: 'p1', content: 'a', pinned: true, updatedAt: NOW - 9000 }),
      snippet({ id: 'p2', content: 'b', pinned: true, updatedAt: NOW - 8000 }),
      snippet({ id: 'p3', content: 'c', pinned: true, updatedAt: NOW - 7000 }),
    ]
    const plan = planImport(pinned, [snippet({ id: 'n1', content: 'fresh' })], 2)
    expect(plan.blocked).toBe(true)
    expect(plan.pinnedCount).toBe(3)
  })

  it('有置顶也有未置顶：清退的只会是未置顶里最旧的那条', () => {
    const mixed = [
      snippet({ id: 'p1', content: 'a', pinned: true, updatedAt: NOW - 9000 }),
      snippet({ id: 'u1', content: 'b', updatedAt: NOW - 5000 }),
    ]
    const plan = planImport(mixed, [snippet({ id: 'n1', content: 'fresh', updatedAt: NOW })], 2)
    expect(plan.blocked).toBe(false)
    expect(plan.overflow).toBe(1)
    expect(plan.evictedTitles).toEqual(['已有'])
    expect(plan.pinnedCount).toBe(1)
  })

  it('登录版缓存规则：按时间截断，置顶不例外，也不会因为置顶而拦下导入', () => {
    const pinned = [
      snippet({ id: 'p1', content: 'a', pinned: true, updatedAt: NOW - 9000 }),
      snippet({ id: 'p2', content: 'b', pinned: true, updatedAt: NOW - 8000 }),
      snippet({ id: 'p3', content: 'c', pinned: true, updatedAt: NOW - 7000 }),
    ]
    const plan = planImport(
      pinned,
      [snippet({ id: 'n1', content: 'fresh', updatedAt: NOW })],
      2,
      0,
      false,
    )
    expect(plan.blocked).toBe(false)
    expect(plan.overflow).toBe(2)
    expect(plan.importedEvicted).toBe(0)
  })
})
