/** 搜索结果的分段、命中判断与上下文摘要：不依赖正则，大小写不敏感。 */

/** 列表 / 快速取用需要匹配的最小字段集（标签也算搜索范围） */
export interface SearchableEntry {
  title: string
  content: string
  note?: string
  tags?: string[]
}

export interface TextPart {
  text: string
  hit: boolean
}

/**
 * 片段是否命中搜索词。
 *
 * - 整串匹配标题 / 正文 / 备注 / 标签（保持原有的子串语义）；
 * - 整串没命中时，再按空白拆词：每个词都要命中，`#tag` 只匹配标签。
 *   例：「k8s 部署」= 两词都要出现；「#k3s 安装」= 标签含 k3s 且正文含安装。
 */
export function matchesSnippetQuery(entry: SearchableEntry, rawQuery: string): boolean {
  const query = rawQuery.trim().toLowerCase()
  if (query === '') return true
  const title = entry.title.toLowerCase()
  const content = entry.content.toLowerCase()
  const note = (entry.note ?? '').toLowerCase()
  const tags = (entry.tags ?? []).map((tag) => tag.toLowerCase())
  const hitTag = (needle: string) => tags.some((tag) => tag.includes(needle))
  if (title.includes(query) || content.includes(query) || note.includes(query) || hitTag(query)) {
    return true
  }
  const tokens = query.split(/\s+/).filter((token) => token !== '')
  return tokens.every((token) => {
    if (token.startsWith('#')) {
      const needle = token.slice(1)
      return needle !== '' && hitTag(needle)
    }
    return title.includes(token) || content.includes(token) || note.includes(token) || hitTag(token)
  })
}

/**
 * 把文本按查询词切成「命中 / 未命中」片段，供 <mark> 渲染。
 * 空查询返回整段原文；最多切 50 段，避免极端输入生成大量节点。
 */
export function splitMatches(text: string, query: string): TextPart[] {
  const needle = query.trim().toLowerCase()
  if (needle === '') return [{ text, hit: false }]
  const haystack = text.toLowerCase()
  const parts: TextPart[] = []
  let from = 0
  let index = haystack.indexOf(needle)
  while (index !== -1 && parts.length < 50) {
    if (index > from) parts.push({ text: text.slice(from, index), hit: false })
    parts.push({ text: text.slice(index, index + needle.length), hit: true })
    from = index + needle.length
    index = haystack.indexOf(needle, from)
  }
  if (parts.length === 0) return [{ text, hit: false }]
  if (from < text.length) parts.push({ text: text.slice(from), hit: false })
  return parts
}

/**
 * 正文里第一处命中的上下文（前后各 radius 个字符），用于「标题/备注都没命中、
 * 但正文命中」时在列表行里给出可读的摘要。换行压成空格，避免行高跳动。
 */
export function excerptAroundMatch(text: string, query: string, radius = 24): string | null {
  const needle = query.trim().toLowerCase()
  if (needle === '') return null
  const index = text.toLowerCase().indexOf(needle)
  if (index === -1) return null
  const start = Math.max(0, index - radius)
  const end = Math.min(text.length, index + needle.length + radius)
  const before = start > 0 ? '…' : ''
  const after = end < text.length ? '…' : ''
  return `${before}${text.slice(start, end).replace(/\s+/g, ' ')}${after}`
}
