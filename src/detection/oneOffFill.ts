/**
 * 「只是填了值」检测（docs/ui-ux-optimization.md §4）：
 * 编辑一条已保存的片段时，判断改动是不是只发生在原占位符的位置上。
 *
 * 做法：把已保存正文里的占位符换成通配（`[\s\S]*?`），拿当前正文去匹配。
 * 匹配上就说明占位符之外的文字一个字都没动——用户只是把模板填成了一次性可用的命令。
 *
 * 纯函数：只在内存里比较两段文本，不碰存储、不写日志。
 */
import type { SnippetKind } from '../storage/snippets'
import { findPlaceholders, findPromptPlaceholders, MAX_SCAN_LENGTH } from './placeholders'

/** 超过这个占位符数量就不再尝试对齐（回溯成本不可控时宁可不给结论） */
const MAX_WILDCARDS = 200

interface Span {
  start: number
  end: number
}

/** 按片段类型取占位符区间：命令与 Prompt 各用各的规则集 */
export function placeholderSpans(text: string, kind: SnippetKind): Span[] {
  if (!text || text.length > MAX_SCAN_LENGTH) return []
  return kind === 'prompt'
    ? findPromptPlaceholders(text).map(({ start, end }) => ({ start, end }))
    : findPlaceholders(text).map(({ start, end }) => ({ start, end }))
}

function escapeLiteral(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 由已保存正文构造匹配模式：占位符 → 通配（带捕获组），其余原样。
 * 没有占位符时返回 null（没有可比对的锚点，给不出「只是填了值」的结论）。
 */
function buildPattern(saved: string, kind: SnippetKind): RegExp | null {
  const spans = placeholderSpans(saved, kind)
  if (spans.length === 0 || spans.length > MAX_WILDCARDS) return null
  let source = '^'
  let cursor = 0
  for (const span of spans) {
    source += `${escapeLiteral(saved.slice(cursor, span.start))}([\\s\\S]*?)`
    cursor = span.end
  }
  source += `${escapeLiteral(saved.slice(cursor))}$`
  return new RegExp(source)
}

/**
 * 填进去的值不该带上「命令行结构」：换行、选项（` -p`）、管道与重定向都算结构。
 * 没有这道约束时，末尾追加的参数会被最后一个占位符的通配吞掉，
 * 「在命令后面加了个参数」也会被误判成「只是填了值」。
 */
const STRUCTURAL_RE = /[\n\r]|(?:^|\s)[-&|;<>]/

function looksLikeValue(filled: string): boolean {
  return !STRUCTURAL_RE.test(filled)
}

/** 拿当前正文去对齐已保存版本；能对齐且每个通配段都像「填进去的值」时返回匹配结果 */
function align(saved: string, current: string, kind: SnippetKind): RegExpExecArray | null {
  const pattern = buildPattern(saved, kind)
  if (pattern === null) return null
  const matched = pattern.exec(current)
  if (!matched) return null
  for (let i = 1; i < matched.length; i += 1) {
    if (!looksLikeValue(matched[i] ?? '')) return null
  }
  return matched
}

/**
 * 当前正文是否只是把已保存版本里的占位符换成了值。
 * 内容完全相同时不算（那是「没有修改」）。
 */
export function isOneOffFill(saved: string, current: string, kind: SnippetKind): boolean {
  if (saved === current) return false
  return align(saved, current, kind) !== null
}

/**
 * 把当前正文里填进去的值换回原来的占位符，得到一份可以安全入库的模板。
 * 能对齐时返回还原后的文本（占位符之外的文字一字不动），对不齐时返回 null。
 */
export function restorePlaceholders(
  saved: string,
  current: string,
  kind: SnippetKind,
): string | null {
  const matched = align(saved, current, kind)
  if (matched === null) return null
  const spans = placeholderSpans(saved, kind)
  let result = ''
  let prevEnd = 0
  for (const span of spans) {
    // 通配段之前的字面量：能对齐就说明它与当前正文逐字相同
    result += saved.slice(prevEnd, span.end)
    prevEnd = span.end
  }
  return result + saved.slice(prevEnd)
}

/** 统计某个占位符文本在正文里出现的次数 */
function countOf(text: string, needle: string): number {
  if (needle === '') return 0
  let count = 0
  let from = 0
  for (;;) {
    const index = text.indexOf(needle, from)
    if (index < 0) return count
    count += 1
    from = index + needle.length
  }
}

/**
 * 已保存版本里的占位符，是不是有哪一处已经被填成了值（哪怕别处也有改动）。
 * 「只是填了值」是它的特例；这里不要求改动只发生在占位符上。
 */
export function hasFilledPlaceholders(saved: string, current: string, kind: SnippetKind): boolean {
  if (saved === current) return false
  if (isOneOffFill(saved, current, kind)) return true
  const spans = placeholderSpans(saved, kind)
  if (spans.length === 0) return false
  return spans.some((span) => {
    const text = saved.slice(span.start, span.end)
    return countOf(current, text) < countOf(saved, text)
  })
}
