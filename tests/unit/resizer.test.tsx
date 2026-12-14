import { useRef, useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Resizer } from '../../src/components/Resizer'
import { PANE_MIN, PANE_OTHER_MIN } from '../../src/utils/pane'

const DEFAULT_WIDTH = 300
const VALUE = '--pane-w'

/** 假布局里容器的宽度；改它可以模拟窗口缩放 */
let containerWidth = 1000

/**
 * jsdom 没有布局：容器宽度固定，栏宽 = 容器上 --pane-w 的值（没写过就是默认的 300px）。
 * 这样「量当前宽度」「夹到上限」这些依赖布局的分支才走得到真实逻辑。
 */
function fakeLayout() {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const declared = this.parentElement?.style.getPropertyValue(VALUE) ?? ''
    const width =
      this.dataset.pane === undefined
        ? containerWidth
        : declared === ''
          ? DEFAULT_WIDTH
          : parseFloat(declared)
    return {
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: width,
      bottom: 0,
      width,
      height: 0,
      toJSON: () => ({}),
    } as DOMRect
  })
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => containerWidth,
  })
}

interface HarnessProps {
  initial?: number | null
  pane?: 'left' | 'right'
  onCommit?: (next: number | null) => void
}

/** 上层的替身：记住分隔条交出来的宽度（与 App 里的状态一样） */
function Harness({ initial = null, pane = 'left', onCommit = () => {} }: HarnessProps) {
  const [width, setWidth] = useState<number | null>(initial)
  const containerRef = useRef<HTMLDivElement>(null)
  const paneRef = useRef<HTMLElement>(null)
  return (
    <div ref={containerRef} data-testid="container">
      <section ref={paneRef} id="pane" data-pane />
      <Resizer
        containerRef={containerRef}
        variable={VALUE}
        pane={pane}
        paneRef={paneRef}
        controls="pane"
        label="调整宽度"
        value={width}
        onCommit={(next) => {
          onCommit(next)
          setWidth(next)
        }}
      />
    </div>
  )
}

function separator(): HTMLElement {
  return screen.getByRole('separator')
}

function containerVar(): string {
  return screen.getByTestId('container').style.getPropertyValue(VALUE)
}

beforeEach(() => {
  containerWidth = 1000
  fakeLayout()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth
})

