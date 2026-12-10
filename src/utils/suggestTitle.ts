/**
 * 建议标题（docs/ui-ux-optimization.md §8）：纯函数，不碰存储、不碰 DOM。
 *
 * - 命令：「程序名 + 子命令 + 第一个 URL 的主机名」，例如
 *   `curl -sfL https://get.k3s.io | K3S_TOKEN='YOUR_TOKEN' sh -s - server`
 *   → `curl · get.k3s.io | sh`；`kubectl get pods -A` → `kubectl get pods`。
 * - Prompt：第一句，去掉 `{{}}`、`[]`、`【】`、`${}`、`<>` 等变量语法，截断到 40 字。
 *
 * 认不出来时退回「第一行」（deriveTitle），保证永远有一个可读的标题。
 */
import type { SnippetKind } from '../storage/snippets'

/** 第一条非空行压缩为标题；供旧数据自动标题推断与导入兜底。 */
export function deriveTitle(content: string): string {
  const firstLine = content.split('\n').find((line) => line.trim() !== '') ?? ''
  const collapsed = firstLine.trim().replace(/\s+/g, ' ')
  if (!collapsed) return '（空）'
  return collapsed.length > 48 ? `${collapsed.slice(0, 48)}…` : collapsed
}

/** Prompt 建议标题的最大长度（含省略号） */
export const SUGGESTED_TITLE_MAX_CHARS = 40

