import type { EditorMode } from '../editor/editorMode'
import { IconShield } from './icons'

export interface StatusBarProps {
  editorMode: EditorMode
  vimMode: string | null
  line: number
  col: number
  chars: number
  /** prompt 类型：显示字数 + 预估 token，替代字符数 */
  isPrompt?: boolean
  words?: number
  tokensEstimate?: number
  /**
   * 当前这份内容的保存状态（只说这一条草稿 / 片段，不混入全库同步）：
   * draft=新片段还没保存；unsaved=已有片段有未保存的修改；saved=与已保存内容一致。
   */
  saveState?: 'draft' | 'unsaved' | 'saved'
  /** 登录版：已保存片段的去向（仅本机 / 待同步 / 已同步 / 同步失败） */
  entrySync?: string | null
  /** 匿名版 / 未登录：右下角常驻的隐私说明 */
  privacyLabel?: string | null
}

const MODE_CLASS: Record<string, string> = {
  NORMAL: 'normal',
  INSERT: 'insert',
  VISUAL: 'visual',
  'V-LINE': 'visual',
  'V-BLOCK': 'visual',
  COMMAND: 'command',
  REPLACE: 'replace',
}

/**
 * 状态栏（桌面 30px / 窄屏 28px）：模式、光标位置、计数，以及当前内容的保存状态。
 * 全库同步情况不在这里——它放进账号菜单，不和「这一条」混为一谈。
 */
export function StatusBar({
  editorMode,
  vimMode,
  line,
  col,
  chars,
  isPrompt,
  words,
  tokensEstimate,
  saveState,
  entrySync,
  privacyLabel,
}: StatusBarProps) {
  const mode = editorMode === 'vim' ? (vimMode ?? 'NORMAL') : null
  const offMode = editorMode === 'emacs' ? 'emacs' : 'off'
  const offLabel = editorMode === 'emacs' ? 'EMACS' : '—'

  let stateLabel: string | null = null
  let stateTone = 'clean'
  if (saveState === 'draft') {
    stateLabel = '本机草稿'
    stateTone = 'draft'
  } else if (saveState === 'unsaved') {
    stateLabel = '未保存'
    stateTone = 'dirty'
  } else if (saveState === 'saved') {
    stateLabel = entrySync ? `已保存 · ${entrySync}` : '已保存'
  }

  return (
    <footer className="statusbar">
      <span
        className={`mode-badge mode-${mode ? (MODE_CLASS[mode] ?? 'normal') : offMode}`}
        aria-label={`编辑器模式：${mode ?? offLabel}`}
      >
        {mode ?? offLabel}
      </span>
      <span className="status-item">
        行 {line} · 列 {col}
      </span>
      {isPrompt ? (
        <>
          <span className="status-item status-detail">{words ?? 0} 字</span>
          <span className="status-item status-detail" title="按字符数 / 4 粗略估算">
            约 {tokensEstimate ?? 0} tokens（估算）
          </span>
        </>
      ) : (
        <span className="status-item status-detail">{chars} 字符</span>
      )}
      <span className="spacer" />
      {privacyLabel && (
        <span className="privacy">
          <IconShield size={12} />
          <span>{privacyLabel}</span>
        </span>
      )}
      {stateLabel && (
        <span className={`save-state ${stateTone}`}>
          <span className="save-state-dot" aria-hidden="true" />
          {stateLabel}
        </span>
      )}
    </footer>
  )
}
