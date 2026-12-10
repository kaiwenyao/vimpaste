import { cloudApi, CloudApiError } from './api'
import type { CloudUser } from './api'
import { CloudLibrary } from './library'

/** 已登录会话只持有账号与内存片段库；没有本地缓存、同步引擎或合并状态。 */
export class CloudSession {
  constructor(
    readonly user: CloudUser,
    readonly library: CloudLibrary,
  ) {}

  async destroy(): Promise<void> {
    try {
      await cloudApi.logout()
    } catch {
      // 即使服务端吊销失败，也清除本页内存并回到登录门。
    }
  }
}

export async function startCloudSession(user: CloudUser): Promise<CloudSession> {
  const library = new CloudLibrary()
  await library.load()
  return new CloudSession(user, library)
}

export async function restoreSession(): Promise<CloudSession | null> {
  try {
    const user = await cloudApi.me()
    return user ? await startCloudSession(user) : null
  } catch (error) {
    if (error instanceof CloudApiError && error.status === 401) return null
    return null
  }
}
