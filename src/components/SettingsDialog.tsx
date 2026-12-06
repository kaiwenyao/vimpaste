import { Dialog } from './Dialog'
import { EDITOR_MODE_INFOS, FONT_SIZE_MAX, FONT_SIZE_MIN } from '../editor/editorMode'
import type { EditorMode } from '../editor/editorMode'
import { THEMES } from '../theme/themes'
import type { ThemeId } from '../theme/themes'
import { IconGithub, IconHelp } from './icons'

const REPO_URL = 'https://github.com/kaiwenyao/vimpaste'

export interface SettingsDialogProps {
  open: boolean
  onClose: () => void
  editorMode: EditorMode
  onEditorModeChange: (mode: EditorMode) => void
  fontSize: number
  onFontSizeChange: (size: number) => void
  theme: ThemeId
  onThemeChange: (theme: ThemeId) => void
  /** 打开快捷键帮助（设置与帮助之间互相可达） */
  onOpenHelp?: () => void
}

/**
 * 编辑器设置：外观（颜色主题、字体大小）与键位。
 * 字体大小的滑块旁边就是一行等宽预览——调到多大，不用关掉对话框去找。
 */
export function SettingsDialog({
  open,
  onClose,
  editorMode,
  onEditorModeChange,
  fontSize,
  onFontSizeChange,
  theme,
  onThemeChange,
  onOpenHelp,
}: SettingsDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="编辑器设置"
      closeLabel="关闭设置"
      className="dialog-wide"
    >
      <section className="settings-section">
        <h3 className="settings-head" id="settings-theme-label">
          外观
        </h3>
        <div className="field">
          <label className="field-label" htmlFor="settings-theme">
            颜色主题
          </label>
          <select
            id="settings-theme"
            className="select"
            value={theme}
            onChange={(e) => onThemeChange(e.target.value as ThemeId)}
          >
            {THEMES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
          <p className="field-hint">深色跟随系统；「高对比」加强文字与焦点圈的对比度。</p>
        </div>
        <div className="field">
          <label className="field-label" htmlFor="settings-font">
            字体大小
          </label>
          <div className="font-size-row">
            <input
              id="settings-font"
              type="range"
              min={FONT_SIZE_MIN}
              max={FONT_SIZE_MAX}
              step={1}
              value={fontSize}
              aria-describedby="settings-font-value"
              onChange={(e) => onFontSizeChange(Number(e.target.value))}
            />
            <output id="settings-font-value" className="font-size-value">
              {fontSize}px
            </output>
          </div>
          <pre className="font-preview" aria-hidden="true">
            <span className="font-preview-ln">1</span>
            curl -s https://example.com/api | jq '.data[]'
          </pre>
        </div>
      </section>

      <section className="settings-section">
        <h3 className="settings-head" id="settings-mode-label">
          键位
        </h3>
        <div role="radiogroup" aria-label="编辑器键位" className="mode-options">
          {EDITOR_MODE_INFOS.map((info) => (
            <label
              key={info.id}
              className={`mode-option ${editorMode === info.id ? 'active' : ''}`}
            >
              <input
                type="radio"
                name="editor-mode"
                value={info.id}
                checked={editorMode === info.id}
                onChange={() => onEditorModeChange(info.id)}
              />
              <span className="mode-option-text">
                <span className="mode-option-label">{info.label}</span>
                <span className="mode-option-desc">{info.description}</span>
              </span>
            </label>
          ))}
        </div>
        <p className="field-hint">
          Emacs 模式提供 Ctrl-a/e/k/b/f 等 readline 键位；Vim 模式下 ]v / [v 跳转占位符。
        </p>
      </section>

      <footer className="settings-foot">
        {onOpenHelp && (
          <button type="button" className="btn outline" onClick={onOpenHelp}>
            <IconHelp size={14} />
            快捷键帮助
          </button>
        )}
        <a
          className="btn ghost"
          href={REPO_URL}
          target="_blank"
          rel="noreferrer noopener"
          aria-label="VimPaste 在 GitHub 上（新窗口打开）"
        >
          <IconGithub size={14} />
          <span aria-hidden="true">GitHub</span>
        </a>
        <span className="spacer" />
        <span className="settings-note">偏好只保存在这台设备的浏览器里。</span>
      </footer>
      <p className="help-note font-license">
        界面字体 Inter 与 JetBrains Mono 以 SIL Open Font License 1.1
        授权，随构建产物一并发布，不从第三方服务器加载。
      </p>
    </Dialog>
  )
}
