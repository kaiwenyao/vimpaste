import {
  useEffect,
  useInsertionEffect,
  useRef,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react'
import type { ApiCollection } from '../cloud/api'
import { LANGUAGES } from '../detection/language'
import type { LangId } from '../detection/language'
import { fillProgress } from '../detection/variables'
import type { FillField, UnfilledStrategy } from '../detection/variables'
import {
  SNIPPET_NOTE_MAX_CHARS,
  SNIPPET_TITLE_MAX_CHARS,
  type SnippetKind,
} from '../storage/snippets'
import { formatFullTime, formatRelativeTime } from '../utils/time'
import { SNIPPET_LIMIT_LABEL } from './Notice'
import { IconClose } from './icons'

/**
 * 按需打开的面板外壳：桌面上停靠在编辑区右侧（独立滚动），窄屏上是底部浮层。
 * 打开时焦点落进面板（与视线落点一致），关闭时交还给打开它的那个按钮。
 */
export function Panel({
  title,
  label,
  meta,
  onClose,
  initialFocusRef,
  foot,
  className = '',
  framed = true,
  children,
}: {
  title: string
  /** 无障碍名称；默认与标题相同 */
  label?: string
  /** 标题旁的计数（如「已填写 2/6」） */
  meta?: ReactNode
  onClose: () => void
  initialFocusRef?: React.RefObject<HTMLElement | null>
  foot?: ReactNode
  className?: string
  /**
   * framed（默认）：自带标题栏与关闭按钮、自己管理焦点——桌面上停靠在编辑区右侧。
   * framed=false：只有正文与底部操作，放进 Dialog variant="sheet" 里当窄屏的底部面板，
   * 标题栏、焦点进出与 Esc 都由那个 Dialog 负责。
   */
  framed?: boolean
  children: ReactNode
}) {
  const headingRef = useRef<HTMLHeadingElement | null>(null)
  // 打开前记下触发元素（与 Dialog 同理：插入 effect 早于子元素的 autoFocus）
  const triggerRef = useRef<HTMLElement | null>(null)
  useInsertionEffect(() => {
    triggerRef.current =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
  }, [])

  useEffect(() => {
    if (!framed) return
    ;(initialFocusRef?.current ?? headingRef.current)?.focus()
    return () => {
      const trigger = triggerRef.current
      if (trigger && trigger.isConnected) trigger.focus()
    }
    // 只在打开 / 关闭时搬动焦点
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [framed])

  const body = (
    <div
      className="panel-body scroll-y"
      // 软键盘弹起后把正在填的字段滚进可视区
      onFocusCapture={(e) => {
        const field = e.target as HTMLElement
        window.requestAnimationFrame(() => field.scrollIntoView({ block: 'nearest' }))
      }}
    >
      {children}
    </div>
  )

  if (!framed) {
    return (
      <div className={`panel panel-loose ${className}`.trim()}>
        {body}
        {foot && <footer className="panel-foot">{foot}</footer>}
      </div>
    )
  }

  return (
    <section className={`panel ${className}`.trim()} aria-label={label ?? title}>
      <header className="panel-head">
        <h2 className="panel-title" tabIndex={-1} ref={headingRef}>
          {title}
        </h2>
        {meta && <span className="panel-meta">{meta}</span>}
        <button type="button" className="btn ghost icon" aria-label="关闭面板" onClick={onClose}>
          <IconClose size={13} />
        </button>
      </header>
      {body}
      {foot && <footer className="panel-foot">{foot}</footer>}
    </section>
  )
}

/**
 * 失焦或回车才提交的输入框。
 * onLive：每次按键都同步给上层（新片段草稿）；
 * 只给 onCommit：按键先留在本地草稿里，失焦 / 回车时一次提交（已保存片段的属性是立即入库的）。
 */
function CommitInput({
  value,
  onLive,
  onCommit,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & {
  value: string
  onLive?: (value: string) => void
  onCommit?: (value: string) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <input
      {...rest}
      className={`input ${rest.className ?? ''}`.trim()}
      value={draft ?? value}
      onChange={(e) => {
        if (onLive) onLive(e.target.value)
        else setDraft(e.target.value)
      }}
      onBlur={() => {
        if (draft === null) return
        setDraft(null)
        onCommit?.(draft)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          e.currentTarget.blur()
        }
      }}
    />
  )
}

export function PropertiesPanel({
  kind,
  onKindChange,
  title,
  onTitleLive,
  onTitleCommit,
  note,
  onNoteLive,
  onNoteCommit,
  tags,
  onTagsLive,
  onTagsCommit,
  collections,
  collectionId,
  onCollectionChange,
  createdAt,
  updatedAt,
  langId,
  languageIds,
  manualLanguage = false,
  onLanguageChange,
  onLanguageAuto,
  contentChars,
  overLimit,
  evictionNote,
  onClose,
  framed = true,
}: {
  /** 类型在草稿阶段就能切换，并保留正文；已保存片段改类型会立即入库 */
  kind: SnippetKind
  onKindChange: (kind: SnippetKind) => void
  title: string
  onTitleLive?: (title: string) => void
  onTitleCommit?: (title: string) => void
  note: string
  onNoteLive?: (note: string) => void
  onNoteCommit?: (note: string) => void
  /** 逗号分隔的标签草稿 */
  tags: string
  onTagsLive?: (tags: string) => void
  onTagsCommit?: (tags: string) => void
  collections: ApiCollection[]
  collectionId: number | null
  onCollectionChange: (collectionId: number | null) => void
  createdAt?: number
  updatedAt?: number
  /** 片段的语言；不传则面板里没有语言这一项 */
  langId?: LangId
  /** 可选的语言范围（Prompt 只有「纯文本 / Markdown」）；不传则列出全部语言 */
  languageIds?: readonly LangId[]
  /** 用户手动选过语言（否则是自动识别） */
  manualLanguage?: boolean
  onLanguageChange?: (id: LangId) => void
  /** 回到自动识别；Prompt 不做语言识别，不传就没有这个入口 */
  onLanguageAuto?: () => void
  contentChars: number
  /** 超过单条上限：这里直接说明保存会被拒绝 */
  overLimit: boolean
  /** 片段库已满时的说明（会清退哪一条 / 全部置顶所以不清退）；未满为 null */
  evictionNote: string | null
  onClose: () => void
  framed?: boolean
}) {
  return (
    <Panel title="属性" onClose={onClose} className="props-panel" framed={framed}>
      <div className="field">
        <label className="field-label" htmlFor="prop-kind">
          类型
        </label>
        <select
          id="prop-kind"
          className="select"
          aria-label="片段类型"
          value={kind}
          onChange={(e) => onKindChange(e.target.value === 'prompt' ? 'prompt' : 'command')}
        >
          <option value="command">命令</option>
          <option value="prompt">Prompt</option>
        </select>
      </div>
      {langId !== undefined && (
        <div className="field">
          <label className="field-label" htmlFor="prop-lang">
            语言
          </label>
          <select
            id="prop-lang"
            className="select"
            aria-label="语言"
            value={langId}
            onChange={(e) => onLanguageChange?.(e.target.value as LangId)}
          >
            {(languageIds === undefined
              ? LANGUAGES
              : languageIds.flatMap((id) => LANGUAGES.filter((l) => l.id === id))
            ).map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
          {manualLanguage && onLanguageAuto && (
            <button type="button" className="btn ghost sm" onClick={onLanguageAuto}>
              恢复自动识别
            </button>
          )}
        </div>
      )}
      <div className="field">
        <label className="field-label" htmlFor="prop-title">
          标题
        </label>
        <CommitInput
          id="prop-title"
          aria-label="片段标题"
          placeholder="留空则取第一行"
          maxLength={SNIPPET_TITLE_MAX_CHARS}
          value={title}
          onLive={onTitleLive}
          onCommit={onTitleCommit}
        />
      </div>
      <div className="field">
        <label className="field-label" htmlFor="prop-note">
          备注
        </label>
        <CommitInput
          id="prop-note"
          aria-label="片段备注"
          placeholder="这个片段是做什么的（可选）"
          maxLength={SNIPPET_NOTE_MAX_CHARS}
          value={note}
          onLive={onNoteLive}
          onCommit={onNoteCommit}
        />
      </div>
      <div className="field">
        <label className="field-label" htmlFor="prop-tags">
          标签
        </label>
        <CommitInput
          id="prop-tags"
          aria-label="标签（逗号分隔）"
          placeholder="标签，逗号分隔"
          value={tags}
          onLive={onTagsLive}
          onCommit={onTagsCommit}
        />
      </div>
      {collections.length > 0 && (
        <div className="field">
          <label className="field-label" htmlFor="prop-collection">
            收藏夹
          </label>
          <select
            id="prop-collection"
            className="select"
            aria-label="所属收藏夹"
            value={collectionId ?? ''}
            onChange={(e) =>
              onCollectionChange(e.target.value === '' ? null : Number(e.target.value))
            }
          >
            <option value="">未分类</option>
            {collections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {createdAt !== undefined && updatedAt !== undefined && (
        <dl className="props-times">
          <div>
            <dt>创建</dt>
            <dd title={formatFullTime(createdAt)}>{formatRelativeTime(createdAt)}</dd>
          </div>
          <div>
            <dt>更新</dt>
            <dd title={formatFullTime(updatedAt)}>{formatRelativeTime(updatedAt)}</dd>
          </div>
        </dl>
      )}

      <p className={`field-hint limit-line ${overLimit ? 'over' : ''}`}>
        {overLimit ? (
          <>
            当前 {contentChars.toLocaleString('en-US')} 字符，超过单条上限 {SNIPPET_LIMIT_LABEL}{' '}
            字符，
            <strong> 这条内容无法保存到片段库</strong>。仍可复制或下载。
          </>
        ) : (
          <>
            单条上限 {SNIPPET_LIMIT_LABEL} 字符 · 当前 {contentChars.toLocaleString('en-US')}
          </>
        )}
      </p>
      {evictionNote !== null && <p className="field-hint warn-line">{evictionNote}</p>}
    </Panel>
  )
}

export type FillCopyState = { state: 'idle' | 'ok' } | { state: 'err'; text: string }

/**
 * 「填充变量」面板：命令占位符与 Prompt 变量共用（ui-ux-optimization.md 第 4、5 项）。
 * - 相同的占位文本合并成一个字段：填一次，正文里所有出现位置一起替换；
 * - 「填充并复制」只影响复制出去的内容，编辑器里的原文永远不动；
 * - 允许部分填写：还有未填字段时就地选择「保留原占位符」或「留空」；
 * - 聚焦某个字段时，正文里这个字段的所有出现位置一起高亮（onFieldFocus）。
 */
export function VariablesPanel({
  fields,
  values,
  onChange,
  previewText,
  fillState,
  onFillAndCopy,
  onCopyTemplate,
  onOpenInEditor,
  unfilledStrategy,
  onUnfilledStrategyChange,
  onFieldFocus,
  focusRequest,
  remember,
  onRememberChange,
  hasMemory,
  onClearMemory,
  onClose,
  framed = true,
  firstFieldRef,
}: {
  /** 字段列表：相同占位文本已合并（见 detection/variables.ts） */
  fields: FillField[]
  values: Record<string, string>
  onChange: (key: string, value: string) => void
  /** 填充后的文本（未填字段按当前策略处理），用于复制前预览 */
  previewText: string
  /** 最近一次「填充并复制」的实际结果：err 时带着替换后的文本供手动复制 */
  fillState: FillCopyState
  onFillAndCopy: () => void
  onCopyTemplate: () => void
  /** 片段库里打开时提供：跳到编辑器继续填（编辑器里没有这一步） */
  onOpenInEditor?: () => void
  /** 未填字段的处理方式（记在非敏感偏好里） */
  unfilledStrategy: UnfilledStrategy
  onUnfilledStrategyChange: (strategy: UnfilledStrategy) => void
  /** 聚焦 / 失焦某个字段：正文里高亮它的全部出现位置 */
  onFieldFocus?: (key: string | null) => void
  /** 打开面板时要把焦点交给哪个字段（通常是第一个未填的）；seq 变化即重新聚焦 */
  focusRequest?: { key: string | null; seq: number }
  /** 是否在这台设备记住填过的值（默认关闭） */
  remember: boolean
  onRememberChange: (remember: boolean) => void
  hasMemory: boolean
  onClearMemory: () => void
  onClose: () => void
  framed?: boolean
  /** 第一个字段输入框：窄屏面板打开时由 Dialog 把焦点交给它 */
  firstFieldRef?: React.RefObject<HTMLInputElement | null>
}) {
  const { filled, unfilled } = fillProgress(fields, values)
  const filledText = fillState.state === 'err' ? fillState.text : ''
  const copied = fillState.state === 'ok'
  const inputRefs = useRef(new Map<string, HTMLInputElement>())

  // 打开面板（或主按钮要求聚焦某个未填字段）时把焦点交给它
  useEffect(() => {
    const wanted = focusRequest?.key ?? null
    const target =
      (wanted !== null ? inputRefs.current.get(wanted) : null) ??
      firstFieldRef?.current ??
      inputRefs.current.get(fields[0]?.key ?? '')
    target?.focus()
    // 只在请求变化时搬动焦点，不打断正在输入的字段
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest?.seq])

  return (
    <Panel
      title="填充变量"
      meta={`已填写 ${filled}/${fields.length}`}
      onClose={onClose}
      initialFocusRef={firstFieldRef}
      className="varfill"
      framed={framed}
      foot={
        <>
          {onOpenInEditor && (
            <button type="button" className="btn ghost" onClick={onOpenInEditor}>
              在编辑器中打开
            </button>
          )}
          <button type="button" className="btn ghost" onClick={onCopyTemplate}>
            复制原模板
          </button>
          <button
            type="button"
            className={`btn ${copied ? 'success' : 'primary'}`}
            aria-label="填充并复制"
            title="替换已填的变量后复制，原文不变"
            onClick={onFillAndCopy}
          >
            {copied ? '已复制' : '填充并复制'}
          </button>
        </>
      }
    >
      {/* 底部面板的标题栏不带计数，这里补上完成度 */}
      {!framed && (
        <p className="panel-meta-inline">
          已填写 {filled}/{fields.length}
        </p>
      )}

      {fields.map((field, i) => (
        <label key={field.key} className="field">
          <span className="field-label var-name">{field.label}</span>
          <input
            ref={(el) => {
              if (el) inputRefs.current.set(field.key, el)
              else inputRefs.current.delete(field.key)
              if (i === 0 && firstFieldRef) {
                firstFieldRef.current = el
              }
            }}
            type="text"
            className="input"
            aria-label={`变量 ${field.label} 的值`}
            value={values[field.key] ?? ''}
            onChange={(e) => onChange(field.key, e.target.value)}
            onFocus={() => onFieldFocus?.(field.key)}
            onBlur={() => onFieldFocus?.(null)}
          />
          <span className="field-hint var-occurrences">出现 {field.occurrences.length} 次</span>
        </label>
      ))}

      {/* 还有未填字段：就地选择怎么处理（选择记进偏好，不记任何值） */}
      {unfilled.length > 0 && (
        <fieldset className="choice-group unfilled-choice">
          <legend className="field-label">
            还有 {unfilled.length} 个没填，复制时
          </legend>
          <label className="choice">
            <input
              type="radio"
              name="unfilled-strategy"
              value="keep"
              checked={unfilledStrategy === 'keep'}
              onChange={() => onUnfilledStrategyChange('keep')}
            />
            <span className="choice-text">
              <span className="choice-label">保留原占位符</span>
              <span className="choice-desc">没填的地方原样复制出去。</span>
            </span>
          </label>
          <label className="choice">
            <input
              type="radio"
              name="unfilled-strategy"
              value="blank"
              checked={unfilledStrategy === 'blank'}
              onChange={() => onUnfilledStrategyChange('blank')}
            />
            <span className="choice-text">
              <span className="choice-label">留空</span>
              <span className="choice-desc">没填的地方复制成空串。</span>
            </span>
          </label>
        </fieldset>
      )}

      {/* 复制前可预览：未填写的字段按当前策略处理 */}
      <details className="panel-details">
        <summary>预览替换结果</summary>
        <pre className="fill-preview">{previewText}</pre>
      </details>

      <div className="panel-group">
        <label className="switch">
          <input
            type="checkbox"
            role="switch"
            aria-label="在这台设备记住填写的值"
            checked={remember}
            onChange={(e) => onRememberChange(e.target.checked)}
          />
          <span>在这台设备记住填写的值</span>
        </label>
        <p className="field-hint">只保存在这台设备的浏览器里，不会同步到服务器。</p>
        {remember && hasMemory && (
          <button type="button" className="btn ghost sm" onClick={onClearMemory}>
            清除记住的值
          </button>
        )}
      </div>

      {fillState.state === 'err' && (
        <div className="panel-error" role="alert">
          <p>复制失败，剪贴板没有写入。已填的值都还在，可以重试，或手动复制下面的结果。</p>
          <button type="button" className="btn outline sm" onClick={onFillAndCopy}>
            重试
          </button>
          <textarea
            className="input manual-copy"
            aria-label="替换后的内容"
            readOnly
            value={filledText}
            onFocus={(e) => e.currentTarget.select()}
          />
        </div>
      )}
    </Panel>
  )
}
