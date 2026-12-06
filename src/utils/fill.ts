/**
 * 「填充并复制」的片段库 / 快速取用入口：复用编辑器同一套字段识别与替换规则
 * （detection/variables），不维护第二套占位符解析。
 *
 * 只影响复制出去的内容；已保存的原文永远不变。
 */
import { collectFillFields, fillTemplate } from '../detection/variables'
import type { FillField, UnfilledStrategy } from '../detection/variables'
import type { SnippetKind } from '../storage/snippets'

export type { FillField }

/** 这条片段有哪些可填的字段（相同的占位文本已合并） */
export function fillFields(kind: SnippetKind, content: string): FillField[] {
  return collectFillFields(content, kind)
}

/** 有没有需要先填的占位符；没有就直接复制原文 */
export function hasFillFields(kind: SnippetKind, content: string): boolean {
  return fillFields(kind, content).length > 0
}

/** 用 values 替换占位符；未填字段按 strategy 保留原占位符或留空 */
export function fillContent(
  kind: SnippetKind,
  content: string,
  values: Record<string, string>,
  strategy: UnfilledStrategy = 'keep',
): string {
  return fillTemplate(content, fillFields(kind, content), values, strategy)
}
