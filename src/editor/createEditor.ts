import { Compartment, EditorState, Prec } from '@codemirror/state'
import {
  EditorView,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  rectangularSelection,
  crosshairCursor,
} from '@codemirror/view'
import { bracketMatching } from '@codemirror/language'
import { defaultKeymap, emacsStyleKeymap, history, historyKeymap } from '@codemirror/commands'
import { search, searchKeymap } from '@codemirror/search'
import { vim } from '@replit/codemirror-vim'
import type { Extension } from '@codemirror/state'
import type { LangId } from '../detection/language'
import { languageForKind } from '../detection/language'
import { loadLanguageExtension } from './cmLanguage'
import { type EditorMode } from './editorMode'
import {
  editorKindFacet,
  currentPlaceholderField,
  focusedFieldState,
  placeholderField,
  placeholderHighlight,
  placeholderRanges,
  setFocusedField,
} from './placeholderField'
import { vimpasteSyntax, vimpasteTheme } from './theme'
import { attachVimModeTracking, registerPlaceholderNavigation } from './vimSetup'
import type { SnippetKind } from '../storage/snippets'

export interface EditorCallbacks {
  onDocChanged(text: string): void
  onCursor(line: number, col: number): void
  onPlaceholderCount(count: number): void
  onVimMode(mode: string | null): void
}

export interface EditorApi {
  view: EditorView
  setEditorMode(mode: EditorMode): void
  setLanguage(id: LangId): Promise<void>
  /** 切换 command / prompt：prompt 开软换行、占位符走 {{变量}} 规则；语言由 setLanguage 统一重配 */
  setKind(kind: SnippetKind): void
  /** 命令的长行折行：默认横向滚动（内容不变）；prompt 始终折行，不受这里影响 */
  setLineWrap(wrap: boolean): void
  /** 「填充变量」面板聚焦的字段：正文里它的所有出现位置一起高亮；null = 取消高亮 */
  setFocusedField(key: string | null): void
  setDoc(text: string): void
  destroy(): void
}

/** 各键位模式对应的扩展；Vim 之外不启用模态编辑 */
function editorModeExtensions(mode: EditorMode): Extension[] {
  if (mode === 'vim') return [vim()]
  if (mode === 'emacs') return [Prec.high(keymap.of(emacsStyleKeymap))]
  return []
}

/** 创建编辑器实例。
 * - command 类型不启用 lineWrapping：长行横向滚动，绝不改变命令内容；
 * - prompt 类型启用 lineWrapping（散文横向滚动无法阅读，§8）；
 * - 不启用 closeBrackets / autocompletion / 自动缩进：粘贴什么就是什么；
 * - drawSelection 是 Visual 模式正确渲染选区的前提（@replit/codemirror-vim 要求）。
 */
export function createEditor(
  parent: HTMLElement,
  callbacks: EditorCallbacks,
  options: { editorMode: EditorMode; kind?: SnippetKind } = { editorMode: 'vim' },
): EditorApi {
  // ]v / [v 映射为全局幂等注册
  registerPlaceholderNavigation()

  const modeCompartment = new Compartment()
  const languageCompartment = new Compartment()
  const kindCompartment = new Compartment()
  const wrapCompartment = new Compartment()

  const initialKind: SnippetKind = options.kind ?? 'command'
  let currentLineWrap = false

  const updateListener = EditorView.updateListener.of((u) => {
    if (u.docChanged) {
      callbacks.onDocChanged(u.state.doc.toString())
      callbacks.onPlaceholderCount(placeholderRanges(u.state).length)
    }
    if (u.docChanged || u.selectionSet) {
      const pos = u.state.selection.main.head
      const line = u.state.doc.lineAt(pos)
      callbacks.onCursor(line.number, pos - line.from + 1)
    }
  })

  const extensions = [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightActiveLine(),
    drawSelection(),
    dropCursor(),
    history(),
    rectangularSelection(),
    crosshairCursor(),
    bracketMatching(),
    placeholderField,
    currentPlaceholderField,
    focusedFieldState,
    placeholderHighlight,
    search({ top: true }),
    vimpasteTheme,
    vimpasteSyntax,
    updateListener,
    modeCompartment.of(editorModeExtensions(options.editorMode)),
    languageCompartment.of([]),
    kindCompartment.of(editorKindFacet.of(initialKind)),
    wrapCompartment.of(initialKind === 'prompt' ? EditorView.lineWrapping : []),
    keymap.of([...defaultKeymap, ...searchKeymap, ...historyKeymap]),
  ]

  const view = new EditorView({
    state: EditorState.create({ doc: '', extensions }),
    parent,
  })

  if (options.editorMode === 'vim') {
    attachVimModeTracking(view, callbacks.onVimMode)
  }

  let currentMode: EditorMode = options.editorMode
  let currentKind: SnippetKind = initialKind
  let currentLangId: LangId = 'plaintext'
  /** 已经装进 languageCompartment 的语言；null = 当前没有语言扩展 */
  let appliedLanguage: LangId | null = null
  /** 每次语言重配的序号：晚到的旧语言包不能覆盖最新选择 */
  let languageRequest = 0

  const setLanguage = (id: LangId): Promise<void> => {
    currentLangId = id
    const request = ++languageRequest
    const effective = languageForKind(currentKind, id)
    // 目标语言变了就先撤掉旧扩展：语言包还在下载时，不能把上一份规则留在新正文上
    if (appliedLanguage !== effective) {
      appliedLanguage = null
      view.dispatch({ effects: languageCompartment.reconfigure([]) })
    }
    return loadLanguageExtension(currentKind, effective).then((ext) => {
      if (request !== languageRequest || !view.dom.isConnected) return
      appliedLanguage = effective
      view.dispatch({ effects: languageCompartment.reconfigure(ext ? [ext] : []) })
    })
  }

  return {
    view,
    setEditorMode(mode) {
      if (mode === currentMode) return
      currentMode = mode
      view.dispatch({ effects: modeCompartment.reconfigure(editorModeExtensions(mode)) })
      if (mode === 'vim') {
        attachVimModeTracking(view, callbacks.onVimMode)
      } else {
        callbacks.onVimMode(null)
      }
    },
    setLanguage,
    setKind(kind) {
      if (kind === currentKind) return
      currentKind = kind
      // 类型先同步生效；语言扩展统一走 setLanguage，避免语言包加载顺序盖掉类型切换
      view.dispatch({
        effects: [
          kindCompartment.reconfigure(editorKindFacet.of(kind)),
          wrapCompartment.reconfigure(
            kind === 'prompt' || currentLineWrap ? EditorView.lineWrapping : [],
          ),
        ],
      })
      // 类型切换会更换占位符规则（facet 已重算），重新上报计数给工具栏
      callbacks.onPlaceholderCount(placeholderRanges(view.state).length)
      void setLanguage(currentLangId)
    },
    setLineWrap(wrap) {
      if (wrap === currentLineWrap) return
      currentLineWrap = wrap
      view.dispatch({
        effects: wrapCompartment.reconfigure(
          currentKind === 'prompt' || wrap ? EditorView.lineWrapping : [],
        ),
      })
    },
    setFocusedField(key) {
      view.dispatch({ effects: setFocusedField.of(key) })
    },
    setDoc(text) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: text },
      })
    },
    destroy() {
      view.destroy()
    },
  }
}
