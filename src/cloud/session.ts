import { cloudApi } from './api'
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

/**
 * 建立会话时不等片段库：编辑器立即可用，片段库在后台分页加载。
 * 加载失败只影响片段库页（那里有重试），不会把人挡在登录页。
 */
export async function startCloudSession(user: CloudUser): Promise<CloudSession> {
  const library = new CloudLibrary()
  void library.load().catch(() => {
    /* 失败状态由 library.loadState() 暴露，片段库页负责展示与重试 */
  })
  return new CloudSession(user, library)
}

/**
 * 恢复会话。只有「未登录」（401）才返回 null；断网、超时与 5xx 一律抛出，
 * 由登录门显示「无法连接服务器」与重试，而不是把已登录用户当成被登出。
 */
export async function restoreSession(): Promise<CloudSession | null> {
  const user = await cloudApi.me()
  return user ? startCloudSession(user) : null
}
