import { IconClipboard, IconClose, IconShield } from './icons'

export interface EmptyStateProps {
  isPrompt: boolean
  /** Vim 键位才提示 ]v / [v；普通与 Emacs 键位改成按钮说法 */
  vimKeybindings: boolean
  /** 编辑器为空且停在 Vim Normal 模式：首行说明键位，并给出「切换到普通编辑器」 */
  vimNormal?: boolean
  /** 一键切到普通编辑器键位，并把焦点放回正文 */
  onSwitchToStandard?: () => void
  /** 首次提示是否已被关闭（偏好）；关闭后只剩一句引导 */
  hintDismissed: boolean
  onDismissHint: () => void
  onPaste: () => void
  /** 切换到另一种类型（空白编辑器里直接新建命令 / Prompt） */
  onSwitchKind: () => void
  /** 正在编辑一条已有片段、而正文被清空：说明片段本身还在，并给出两条出路 */
  clearedEntryTitle?: string | null
  onRestoreSaved?: () => void
  onDetachEntry?: () => void
  /** 匿名版 / 未登录：内容不离开这台设备 */
  privacyLabel: string
}

/**
 * 空白编辑器里出现的开始区：只在这里出现，第一次粘贴或输入后让位给正文。
 * 它同时承担「首次使用提示」——不再单独占一条横栏。
 */
export function EmptyState({
  isPrompt,
  vimKeybindings,
  vimNormal = false,
  onSwitchToStandard,
  hintDismissed,
  onDismissHint,
  onPaste,
  onSwitchKind,
  clearedEntryTitle = null,
  onRestoreSaved,
  onDetachEntry,
  privacyLabel,
}: EmptyStateProps) {
  const cleared = clearedEntryTitle !== null
  return (
    <div className="editor-empty">
      <div className="editor-empty-card">
        {vimNormal && (
          <p className="empty-vim">
            {/* 粘贴不写「按 p」：Vim 的 p 贴的是 Vim 自己的寄存器，空文档里什么都没有；
                系统剪贴板走 Ctrl/Cmd+V（见卡片底部那一行） */}
            <span>
              Vim 键位 · 按 <kbd>i</kbd> 开始输入
            </span>
            {onSwitchToStandard && (
              <button type="button" className="link-btn" onClick={onSwitchToStandard}>
                切换到普通编辑器
              </button>
            )}
          </p>
        )}
        <h2 className="empty-title">
          {cleared ? '正文已清空' : isPrompt ? '输入 Prompt' : '粘贴或输入命令'}
        </h2>
        <p className="empty-desc">
          {cleared
            ? `「${clearedEntryTitle}」已保存的内容还在片段库里，没有改动。`
            : isPrompt
              ? '用 {{变量}} 标记需要替换的内容。保存后填好变量，一键复制给 LLM。'
              : '需要替换的变量会自动标出来，跳过去改掉，再整段复制。'}
        </p>

        {cleared ? (
          <div className="empty-actions">
            {onRestoreSaved && (
              <button type="button" className="btn outline" onClick={onRestoreSaved}>
                恢复已保存的内容
              </button>
            )}
            {onDetachEntry && (
              <button type="button" className="btn ghost" onClick={onDetachEntry}>
                改为新建片段
              </button>
            )}
          </div>
        ) : (
          <>
            {!hintDismissed && (
              <p className="empty-hint">
                {isPrompt ? (
                  <>把光标放进正文即可开始输入，长行会自动折行。</>
                ) : vimKeybindings ? (
                  <>
                    粘贴命令 → <kbd>]v</kbd> 跳到下一个变量 → 替换 → 复制
                  </>
                ) : (
                  <>粘贴命令 → 用「下一个占位符」定位变量 → 替换 → 复制</>
                )}
                <button
                  type="button"
                  className="btn ghost icon sm"
                  aria-label="关闭提示"
                  title="不再显示这条提示"
                  onClick={onDismissHint}
                >
                  <IconClose size={12} />
                </button>
              </p>
            )}
            <div className="empty-actions">
              <button type="button" className="btn outline" onClick={onPaste}>
                <IconClipboard size={15} />
                粘贴内容
              </button>
              <button type="button" className="btn ghost" onClick={onSwitchKind}>
                {isPrompt ? '新建命令' : '新建 Prompt'}
              </button>
            </div>
            <p className="empty-paste-tip">
              也可以直接按 <kbd>Ctrl/Cmd+V</kbd> 粘贴
            </p>
          </>
        )}

        <p className="empty-privacy">
          <IconShield size={13} />
          {privacyLabel}
        </p>
      </div>
    </div>
  )
}
