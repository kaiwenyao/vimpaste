import { useEffect, useState } from 'react'
import { Workspace } from '../App'
import type { ApiCollection } from './api'
import { AccountDialog } from './ui/AccountDialog'
import { restoreSession, type CloudSession } from './session'
import type { SyncStatus } from './sync'

const IDLE_STATUS: SyncStatus = { state: 'idle', lastSyncAt: null }

/**
 * 唯一的应用入口：先确定服务端会话，再挂载编辑器工作区。
 * 未登录时没有匿名编辑器、本机片段库或可绕过的关闭按钮。
 */
export function CloudGate() {
  const [session, setSession] = useState<CloudSession | null>(null)
  const [collections, setCollections] = useState<ApiCollection[] | undefined>(undefined)
  const [restoring, setRestoring] = useState(true)
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(IDLE_STATUS)

  useEffect(() => {
    let disposed = false
    void restoreSession({ onStatus: setSyncStatus })
      .then((restored) => {
        if (!restored) return
        if (disposed) {
          // StrictMode 的重复恢复不能留下无人持有的轮询引擎。
          restored.engine.stop()
          return
        }
        setSession(restored)
        setSyncStatus(restored.engine.currentStatus())
      })
      .finally(() => {
        if (!disposed) setRestoring(false)
      })
    return () => {
      disposed = true
    }
  }, [])

  if (!session) {
    return (
      <AccountDialog
        open
        fullPage
        checking={restoring}
        onClose={() => {}}
        session={null}
        syncStatus={syncStatus}
        onStatus={setSyncStatus}
        onSessionReady={(nextSession, nextCollections) => {
          setSession(nextSession)
          setCollections(nextCollections)
          setSyncStatus(nextSession.engine.currentStatus())
        }}
        onLogout={async () => {}}
        onRetrySync={() => {}}
      />
    )
  }

  return (
    <Workspace
      key={session.user.id}
      initialSession={session}
      initialCollections={collections}
      syncStatus={syncStatus}
      onSyncStatus={setSyncStatus}
      onLoggedOut={() => {
        setSession(null)
        setCollections(undefined)
        setSyncStatus(IDLE_STATUS)
      }}
    />
  )
}
