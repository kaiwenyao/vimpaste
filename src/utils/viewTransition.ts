import { flushSync } from 'react-dom'

/** 系统是否要求减少动态：视图过渡与浮层动画都遵守它 */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

type ViewTransitionStarter = (update: () => void) => unknown

/**
 * 在支持 View Transitions 且未要求 reduced motion 时，用一次转场包住路由更新。
 * `flushSync` 让 React 在浏览器截取「新状态」快照之前同步完成 DOM 更新；
 * 不支持时就是一次普通更新，页面行为不变。
 */
export function withViewTransition(update: () => void): void {
  const start = (document as unknown as { startViewTransition?: ViewTransitionStarter })
    .startViewTransition
  if (typeof start !== 'function' || prefersReducedMotion()) {
    update()
    return
  }
  try {
    start.call(document, () => {
      flushSync(update)
    })
  } catch {
    // 过渡期间发生异常（例如浏览器在后台标签页里拒绝启动）：退回普通更新
    update()
  }
}