describe('Resizer（两栏之间的分隔条）', () => {
  it('是一个可聚焦的 separator：读屏能读出角色、名称、当前值与范围', () => {
    render(<Harness initial={300} />)
    const handle = separator()
    expect(handle).toHaveAttribute('aria-orientation', 'vertical')
    expect(handle).toHaveAttribute('aria-controls', 'pane')
    expect(handle).toHaveAttribute('aria-valuenow', '300')
    expect(handle).toHaveAttribute('aria-valuemin', String(PANE_MIN))
    expect(handle).toHaveAttribute('aria-valuemax', String(containerWidth - PANE_OTHER_MIN))
    expect(handle).toHaveAttribute('tabindex', '0')
    expect(handle).toHaveAccessibleName(/调整宽度/)
  })

  it('记住的宽度写进容器的 CSS 变量；null（没拖过）时不写，用样式表里的默认宽度', () => {
    const withWidth = render(<Harness initial={420} />)
    expect(containerVar()).toBe('420px')
    withWidth.unmount()

    render(<Harness initial={null} />)
    expect(containerVar()).toBe('')
  })

  it('方向键每次 16px，Home / End 到最小 / 最大，且始终夹在范围内', () => {
    const onCommit = vi.fn()
    render(<Harness initial={300} onCommit={onCommit} />)
    const handle = separator()

    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    expect(containerVar()).toBe('316px')
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    expect(containerVar()).toBe('332px')
    fireEvent.keyDown(handle, { key: 'ArrowLeft' })
    expect(containerVar()).toBe('316px')
    expect(separator()).toHaveAttribute('aria-valuenow', '316')

    fireEvent.keyDown(handle, { key: 'Home' })
    expect(containerVar()).toBe(`${PANE_MIN}px`)
    // 已经是最小：再往左没有变化
    fireEvent.keyDown(handle, { key: 'ArrowLeft' })
    expect(containerVar()).toBe(`${PANE_MIN}px`)

    fireEvent.keyDown(handle, { key: 'End' })
    expect(containerVar()).toBe(`${containerWidth - PANE_OTHER_MIN}px`)
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    expect(containerVar()).toBe(`${containerWidth - PANE_OTHER_MIN}px`)

    expect(onCommit.mock.calls.map(([next]) => next)).toEqual([316, 332, 316, 240, 240, 640, 640])
  })

  it('回车与双击恢复默认宽度', () => {
    const onCommit = vi.fn()
    render(<Harness initial={420} onCommit={onCommit} />)
    fireEvent.keyDown(separator(), { key: 'Enter' })
    expect(onCommit).toHaveBeenLastCalledWith(null)
    expect(containerVar()).toBe('')
    expect(separator()).toHaveAttribute('aria-valuenow', String(DEFAULT_WIDTH))

    fireEvent.keyDown(separator(), { key: 'ArrowRight' })
    expect(containerVar()).toBe(`${DEFAULT_WIDTH + 16}px`)
    fireEvent.doubleClick(separator())
    expect(onCommit).toHaveBeenLastCalledWith(null)
    expect(containerVar()).toBe('')
  })

  it('拖动：过程中只改 CSS 变量与 aria-valuenow，松手才提交；夹在最小 / 最大之间', () => {
    const onCommit = vi.fn()
    render(<Harness initial={300} onCommit={onCommit} />)
    const handle = separator()

    fireEvent.pointerDown(handle, { button: 0, clientX: 300 })
    expect(document.body).toHaveClass('is-resizing-col')
    expect(handle).toHaveClass('is-dragging')

    fireEvent.pointerMove(handle, { clientX: 350 })
    expect(containerVar()).toBe('350px')
    expect(handle).toHaveAttribute('aria-valuenow', '350')
    // 拖拽中不提交
    expect(onCommit).not.toHaveBeenCalled()

    // 往右拖过头：预览区至少保留 PANE_OTHER_MIN
    fireEvent.pointerMove(handle, { clientX: 900 })
    expect(containerVar()).toBe(`${containerWidth - PANE_OTHER_MIN}px`)
    // 往左拖过头：列表不会消失
    fireEvent.pointerMove(handle, { clientX: -500 })
    expect(containerVar()).toBe(`${PANE_MIN}px`)

    // 松手的位置才是最终位置：最后一次移动（浏览器把它对齐到帧）可能还没派发
    fireEvent.pointerMove(handle, { clientX: 330 })
    fireEvent.pointerUp(handle, { clientX: 340 })
    expect(onCommit).toHaveBeenCalledTimes(1)
    expect(onCommit).toHaveBeenLastCalledWith(340)
    expect(document.body).not.toHaveClass('is-resizing-col')
    expect(handle).not.toHaveClass('is-dragging')
    expect(separator()).toHaveAttribute('aria-valuenow', '340')
  })

  it('只点一下不提交；右键不开始拖动', () => {
    const onCommit = vi.fn()
    render(<Harness initial={300} onCommit={onCommit} />)
    const handle = separator()

    fireEvent.pointerDown(handle, { button: 0, clientX: 300 })
    fireEvent.pointerUp(handle, { clientX: 300 })
    expect(onCommit).not.toHaveBeenCalled()

    fireEvent.pointerDown(handle, { button: 2, clientX: 300 })
    expect(document.body).not.toHaveClass('is-resizing-col')
    fireEvent.pointerMove(handle, { clientX: 400 })
    expect(containerVar()).toBe('300px')
  })

  it('面板在分隔条右侧时，方向相反（← 变宽）', () => {
    const onCommit = vi.fn()
    render(<Harness initial={300} pane="right" onCommit={onCommit} />)
    const handle = separator()

    fireEvent.keyDown(handle, { key: 'ArrowLeft' })
    expect(containerVar()).toBe('316px')
    fireEvent.keyDown(handle, { key: 'ArrowRight' })
    expect(containerVar()).toBe('300px')

    fireEvent.pointerDown(handle, { button: 0, clientX: 700 })
    fireEvent.pointerMove(handle, { clientX: 650 })
    expect(containerVar()).toBe('350px')
    fireEvent.pointerUp(handle, { clientX: 650 })
    expect(onCommit).toHaveBeenLastCalledWith(350)
  })

  it('窗口变窄后，记住的宽度被重新夹到新的上限（另一栏不会被挤没）', () => {
    const { rerender } = render(<Harness initial={600} />)
    expect(containerVar()).toBe('600px')
    containerWidth = 800
    rerender(<Harness initial={600} />)
    expect(containerVar()).toBe(`${800 - PANE_OTHER_MIN}px`)
    expect(separator()).toHaveAttribute('aria-valuemax', String(800 - PANE_OTHER_MIN))
  })

  it('拖到一半被卸载：<body> 不留在「拖拽中」', () => {
    const { unmount } = render(<Harness initial={300} />)
    fireEvent.pointerDown(separator(), { button: 0, clientX: 300 })
    expect(document.body).toHaveClass('is-resizing-col')
    unmount()
    expect(document.body).not.toHaveClass('is-resizing-col')
  })
})
