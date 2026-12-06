/**
 * 「填充变量」字段模型（ui-ux-optimization.md 第 4、5 项）：
 * 命令与 Prompt 共用同一套「占位符 → 表单 → 填充并复制」。
 *
 * - 字段来自识别结果，**相同的占位文本合并成一个字段**：填一次，正文里所有出现位置一起替换。
 * - 替换只发生在复制出去的内容上，模板原文永远不动（`fillTemplate` 是纯函数）。
 * - 允许部分填写：未填的字段按策略处理——`keep` 保留原占位符，`blank` 留空。
 */
import { findPlaceholders, findPromptPlaceholders, promptFieldKey } from './placeholders'
import type { SnippetKind } from '../storage/snippets'

export interface FillOccurrence {
  /** 起始偏移（含），基于整段文本的 0-based 索引 */
  start: number
  /** 结束偏移（不含） */
  end: number
}

export interface FillField {
  /** 字段键：相同占位文本共用一个键，也是变量值表与本机记忆的键 */
  key: string
  /** 展示用标签：Prompt 的 {{变量}} 取变量名，其余（[请填写…] / 命令占位符）取占位文本 */
  label: string
  /** 正文里的全部出现位置（按位置升序） */
  occurrences: FillOccurrence[]
}

/** 未填字段的处理方式：保留原占位符（默认）或留空 */
export type UnfilledStrategy = 'keep' | 'blank'

export function isUnfilledStrategy(value: unknown): value is UnfilledStrategy {
  return value === 'keep' || value === 'blank'
}

/**
 * 从正文收集字段。命令走 findPlaceholders（YOUR_TOKEN / <IP> / ${X} / *_HERE / env 占位值），
 * Prompt 走 findPromptPlaceholders（{{变量}} / [请填写…] / 【主题】）。
 * 相同的占位文本合并成一个字段，按首次出现的顺序排列。
 */
export function collectFillFields(text: string, kind: SnippetKind): FillField[] {
  const byKey = new Map<string, FillField>()
  const push = (key: string, label: string, start: number, end: number) => {
    if (key === '') return
    const existing = byKey.get(key)
    if (existing) {
      existing.occurrences.push({ start, end })
      return
    }
    byKey.set(key, { key, label, occurrences: [{ start, end }] })
  }

  if (kind === 'prompt') {
    for (const m of findPromptPlaceholders(text)) {
      push(promptFieldKey(m), m.kind === 'variable' && m.name ? m.name : m.text, m.start, m.end)
    }
  } else {
    for (const m of findPlaceholders(text)) {
      push(m.text, m.text, m.start, m.end)
    }
  }
  return [...byKey.values()]
}

/** 某个字段是否算「已填」（只含空白视为未填） */
export function isFieldFilled(field: FillField, values: Record<string, string>): boolean {
  return (values[field.key] ?? '').trim() !== ''
}

/** 已填字段数 / 未填字段列表 */
export function fillProgress(
  fields: FillField[],
  values: Record<string, string>,
): { filled: number; unfilled: FillField[] } {
  const unfilled = fields.filter((f) => !isFieldFilled(f, values))
  return { filled: fields.length - unfilled.length, unfilled }
}

/**
 * 生成填充后的文本（原文不被修改）：
 * - 已填的字段：所有出现位置替换成填写的值；
 * - 未填的字段：`keep` 原样保留占位符，`blank` 替换为空串。
 * 按位置倒序替换，偏移量不受前一次替换影响。
 */
export function fillTemplate(
  text: string,
  fields: FillField[],
  values: Record<string, string>,
  strategy: UnfilledStrategy = 'keep',
): string {
  const edits: { start: number; end: number; insert: string }[] = []
  for (const field of fields) {
    const raw = values[field.key] ?? ''
    const filled = raw.trim() !== ''
    if (!filled && strategy === 'keep') continue
    const insert = filled ? raw : ''
    for (const o of field.occurrences) {
      if (o.start < 0 || o.end > text.length || o.start >= o.end) continue
      edits.push({ start: o.start, end: o.end, insert })
    }
  }
  if (edits.length === 0) return text
  edits.sort((a, b) => b.start - a.start)
  let out = text
  for (const e of edits) {
    out = out.slice(0, e.start) + e.insert + out.slice(e.end)
  }
  return out
}
