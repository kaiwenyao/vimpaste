/**
 * 极简 hash 路由：#/（编辑器）、#/saved（片段库）、#/saved/:id（条目详情）、#/trash（回收站）。
 * 用 hash 而不是 History API：静态服务器无需为子路由配置重写，
 * 浏览器的前进/后退键天然可用。编辑器内容不写入路由，只表达视图位置。
 */
import { useEffect, useRef, useState } from 'react'
import { withViewTransition, type TransitionMeta } from './utils/viewTransition'

export type Route =
  { view: 'editor' } | { view: 'saved' } | { view: 'detail'; id: string } | { view: 'trash' }

export const SAVED_PATH = '/saved'
export const TRASH_PATH = '/trash'

export function parseHash(hash: string): Route {
  const path = hash.replace(/^#/, '')
  if (path === TRASH_PATH) return { view: 'trash' }
  if (path.startsWith(`${SAVED_PATH}/`)) {
    const id = decodeURIComponent(path.slice(SAVED_PATH.length + 1))
    if (id !== '') return { view: 'detail', id }
  }
  if (path === SAVED_PATH) return { view: 'saved' }
  return { view: 'editor' }
}

/** 编程式导航：设置 hash 后由 hashchange 驱动视图切换 */
export function navigate(path: string): void {
  window.location.hash = path
}

/** 导航里的先后顺序：片段库与详情算同一页 */
const PAGE_ORDER: Record<Route['view'], number> = { editor: 0, saved: 1, detail: 1, trash: 2 }

/**
 * 两次路由之间是「换页」还是「同页换条目」，以及往哪个方向走。
 * 只决定动画怎么走，不影响路由本身；P5R 主题按它选扫屏 / 光标滑动。
 */
export function describeRouteTransition(prev: Route, next: Route): TransitionMeta {
  const from = PAGE_ORDER[prev.view]
  const to = PAGE_ORDER[next.view]
  return {
    kind: from === to ? 'item' : 'page',
    dir: to < from ? 'prev' : 'next',
  }
}

export function useHashRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash))
  const current = useRef(route)
  useEffect(() => {
    // 一次转场包住 hash 路由的整次更新：编辑器 ↔ 片段库 ↔ 回收站 ↔ 详情
    const onChange = () => {
      const next = parseHash(window.location.hash)
      const meta = describeRouteTransition(current.current, next)
      current.current = next
      withViewTransition(() => setRoute(next), meta)
    }
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return route
}
