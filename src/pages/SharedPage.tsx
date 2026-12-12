import { useEffect, useState, useSyncExternalStore } from 'react'
import { cloudApi, CloudApiError, type ShareResult } from '../cloud/api'
import { ReadOnlySnippet } from '../components/ReadOnlySnippet'
import { IconCopy } from '../components/icons'
import { isLangId, languageForKind, languageLabel } from '../detection/language'
import { copyText } from '../utils/clipboard'

function subscribe(onChange: () => void) {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

export function SharedPage() {
  const token = useSyncExternalStore(subscribe, () => location.hash.slice(1))
  const [attempt, setAttempt] = useState(0)
  return (
    <ShareReader key={token + ':' + attempt} token={token} retry={() => setAttempt(attempt + 1)} />
  )
}

function ShareReader({ token, retry }: { token: string; retry: () => void }) {
  const [result, setResult] = useState<ShareResult>()
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [missing, setMissing] = useState(!/^[A-Za-z0-9_-]{43}$/.test(token))
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (missing) return
    let disposed = false
    void cloudApi.readShare(token).then(
      (data) => {
        if (!disposed) setResult(data)
      },
      (err: CloudApiError) => {
        if (disposed) return
        if (err.status === 404) setMissing(true)
        else setError(err.message)
      },
    )
    return () => {
      disposed = true
    }
  }, [token, missing])

  async function unlock() {
    setBusy(true)
    setError('')
    try {
      setResult(await cloudApi.readShare(token, password))
      setPassword('')
    } catch (err) {
      if (err instanceof CloudApiError && err.status === 404) setMissing(true)
      else setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function copy(content: string) {
    const success = (await copyText(content)) !== 'failed'
    setCopied(success)
    setError(success ? '' : '复制失败，请选中原文后手动复制')
  }

  const brand = (
    <div className="auth-brand">
      <span className="brand-mark" aria-hidden="true">
        &gt;_
      </span>
      VimPaste
    </div>
  )
  if (result && !result.locked) {
    const { title, content, kind, langId } = result.snippet
    const effectiveKind = kind === 'prompt' ? 'prompt' : 'command'
    const lang = languageForKind(effectiveKind, isLangId(langId) ? langId : 'plaintext')
    return (
      <main className="share-page">
        {brand}
        <ReadOnlySnippet
          label="分享片段"
          title={title}
          content={content}
          langId={lang}
          isPrompt={kind === 'prompt'}
          meta={
            <>
              {kind === 'prompt' ? 'Prompt' : languageLabel(lang)} · 只读 · {content.length} 字符
            </>
          }
          actions={
            <button className="btn primary" onClick={() => void copy(content)}>
              <IconCopy />
              {copied ? '已复制' : '复制原文'}
            </button>
          }
        />
        {error && (
          <p role="alert" className="account-error">
            {error}
          </p>
        )}
      </main>
    )
  }
  return (
    <main className="auth-page">
      <section className="auth-panel share-gate account-form">
        {brand}
        {missing ? (
          <p role="alert" className="confirm-text">
            分享链接不存在或已撤销，请向分享者索取新链接。
          </p>
        ) : result?.locked ? (
          <form
            className="account-form"
            onSubmit={(event) => {
              event.preventDefault()
              void unlock()
            }}
          >
            <h1>此片段需要密码</h1>
            <label className="account-field">
              访问密码
              <input
                autoFocus
                className="input"
                type="password"
                autoComplete="off"
                maxLength={128}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </label>
            {error && (
              <p role="alert" className="account-error">
                {error}
              </p>
            )}
            <button disabled={busy || !password.trim()} className="btn primary">
              {busy ? '验证中…' : '查看片段'}
            </button>
          </form>
        ) : error ? (
          <>
            <p role="alert" className="account-error">
              {error}
            </p>
            <button className="btn outline" onClick={retry}>
              重试
            </button>
          </>
        ) : (
          <p className="auth-checking" role="status">
            正在加载分享片段…
          </p>
        )}
      </section>
    </main>
  )
}
