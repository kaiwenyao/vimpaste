import { StateField, Facet } from '@codemirror/state'
import type { EditorState } from '@codemirror/state'
import { Decoration, EditorView } from '@codemirror/view'
import type { DecorationSet } from '@codemirror/view'
import { findPlaceholders, findPromptPlaceholders } from '../detection/placeholders'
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
 */

export const editorKindFacet = Facet.define<SnippetKind, SnippetKind>({
  combine: (values) => values[values.length - 1] ?? 'command',
})

/** 导航与计数只需要位置与文本：两种识别规则（command/prompt）统一成最小结构 */
export interface AnyPlaceholderMatch {
  start: number
  end: number
  text: string
}

export interface PlaceholderState {
  ranges: AnyPlaceholderMatch[]
}

function computePlaceholders(state: EditorState): PlaceholderState {
  const text = state.doc.toString()
  const ranges =
    state.facet(editorKindFacet) === 'prompt'
      ? findPromptPlaceholders(text)
      : findPlaceholders(text)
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

/** 由占位符范围与「当前下标」生成装饰（纯函数，测试直接调用） */
export function placeholderDecorations(state: EditorState): DecorationSet {
  const ranges = placeholderRanges(state)
  if (ranges.length === 0) return Decoration.none
  const current = state.field(currentPlaceholderField, false) ?? -1
  return Decoration.set(
    ranges.map((r, i) =>
      Decoration.mark({
        class: i === current ? 'cm-vp-placeholder cm-vp-current' : 'cm-vp-placeholder',
      }).range(r.start, r.end),
    ),
    true,
  )
}

export const placeholderHighlight = EditorView.decorations.compute(
  [placeholderField, currentPlaceholderField],
  placeholderDecorations,
)