/** 命令里可以当子命令的词：全小写的简单单词（排除路径、赋值、URL、参数值） */
const SUBCOMMAND_RE = /^[a-z][a-z0-9_-]{0,23}$/
/** 前导的包装命令：真正的程序在它们后面 */
const WRAPPERS = new Set(['sudo', 'env', 'nohup', 'time', 'command', 'exec'])
/** 管道右侧值得写进标题的 shell 解释器 */
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish'])
/** 环境变量赋值（`K3S_TOKEN=…`）：不是程序名 */
const ASSIGNMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*=/
/** 第一个 URL 的主机名（不含端口与用户信息） */
const URL_RE = /https?:\/\/([^/\s"'`)]+)/i

/** 把续行符与换行压成一行：标题只看一条命令的骨架 */
function flatten(content: string): string {
  return content
    .replace(/\\\s*\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 取一段命令里的程序名及其下标：跳过赋值与包装命令，返回 basename */
function programAt(segment: string): { name: string; index: number } | null {
  const tokens = segment.split(' ').filter((t) => t !== '')
  let i = 0
  while (i < tokens.length) {
    const token = tokens[i]
    if (ASSIGNMENT_RE.test(token) || WRAPPERS.has(token)) {
      i += 1
      // `sudo -u user` / `env -i`：包装命令自己的选项一并跳过
      while (i < tokens.length && tokens[i].startsWith('-')) i += 1
      continue
    }
    const base = token.slice(token.lastIndexOf('/') + 1).replace(/^["']|["']$/g, '')
    // 整段正文就是一个 URL：没有「程序名」可言，交给第一行兜底
    if (/^https?:\/\//i.test(token)) return null
    return /^[A-Za-z0-9_][A-Za-z0-9_.+-]*$/.test(base) ? { name: base, index: i } : null
  }
  return null
}

function programOf(segment: string): string | null {
  return programAt(segment)?.name ?? null
}

/** 程序名之后最多两个子命令（`kubectl get pods`），遇到选项 / 赋值 / 路径就停 */
function subcommandsOf(segment: string): string[] {
  const found = programAt(segment)
  if (found === null) return []
  const tokens = segment.split(' ').filter((t) => t !== '')
  const result: string[] = []
  for (const token of tokens.slice(found.index + 1)) {
    if (token.startsWith('-')) break
    if (!SUBCOMMAND_RE.test(token)) break
    result.push(token)
    if (result.length === 2) break
  }
  return result
}

/** 第一个 URL 的主机名（没有 URL 时返回 null） */
function firstUrlHost(text: string): string | null {
  const m = URL_RE.exec(text)
  if (!m) return null
  const authority = m[1]
  const host = authority.slice(authority.lastIndexOf('@') + 1).split(':')[0]
  return host === '' ? null : host
}

/** 第一个管道右侧的程序名（不是 shell 解释器就返回 null：`| grep foo` 不值得进标题） */
function firstPipeShell(text: string): string | null {
  // `||` 是逻辑或，不算管道；只认第一个单独的 `|`
  const m = /\|\||\||&&|;/.exec(text)
  if (!m || m[0] !== '|') return null
  const program = programOf(text.slice(m.index + 1))
  return program !== null && SHELLS.has(program) ? program : null
}

/** 脚本开头的样板行：shebang 与 `set -euo pipefail` 一类，不是这段命令要做的事 */
const PREAMBLE_RE = /^\s*(?:#!.*|set\s+[-+].*)?$/

function stripPreamble(content: string): string {
  const lines = content.split('\n')
  let i = 0
  while (i < lines.length && PREAMBLE_RE.test(lines[i])) i += 1
  return lines.slice(i).join('\n')
}

function commandTitle(content: string): string {
  const body = stripPreamble(content)
  const flat = flatten(body)
  if (flat === '') return ''
  // 只看第一条命令（遇到 `|`、`&&`、`;`、重定向就停）
  const head = flat.split(/\|\||&&|[|;&<>()]/)[0] ?? ''
  const program = programOf(head)
  if (program === null) return ''
  const parts = [program, ...subcommandsOf(head)]
  const host = firstUrlHost(flat)
  const shell = firstPipeShell(flat)
  // 只认出一个程序名（`export`、`cd`、`ssh`…）没有信息量：退回第一行，读得出在做什么
  if (parts.length === 1 && host === null && shell === null) return deriveTitle(body)
  return `${parts.join(' ')}${host ? ` · ${host}` : ''}${shell ? ` | ${shell}` : ''}`
}

/** 第一句：句号 / 问号 / 叹号 / 省略号 / 换行都算句末；英文句点要后面跟着空白或结尾（`v1.2` 不算） */
function firstSentence(content: string): string {
  const end = content.search(/[。！？!?…\n]|\.(?=\s|$)/)
  return end < 0 ? content : content.slice(0, end)
}

/** 整句只有变量语法（`{{a}}`、`[请填写]`…）：这样的「标题」没有信息量 */
const VARIABLE_ONLY_RE =
  /^(?:\s*(?:\{\{[^{}]*\}\}|\[\[[^[\]]*\]\]|\$\{[^{}]*\}|【[^【】]*】|\[[^[\]\n]{1,32}\]|<[^<>\s]{1,32}>)\s*)+$/

/** 去掉变量语法、只留其中的文字：`{{受众}}` → `受众`，`[请填写]` → `请填写` */
function stripVariableSyntax(text: string): string {
  return text
    .replace(/\{\{\s*([^{}]*?)\s*\}\}/g, '$1')
    .replace(/\[\[\s*([^[\]]*?)\s*\]\]/g, '$1')
    .replace(/\$\{\s*([^{}]*?)\s*\}/g, '$1')
    .replace(/【([^【】]*)】/g, '$1')
    .replace(/\[([^[\]\n]{1,32})\]/g, '$1')
    .replace(/<([^<>\s]{1,32})>/g, '$1')
}

function promptTitle(content: string): string {
  const sentence = firstSentence(content)
  if (VARIABLE_ONLY_RE.test(sentence.trim())) return ''
  const cleaned = stripVariableSyntax(sentence)
    .replace(/\s+/g, ' ')
    .trim()
    // 标题不要句末标点
    .replace(/[。！？!?.…；;，,、：:]+\s*$/u, '')
    .trim()
  if (cleaned === '') return ''
  return cleaned.length > SUGGESTED_TITLE_MAX_CHARS
    ? `${cleaned.slice(0, SUGGESTED_TITLE_MAX_CHARS - 1)}…`
    : cleaned
}

/**
 * 建议标题。kind 决定走命令规则还是 Prompt 规则；
 * 两种规则都认不出来时退回第一行（deriveTitle），与旧行为一致。
 */
export function suggestTitle(content: string, kind: SnippetKind): string {
  const suggested = kind === 'prompt' ? promptTitle(content) : commandTitle(content)
  return suggested !== '' ? suggested : deriveTitle(content)
}
