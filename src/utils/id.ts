/** 客户端生成 UUID：直接 POST 的网络重试可以按同一 id 幂等返回。 */
export function createHistoryId(): string {
  const crypto = globalThis.crypto
  if (crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}
