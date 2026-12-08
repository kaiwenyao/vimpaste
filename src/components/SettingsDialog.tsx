import { Dialog } from './Dialog'
import { EDITOR_MODE_INFOS, FONT_SIZE_MAX, FONT_SIZE_MIN } from '../editor/editorMode'
import type { EditorMode } from '../editor/editorMode'
import { THEMES } from '../theme/themes'
import type { ThemePreference } from '../theme/themes'
import { IconGithub, IconHelp } from './icons'

const REPO_URL = 'https://github.com/kaiwenyao/vimpaste'

export interface SettingsDialogProps {
  open: boolean
  onClose: () => void
  editorMode: EditorMode
  onEditorModeChange: (mode: EditorMode) => void
  fontSize: number
  onFontSizeChange: (size: number) => void
  /** 颜色主题偏好；'system' = 跟随系统 */
  theme: ThemePreference
  onThemeChange: (theme: ThemePreference) => void
  /** 打开快捷键帮助（设置与帮助之间互相可达） */
  onOpenHelp?: () => void
}

/**
 * 设置：外观（颜色主题、字体大小）与键位。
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
      title="设置"
      closeLabel="关闭设置"
      className="dialog-wide"
    >
      <section className="settings-section">
        <h3 className="settings-head">外观</h3>
        <fieldset className="field theme-field">
          <legend className="field-label">颜色主题</legend>
          <div className="theme-options">
            {THEMES.map((t) => (
              <label
                key={t.id}
                className={`theme-option ${theme === t.id ? 'active' : ''}`}
                data-preview={t.id === 'system' ? 'system' : t.id}
              >
                <input
                  type="radio"
                  name="settings-theme"
                  value={t.id}
                  checked={theme === t.id}
                  onChange={() => onThemeChange(t.id)}
                />
                <span className="theme-swatches" aria-hidden="true">
                  <span className="theme-swatch swatch-bg" />
                  <span className="theme-swatch swatch-surface" />
                  <span className="theme-swatch swatch-accent" />
                </span>
                <span className="theme-option-label">{t.label}</span>
              </label>
            ))}
          </div>
          <p className="field-hint">
            「跟随系统」按系统的明暗设置切换；「高对比」加强文字与焦点圈的对比度。
          </p>
        </fieldset>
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
    </Dialog>
  )
}
