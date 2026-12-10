import { useId, useState, type ReactNode } from 'react'
import { Dialog } from '../../components/Dialog'
import { cloudApi } from '../api'
import type { ApiCollection, CloudUser } from '../api'
import { startCloudSession, type CloudSession } from '../session'
import type { SyncStatus } from '../sync'

/** 登录 / 注册 / 匿名片段合并向导，以及已登录账号管理。 */
interface AccountDialogProps {
  open: boolean
  onClose: () => void
  session: CloudSession | null
  syncStatus: SyncStatus
  onStatus: (status: SyncStatus) => void
  onSessionReady: (session: CloudSession, collections: ApiCollection[]) => void
  onLogout: () => Promise<void>
  onRetrySync: () => void
  /** 未登录入口：整页显示且没有关闭出口。 */
  fullPage?: boolean
  /** 静默恢复期间仍只显示登录页，但暂不开放表单。 */
  checking?: boolean
}

type Step = 'auth' | 'merge' | 'account'

export function AccountDialog({
  open,
  onClose,
  session,
  syncStatus,
  onStatus,
  onSessionReady,
  onLogout,
  onRetrySync,
  fullPage = false,
  checking = false,
}: AccountDialogProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [step, setStep] = useState<Step>(session ? 'account' : 'auth')
  const [pendingSession, setPendingSession] = useState<CloudSession | null>(null)
  const [pendingCollections, setPendingCollections] = useState<ApiCollection[]>([])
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
      const newSession = await startCloudSession(user, { onStatus })
      const nextCollections = await cloudApi.collections()
      if (newSession.localUnsynced.length > 0) {
        // 工作区要等用户明确选择后才挂载；期间登录页不能被会话状态提前替换。
        setPendingSession(newSession)
        setPendingCollections(nextCollections)
        setStep('merge')
      } else {
        onSessionReady(newSession, nextCollections)
        onClose()
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '登录失败，请稍后再试')
    } finally {
      setBusy(false)
    }
  }

  const handleMergeChoice = (merge: boolean) => {
    const target = pendingSession ?? session
    if (target) {
      if (merge) target.mergeLocal()
      else target.keepLocal()
      onSessionReady(target, pendingCollections)
    }
    setPendingSession(null)
    onClose()
  }

  const handleLogout = async () => {
    await onLogout()
    setStep('auth')
    onClose()
  }

  const title =
    step === 'account' ? '账号' : step === 'merge' ? '本机片段尚未合并' : '登录 VimPaste'

  const content: ReactNode = checking ? (
    <p className="auth-checking" role="status">
      正在检查登录状态…
    </p>
  ) : (
    <>
      {step === 'auth' && (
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
      )}

      {step === 'merge' && (
        <div className="account-merge">
          <p>
            本机有 <strong>{pendingSession?.localUnsynced.length ?? 0}</strong>{' '}
            条只在这台设备上的片段，合并后可在所有设备上使用。
          </p>
          <p className="account-hint">标为「仅本机」的条目不会上传。</p>
          <div className="account-actions">
            <button type="button" className="btn primary" onClick={() => handleMergeChoice(true)}>
              合并到我的服务器
            </button>
            <button type="button" className="btn ghost" onClick={() => handleMergeChoice(false)}>
              暂不合并
            </button>
          </div>
        </div>
      )}

      {step === 'account' && session && (
        <div className="account-manage">
          <p>
            已登录：<strong>{session.user.email}</strong>
          </p>
          <p className="account-hint">
            {syncStatus.state === 'paused'
              ? '同步暂停 · 点击「立即同步」重试'
              : syncStatus.lastSyncAt
                ? `上次同步：${new Date(syncStatus.lastSyncAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
                : '尚未同步'}
          </p>
          <div className="account-actions">
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                onRetrySync()
                onClose()
              }}
            >
              立即同步
            </button>
            <button type="button" className="btn destructive" onClick={() => void handleLogout()}>
              退出登录
            </button>
          </div>
        </div>
      )}
    </>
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
