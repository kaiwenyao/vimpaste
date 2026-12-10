# VimPaste v3 计划：取消同步与本地存储，片段库完全上云

> 状态：**Phase 1–3 已实施**（2026-12-10）；Phase 4 待 Phase 3 上线至少 30 天后执行。
>
> 本文取代 [plan-v2-accounts.md](plan-v2-accounts.md) 中「本地优先 + 后台同步」「匿名本地版」
> 「逐条仅本地」三部分；v2 的账号、数据模型、collections / tags、k3s 部署拓扑继续有效。

## 0. 一句话

服务端是片段数据的**唯一**存放处：保存 = 直接写服务端，服务端确认才算保存成功；
浏览器不再持久化任何片段内容，也就没有「待同步」「同步失败」「仅本机」「冲突副本」这些状态。

## 1. 为什么会出现「待同步」

截图里刚保存的片段显示「待同步」，这是 v2「本地优先」设计的正常中间态，链路如下：

1. 点「保存」→ `App.persistDraft` 先把条目写进浏览器 localStorage 的登录缓存
   （`vimpaste.snippets.v2.<userId>`），`syncState: 'pending'`；
2. `LocalSnippetStore` 的 `onUpsert` 钩子把它放进同步队列（`vimpaste.syncqueue.v1.<userId>`）；
3. `SyncEngine.schedulePush` **防抖 2 秒**后 `flush()`：先发一次空 `POST /api/snippets/sync` 增量拉取，
   再发一次带变更的 `sync` 推送；
4. 服务端回 `applied` 后条目才改成 `synced`，详情页的标签从「待同步」变成「已同步」
   （`src/App.tsx` 的 `entrySyncLabel`）。

所以每次保存至少会有 2 秒 + 两次往返的「待同步」。如果停留得更久，现有代码有两处会让它卡住或出错：

- **请求没有超时**：`src/cloud/api.ts` 的 `request()` 没有 `AbortSignal`，请求挂住时引擎一直停在
  `syncing`；而界面只在 `paused` 时显示「同步失败」，于是标签一直是「待同步」，用户看不出是失败了。
- **重推同一版本会被当成冲突**：服务端 `/sync` 只在 `change.updatedAt > existing.updatedAt` 时应用，
  相等也进 `conflicts`。推送其实已落库、只是响应丢了的话，客户端重试同一版本就会收到冲突，
  并另存一条「（冲突副本）」。

这些都是「两份数据 + 后台对账」才有的问题。与其逐个修补，不如直接去掉本地那一份。

## 2. 决策

| 事项         | 决定                                                                                                                                     |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 数据来源     | 服务端 Postgres 是唯一来源。浏览器**不持久化**正文、标题、备注、标签、收藏夹、使用记录和回收站                                           |
| 写入         | 每个写操作直接调 REST，拿到 2xx 才在界面上算成功。失败时不落本机：编辑器里的正文还在内存中，可以重试                                     |
| 读取         | 登录后分页拉取全量列表放进**内存**（个人量级，上限 `MAX_SNIPPETS_PER_USER=10000`）；片段库的搜索 / 排序 / 高亮仍在内存里做，刷新就重新拉 |
| 同步         | 删除 `SyncEngine`、同步队列、`/api/snippets/sync`、`syncState`、冲突副本                                                                 |
| 仅本机       | 删除逐条「仅本机」开关与所有相关文案                                                                                                     |
| 匿名版       | 删除匿名本地版与 GitHub Pages 演示；只保留一种构建（即原登录版），未登录时只显示登录页                                                   |
| 并发控制     | 乐观并发：`PATCH` 带上 `baseUpdatedAt`（客户端最后看到的服务端版本），不一致就返回 409，由用户选择怎么处理                               |
| 时间戳       | `createdAt` / `updatedAt` 一律由服务端时钟生成，客户端传来的时间只在导入时作为原始创建时间参考                                           |
| 离线         | 不支持离线保存。离线时保存按钮置灰并提示「离线，无法保存」，正文仍可编辑、复制                                                           |
| 本机还剩什么 | 只剩 `vimpaste.prefs.v1` 白名单内的设备级 UI 偏好（键位、字号、主题、折行、排序、未填变量策略），不含任何片段内容                        |
| 变量记忆     | 删除 `rememberVarValues` 与 `vimpaste.varfill.v1`（它是唯一一处把用户填写内容写进本机的功能）                                            |

