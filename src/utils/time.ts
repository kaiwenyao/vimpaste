/** 时间文案：片段库与回收站每一行各带一个相对时间（不再按时间分组），详情里另给绝对时间。 */

const SEC = 1000
const MIN = 60 * SEC
const HOUR = 60 * MIN
const DAY = 24 * HOUR

export function formatRelativeTime(ts: number, now = Date.now()): string {
  const diff = now - ts
  if (diff < 10 * SEC) return '刚刚'
  if (diff < MIN) return `${Math.floor(diff / SEC)} 秒前`
  if (diff < HOUR) return `${Math.floor(diff / MIN)} 分钟前`
  if (diff < DAY) return `${Math.floor(diff / HOUR)} 小时前`
  if (diff < 7 * DAY) return `${Math.floor(diff / DAY)} 天前`
  const d = new Date(ts)
  const sameYear = new Date(now).getFullYear() === d.getFullYear()
  const date = `${d.getMonth() + 1} 月 ${d.getDate()} 日`
  return sameYear ? date : `${d.getFullYear()} 年 ${date}`
}

/** 绝对时间：详情页等需要精确时刻的场景（2026 年 9 月 5 日 14:30） */
export function formatFullTime(ts: number): string {
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日 ${hh}:${mm}`
}
