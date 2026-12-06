import { EDITOR_MODE_INFOS } from '../editor/editorMode'
import type { EditorMode } from '../editor/editorMode'
import { Menu } from './Menu'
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
  /** 切换键位（模式徽标点开就是三种键位的单选菜单） */
  onEditorModeChange?: (mode: EditorMode) => void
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
 * 状态栏（桌面 30px / 窄屏 28px）：模式、光标位置、计数与隐私徽标。
 * 「这一条存没存、同步没同步」只在上下文栏显示一次，全库同步情况在账号菜单里，都不在这里。
 * 模式徽标是一枚按钮：点开就能换键位，不必进设置。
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
  onEditorModeChange,
  privacyLabel,
}: StatusBarProps) {
  const mode = editorMode === 'vim' ? (vimMode ?? 'NORMAL') : null
  const offMode = editorMode === 'emacs' ? 'emacs' : 'off'
  const offLabel = editorMode === 'emacs' ? 'EMACS' : '—'

  return (
    <footer className="statusbar">
      <Menu
        label={`编辑器模式：${mode ?? offLabel}`}
        menuLabel="编辑器键位"
        triggerTitle="切换编辑器键位"
        triggerClassName={`mode-badge mode-${mode ? (MODE_CLASS[mode] ?? 'normal') : offMode}`}
        trigger={mode ?? offLabel}
        align="start"
        entries={EDITOR_MODE_INFOS.map((info) => ({
          type: 'radio' as const,
          label: info.label,
          checked: editorMode === info.id,
          onSelect: () => onEditorModeChange?.(info.id),
        }))}
      />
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
    </footer>
  )
}