## 3. 目标与非目标

**目标**

- 保存只写云端。界面上的「已保存」必须意味着服务端已经落库。
- 保存状态一目了然：未保存 / 保存中… / 已保存 / 保存失败（可重试）/ 离线。
- 失败绝不丢字：任何写失败时，正文留在编辑器内存中，`beforeunload` 守卫继续生效。
- 旧版本残留在浏览器里、还没上云的片段，有一次性的迁移入口；用户做出选择之前不删。

**非目标**

- 离线编辑后补传、多设备实时推送（WebSocket / SSE）。
- 端到端加密（仍按 v2 §10 留给以后评估）。
- 设备偏好上云。

## 4. 新架构

### 4.1 数据流

```
 编辑器（内存）──保存──▶ CloudLibrary.save() ──POST/PATCH──▶ /api/snippets ──▶ Postgres
                              │                                   │
                              ◀──────── 2xx：服务端返回的行 ────────┘
                              │
                     内存列表（React state）──▶ 片段库 / 详情 / 快速取用
```

不再有 `LocalSnippetStore` → `onUpsert` → 队列 → 防抖 → 对账这条旁路。

### 4.2 前端数据层：`src/cloud/library.ts`

用一个只存在内存里的 `CloudLibrary` 替换 `LocalSnippetStore` + `SyncEngine`：

```ts
interface CloudLibrary {
  /** 内存快照；订阅者在每次服务端确认后收到新列表 */
  current(): Snippet[]
  subscribe(listener: (list: Snippet[]) => void): () => void

  load(): Promise<void> // 分页拉取 GET /api/snippets（每页 200）直到取完
  create(draft: SnippetDraft): Promise<Snippet> // POST，id 由客户端生成 UUID，重试幂等
  update(id: string, patch: SnippetPatch): Promise<Snippet> // PATCH，自动带 baseUpdatedAt
  trash(ids: string[]): Promise<void> // DELETE /:id
  restore(id: string): Promise<Snippet>
  purge(id: string): Promise<void>
  emptyTrash(): Promise<number>
  recordUse(id: string): void // POST /:id/usage，不等结果，只用返回值刷新计数
  importMany(items: SnippetDraft[]): Promise<ImportReport> // POST /api/snippets/batch
}
```

- 内存列表只在服务端返回后才改。
- 正文保存一律走**悲观**更新，不做乐观更新：按钮显示「保存中…」，等服务端确认后再标「已保存」。
- 置顶、改收藏夹、改标签这类小改动同样等服务端确认，按钮在请求期间置灰。
  宁可慢 100 ms，也不让界面显示服务端还没有的状态。
- 窗口重新可见且离上次拉取超过 60 秒时，重新 `load()` 一次。这只是重新读取服务端的数据，
  本地没有任何改动需要合并。编辑器里未保存的正文不受影响；如果那条在别处被改过，
  保存时会走 4.4 的冲突处理。

### 4.3 每个操作的请求与结果

