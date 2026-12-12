import type { ReactNode } from 'react'
import type { LangId } from '../detection/language'
import { SnippetPreview } from './SnippetPreview'

/**
 * 只读预览（回收站和分享页）：标题、一行元信息、正文全文与给定的动作。
 * 正文复用片段库同一套只读 CodeMirror 预览（语法高亮、占位符装饰、字号与折行），
 * 没有任何会改数据的入口——动作由调用方传进来（恢复 / 彻底删除）。
 */
export function ReadOnlySnippet({
  label = '回收站内容',
  title,
  content,
  isPrompt = false,
  langId = 'plaintext',
  wrap = true,
  note,
  meta,
  actions,
}: {
  label?: string
  title: string
  content: string
  isPrompt?: boolean
  langId?: LangId
  wrap?: boolean
  note?: string
  meta: ReactNode
  actions?: ReactNode
}) {
  const kind = isPrompt ? 'prompt' : 'command'
  return (
    <article className="detail detail-embedded" aria-label={`${label}「${title}」`}>
      <header className="detail-head">
        <div className="detail-heading">
          <h1 className="detail-title" title={title}>
            {title}
          </h1>
          {actions && <div className="detail-actions">{actions}</div>}
        </div>
        <p className="detail-meta">{meta}</p>
        {note && <p className="detail-note">{note}</p>}
      </header>
      <section className="detail-body-wrap" aria-label="片段内容">
        <div className="detail-body" tabIndex={0}>
          <SnippetPreview content={content} kind={kind} langId={langId} wrap={wrap} />
        </div>
      </section>
    </article>
  )
}
