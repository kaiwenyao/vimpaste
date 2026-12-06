import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'

/**
 * 编辑器主题：所有颜色都通过 CSS 变量引用，由 tokens.css 的主题块提供，切换主题无需重建编辑器。
 * 字号与行高同样走变量（--ed-font / --ed-line-height，由 .editor-host 按类型给出）：
 * 命令 14/22、Prompt 16/26，随用户的字号偏好等比缩放。
 */
export const vimpasteTheme = EditorView.theme({
  '&': {
    height: '100%',
    fontSize: 'var(--ed-font, 14px)',
    backgroundColor: 'var(--bg-surface)',
    color: 'var(--text)',
  },
  '.cm-scroller': {
    overflow: 'auto',
    lineHeight: 'var(--ed-line-height, 22px)',
    fontFamily: 'inherit',
  },
  '.cm-content': {
    caretColor: 'var(--accent)',
    paddingBottom: '40vh',
  },
  '.cm-line': { padding: '0 var(--space-4)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-gutters': {
    backgroundColor: 'var(--bg-surface)',
    color: 'var(--text-3)',
    border: 'none',
    borderRight: '1px solid var(--border)',
    paddingRight: 'var(--space-2)',
    fontSize: 'var(--fs-meta)',
    lineHeight: 'var(--ed-line-height, 22px)',
    fontWeight: '400',
  },
  '.cm-lineNumbers .cm-gutterElement': { padding: `0 8px 0 12px`, minWidth: 28 },
  '.cm-activeLine': { backgroundColor: 'var(--active-line)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--active-line-gutter)', color: 'var(--text-2)' },
  '.cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'var(--sel) !important',
  },
  '.cm-cursor, .cm-dropCursor': { borderLeft: '2px solid var(--accent)' },
  /*
   * 占位符分两档，是整个界面唯一的高亮记号：
   *   当前占位符 = 底色 + 实下划线；其余 = 一道细下划线。
   * 两种样式都不加 padding、不改字重——字符宽度与行高保持稳定，跳转替换时光标不会跳。
   */
  '.cm-vp-placeholder': {
    color: 'var(--pending)',
    backgroundColor: 'transparent',
    textDecorationLine: 'underline',
    textDecorationColor: 'var(--pending-line)',
    textDecorationThickness: '1px',
    textUnderlineOffset: '3px',
    padding: '0',
    borderRadius: '0',
    fontWeight: 'inherit',
  },
  '.cm-vp-placeholder.cm-vp-current': {
    backgroundColor: 'var(--pending-bg)',
    textDecorationColor: 'var(--pending-line-strong)',
    textDecorationThickness: '2px',
  },
  /*
   * 「填充变量」面板聚焦的字段：这个字段在正文里的所有出现位置一起高亮。
   * 同样只改底色与下划线，不加 padding、不改字重——宽度与行高保持稳定。
   */
  '.cm-vp-placeholder.cm-vp-focused': {
    backgroundColor: 'var(--accent-soft)',
    textDecorationColor: 'var(--accent)',
    textDecorationThickness: '2px',
  },
  '.cm-panels': {
    backgroundColor: 'var(--bg-chrome)',
    color: 'var(--text)',
    border: 'none',
    borderBottom: '1px solid var(--border)',
    fontFamily: 'var(--font-ui)',
    fontSize: '13px',
  },
  '.cm-panels input, .cm-panels button, .cm-panels select': {
    background: 'var(--bg-control)',
    color: 'var(--text)',
    border: '1px solid var(--border-strong)',
    borderRadius: 'var(--radius-control)',
    padding: '4px 8px',
    fontFamily: 'var(--font-ui)',
  },
  '.cm-panels label': { color: 'var(--text-2)' },
  '.cm-panel.cm-search .cm-textfield': { minWidth: '14em' },
  '.cm-panel button[name=close]': { color: 'var(--text-2)' },
  '.cm-searchMatch': { backgroundColor: 'var(--search)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--search-active)' },
  '.cm-matchingBracket': {
    backgroundColor: 'var(--bracket-bg)',
    outline: '1px solid var(--bracket-border)',
  },
  '.cm-nonmatchingBracket': { outline: '1px solid var(--danger)' },
  '.cm-tooltip': {
    backgroundColor: 'var(--bg-raised)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-surface)',
    color: 'var(--text)',
  },
  '.cm-foldPlaceholder': {
    backgroundColor: 'var(--bg-control)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-control)',
    color: 'var(--text-2)',
  },
})

export const vimpasteHighlightStyle = HighlightStyle.define([
  { tag: t.keyword, color: 'var(--syn-keyword)' },
  { tag: [t.controlKeyword, t.moduleKeyword], color: 'var(--syn-control)' },
  { tag: [t.string, t.special(t.string)], color: 'var(--syn-string)' },
  { tag: [t.number, t.bool, t.atom], color: 'var(--syn-number)' },
  {
    tag: [t.comment, t.lineComment, t.blockComment, t.docComment],
    color: 'var(--syn-comment)',
    fontStyle: 'italic',
  },
  { tag: [t.variableName, t.propertyName], color: 'var(--syn-variable)' },
  {
    tag: [t.function(t.variableName), t.function(t.propertyName)],
    color: 'var(--syn-func)',
  },
  { tag: [t.operator, t.operatorKeyword, t.punctuation], color: 'var(--syn-operator)' },
  { tag: [t.definition(t.variableName)], color: 'var(--syn-def)' },
  { tag: [t.tagName, t.standard(t.tagName)], color: 'var(--syn-tag)' },
  { tag: t.attributeName, color: 'var(--syn-attr)' },
  { tag: [t.meta, t.processingInstruction], color: 'var(--syn-meta)' },
  { tag: t.link, color: 'var(--syn-link)', textDecoration: 'underline' },
  { tag: t.heading, color: 'var(--syn-heading)', fontWeight: '600' },
  { tag: t.invalid, color: 'var(--syn-invalid)' },
  // Prompt（Markdown 轻高亮）：代码段与变量名用等宽，引用弱化
  { tag: t.monospace, fontFamily: 'var(--font-mono)', color: 'var(--syn-string)' },
  { tag: t.strong, fontWeight: '600' },
  { tag: t.quote, color: 'var(--syn-comment)' },
])

export const vimpasteSyntax = syntaxHighlighting(vimpasteHighlightStyle)
