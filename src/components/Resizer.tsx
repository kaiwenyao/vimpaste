/**
 * 两栏之间的分隔条：拖动、方向键调整相邻那一栏的宽度，双击或回车恢复默认。
 *
 * 宽度只写进容器的 CSS 变量（--library-list-w / --side-panel-w）：拖拽过程中不经过 React，
 * 松手、按键或双击结束时才把结果交给 onCommit，由上层记住。
 *
 * 分隔条本身是一个可聚焦的 separator（窗口分隔条模式）：aria-valuenow / min / max 随宽度更新，
 * 读屏能读出「分隔条」和当前值。外观与定位都在样式表里（base.css 的 .resizer + 各处的定位类）。
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from 'react'
import { PANE_MIN, PANE_OTHER_MIN } from '../utils/pane'

/** 方向键每按一次调整的宽度（px） */
const KEY_STEP = 16

/** 拖拽期间打在 <body> 上的类：整页都是 col-resize，也不选中文字 */
const RESIZING_CLASS = 'is-resizing-col'

/**
 * 容器的宽度：订阅 ResizeObserver。useSyncExternalStore 在挂载后会立刻重新核对一次快照，
 * 所以首帧（绘制之前）拿到的就是真实宽度，记住的宽度不会先按旧上限写一次再改回来。
 */
function useContainerWidth(containerRef: RefObject<HTMLElement | null>): number {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const container = containerRef.current
      if (container === null || typeof ResizeObserver !== 'function') return () => {}
      const observer = new ResizeObserver(onChange)
      observer.observe(container)
      return () => observer.disconnect()
    },
    [containerRef],
  )
  const getSnapshot = useCallback(() => containerRef.current?.clientWidth ?? 0, [containerRef])
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export interface ResizerProps {
  /** 宽度以 CSS 变量的形式写在这个元素上；它的宽度决定这一栏能拖到多宽 */
  containerRef: RefObject<HTMLElement | null>
  /** 写入 containerRef 元素的 CSS 变量名，如 --library-list-w */
  variable: string
  /** 被调整的那一栏在分隔条的哪一侧：列表在左（预览在右），或面板在右 */
  pane: 'left' | 'right'
  /** 被调整的那一栏：aria-controls 指向它，也用它量当前宽度 */
  paneRef: RefObject<HTMLElement | null>
  /** 被调整那一栏的 id */
  controls: string
  /** 无障碍名称，如「调整片段列表宽度」 */
  label: string
  /** 已记住的宽度（px）；null = 从没调整过，用样式表里的默认宽度 */
  value: number | null
  /** 调整结束（松手、按键、双击）时交出结果；null = 恢复默认宽度 */
  onCommit: (next: number | null) => void
  /** 各处自己的定位类 */
  className?: string
}

