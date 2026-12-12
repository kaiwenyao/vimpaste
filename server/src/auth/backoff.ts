/** 每个 API 实例独立退避。账号、分享来源和片段各用一张有界表。 */
const MAX_TRACKED_KEYS = 10_000
const IDLE_MS = 30 * 60_000

interface BackoffState {
  failures: number
  attemptedAt: number
  blockedUntil: number
}

export function createBackoff({ threshold = 2, maxDelayMs = 15 * 60_000 } = {}) {
  const attempts = new Map<string, BackoffState>()

  function blockedFor(key: string, now = Date.now()): number {
    return Math.max(0, (attempts.get(key)?.blockedUntil ?? 0) - now)
  }

  // 与 blockedFor 在同一同步调用栈中执行，先把在途请求计作失败，再开始异步校验。
  function reserve(key: string, now = Date.now()): () => void {
    const previous = attempts.get(key)
    const failures = previous && now - previous.attemptedAt < IDLE_MS ? previous.failures + 1 : 1
    const delay =
      failures < threshold ? 0 : Math.min(2 ** (failures - threshold) * 1000, maxDelayMs)
    const state = { failures, attemptedAt: now, blockedUntil: now + delay }
    attempts.delete(key)
    if (attempts.size >= MAX_TRACKED_KEYS) attempts.delete(attempts.keys().next().value!)
    attempts.set(key, state)

    // 较早请求的成功结果不能清除更新的在途请求或失败记录。
    return () => {
      if (attempts.get(key) === state) attempts.delete(key)
    }
  }

  return { blockedFor, reserve }
}
