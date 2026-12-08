/** 搜索结果的分段与上下文摘要：不依赖正则，大小写不敏感，按 indexOf 循环。 */

export interface TextPart {
  text: string
  hit: boolean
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
