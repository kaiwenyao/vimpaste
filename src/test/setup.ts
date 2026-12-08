import '@testing-library/jest-dom/vitest'
import { vi } from 'vitest'

// CodeMirror 6 在 jsdom 下需要的最小布局桩
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

if (!('ResizeObserver' in globalThis)) {
  ;(globalThis as Record<string, unknown>).ResizeObserver = ResizeObserverStub
}

Element.prototype.scrollIntoView =
  Element.prototype.scrollIntoView ??
  (() => {
    /* jsdom 无布局，忽略 */
  })

// Range 几何 API：jsdom 未实现，返回空几何即可
const rangeProto = Range.prototype as unknown as Record<string, unknown>
rangeProto.getClientRects ??= () => ({
  length: 0,
  item: () => null,
  [Symbol.iterator]: function* () {},
})
rangeProto.getBoundingClientRect ??= () =>
  ({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: 0,
    height: 0,
    toJSON: () => ({}),
  }) as DOMRect

// jsdom 没有布局，媒体查询恒为 false。这里让「桌面布局」查询命中：
// 单测默认按桌面结构渲染（上下文栏里的保存 / 复制按钮、停靠面板），
// 需要窄屏结构的测试自行覆写 window.matchMedia。
window.matchMedia ??= ((query: string) =>
  ({
    matches: /min-width:\s*1024px/.test(query),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }) as unknown as MediaQueryList) as never

// jsdom 29 只实现了 HTMLDialogElement.open，没有 showModal / close / requestClose。
// 这里补最小行为（open 属性 + close/cancel 事件），不模拟浏览器的焦点陷阱——
// 焦点、Esc、点外关闭的真实行为由 e2e 在 Chromium 里验证。
const dialogProto = HTMLDialogElement.prototype as unknown as Record<string, unknown>
dialogProto.showModal ??= function (this: HTMLDialogElement) {
  this.open = true
  this.setAttribute('open', '')
}
dialogProto.show ??= function (this: HTMLDialogElement) {
  this.open = true
  this.setAttribute('open', '')
}
dialogProto.close ??= function (this: HTMLDialogElement, value?: string) {
  if (!this.open) return
  this.open = false
  this.removeAttribute('open')
  if (typeof value === 'string') this.returnValue = value
  this.dispatchEvent(new Event('close'))
}
dialogProto.requestClose ??= function (this: HTMLDialogElement) {
  this.dispatchEvent(new Event('cancel', { cancelable: true }))
}

// jsdom 还没有 Popover API：补到能开关 + 派发 toggle 的最小桩。
// 真实浏览器里是原生方法，组件通过存在性判断决定是否调用。
const htmlProto = HTMLElement.prototype as unknown as Record<string, unknown>
if (typeof htmlProto.showPopover !== 'function') {
  htmlProto.showPopover = function (this: HTMLElement) {
    this.setAttribute('data-popover-open', '')
    // jsdom 的 UA 样式会把 [popover] 设为 display:none；内联样式让 Testing Library 看得到它
    this.style.display = 'block'
    this.dispatchEvent(new Event('toggle'))
  }
  htmlProto.hidePopover = function (this: HTMLElement) {
    this.removeAttribute('data-popover-open')
    this.style.removeProperty('display')
    this.dispatchEvent(new Event('toggle'))
  }
  htmlProto.togglePopover = function (this: HTMLElement) {
    if (this.hasAttribute('data-popover-open')) this.hidePopover?.()
    else this.showPopover?.()
  }
}
