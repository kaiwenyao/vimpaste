/**
 * 快速取用面板的快捷键：按平台与键位挑一个**不和编辑器抢键**的组合。
 *
 * - macOS：Cmd+K。各种键位下 Cmd+K 都没被占用；Ctrl+K 在 macOS 上是 CodeMirror 的
 *   「删除到行尾」（标准键位就带着 Emacs 风格的 Ctrl 组合），不能抢。
 * - Windows / Linux：普通与 Vim 键位用 Ctrl+K（没被占用）；Emacs 键位下 Ctrl+K 是
 *   kill-line，Ctrl+Shift+K 是 CodeMirror 的「删除整行」，都不能抢，所以改用 Alt+K。
 */
import type { EditorMode } from '../editor/editorMode'

/**
 * 当前是不是 macOS / iOS。故意和 CodeMirror 用同一个依据（navigator.platform）：
 * 要避开的正是编辑器按平台装上的键位，两边对「是不是 Mac」必须一致。
 * （userAgentData.platform 会跟着 UA 覆盖变，和 CodeMirror 的判断可能对不上。）
 */
export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false
  return /Mac|iPhone|iPad|iPod/.test(navigator.platform ?? '')
}

function isK(e: Pick<KeyboardEvent, 'key' | 'code'>): boolean {
  // Alt 组合在部分布局下 key 会变成别的字符：同时认物理键位
  return e.code === 'KeyK' || e.key.toLowerCase() === 'k'
}

type KeyLike = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>

/** 这次按键是不是「打开快速取用」 */
export function isQuickAccessKey(e: KeyLike, mode: EditorMode, mac = isMacPlatform()): boolean {
  if (e.shiftKey || !isK(e)) return false
  if (mac) return e.metaKey && !e.ctrlKey && !e.altKey
  if (mode === 'emacs') return e.altKey && !e.ctrlKey && !e.metaKey
  return e.ctrlKey && !e.altKey && !e.metaKey
}

/** 帮助与文案里显示的按键名 */
export function quickAccessKeyLabel(mode: EditorMode, mac = isMacPlatform()): string {
  if (mac) return 'Cmd+K'
  return mode === 'emacs' ? 'Alt+K' : 'Ctrl+K'
}
