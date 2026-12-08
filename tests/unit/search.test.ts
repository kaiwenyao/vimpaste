import { describe, expect, it } from 'vitest'
import { excerptAroundMatch, splitMatches } from '../../src/utils/search'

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
