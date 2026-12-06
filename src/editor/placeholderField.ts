import { StateEffect, StateField, Facet } from '@codemirror/state'
import type { EditorState } from '@codemirror/state'
import { Decoration, EditorView } from '@codemirror/view'
import type { DecorationSet } from '@codemirror/view'
import {
  findPlaceholders,
  findPromptPlaceholders,
  promptFieldKey,
} from '../detection/placeholders'
import type { SnippetKind } from '../storage/snippets'

/**
 * 占位符装饰：识别结果只做视觉标记与导航，不修改文本。
 * 放在 StateField 中，导航（]v / [v / 按钮）与计数都从这里读取。
 *
 * 编辑器「类型」（command / prompt）通过 editorKindFacet 切换：
 * command 走现有识别规则（YOUR_TOKEN / ${VAR} / <IP> / 环境变量赋值），
 * prompt 走 {{变量}} / [待填写] / 【主题】规则（plan-v2-accounts.md §8）。
 *
 * 视觉分两档：「当前占位符」用底色 + 实下划线，其余只有一道细下划线。
 * 两种样式都不改变字符宽度与行高（不加 padding、不改字重）。
 *
 * 「填充变量」面板聚焦某个字段时，再叠一档 cm-vp-focused：
 * 这个字段在正文里的所有出现位置一起高亮（复用同一套装饰，不改文本）。
 */

export const editorKindFacet = Facet.define<SnippetKind, SnippetKind>({
  combine: (values) => values[values.length - 1] ?? 'command',
})

/** 导航与计数只需要位置与文本：两种识别规则（command/prompt）统一成最小结构 */
export interface AnyPlaceholderMatch {
  start: number
  end: number
  text: string
  /** 「填充变量」的字段键：相同占位文本共用一个键（见 detection/variables.ts） */
  key: string
}

export interface PlaceholderState {
  ranges: AnyPlaceholderMatch[]
}

function computePlaceholders(state: EditorState): PlaceholderState {
  const text = state.doc.toString()
  const kind = state.facet(editorKindFacet)
  const ranges: AnyPlaceholderMatch[] =
    kind === 'prompt'
      ? findPromptPlaceholders(text).map((m) => ({
          start: m.start,
          end: m.end,
          text: m.text,
          key: promptFieldKey(m),
        }))
      : findPlaceholders(text).map((m) => ({
          start: m.start,
          end: m.end,
          text: m.text,
          key: m.text,
        }))
  return { ranges }
}

export const placeholderField = StateField.define<PlaceholderState>({
  create: computePlaceholders,
  update(value, tr) {
    const kindChanged = tr.state.facet(editorKindFacet) !== tr.startState.facet(editorKindFacet)
    if (!tr.docChanged && !kindChanged) return value
    return computePlaceholders(tr.state)
  },
})

export function placeholderRanges(state: EditorState): AnyPlaceholderMatch[] {
  return state.field(placeholderField, false)?.ranges ?? []
}

/**
 * 「当前占位符」的下标：光标所在的那一个；光标不在任何占位符里时，
 * 是 `]v` 会跳到的下一个（与导航按钮、快捷键的落点一致）。
 */
export function currentPlaceholderIndex(state: EditorState): number {
  const ranges = placeholderRanges(state)
  if (ranges.length === 0) return -1
  const pos = state.selection.main.head
  const inside = ranges.findIndex((r) => pos >= r.start && pos <= r.end)
  if (inside !== -1) return inside
  const next = ranges.findIndex((r) => r.start > pos)
  return next === -1 ? 0 : next
}

/** 随选区移动更新「当前占位符」：装饰据此重新生成，文本本身不动 */
export const currentPlaceholderField = StateField.define<number>({
  create: currentPlaceholderIndex,
  update(value, tr) {
    if (!tr.docChanged && !tr.selection) return value
    return currentPlaceholderIndex(tr.state)
  },
})

/** 面板里聚焦的字段键；null = 没有字段被聚焦 */
export const setFocusedField = StateEffect.define<string | null>()

export const focusedFieldState = StateField.define<string | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setFocusedField)) value = effect.value
    }
    // 正文改了之后字段键可能已经不存在：交给装饰按当前范围重新匹配
    return value
  },
})

/** 由占位符范围、「当前下标」与聚焦字段生成装饰（纯函数，测试直接调用） */
export function placeholderDecorations(state: EditorState): DecorationSet {
  const ranges = placeholderRanges(state)
  if (ranges.length === 0) return Decoration.none
  const current = state.field(currentPlaceholderField, false) ?? -1
  const focused = state.field(focusedFieldState, false) ?? null
  return Decoration.set(
    ranges.map((r, i) => {
      const classes = ['cm-vp-placeholder']
      if (i === current) classes.push('cm-vp-current')
      if (focused !== null && r.key === focused) classes.push('cm-vp-focused')
      return Decoration.mark({ class: classes.join(' ') }).range(r.start, r.end)
    }),
    true,
  )
}

export const placeholderHighlight = EditorView.decorations.compute(
  [placeholderField, currentPlaceholderField, focusedFieldState],
  placeholderDecorations,
)
