import { useMemo, useRef, useState } from 'react'
import { Dialog } from './Dialog'
import { VariablesPanel } from './EditorPanels'
import type { FillCopyState } from './EditorPanels'
import type { Snippet } from '../storage/snippets'
import { copyText } from '../utils/clipboard'
import { fillContent, fillFields } from '../utils/fill'
import type { UnfilledStrategy } from '../detection/variables'
import { lastVarValues, rememberVarValues } from '../utils/varfill'

export interface SnippetFillDialogProps {
  /** 要填充的已保存片段：只读它的正文，绝不改写 */
  entry: Snippet
  /** 桌面是居中弹窗，窄屏是贴底面板（软键盘出现时仍能继续填） */
  variant?: 'center' | 'sheet'
  /** 是否在这台设备记住填写的值（偏好，默认关闭） */
  remember: boolean
  onRememberChange: (remember: boolean) => void
  hasMemory: boolean
  onClearMemory: () => void
  /** 未填字段的处理方式（与编辑器共用同一份偏好） */
  unfilledStrategy?: UnfilledStrategy
  onUnfilledStrategyChange?: (strategy: UnfilledStrategy) => void
  onClose: () => void
  /** 填充并复制成功：带上实际写进剪贴板的文本，由调用方决定怎么播报 */
  onCopied: (text: string) => void
  /** 复制原模板（不替换任何占位符） */
  onCopyTemplate: () => void
  /** 记住的值写进本机之后：调用方刷新「清除记住的值」入口 */
  onRemembered?: () => void
}

/**
 * 「填充并复制」对话框：片段库与快速取用面板共用。
 *
 * 与编辑器里的「填充变量」面板同一套表单与约定——填的值只影响复制出去的内容，
 * 模板原文与已保存的片段都不动；复制结果以实际写入剪贴板为准，失败时保留已填的值。
 */
export function SnippetFillDialog({
  entry,
  variant = 'center',
  remember,
  onRememberChange,
  hasMemory,
  onClearMemory,
  unfilledStrategy,
  onUnfilledStrategyChange,
  onClose,
  onCopied,
  onCopyTemplate,
  onRemembered,
}: SnippetFillDialogProps) {
  const kind = entry.kind ?? 'command'
  const fields = useMemo(() => fillFields(kind, entry.content), [kind, entry.content])
  const [values, setValues] = useState<Record<string, string>>(() =>
    lastVarValues(
      entry.id,
      fields.map((f) => f.key),
    ),
  )
  const [fillState, setFillState] = useState<FillCopyState>({ state: 'idle' })
  const [localStrategy, setLocalStrategy] = useState<UnfilledStrategy>('keep')
  const activeStrategy = unfilledStrategy ?? localStrategy
  const changeStrategy = onUnfilledStrategyChange ?? setLocalStrategy
  const firstFieldRef = useRef<HTMLInputElement | null>(null)

  const handleFillAndCopy = async () => {
    const filled = fillContent(kind, entry.content, values, activeStrategy)
    const channel = await copyText(filled)
    if (channel === 'failed') {
      // 剪贴板没写进去：已填的值原样留着，给出可重试与可手动复制的替换结果
      setFillState({ state: 'err', text: filled })
      return
    }
    if (remember) {
      rememberVarValues(entry.id, values)
      onRemembered?.()
    }
    setFillState({ state: 'ok' })
    onCopied(filled)
  }

  return (
    <Dialog
      open
      onClose={onClose}
      variant={variant}
      title={`填充并复制「${entry.title}」`}
      initialFocusRef={firstFieldRef}
    >
      <VariablesPanel
        framed={false}
        fields={fields}
        values={values}
        onChange={(key, value) => {
          setValues((prev) => ({ ...prev, [key]: value }))
          // 继续填写就复位「已复制」：它不能停留在已经变了的结果上
          setFillState((prev) => (prev.state === 'ok' ? { state: 'idle' } : prev))
        }}
        previewText={fillContent(kind, entry.content, values, activeStrategy)}
        fillState={fillState}
        onFillAndCopy={() => void handleFillAndCopy()}
        onCopyTemplate={onCopyTemplate}
        unfilledStrategy={activeStrategy}
        onUnfilledStrategyChange={changeStrategy}
        remember={remember}
        onRememberChange={onRememberChange}
        hasMemory={hasMemory}
        onClearMemory={onClearMemory}
        onClose={onClose}
        firstFieldRef={firstFieldRef}
      />
    </Dialog>
  )
}
