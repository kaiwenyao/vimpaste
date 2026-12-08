/**
 * 焦点落在哪一类元素上、覆盖层是否开着、容器里的 Tab 停靠点。
 * 全局快捷键、片段库键盘操作与菜单的 Tab 离开都从这里取同一套判断。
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

/**
 * 页面上是否已经开着对话框：全局快捷键不与对话框叠放。
 * 原生 <dialog> 没有 role 属性，打开状态只看 open 属性。
 */
export function hasOpenDialog(): boolean {
  return document.querySelector('[role="dialog"], dialog[open]') !== null
}

/** 页面上是否已经开着弹出菜单：菜单自己处理按键，全局快捷键不抢 */
export function hasOpenMenu(): boolean {
  return document.querySelector('[role="menu"]') !== null
}

const FOCUSABLE = [
  'a[href]',
  'area[href]',
  'input:not([type="hidden"])',
  'select',
  'textarea',
  'button',
  'summary',
  'iframe',
  'object',
  'embed',
  'audio[controls]',
  'video[controls]',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable]:not([contenteditable="false"])',
].join(',')

function isActuallyHidden(el: HTMLElement): boolean {
  if (el.hidden || el.getAttribute('aria-hidden') === 'true') return true
  // 收起的 <details> 里只有 <summary> 可达；用类名折叠的区域在真实浏览器里由计算样式兜底
  const closedDetails = el.closest('details:not([open])')
  if (closedDetails && !el.closest('summary')) return true
  for (let node: HTMLElement | null = el; node; node = node.parentElement) {
    const style = getComputedStyle(node)
    if (style.display === 'none' || style.visibility === 'hidden') return true
  }
  return false
}

/** 属性选择器里的字符串转义（name 可能含 useId 生成的冒号） */
function attrValue(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

/**
 * 容器里的 Tab 停靠点：跳过禁用、隐藏与 tabindex=-1 的元素；
 * 单选组与 native Tab 一致，只停靠选中的那一个（全未选中时停靠第一个）。
 *
 * 原生 <dialog> 自己会限制焦点；这里只用于「打开时把焦点放进正文第一个控件」
 * 与菜单的 Tab 离开（菜单项不占 Tab 停靠点）。
 */
export function getTabStops(container: HTMLElement): HTMLElement[] {
  const stops: HTMLElement[] = []
  const seenRadioGroups = new Set<string>()
  for (const el of Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE))) {
    if (el.matches(':disabled') || el.getAttribute('tabindex') === '-1') continue
    if (isActuallyHidden(el)) continue
    if (el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'radio') {
      const group = (el as HTMLInputElement).name
      const checked = (el as HTMLInputElement).checked
      if (group !== '') {
        const groupChecked = container.querySelector<HTMLInputElement>(
          `input[type="radio"][name=${attrValue(group)}]:checked`,
        )
        // 组里已有选中项：只停靠它；否则只停靠组里第一个
        if (groupChecked ? !checked : seenRadioGroups.has(group)) continue
        seenRadioGroups.add(group)
      } else if (!checked) {
        continue
      }
    }
    stops.push(el)
  }
  return stops
}
