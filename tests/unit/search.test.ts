import { describe, expect, it } from 'vitest'
import { excerptAroundMatch, matchesSnippetQuery, splitMatches } from '../../src/utils/search'

describe('搜索命中分段与上下文', () => {
  it('splitMatches：大小写不敏感、多处命中、未命中返回原文', () => {
    expect(splitMatches('kubectl get pods', 'KUBECTL')).toEqual([
      { text: 'kubectl', hit: true },
      { text: ' get pods', hit: false },
    ])
    expect(splitMatches('a-a-a', 'a')).toEqual([
      { text: 'a', hit: true },
      { text: '-', hit: false },
      { text: 'a', hit: true },
      { text: '-', hit: false },
      { text: 'a', hit: true },
    ])
    expect(splitMatches('hello', 'world')).toEqual([{ text: 'hello', hit: false }])
    expect(splitMatches('hello', '  ')).toEqual([{ text: 'hello', hit: false }])
  })

  it('excerptAroundMatch：截取命中前后、压平换行、两端省略号', () => {
    const text = 'line one\nline two with needle inside\nline three'
    const excerpt = excerptAroundMatch(text, 'needle', 8)
    expect(excerpt).toBe('…wo with needle inside …')
    expect(excerptAroundMatch(text, 'missing')).toBeNull()
    expect(excerptAroundMatch(text, '')).toBeNull()
  })
})

describe('片段搜索：标签与多词', () => {
  const entry = {
    title: 'Deploy k3s',
    content: 'kubectl apply -f deploy.yaml',
    note: '生产环境',
    tags: ['k3s', '部署'],
  }

  it('标题 / 正文 / 备注 / 标签都参与匹配', () => {
    expect(matchesSnippetQuery(entry, 'deploy')).toBe(true)
    expect(matchesSnippetQuery(entry, 'KUBECTL')).toBe(true)
    expect(matchesSnippetQuery(entry, '生产')).toBe(true)
    expect(matchesSnippetQuery(entry, '部署')).toBe(true)
    expect(matchesSnippetQuery(entry, '')).toBe(true)
    expect(matchesSnippetQuery(entry, 'staging')).toBe(false)
  })

  it('#tag 只匹配标签，多个词用 AND 收窄', () => {
    expect(matchesSnippetQuery(entry, '#k3s')).toBe(true)
    expect(matchesSnippetQuery(entry, '#部署')).toBe(true)
    // 「kubectl」在正文里，但 #kubectl 要求是标签
    expect(matchesSnippetQuery(entry, '#kubectl')).toBe(false)
    expect(matchesSnippetQuery(entry, 'k3s apply')).toBe(true)
    expect(matchesSnippetQuery(entry, '#k3s staging')).toBe(false)
  })
})
