import { useEffect, useLayoutEffect, useState } from 'react'

/** 桌面布局从 1024 px 起（docs/ui-ux-redesign.md「桌面布局」） */
export const DESKTOP_QUERY = '(min-width: 1024px)'

/**
 * 媒体查询。首帧就读 mql.matches，不用 effect 回灌——避免首渲染用错布局再闪一下。
 * 结构性的差异（桌面停靠面板 / 窄屏底部面板）靠它选分支；纯样式的差异交给 CSS。
 */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
    return window.matchMedia(query).matches
  })
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const mql = window.matchMedia(query)
    const onChange = () => setMatches(mql.matches)
    onChange()
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }, [query])
  return matches
}

export function useIsDesktop(): boolean {
  return useMediaQuery(DESKTOP_QUERY)
}

/**
 * 软键盘：手机上键盘弹起时 layout viewport 不变、visual viewport 变矮。
 * 把可视高度写进 --app-height（.app 用它当高度），底部操作条与面板才会贴在键盘上方；
 * 同时给 <html> 打上 data-keyboard，窄屏下据此压缩附加信息（上下文行、状态栏）。
 * 桌面上可视高度与窗口高度相同，这两个值不会产生任何影响。
 */
export function useViewportHeight(): void {
  useLayoutEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const apply = () => {
      document.documentElement.style.setProperty('--app-height', `${vv.height}px`)
      // 键盘约占去 1/4 以上才算「弹起」：地址栏伸缩引起的几像素变化不触发压缩
      const keyboardOpen = vv.height < window.innerHeight * 0.75
      document.documentElement.toggleAttribute('data-keyboard', keyboardOpen)
    }
    apply()
    vv.addEventListener('resize', apply)
    vv.addEventListener('scroll', apply)
    return () => {
      vv.removeEventListener('resize', apply)
      vv.removeEventListener('scroll', apply)
      document.documentElement.style.removeProperty('--app-height')
      document.documentElement.removeAttribute('data-keyboard')
    }
  }, [])
}
