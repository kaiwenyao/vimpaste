import { useId, useState, type ReactNode } from 'react'
import { Dialog } from '../../components/Dialog'
import { cloudApi } from '../api'
import type { ApiCollection, CloudUser } from '../api'
import { startCloudSession, type CloudSession } from '../session'

/** 登录 / 注册与已登录账号管理；旧片段迁移由独立的一次性对话框负责。 */
interface AccountDialogProps {
  open: boolean
  onClose: () => void
  session: CloudSession | null
  onSessionReady?: (session: CloudSession, collections: ApiCollection[]) => void
  onLogout: () => Promise<void>
  fullPage?: boolean
  checking?: boolean
  /** 会话恢复失败（断网 / 超时 / 5xx）：显示原因与重试，而不是登录表单 */
  restoreError?: string | null
  onRetry?: () => void
}

export function AccountDialog({
  open,
  onClose,
  session,
  onSessionReady,
  onLogout,
  fullPage = false,
  checking = false,
  restoreError = null,
  onRetry,
}: AccountDialogProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const titleId = useId()

  if (!open) return null

  const handleSubmit = async () => {
    setError(null)
    setBusy(true)
    try {
      const user: CloudUser =
        mode === 'login'
          ? await cloudApi.login(email.trim(), password)
          : await cloudApi.register(email.trim(), password, name.trim() || undefined)
      // 会话与收藏夹并行：不等片段库下载完就能进编辑器
      const [newSession, collections] = await Promise.all([
        startCloudSession(user),
        cloudApi.collections(),
      ])
      onSessionReady?.(newSession, collections)
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : '登录失败，请稍后再试')
    } finally {
      setBusy(false)
    }
  }

  const handleLogout = async () => {
    await onLogout()
    onClose()
  }

  const title = session ? '账号' : restoreError !== null ? '无法连接服务器' : '登录 VimPaste'
  const content: ReactNode = checking ? (
    <p className="auth-checking" role="status">
      正在检查登录状态…
    </p>
  ) : restoreError !== null ? (
    <div className="account-manage">
      <p className="account-error" role="alert">
        {restoreError}
      </p>
      <p className="account-hint">
        片段仍保存在你的服务器上，这次失败不会退出登录。检查网络或稍后再试。
      </p>
      <div className="account-actions">
        <button type="button" className="btn primary" onClick={onRetry}>
          重试
        </button>
      </div>
    </div>
  ) : session ? (
    <div className="account-manage">
      <p>
        已登录：<strong>{session.user.email}</strong>
      </p>
      <p className="account-hint">片段保存在你的服务器，浏览器只保留界面偏好。</p>
      <div className="account-actions">
        <button type="button" className="btn destructive" onClick={() => void handleLogout()}>
          退出登录
        </button>
      </div>
    </div>
  ) : (
    <form
      className="account-form"
      method="post"
      onSubmit={(e) => {
        e.preventDefault()
        void handleSubmit()
      }}
    >
      <p className="account-hint">
        登录后打开保存在你自托管服务器上的片段库；未登录时不能使用编辑器。
      </p>
      {mode === 'register' && (
        <label className="account-field" htmlFor="account-name">
          <span>显示名（可选）</span>
          <input
            id="account-name"
            name="name"
            type="text"
            className="input"
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
      )}
      <label className="account-field" htmlFor="account-email">
        <span>邮箱</span>
        <input
          id="account-email"
          name="email"
          className="input"
          type="email"
          required
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="next"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </label>
      <label className="account-field" htmlFor="account-password">
        <span>密码</span>
        <input
          id="account-password"
          name="password"
          className="input"
          type="password"
          required
          minLength={8}
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          enterKeyHint="done"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      {error && (
        <p className="account-error" role="alert">
          {error}
        </p>
      )}
      <div className="account-actions">
        <button type="submit" className="btn primary" disabled={busy}>
          {busy ? '请稍候…' : mode === 'login' ? '登录' : '注册'}
        </button>
        <button
          type="button"
          className="btn ghost"
          onClick={() => {
            setMode(mode === 'login' ? 'register' : 'login')
            setError(null)
          }}
        >
          {mode === 'login' ? '没有账号？注册' : '返回登录'}
        </button>
      </div>
    </form>
  )

  if (fullPage) {
    return (
      <main className="auth-page">
        <div className="auth-layout">
          <header className="auth-intro">
            <div className="auth-brand" aria-label="VimPaste">
              <span className="brand-mark" aria-hidden="true">
                &gt;_
              </span>
              <span>VimPaste</span>
            </div>
            <h1 id={titleId}>{title}</h1>
            <p>粘贴、整理并取用命令与 Prompt，片段库由你的服务器保存。</p>
          </header>
          <section className="auth-panel" aria-labelledby={titleId}>
            {content}
          </section>
        </div>
      </main>
    )
  }

  return (
    <Dialog open={open} onClose={onClose} title={title}>
      {content}
    </Dialog>
  )
}

export default AccountDialog