| 用户动作                           | 请求                                            | 成功                                     | 失败                                                                 |
| ---------------------------------- | ----------------------------------------------- | ---------------------------------------- | -------------------------------------------------------------------- |
| 首次保存                           | `POST /api/snippets`                            | 用返回的行写入内存；编辑器显示「已保存」 | 「保存失败 · 重试」；正文留在编辑器；提供「复制正文」「下载为 .txt」 |
| 修改已保存片段                     | `PATCH /api/snippets/:id`（带 `baseUpdatedAt`） | 同上                                     | 409 打开冲突对话框（4.4）；其它错误同上                              |
| 置顶 / 收藏夹 / 标签 / 类型 / 备注 | `PATCH /api/snippets/:id`                       | 刷新内存                                 | 控件回到原值，并弹错误提示                                           |
| 删除                               | `DELETE /api/snippets/:id`                      | 从列表移除；提示里的「撤销」调 `restore` | 条目保持原样，并弹错误提示                                           |
| 回收站恢复 / 彻底删除 / 清空       | 现有 `restore` / `purge` / `DELETE /trash`      | 刷新回收站列表（只来自 `GET /trash`）    | 弹错误提示                                                           |
| 复制                               | `POST /api/snippets/:id/usage`（不等结果）      | 用返回值刷新计数                         | 忽略（计数少记一次不影响正文）                                       |
| 从 JSON 导入                       | 文件在本机解析 → `POST /api/snippets/batch`     | 报告新增几条、跳过几条                   | 整批失败，什么都不写                                                 |
| 导出全部为 JSON                    | 先 `load()` 拿到最新全量 → 浏览器下载           | —                                        | 弹错误提示                                                           |

### 4.4 并发冲突

两个标签页或两台设备改同一条时：

- `PATCH` 带 `baseUpdatedAt`。服务端发现 `existing.updatedAt !== baseUpdatedAt`，就返回
  `409 UPDATE_CONFLICT`，并在 `data.server` 里附上当前服务端版本。
- 冲突对话框给三个选项（初始焦点落在最安全的「另存为新片段」上）：
  1. **另存为新片段**：用我的正文 `POST` 一条新的，原条目不动；
  2. **用我的版本覆盖**：以 `data.server.updatedAt` 作为新的 `baseUpdatedAt` 再 `PATCH` 一次；
  3. **放弃我的修改**：把服务端版本载入编辑器。
- 不再自动生成「（冲突副本）」。

### 4.5 失败处理

| 情形                                 | 处理                                                                                                                              |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| 请求超时                             | `request()` 加上 `AbortSignal.timeout(15_000)`（Baseline 广泛可用），超时抛 `CloudApiError(0, 'TIMEOUT')`                         |
| 离线（`navigator.onLine === false`） | 保存按钮置灰，旁边显示「离线，无法保存」；`online` 事件触发后恢复                                                                 |
| 401 会话过期                         | 原地弹出登录框，正文保留；用同一账号登录后自动重试刚才的操作一次；换了账号就放弃这次操作、重新 `load()`，编辑器内容作为新草稿保留 |
| 413 / 内容超限 / 配额                | 沿用现有文案（`SNIPPET_MAX_CHARS`、`QUOTA_EXCEEDED`），不重试                                                                     |
| 5xx / 网络错误                       | 显示「保存失败 · 重试」，不自动退避重试（用户看得到结果，自己决定）                                                               |
| 保存进行中又改了正文                 | 服务端返回后，拿编辑器当前正文和返回的 `content` 比较，不一致就仍算未保存                                                         |
| 保存进行中离开页面                   | `beforeunload` 守卫在 `dirty \|\| saving` 时都要生效                                                                              |

「下载为 .txt」只在保存失败时出现，是用户主动把正文带走的出口，不属于应用自己的本机存储，予以保留。

## 5. 服务端改动（`server/`）

1. **`POST /api/snippets` 改为服务端计时 + 幂等**
   - `createdAt` / `updatedAt` 由服务端生成，忽略客户端时间（导入走 batch 端点）。
   - 同一用户的同一个 id 已存在时，原样返回已有的行（200），**不覆盖**。这样网络重试是幂等的。
   - 他人占用的 id 仍返回 409 `ID_CONFLICT`。
2. **`PATCH /api/snippets/:id` 改为严格版本校验**
   - 请求体用 `baseUpdatedAt` 取代 `updatedAt`；不相等就返回 409 `UPDATE_CONFLICT`，并在 `data.server` 附上当前行。
   - `updatedAt = now()`，由服务端生成。
   - 去掉请求体里的 `usageCount` / `lastUsedAt`：计数只能通过 `POST /:id/usage` 修改。
