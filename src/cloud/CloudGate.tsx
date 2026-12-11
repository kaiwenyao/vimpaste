import { useEffect, useState } from 'react'
import { Workspace } from '../App'
import type { ApiCollection } from './api'
import { AccountDialog } from './ui/AccountDialog'
import { restoreSession, type CloudSession } from './session'

/** 唯一入口：先确定服务端会话，再挂载纯内存工作区。 */
export function CloudGate() {
  const [session, setSession] = useState<CloudSession | null>(null)
  const [collections, setCollections] = useState<ApiCollection[] | undefined>(undefined)
  const [restoring, setRestoring] = useState(true)
  /** 断网 / 超时 / 5xx：服务端会话未知，不能当成「未登录」 */
  const [restoreError, setRestoreError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  const retry = () => {
    setRestoring(true)
    setRestoreError(null)
    setAttempt((value) => value + 1)
  }

  useEffect(() => {
    let disposed = false
    void restoreSession()
      .then((restored) => {
        if (!disposed) setSession(restored)
      })
      .catch((error: unknown) => {
        if (!disposed) {
          setRestoreError(
            error instanceof Error && error.message !== ''
              ? error.message
              : '无法连接服务器，请检查网络后重试',
          )
        }
      })
      .finally(() => {
        if (!disposed) setRestoring(false)
      })
    return () => {
      disposed = true
    }
  }, [attempt])

  if (!session) {
    return (
      <AccountDialog
        open
        fullPage
        checking={restoring}
        restoreError={restoreError}
        onRetry={retry}
        onClose={() => {}}
        session={null}
        onSessionReady={(nextSession, nextCollections) => {
          setSession(nextSession)
          setCollections(nextCollections)
        }}
        onLogout={async () => {}}
      />
    )
  }

  return (
    <Workspace
      initialSession={session}
      initialCollections={collections}
      onLoggedOut={() => {
        setSession(null)
        setCollections(undefined)
      }}
    />
  )
}
