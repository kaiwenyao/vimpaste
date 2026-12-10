import { useRef, useState } from 'react'
import { Dialog } from './Dialog'
import { cloudApi, type CloudUser } from '../cloud/api'

export function ReauthDialog({
  email: initialEmail,
  onAuthenticated,
  onClose,
}: {
  email: string
  onAuthenticated: (user: CloudUser) => void
  onClose: () => void
}) {
  const [email, setEmail] = useState(initialEmail)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const passwordRef = useRef<HTMLInputElement | null>(null)

  return (
    <Dialog open onClose={onClose} title="登录已过期" initialFocusRef={passwordRef}>
      <form
        className="account-form"
        method="post"
        onSubmit={(event) => {
          event.preventDefault()
          setBusy(true)
          setError(null)
          void cloudApi
            .login(email.trim(), password)
            .then(onAuthenticated)
            .catch((reason: unknown) => {
              setError(reason instanceof Error ? reason.message : '登录失败，请重试')
            })
            .finally(() => setBusy(false))
        }}
      >
        <p className="account-hint">
          正文仍保留在编辑器里。使用同一账号登录后会自动重试刚才的操作一次。
        </p>
        <label className="account-field" htmlFor="reauth-email">
          <span>邮箱</span>
          <input
            id="reauth-email"
            name="email"
            className="input"
            type="email"
            required
            autoComplete="username"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </label>
        <label className="account-field" htmlFor="reauth-password">
          <span>密码</span>
          <input
            ref={passwordRef}
            id="reauth-password"
            name="password"
            className="input"
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        {error && (
          <p className="account-error" role="alert">
            {error}
          </p>
        )}
        <div className="account-actions">
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? '登录中…' : '重新登录'}
          </button>
          <button type="button" className="btn ghost" onClick={onClose}>
            取消
          </button>
        </div>
      </form>
    </Dialog>
  )
}
