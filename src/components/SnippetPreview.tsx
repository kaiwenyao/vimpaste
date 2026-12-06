import { useEffect, useRef } from 'react'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView, lineNumbers } from '@codemirror/view'
import type { LangId } from '../detection/language'
import { loadCmLanguage } from '../editor/cmLanguage'
import { markdownLite } from '../editor/markdownLite'
import {
  editorKindFacet,
  placeholderField,
  placeholderHighlight,
} from '../editor/placeholderField'
import { vimpasteSyntax, vimpasteTheme } from '../editor/theme'
import type { SnippetKind } from '../storage/snippets'

/**
 * 片段库预览 / 详情页的正文：只读的 CodeMirror 实例。
 *
 * 与编辑器共用同一套主题（vimpasteTheme + vimpasteSyntax，颜色全走 tokens.css 的变量）、
 * 同一套语言加载（loadCmLanguage 按需动态加载，不进首屏包）和同一套占位符装饰
 * （placeholderField + placeholderHighlight），所以预览与编辑器看到的高亮、占位符标记完全一致。
 *
 * 与编辑器的差别只有三处，都在这里显式收掉：
 * - 只读：不可编辑、不接管焦点，但正文仍可选中与复制；
 * - 不装「当前占位符」字段：预览里没有光标，不该有哪一个占位符被当成「当前」；
 * - 不装历史、搜索、键位与当前行高亮：预览只是看。
 *
 * 性能：CodeMirror 只渲染可视区里的行，10 万字符的片段也不会铺出成千上万个 DOM 节点，
 * 因此不需要再截断正文，也不需要退回 highlight.js 的静态渲染。
 */
export interface SnippetPreviewProps {
  content: string
  kind: SnippetKind
  langId: LangId
  /** 命令的长行是否折行；Prompt 始终软换行 */
  wrap: boolean
}

export function SnippetPreview({ content, kind, langId, wrap }: SnippetPreviewProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<EditorView | null>(null)
  const kindCompartment = useRef(new Compartment())
  const languageCompartment = useRef(new Compartment())
  const wrapCompartment = useRef(new Compartment())
  // 首次挂载用到的初值：之后的变化都走下面的重配置，不重建实例
  const initial = useRef({ content, kind, wrap })

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const view = new EditorView({
      state: EditorState.create({
        doc: initial.current.content,
        extensions: [
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          lineNumbers(),
          vimpasteTheme,
          vimpasteSyntax,
          placeholderField,
          placeholderHighlight,
          kindCompartment.current.of(editorKindFacet.of(initial.current.kind)),
          languageCompartment.current.of([]),
          wrapCompartment.current.of(
            initial.current.kind === 'prompt' || initial.current.wrap
              ? EditorView.lineWrapping
              : [],
          ),
        ],
      }),
      parent: host,
    })
    viewRef.current = view
    return () => {
      view.destroy()
      viewRef.current = null
    }
  }, [])

  // 正文变化（切换条目、或条目被重新保存）：整体替换，只读状态下不会产生撤销栈
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    if (view.state.doc.toString() === content) return
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: content } })
  }, [content])

  // 类型决定占位符规则与折行；Prompt 始终软换行
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: [
        kindCompartment.current.reconfigure(editorKindFacet.of(kind)),
        wrapCompartment.current.reconfigure(
          kind === 'prompt' || wrap ? EditorView.lineWrapping : [],
        ),
      ],
    })
  }, [kind, wrap])

  // 语言包按需加载：与编辑器同一条路径（prompt 固定 markdown 轻高亮）
  useEffect(() => {
    let cancelled = false
    void (async () => {
      const extension =
        kind === 'prompt'
          ? langId === 'plaintext'
            ? null
            : markdownLite
          : await loadCmLanguage(langId)
      const view = viewRef.current
      if (cancelled || !view || !view.dom.isConnected) return
      view.dispatch({
        effects: languageCompartment.current.reconfigure(extension ? [extension] : []),
      })
    })()
    return () => {
      cancelled = true
    }
  }, [kind, langId])

  return (
    <div
      className={`preview-host ${kind === 'prompt' ? 'is-prompt' : 'is-command'}`}
      ref={hostRef}
    />
  )
}
