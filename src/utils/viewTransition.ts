import { flushSync } from 'react-dom'

/** 系统是否要求减少动态：视图过渡与浮层动画都遵守它 */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/**
 * 这次转场是什么：
 * - `page`：换了一页（编辑器 ↔ 片段库 ↔ 回收站），P5R 主题会整页斜切扫屏；
 * - `item`：同一页里换了条目（列表 ↔ 详情、详情 ↔ 详情），只让选中光标滑过去。
 * `dir` 是导航里的前后方向，扫屏与导航光标朝同一个方向走。
 */
export interface TransitionMeta {
  kind: 'page' | 'item'
  dir: 'next' | 'prev'
}

interface ViewTransitionLike {
  finished?: Promise<unknown>
}

type ViewTransitionStarter = (update: () => void) => ViewTransitionLike | undefined

/** 当前这次转场的编号：前一次转场的 finished 晚到时，不能清掉后一次写上的标记 */
let activeToken = 0

function markTransition(meta: TransitionMeta | undefined): number {
  const token = ++activeToken
  const root = document.documentElement
  if (meta) {
    root.dataset.vt = meta.kind
    root.dataset.vtDir = meta.dir
  } else {
    delete root.dataset.vt
    delete root.dataset.vtDir
  }
  return token
}

function clearTransition(token: number): void {
  if (token !== activeToken) return
  const root = document.documentElement
  delete root.dataset.vt
  delete root.dataset.vtDir
}

/**
 * 在支持 View Transitions 且未要求 reduced motion 时，用一次转场包住路由更新。
 * `flushSync` 让 React 在浏览器截取「新状态」快照之前同步完成 DOM 更新；
 * 不支持时就是一次普通更新，页面行为不变。
 *
 * `meta` 在 startViewTransition 之前写到 `<html data-vt data-vt-dir>` 上，
 * 让 CSS 能按转场种类选动画（旧快照在下一帧才截，此时属性已经生效），转场结束后清除。
 * 不用 VT 的 `types`：它到 2026 年才进 Baseline，数据属性在所有支持 VT 的浏览器里都可用。
 */
export function withViewTransition(update: () => void, meta?: TransitionMeta): void {
  const start = (document as unknown as { startViewTransition?: ViewTransitionStarter })
    .startViewTransition
  if (typeof start !== 'function' || prefersReducedMotion()) {
    update()
    return
  }
  const token = markTransition(meta)
  try {
    const transition = start.call(document, () => {
      flushSync(update)
    })
    const finished = transition?.finished
    if (finished && typeof finished.then === 'function') {
      finished.then(
        () => clearTransition(token),
        () => clearTransition(token),
      )
    } else {
      clearTransition(token)
    }
  } catch {
    // 过渡期间发生异常（例如浏览器在后台标签页里拒绝启动）：退回普通更新
    clearTransition(token)
    update()
  }
}
