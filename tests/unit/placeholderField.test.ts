/**
 * 占位符装饰（editor/placeholderField）：
 *   - 「当前占位符」= 光标所在的那一个，或 ]v 会跳到的下一个；
 *   - 两档样式：当前项带 cm-vp-current（底色 + 实下划线），其余只有细下划线；
 *   - 装饰只做标记，绝不改文本。
 */
import { describe, expect, it } from 'vitest'
import { EditorState } from '@codemirror/state'
import type { EditorState as State } from '@codemirror/state'
import {
  currentPlaceholderField,
  currentPlaceholderIndex,
  editorKindFacet,
  placeholderDecorations,
  placeholderField,
  placeholderRanges,
} from '../../src/editor/placeholderField'

const K3S =
  "curl -sfL https://get.k3s.io | K3S_TOKEN='YOUR_TOKEN' sh -s - server \\\n  --server https://<HOST>:6443"

function stateFor(doc: string, pos: number, kind: 'command' | 'prompt' = 'command'): State {
  return EditorState.create({
    doc,
    selection: { anchor: pos },
    extensions: [editorKindFacet.of(kind), placeholderField, currentPlaceholderField],
  })
}

/** 文本里每个占位符的 [起始, 结束, class] */
function marks(state: State): [number, number, string][] {
  const out: [number, number, string][] = []
  placeholderDecorations(state).between(0, state.doc.length, (from, to, value) => {
    out.push([from, to, String(value.spec.class)])
  })
  return out
}

describe('currentPlaceholderIndex：当前占位符随光标位置确定', () => {
  it('没有占位符时为 -1，也没有任何装饰', () => {
    const state = stateFor('echo hello', 3)
    expect(currentPlaceholderIndex(state)).toBe(-1)
    expect(marks(state)).toEqual([])
  })

  it('光标在占位符里（含末尾）→ 就是它；光标在占位符之间 → 下一个；在最后一个之后 → 绕回第一个', () => {
    const [first, second] = placeholderRanges(stateFor(K3S, 0))
    expect(K3S.slice(first.start, first.end)).toBe('YOUR_TOKEN')
    expect(K3S.slice(second.start, second.end)).toBe('<HOST>')

    expect(currentPlaceholderIndex(stateFor(K3S, 0))).toBe(0) // 文档开头：下一个是第一个
    expect(currentPlaceholderIndex(stateFor(K3S, first.start))).toBe(0)
    expect(currentPlaceholderIndex(stateFor(K3S, first.end))).toBe(0) // 选中整个占位符后 head 落在末尾
    expect(currentPlaceholderIndex(stateFor(K3S, first.end + 1))).toBe(1) // 两个占位符之间：下一个
    expect(currentPlaceholderIndex(stateFor(K3S, second.start + 2))).toBe(1)
    expect(currentPlaceholderIndex(stateFor(K3S, K3S.length))).toBe(0) // 末尾：绕回
  })

  it('与 ]v 的落点一致：光标不在占位符里时，「当前」正是 jump 会选中的那一个', () => {
    // navigation.ts 的 jumpToPlaceholder(1) 选 start > pos 的第一个（否则第一个）
    const pos = 5
    const state = stateFor(K3S, pos)
    const ranges = placeholderRanges(state)
    const expected = (ranges.find((r) => r.start > pos) ?? ranges[0]).start
    expect(ranges[currentPlaceholderIndex(state)].start).toBe(expected)
  })

  it('选区移动时随事务更新；只改选区也会重算', () => {
    let state = stateFor(K3S, 0)
    expect(state.field(currentPlaceholderField)).toBe(0)
    const second = placeholderRanges(state)[1]
    state = state.update({ selection: { anchor: second.start + 1 } }).state
    expect(state.field(currentPlaceholderField)).toBe(1)
    // 文档不变、只是又移走光标：字段跟着变
    state = state.update({ selection: { anchor: K3S.length } }).state
    expect(state.field(currentPlaceholderField)).toBe(0)
  })
})

describe('占位符装饰：两档样式，不改文本', () => {
  it('只有当前占位符带 cm-vp-current，其余只有基础类', () => {
    const state = stateFor(K3S, 0)
    const [first, second] = placeholderRanges(state)
    expect(marks(state)).toEqual([
      [first.start, first.end, 'cm-vp-placeholder cm-vp-current'],
      [second.start, second.end, 'cm-vp-placeholder'],
    ])
  })

  it('光标移到第二个占位符之后，实下划线跟着换位', () => {
    const first = placeholderRanges(stateFor(K3S, 0))[0]
    const state = stateFor(K3S, first.end + 1)
    const [a, b] = placeholderRanges(state)
    expect(marks(state)).toEqual([
      [a.start, a.end, 'cm-vp-placeholder'],
      [b.start, b.end, 'cm-vp-placeholder cm-vp-current'],
    ])
  })

  it('装饰只标记位置：文本逐字不变', () => {
    const state = stateFor(K3S, 0)
    expect(state.doc.toString()).toBe(K3S)
    for (const [from, to] of marks(state)) {
      expect(K3S.slice(from, to)).toMatch(/YOUR_TOKEN|<HOST>/)
    }
  })

  it('Prompt 类型走 {{变量}} 规则：变量与 [待填写] 同样分两档', () => {
    const doc = '请审查 {{语言}} 代码\n背景：[请填写背景]'
    const state = stateFor(doc, 0, 'prompt')
    const [lang, prose] = placeholderRanges(state)
    expect(lang.text).toBe('{{语言}}')
    expect(prose.text).toBe('[请填写背景]')
    expect(marks(state)).toEqual([
      [lang.start, lang.end, 'cm-vp-placeholder cm-vp-current'],
      [prose.start, prose.end, 'cm-vp-placeholder'],
    ])
  })
})
