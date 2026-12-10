# VimPaste 自托管指南

VimPaste 只有一种自托管形态：未登录只显示登录页，登录后使用 Postgres 中的账号与片段库。
服务端是唯一片段数据源，浏览器只保存界面偏好。

## 快速起步（docker compose）

```bash
git clone https://github.com/kaiwenyao/vimpaste.git
cd vimpaste
docker compose up -d          # 一把起 postgres:17 + web(nginx) + api(fastify)
```

- Web：<http://localhost:8080>（compose 里 web 服务映射 80 端口，按需调整）
- API 健康检查：`curl http://localhost:3000/api/healthz`
- 本地 compose 默认开放注册（`DISABLE_REGISTRATION=false`），直接在页面右上角「登录 → 注册」创建账号。

> **登录需要 HTTPS（localhost 除外）**：会话 Cookie 带 `Secure` 属性，浏览器只在
> HTTPS 站点（或被视为安全的 `localhost`）保存它。用 `http://<局域网IP>:8080`
> 从其它设备访问时点「登录」会没有任何反应——这是浏览器的安全行为，不是故障。
> 局域网使用请上 TLS（如 nginx/caddy 反代 + 自签或内网证书），或经由 Tailscale
> 等 HTTPS 的组网访问。

## 快速起步（本地开发）

```bash
npm install && npm run dev            # 前端（Vite）
cd server && npm install && npm run dev   # API（tsx watch，需 Postgres）
```

首次运行端到端测试前需要安装浏览器：`npx playwright install chromium`。

## 创建账号（生产：注册默认关闭）

单人自托管建议保持注册关闭，用 CLI 建账号：

```bash
cd server
npm run create-user -- --email me@example.com --password '至少8位'
```

要开放注册（例如家庭多人使用），设置环境变量 `DISABLE_REGISTRATION=false`。

## 环境变量（API）

| 变量                       | 默认     | 说明                                                                            |
| -------------------------- | -------- | ------------------------------------------------------------------------------- |
| `DATABASE_URL`             | —        | 必填，Postgres 连接串                                                           |
| `SESSION_SECRET`           | —        | 必填，≥ 32 字节随机值（`openssl rand -base64 32`）                              |
| `DISABLE_REGISTRATION`     | `true`   | 关闭注册；单人自托管保持默认                                                    |
| `MAX_SNIPPETS_PER_USER`    | `10000`  | 单用户条目上限                                                                  |
| `MAX_CONTENT_CHARS`        | `100000` | 单条内容上限，与前端常量保持一致                                                |
| `TOMBSTONE_RETENTION_DAYS` | `30`     | 回收站保留天数：软删除墓碑到期由每日任务硬删；客户端 UI 的「剩余 N 天」取自该值 |
| `PORT`                     | `3000`   | 监听端口                                                                        |
| `TRUST_PROXY`              | `true`   | 信任反向代理的 `X-Forwarded-*`（nginx / k3s ingress 场景保持开启）              |

## 数据可靠性：请务必阅读

**应用不自动备份。服务端现在是唯一副本，请自行配置备份。**

- Postgres 的 PVC 损坏或误删会导致全部片段丢失，浏览器没有另一份缓存。
- 定期在片段库面板使用 **「导出 JSON」**，并为 Postgres/PVC 配置数据库备份或快照。
- 恢复备份后，浏览器会在下次加载时重新读取服务端数据，不需要本机合并。

## 保存与并发

- 所有写入直接调用 REST，服务端确认后界面才显示成功；没有 2 秒防抖或后台同步队列。
- 离线不能保存，正文留在编辑器内存中，可复制或下载；没有恢复联网后的自动补传。
- `PATCH` 使用 `baseUpdatedAt` 乐观并发。409 时可另存为新片段、以服务端最新版本为基线覆盖，或放弃本地修改。
- `POST` 按客户端 UUID 幂等；导入与旧数据迁移走事务性 `/api/snippets/batch`。

## 回收站

删除不再是不可逆操作：条目先变成墓碑（`Snippet.deletedAt`）在回收站保留 `TOMBSTONE_RETENTION_DAYS` 天，期间客户端可恢复或彻底删除，到期由每日任务物理删除。相关端点（均需登录）：

| 方法与路径                       | 说明                                                                                  |
| -------------------------------- | ------------------------------------------------------------------------------------- |
| `GET /api/snippets/trash`        | 列出墓碑（按删除时间倒序），`meta.retentionDays` 回传保留天数                         |
| `POST /api/snippets/:id/restore` | 恢复：清墓碑并同时推进 `updatedAt` / `syncedAt`，其它设备同步后也会恢复               |
| `POST /api/snippets/:id/usage`   | 记录一次使用：`usageCount` +1、`lastUsedAt` 刷新、`syncedAt` 推进（`updatedAt` 不变） |
| `DELETE /api/snippets/:id/purge` | 彻底删除单条墓碑（在用条目返回 409 `NOT_TRASHED`）                                    |
| `DELETE /api/snippets/trash`     | 清空回收站，返回被物理删除的条数                                                      |

- **不要急于「彻底删除」**：它与「清空回收站」都会**立即物理删除**，无法恢复。
  普通删除会保留 `TOMBSTONE_RETENTION_DAYS` 天，期间可从回收站恢复。

- 敏感内容提醒：服务端**明文**存储片段内容，请把服务器与数据库视同拥有这些凭据的主机。
  定期导出并妥善保管备份。详见 [privacy.md](privacy.md)。

## 部署到 k3s

参考清单在 [deploy/k3s/](k3s/)（api Deployment/Service、Postgres StatefulSet + PVC、
Secret 模板）。Jenkins 流水线会自动构建并推送 web 与 api 两个镜像到 ghcr，
并在 main 分支构建后更新 k3s-home 的 GitOps 清单。
