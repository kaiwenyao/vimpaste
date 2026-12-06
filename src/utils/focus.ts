/**
 * 焦点落在哪一类元素上：全局快捷键与片段库的键盘操作都要先问这一句。
 * 「焦点在正文或输入框里」时，字母键属于内容，不属于快捷键。
 */

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
])

/** 焦点是否在会接收字符的元素里（输入框、下拉、CodeMirror 正文等可编辑区） */
export function isTextEntry(el: HTMLElement | null): boolean {
  if (el === null) return false
  if (el.isContentEditable) return true
  const tag = el.tagName
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (tag === 'INPUT') return !NON_TEXT_INPUT_TYPES.has((el as HTMLInputElement).type)
  return false
}

/** 页面上是否已经开着对话框：全局快捷键不与对话框叠放 */
export function hasOpenDialog(): boolean {
  return document.querySelector('[role="dialog"]') !== null
}

/** 页面上是否已经开着弹出菜单：菜单自己处理按键，全局快捷键不抢 */
export function hasOpenMenu(): boolean {
  return document.querySelector('[role="menu"]') !== null
}
