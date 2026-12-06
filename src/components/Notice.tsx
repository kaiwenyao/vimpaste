import { IconCheck, IconClose } from './icons'

export interface NoticeAction {
  label: string
  onClick: () => void
}

export interface NoticeState {
  /** 播报主句：读屏只念这一句 */
  text: string
  kind: 'ok' | 'info' | 'err'
  /** 仅供视觉的补充（字符数、是否入库），不进读屏播报 */
  note?: string
  /** 就地的后续动作（撤销、查看回收站、重试…） */
  actions?: NoticeAction[]
  /** true = 不自动消失，直到用户处理或关闭（需要用户行动的反馈才用） */
  sticky?: boolean
  /** true = 切换页面时不清掉（换页后仍然有用的反馈，如删除后的「撤销 / 查看回收站」） */
  keepOnNavigate?: boolean
}

/**
 * 浮动反馈条：复制与保存的结果「浮在边缘」，出现与消失都不改变正文的高度。
 * 它是页面里唯一的 role="status" 播报源——按钮文字与这里由同一个实际结果驱动，不会各说各话。
 */
export function Notice({ notice, onDismiss }: { notice: NoticeState; onDismiss: () => void }) {
  return (
    <div className={`notice ${notice.kind}`} data-placement="floating">
      <span className="notice-mark" aria-hidden="true">
        {notice.kind === 'err' ? <IconClose size={12} /> : <IconCheck size={12} />}
      </span>
      <span className="notice-text" role="status">
        {notice.text}
      </span>
      {notice.note && (
        <span className="notice-note" aria-hidden="true">
          {notice.note}
        </span>
      )}
      {notice.actions?.map((action) => (
        <button
          key={action.label}
          type="button"
          className="btn outline sm"
          onClick={() => {
            onDismiss()
            action.onClick()
          }}
        >
          {action.label}
        </button>
      ))}
      {notice.sticky && (
        <button
          type="button"
          className="btn ghost icon sm"
          aria-label="关闭提示"
          onClick={onDismiss}
        >
          <IconClose size={12} />
        </button>
      )}
    </div>
  )
}

export interface SaveFailure {
  reason: 'too-long' | 'storage' | 'empty' | 'full'
  /** 保存失败那一刻的字符数（用于解释超限） */
  chars: number
}

export const SNIPPET_LIMIT_LABEL = '100,000'

/**
 * 保存失败的常驻提示：贴在编辑区底部，不挤动正文。
 * 内容还在编辑器里（草稿没有被丢），所以这里直接给出「复制 / 下载 / 重试」三条出路，
 * 并说清楚为什么没存上。
 */
export function SaveAlert({
  failure,
  onRetry,
  onCopy,
  onDownload,
  onDismiss,
}: {
  failure: SaveFailure
  onRetry: () => void
  onCopy: () => void
  onDownload: () => void
  onDismiss: () => void
}) {
  return (
    <div className="editor-alert" role="alert">
      <div className="editor-alert-text">
        <strong>没能保存到片段库</strong>
        <span>
          {failure.reason === 'too-long'
            ? `内容 ${failure.chars.toLocaleString('en-US')} 字符，超过单条上限 ${SNIPPET_LIMIT_LABEL} 字符。`
            : failure.reason === 'empty'
              ? '编辑器是空的，没有可保存的内容。'
              : failure.reason === 'full'
                ? '片段库已满，而且每一条都已置顶，没有可以腾出位置的条目。请先取消置顶，或删除一条。'
                : '本机浏览器存储写入失败（通常是空间已满或被禁用）。'}
        </span>
        <span className="editor-alert-note">内容还在编辑器里，没有丢。</span>
      </div>
      <div className="editor-alert-actions">
        <button type="button" className="btn outline sm" onClick={onCopy}>
          复制内容
        </button>
        <button type="button" className="btn outline sm" onClick={onDownload}>
          下载为文件
        </button>
        {failure.reason === 'storage' && (
          <button type="button" className="btn primary sm" onClick={onRetry}>
            重试保存
          </button>
        )}
        <button
          type="button"
          className="btn ghost icon sm"
          aria-label="关闭保存失败提示"
          onClick={onDismiss}
        >
          <IconClose size={12} />
        </button>
      </div>
    </div>
  )
}