3. **新增 `POST /api/snippets/batch`**（JSON 导入、旧数据迁移用）
   - 每批最多 500 条，整批放在一个事务里；配额一次性检查。
   - 已存在的 id 跳过并在 `skipped` 里报告，返回 `{ created: ApiSnippet[], skipped: string[] }`。
   - 只有这里接受客户端的 `createdAt`（保留原始创建时间），`updatedAt` 仍取服务端时钟。
4. **下线 `/sync`**（Phase 4，前端切换后至少隔一个版本）
   - 先改为返回 `410 GONE`，给还开着旧页面的标签页一个明确错误；再下一个版本删除路由与
     `syncSchema`、`server/tests/sync.test.ts`。
   - 新增迁移，删除 `Snippet.syncedAt` 列及其索引；`DELETE` / `restore` / `usage` 不再写 `syncedAt`。
5. **新增 `Snippet.titleAuto` 列**（`Boolean`，默认 `false`，Phase 1 迁移）：「标题是自动生成的」
   这个标记目前只存在本机缓存里（`src/cloud/sync.ts` 的 `keepTitleFlag`）。本机缓存没了以后，要由服务端保存，
   否则刷新后自动标题就失去次要色和「点击补一个标题」的提示。`POST` / `PATCH` / `batch` 都接受这个字段，
   历史数据仍由 `isAutoTitle` 按「标题 === 第一行」推断。
6. `GET /api/snippets` 维持每页最多 200 条和 keyset 游标，前端循环取完，不加别的查询能力。

## 6. 前端删除清单

