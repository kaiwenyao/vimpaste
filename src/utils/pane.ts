/**
 * 可拖动栏（片段库左栏、编辑页右侧面板）的宽度范围。
 * 分隔条（src/components/Resizer.tsx）与偏好校验（src/storage/prefs.ts）共用这一组数；
 * 样式表里的默认宽度在各自的 CSS 里（library.css 的 .library、tokens.css 的 --side-panel-w）。
 */

/** 被拖动的那一栏最窄能到多少（px） */
export const PANE_MIN = 240

/** 另一栏至少保留的宽度（px）：把列表拖宽时预览不会被挤没，反之亦然 */
export const PANE_OTHER_MIN = 360

/**
 * 记住的宽度上限（px）。真正的上限是「容器宽度 − 另一栏最小宽度」，只有拖拽时才算得出来；
 * 这里只拦住被手改坏的值，所以放一个足够大的数。
 */
export const PANE_MAX = 4096

/** 把任意输入收敛成可以记住的宽度：不是有限数 → null（用默认宽度），其余夹到 [PANE_MIN, PANE_MAX] 并取整 */
export function normalizePaneWidth(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null
  return Math.min(PANE_MAX, Math.max(PANE_MIN, Math.round(raw)))
}
