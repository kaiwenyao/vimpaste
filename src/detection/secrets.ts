/**
 * 疑似密钥检测（docs/ui-ux-optimization.md §4）：保存前的一次轻量本地扫描。
 *
 * 只回答「这段正文里有没有看起来像凭据的东西」，不做任何网络请求、不写日志、
 * 不把命中内容带出这个函数——命中只以「种类 + 位置」的形式返回，界面据此提示。
 *
 * 允许误判：命中只意味着多一次确认（「仍然保存」照常可用），
 * 不影响编辑、复制与保存本身。但误判太多会让人对确认框麻木，
 * 所以没有已知前缀的泛化长串要有「凭据」语境才算（见 hasCredentialContext）。
 */

export type SecretKind =
  | 'openai-key'
  | 'github-token'
  | 'aws-key'
  | 'slack-token'
  | 'jwt'
  | 'private-key'
  | 'long-hex'
  | 'long-base64'

export interface SecretHit {
  kind: SecretKind
  /** 起始偏移（含），基于原文的 0-based 索引 */
  start: number
  /** 结束偏移（不含） */
  end: number
}

/** 超过该长度不再扫描，避免极端输入卡顿（与占位符识别同一个上限） */
export const MAX_SECRET_SCAN_LENGTH = 200_000

/** 长串的最小长度：32 位以上的 hex / base64 才值得提醒 */
const LONG_TOKEN_MIN = 32

/**
 * 已知前缀的凭据：种类写在前面，重叠时先识别的优先。
 * `sk-` 覆盖 OpenAI / Anthropic（sk-ant-）/ 各类 sk- 风格密钥。
 */
const KNOWN_PATTERNS: { kind: SecretKind; re: RegExp }[] = [
  { kind: 'openai-key', re: /\bsk-[A-Za-z0-9_-]{20,}/g },
  { kind: 'github-token', re: /\bgh[pousr]_[A-Za-z0-9]{20,}/g },
  { kind: 'github-token', re: /\bgithub_pat_[A-Za-z0-9_]{20,}/g },
  { kind: 'aws-key', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { kind: 'slack-token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g },
  { kind: 'jwt', re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
  { kind: 'private-key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
]

const LONG_HEX_RE = /\b[0-9a-fA-F]{32,}\b/g
/** 标准 base64（含填充）：不含 `_`/`-`，以免把长标识符、路径当成密钥 */
const LONG_BASE64_RE = /\b[A-Za-z0-9+/]{32,}={0,2}/g

function overlaps(hits: SecretHit[], start: number, end: number): boolean {
  return hits.some((h) => start < h.end && h.start < end)
}

/**
 * 屏蔽 URL：主机名与路径不是密钥，但它们常常长到会被当成 base64。
 * 用等长空格替换，偏移与原文保持一致。
 */
function maskUrls(text: string): string {
  return text.replace(/https?:\/\/\S+/gi, (url) => ' '.repeat(url.length))
}

/** 泛化的长串：至少 32 位，且同时含字母与数字（纯单词、纯标识符不算） */
function looksRandom(token: string): boolean {
  return /[A-Za-z]/.test(token) && /[0-9]/.test(token)
}

/**
 * 泛化长串（hex / base64）要有「凭据」语境才算：同一行里紧挨在前面出现了
 * key / token / secret / password / auth / bearer 之类的字样（如 `API_KEY=…`、`token: …`）。
 * 没有语境的长串多半是 git commit SHA、`sha256:` 镜像摘要、校验和或公钥——
 * 运维命令里天天出现，逐条提醒只会让人对确认框麻木。
 */
const CREDENTIAL_CONTEXT_RE =
  /(?:api[_-]?key|access[_-]?key|private[_-]?key|secret|token|passw(?:or)?d|passwd|pwd|auth|bearer|credential|apikey|_key|-key)[^\n]{0,24}$/i
/** 语境只看这么远（同一行内） */
const CONTEXT_WINDOW = 48

function hasCredentialContext(text: string, start: number): boolean {
  const lineStart = text.lastIndexOf('\n', start - 1) + 1
  const before = text.slice(Math.max(lineStart, start - CONTEXT_WINDOW), start)
  return CREDENTIAL_CONTEXT_RE.test(before)
}

/** 扫描正文，返回疑似密钥命中（按位置排序；已知前缀优先于泛化长串） */
export function findSuspectedSecrets(text: string): SecretHit[] {
  if (!text || text.length > MAX_SECRET_SCAN_LENGTH) return []
  const masked = maskUrls(text)
  const hits: SecretHit[] = []

  for (const { kind, re } of KNOWN_PATTERNS) {
    re.lastIndex = 0
    for (const m of masked.matchAll(re)) {
      const start = m.index
      const end = start + m[0].length
      if (!overlaps(hits, start, end)) hits.push({ kind, start, end })
    }
  }

  for (const m of masked.matchAll(LONG_HEX_RE)) {
    const start = m.index
    const end = start + m[0].length
    if (!hasCredentialContext(masked, start)) continue
    if (!overlaps(hits, start, end)) hits.push({ kind: 'long-hex', start, end })
  }

  for (const m of masked.matchAll(LONG_BASE64_RE)) {
    const token = m[0]
    if (token.length < LONG_TOKEN_MIN || !looksRandom(token)) continue
    const start = m.index
    if (!hasCredentialContext(masked, start)) continue
    const end = start + token.length
    if (!overlaps(hits, start, end)) hits.push({ kind: 'long-base64', start, end })
  }

  return hits.sort((a, b) => a.start - b.start)
}

/** 只问「有没有」：界面提示只需要一个布尔值 */
export function hasSuspectedSecret(text: string): boolean {
  return findSuspectedSecrets(text).length > 0
}

/**
 * 相对已保存版本**新出现**的疑似密钥（保存前的提醒用这个）：
 * 已保存的正文里本来就有的那一串，用户上次已经确认过「仍然保存」，不再每次都问。
 * saved 为 null（新片段）时等同 hasSuspectedSecret。
 */
export function hasNewSuspectedSecret(current: string, saved: string | null): boolean {
  const hits = findSuspectedSecrets(current)
  if (saved === null) return hits.length > 0
  return hits.some((h) => !saved.includes(current.slice(h.start, h.end)))
}