| 位置                                                                                      | 处理                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/cloud/sync.ts`（590 行）                                                             | 整个删除                                                                                                                                                                                                                    |
| `src/storage/SnippetStore.ts`                                                             | 删除 `LocalSnippetStore`，由 `src/cloud/library.ts` 取代                                                                                                                                                                    |
| `src/storage/snippets.ts`                                                                 | 只保留 `Snippet` 类型、字段校验与长度常量；删除存储配置、`LOCAL_STORAGE_KEY`、`CLOUD_CACHE_STORAGE_PREFIX`、容量清退、`migrateV1ToV2`、`MAX_LOCAL_*` / `MAX_CACHED_*`                                                       |
| `Snippet` 类型                                                                            | 删除 `localOnly`、`syncState`；`titleAuto` 改为读服务端字段（第 5 节第 5 条）                                                                                                                                               |
| `src/storage/history.ts`                                                                  | 只保留 `createHistoryId`，移到 `src/utils/id.ts`                                                                                                                                                                            |
| `src/cloud/session.ts`                                                                    | 改成只持有 `user`，并负责创建 `CloudLibrary`；删除合并向导状态                                                                                                                                                              |
| `src/cloud/flag.ts`、`.env.cloud`、所有 `VITE_CLOUD_ENABLED` / `cloudBuild` 分支（22 处） | 删除；只剩一种构建                                                                                                                                                                                                          |
| `package.json`                                                                            | 删除 `build:cloud`；`test:e2e` 只构建一次；`description` 去掉「本地处理，不上传」                                                                                                                                           |
| `vite.config.ts`                                                                          | `base` 固定为 `/`（不再有 Pages 的 `/vimpaste/` 子路径）                                                                                                                                                                    |
| `Dockerfile` / `Jenkinsfile`                                                              | 删除 `VITE_CLOUD_ENABLED` 构建参数；Jenkins 只构建一次                                                                                                                                                                      |
| `src/utils/trash.ts`                                                                      | 删除本机回收站与服务端回收站的合并逻辑；回收站只来自 `GET /trash`                                                                                                                                                           |
| `src/utils/varfill.ts`、`FillDialog`、`SettingsDialog`、`prefs.rememberVarValues`         | 删除变量记忆；保留填充逻辑                                                                                                                                                                                                  |
| `AccountDialog`                                                                           | 删除合并向导（由第 7 节的一次性迁移对话框取代）；未登录时作为整页登录界面                                                                                                                                                   |
| `SaveNamePopover`                                                                         | 删除「仅本机 / 同步到我的服务器」单选                                                                                                                                                                                       |
| `SnippetDetailPage`                                                                       | 删除「仅本机」菜单项和同步徽标；折叠区「属性与同步详情」改名为「属性」                                                                                                                                                      |
| `SavedPage`                                                                               | 删除仅本机徽标；顶部说明改为「已登录 · 片段保存在你的服务器」                                                                                                                                                               |
| `StatusBar`                                                                               | 删除「仅本机 · 不上传」与同步状态，改为连接 / 保存状态                                                                                                                                                                      |
| `SaveRiskDialog`                                                                          | 文案改为「保存会把这些值上传到你的服务器」；疑似密钥检测仍在本机完成，**不能删**——现在已经没有「仅本机」可以兜底                                                                                                            |
| `HelpDialog`、`ImportDialog`                                                              | 重写隐私与导入说明                                                                                                                                                                                                          |
| `App.tsx`                                                                                 | `persistDraft` 改为 async；删除 `entrySyncLabel`、`localOnlyAliveIds`、`trashedLocal`、`restorePendingRef` / `deferredSaveRef`（应用已被登录门挡住，不存在「恢复会话期间保存」的情形）；36 处 store 调用改用 `CloudLibrary` |

## 7. 存量数据迁移（一次性）

旧版本可能在浏览器里留下还没上云的片段，截图里那条「待同步」就是其中之一。
v3 第一次登录后检查这些键：

| 键                                                | 含义                                                                          |
| ------------------------------------------------- | ----------------------------------------------------------------------------- |
| `vimpaste.syncqueue.v1.<userId>`                  | 已保存但还没推送成功的条目（`upserts`）和待推送的删除                         |
| `vimpaste.snippets.v2.<userId>`                   | 登录缓存。其中 `localOnly: true` 或 `syncState !== 'synced'` 的条目只在本机有 |
| `vimpaste.history.v1`                             | 匿名版片段库                                                                  |
| `vimpaste.mergeasked.v1.*`、`vimpaste.varfill.v1` | 无内容价值，直接删除                                                          |

只要有任何一条只在本机的片段，就弹出「这台浏览器上还有 N 条没上云的片段」对话框：

- 按来源分组列出（每条显示标题和更新时间）：
  「未同步的修改」「标为仅本机的片段」「未登录时保存的片段」。
  「标为仅本机」那一组**默认不勾选**——用户当初明确选过不上传。
- 操作：**上传勾选的** → `POST /api/snippets/batch`。服务端已有同 id 且更新更晚的，
  改用新 id 并在标题后加「（本机旧版）」，绝不覆盖云端；**导出为 JSON**；**丢弃**（二次确认，写明不可恢复）。
- 只有上传成功、或用户明确选了丢弃之后，才删除上面这些键。直接关掉对话框就保留，下次登录再问。
- 迁移代码带移除日期（Phase 4，迁移上线至少 30 天后删除）。

## 8. 分阶段实施

每个阶段一个 PR，都要跑完 `AGENTS.md` 列出的全部检查。

| 阶段 | PR 内容                                                                                                                                                                                                         | 能否单独上线 |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| 1    | **服务端**：第 5 节第 1–3、5 条（POST 幂等 + 服务端计时、PATCH 严格版本、batch 端点、`titleAuto` 列）。现有前端只调 `/sync`、`DELETE`、`restore`、`usage`、`purge`、`trash`，不受影响                           | 能           |
| 2    | **单一构建 + 登录门**：删除 `VITE_CLOUD_ENABLED` / 匿名版 / `build:cloud` / Pages 的 `base`；未登录只显示登录页。匿名历史暂时仍由现有合并向导在登录时处理                                                       | 能           |
| 3    | **数据层切换**：`CloudLibrary` 取代 `LocalSnippetStore` + `SyncEngine`；保存状态、超时、离线、401、409 对话框；删除仅本机、`syncState`、变量记忆、本机回收站；第 7 节迁移对话框取代合并向导；全部文案与文档更新 | 能           |
| 4    | **收尾**（第 3 阶段上线 ≥ 30 天后）：`/sync` 改为 410 后再删除，删除 `syncedAt` 列，删除迁移代码                                                                                                                | 能           |

第 3 阶段是主体（预计会动 `App.tsx` 的大部分保存与列表代码），评审时重点看：
**有没有任何路径把片段内容写进 localStorage / sessionStorage / IndexedDB**。

## 9. 测试

**删除 / 重写**

- 删除：`tests/unit/syncEngine.test.ts`、`e2e/eviction.spec.ts`、`server/tests/sync.test.ts`（Phase 4）。
- 重写：`snippetStore.test.ts` → `cloudLibrary.test.ts`；`cloudSession.test.ts`、`appCloudRestore.test.tsx`、
  `history.test.ts`、`snippets.test.ts`、`trashPage.test.tsx`、`importSnippets.test.ts`。
- E2E：`e2e/cloud.spec.ts` 里基于 `page.route` 的模拟服务端抽成 `e2e/fakeServer.ts`，所有 spec 默认
  以已登录状态运行；`k3s.spec.ts` 继续对真实集群做冒烟测试。

**新增用例**

- 保存：成功、5xx、超时、离线置灰、401 后重新登录并自动重试、保存中继续编辑。
- 409 冲突三个选项各一条。
- `batch` 导入：新增、跳过、超配额整批失败。
- 迁移对话框：三组来源；「仅本机」默认不勾选；关闭后不删键；上传成功后删键；服务端有更新版本时改用新 id。
- **守护用例**（与 `themeContrast.test.ts` 同级）：任意一次保存、导入、删除、恢复之后，
  `localStorage` 里的键只能是 `vimpaste.prefs.v1`，`sessionStorage` 和 IndexedDB 为空。
- 服务端：POST 幂等、PATCH `baseUpdatedAt` 相等 / 不等 / 缺省、batch 事务回滚、时间戳全部取服务端时钟。

## 10. 文档与约定更新（随第 3 阶段）

- `AGENTS.md`：把「不改变『内容只在本机处理』的隐私承诺」改为
  「片段内容只写服务端；浏览器只存 prefs 白名单；不引入第三方上报」。
- `README.md`：删除在线演示链接和「匿名本地版」一节；在仓库 Settings → Pages 关闭 GitHub Pages。
- `docs/privacy.md`：按单一形态重写——哪些数据上传到自托管服务器、浏览器只留哪些偏好、疑似密钥检测在本机完成。
- `docs/self-hosting.md`：删除双构建说明。
- `docs/plan-v2-accounts.md`：头部注明本地优先、同步、匿名版、仅本地已被本文取代。

## 11. 风险

1. **服务端或网络不可用时无法保存**：这是「只写云端」的直接代价。缓解措施：正文留在内存、
   `beforeunload` 守卫、保存失败时提供复制和下载出口、状态栏明确显示离线 / 失败。
2. **服务端成为唯一副本**：v2 决定不做备份，当时浏览器里多少还有一份缓存，现在连这份都没有了，
   PVC 损坏就是全部丢失。**建议**重新考虑，至少加一个每日 `pg_dump` CronJob，写到另一块 PVC 或 NAS（见第 12 节）。
3. **首屏要多一次全量拉取**：个人几百条片段一般只有几百 KB。如果全量响应超过约 2 MB，
   就把列表接口改为只返回摘要（标题 + 前 200 字），打开详情时再取正文。到那时再做，不提前优化。
4. **还开着旧页面的标签页**：入口 HTML 是 `no-cache`、没有 Service Worker，刷新即升级；
   不刷新的旧标签页会继续调 `/sync`，所以 `/sync` 要比前端切换晚至少一个版本下线（Phase 4）。
5. **旧数据迁移出错**：迁移对话框在上传成功或用户明确丢弃之前绝不删键；冲突时改用新 id，不覆盖云端。

## 12. 需要拍板的事项

| 问题                     | 本计划的默认做法                                            |
| ------------------------ | ----------------------------------------------------------- |
| 未登录时编辑器还能不能用 | 不能，只显示登录页。保留会同时留下两套保存逻辑              |
| GitHub Pages 演示        | 下线                                                        |
| 数据库备份               | 建议补一个每日 `pg_dump`（v2 当时决定不做，现在风险变大了） |