export function Resizer({
  containerRef,
  variable,
  pane,
  paneRef,
  controls,
  label,
  value,
  onCommit,
  className,
}: ResizerProps) {
  const handleRef = useRef<HTMLDivElement | null>(null)
  const containerWidth = useContainerWidth(containerRef)
  /** 这一栏此刻能拖到的最大宽度：容器宽度 − 另一栏的最小宽度 */
  const max = Math.max(PANE_MIN, containerWidth - PANE_OTHER_MIN)
  /** aria-valuenow：这一栏此刻的实际宽度（px） */
  const [now, setNow] = useState(value ?? PANE_MIN)
  const dragging = useRef(false)
  /** 按下时的指针位置与栏宽：从这里起算，按住分隔条任意位置拖动都不会跳一下 */
  const origin = useRef({ x: 0, width: 0 })
  /** 拖拽中最后一次写入的宽度；null = 还没动过（只点了一下，不提交） */
  const dragged = useRef<number | null>(null)
  /**
   * 这一栏的逻辑宽度：最近一次写入或夹过的值；null = 用样式表里的默认宽度（量出来才知道）。
   * 键盘与下一次拖拽从它起算，而不是从 DOM 量：减少动态的系统里样式有一两帧的滞后，
   * 连按两次方向键不会只算一次。
   */
  const logical = useRef<number | null>(value)

  const clamp = useCallback(
    (width: number) => Math.min(max, Math.max(PANE_MIN, Math.round(width))),
    [max],
  )

  const measure = useCallback(() => {
    const el = paneRef.current
    return el === null ? null : Math.round(el.getBoundingClientRect().width)
  }, [paneRef])

  // 把记住的宽度写回样式：值或上限（容器缩放）变了就重写，窗口变窄后不会把另一栏挤没
  useLayoutEffect(() => {
    const container = containerRef.current
    if (container === null || dragging.current) return
    logical.current = value === null ? null : clamp(value)
    if (value === null) container.style.removeProperty(variable)
    else container.style.setProperty(variable, `${logical.current}px`)
  }, [containerRef, variable, value, clamp])

  // 这一栏的实际宽度变了（默认宽度、窗口缩放、被夹回范围内）就量一次，交给 aria-valuenow。
  // 拖拽中不量：那时直接改属性，React 不参与
  useEffect(() => {
    const el = paneRef.current
    if (el === null || typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(() => {
      if (!dragging.current) setNow(Math.round(el.getBoundingClientRect().width))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [paneRef])

  // 拖到一半组件被卸载（例如面板被关掉）：别把 <body> 留在「拖拽中」
  useEffect(() => () => document.body.classList.remove(RESIZING_CLASS), [])

  const commit = (next: number | null) => {
    const width = next === null ? null : clamp(next)
    const container = containerRef.current
    if (container !== null) {
      if (width === null) container.style.removeProperty(variable)
      else container.style.setProperty(variable, `${width}px`)
    }
    logical.current = width
    dragged.current = width
    setNow((prev) => width ?? measure() ?? prev)
    onCommit(width)
  }

  /** 拖拽中：只改样式与 aria 属性，不触发 React 重新渲染 */
  const dragTo = (width: number) => {
    const next = clamp(width)
    containerRef.current?.style.setProperty(variable, `${next}px`)
    handleRef.current?.setAttribute('aria-valuenow', String(next))
    logical.current = next
    dragged.current = next
  }

  const stop = () => {
    if (!dragging.current) return
    dragging.current = false
    handleRef.current?.classList.remove('is-dragging')
    document.body.classList.remove(RESIZING_CLASS)
    // 只按下没拖动：不提交（点一下分隔条不该把宽度记成某个具体值）
    if (dragged.current !== null) commit(dragged.current)
  }

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const el = paneRef.current
    if (e.button !== 0 || el === null) return
    origin.current = { x: e.clientX, width: logical.current ?? el.getBoundingClientRect().width }
    dragged.current = null
    dragging.current = true
    // 指针离开分隔条后仍然跟着它走，直到松手。
    // jsdom 没有指针捕获：单测里直接派发事件也能走通
    e.currentTarget.setPointerCapture?.(e.pointerId)
    e.currentTarget.classList.add('is-dragging')
    document.body.classList.add(RESIZING_CLASS)
  }

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return
    const delta = e.clientX - origin.current.x
    dragTo(pane === 'left' ? origin.current.width + delta : origin.current.width - delta)
  }

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    // 浏览器把指针移动对齐到帧：松手时最后一次移动可能还没派发，以松手的位置为准
    if (dragged.current !== null) onPointerMove(e)
    stop()
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const current = logical.current ?? measure() ?? now
    let next: number | null
    switch (e.key) {
      // 方向键移动的是分隔条本身：左栏在左时 → 变宽，面板在右时 ← 变宽
      case 'ArrowLeft':
        next = pane === 'left' ? current - KEY_STEP : current + KEY_STEP
        break
      case 'ArrowRight':
        next = pane === 'left' ? current + KEY_STEP : current - KEY_STEP
        break
      case 'Home':
        next = PANE_MIN
        break
      case 'End':
        next = max
        break
      case 'Enter':
        next = null
        break
      default:
        return
    }
    // 方向键不滚动页面；回车不被上层的快捷键当成「打开选中项」
    e.preventDefault()
    commit(next)
  }

  return (
    <div
      ref={handleRef}
      role="separator"
      aria-orientation="vertical"
      aria-label={`${label}（左右方向键调整，回车恢复默认）`}
      aria-controls={controls}
      aria-valuenow={now}
      aria-valuemin={PANE_MIN}
      aria-valuemax={max}
      tabIndex={0}
      title="拖动调整宽度，双击恢复默认"
      className={className === undefined ? 'resizer' : `resizer ${className}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
      onDoubleClick={() => commit(null)}
      onKeyDown={onKeyDown}
    />
  )
}
