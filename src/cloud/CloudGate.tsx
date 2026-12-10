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

  useEffect(() => {
    let disposed = false
    void restoreSession().then((restored) => {
      if (!disposed && restored) setSession(restored)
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
