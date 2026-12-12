import { useEffect, useMemo, useRef, useState } from 'react'
import { cloudApi, type ShareLink } from '../cloud/api'
import { findSuspectedSecrets } from '../detection/secrets'
import type { Snippet } from '../storage/snippets'
import { copyText } from '../utils/clipboard'
import { formatFullTime } from '../utils/time'
import { Dialog } from './Dialog'
import { IconCopy } from './icons'

interface ShareDialogProps {
  entry: Snippet
  runWithReauth: <T>(operation: () => Promise<T>) => Promise<T>
  onClose: () => void
}

export function ShareDialog({ entry, runWithReauth, onClose }: ShareDialogProps) {
  const [share, setShare] = useState<ShareLink | null>()
  const [password, setPassword] = useState('')
  const tooShort = password !== '' && [...password.trim()].length < 8
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [copied, setCopied] = useState(false)
  const [confirmRevoke, setConfirmRevoke] = useState(false)
  const linkRef = useRef<HTMLInputElement>(null)
  const link = share ? `${location.origin}/share#${share.token}` : ''
  const sensitive = useMemo(
    () => findSuspectedSecrets(entry.title + '\n' + entry.content).length > 0,
    [entry],
  )

  useEffect(() => {
    let disposed = false
    void runWithReauth(() => cloudApi.share(entry.id)).then(
      (result) => {
        if (!disposed) setShare(result)
      },
      (err: Error) => {
        if (!disposed) setError(err.message)
      },
    )
    return () => {
      disposed = true
    }
  }, [entry.id, runWithReauth, attempt])

  async function update() {
    setError('')
    setBusy(true)
    try {
      if (share) {
        await runWithReauth(() => cloudApi.revokeShare(entry.id, share.token))
        setShare(null)
        setConfirmRevoke(false)
        setCopied(false)
      } else {
        const result = await runWithReauth(() =>
          cloudApi.createShare(entry.id, entry.updatedAt, password || undefined),
        )
        setShare(result)
        setPassword('')
      }
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function copy() {
    setError('')
    if ((await copyText(link)) === 'failed') {
      linkRef.current?.select()
      setError('复制失败，请手动复制链接')
    } else {
      setCopied(true)
    }
  }

  return (
    <Dialog open title="分享片段" onClose={onClose}>
      <div className="account-form">
        {share === undefined ? (
          error ? (
            <button
              className="btn outline"
              onClick={() => {
                setError('')
                setAttempt(attempt + 1)
              }}
            >
              重试
            </button>
          ) : (
            <p role="status" className="confirm-text">
              正在读取分享状态…
            </p>
          )
        ) : share ? (
          <>
            <p className="confirm-text">
              {share.hasPassword
                ? '已设置访问密码，请将密码单独发给对方。'
                : '任何拿到链接的人都能查看和复制原文。'}
            </p>
            <label className="account-field">
              分享链接
              <input
                ref={linkRef}
                className="input"
                value={link}
                readOnly
                onFocus={(e) => e.currentTarget.select()}
              />
            </label>
            <p className="field-hint">
              生成于 {formatFullTime(share.createdAt)}。
              {share.current
                ? '如需更改密码，请先撤销再生成。'
                : '原文已修改，链接仍显示旧版。分享新版请先撤销再生成。'}
            </p>
            {confirmRevoke ? (
              <>
                <p className="confirm-text">撤销后，此链接将永久失效。</p>
                <div className="account-actions">
                  <button
                    className="btn ghost"
                    disabled={busy}
                    onClick={() => setConfirmRevoke(false)}
                  >
                    取消
                  </button>
                  <button className="btn destructive" disabled={busy} onClick={() => void update()}>
                    确认撤销
                  </button>
                </div>
              </>
            ) : (
              <div className="account-actions">
                <button
                  className="btn destructive"
                  disabled={busy}
                  onClick={() => setConfirmRevoke(true)}
                >
                  撤销链接
                </button>
                <button className="btn primary" onClick={() => void copy()}>
                  <IconCopy />
                  {copied ? '已复制' : '复制链接'}
                </button>
              </div>
            )}
          </>
        ) : (
          <form
            className="account-form"
            onSubmit={(event) => {
              event.preventDefault()
              if (!busy && !tooShort) void update()
            }}
          >
            <strong className="truncate" title={entry.title}>
              {entry.title}
            </strong>
            <p className="confirm-text">
              分享当前标题和正文，不含备注和标签。之后的修改不会同步到链接。
            </p>
            {sensitive && <p className="warn-note">检测到疑似密钥，请确认已移除敏感信息。</p>}
            <label className="account-field">
              访问密码（可选）
              <input
                className="input"
                type="password"
                autoComplete="new-password"
                minLength={8}
                maxLength={128}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>
            <p className="field-hint">
              {password === ''
                ? '不设密码时，任何拿到链接的人都能查看和复制原文。'
                : tooShort
                  ? '请至少输入 8 个字符，首尾空格不计入长度。'
                  : '对方需要输入密码才能查看，无需登录。'}
            </p>
            <div className="account-actions">
              <button type="button" className="btn ghost" onClick={onClose}>
                取消
              </button>
              <button className="btn primary" disabled={busy || tooShort}>
                {busy ? '生成中…' : '生成链接'}
              </button>
            </div>
          </form>
        )}
        {error && (
          <p role="alert" className="account-error">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  )
}
