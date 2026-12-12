# VimPaste 的 K3s 部署参考

本目录提供配置示例。集群使用 [k3s-home](https://github.com/kaiwenyao/k3s-home) 仓库的 `apps/vimpaste/` 清单。Jenkins 只更新镜像版本，修改本目录不会改变集群的环境变量或网络策略。

## 代理配置

请求经过 Traefik → web 容器中的 nginx → Fastify API。登录、注册和分享限流都使用 API 识别到的客户端 IP。两段代理分别校验自己的直连来源。

| 接收方      | 可信来源                      | 配置                                           |
| ----------- | ----------------------------- | ---------------------------------------------- |
| web nginx   | Traefik 连接 web 时的来源地址 | `NGINX_TRUSTED_INGRESS`，单个 IP 或 CIDR       |
| Fastify API | nginx 连接 API 时的来源地址   | `TRUST_PROXY`，单个或逗号分隔的多个 IP 或 CIDR |

**示例中的 `10.42.0.0/16` 只是假设的 Pod 网段。** 两段连接的实际来源可能不同。仅在网络策略确实限制访问来源时使用整个 Pod 网段。若无法确认来源，先保留默认值。默认情况下 nginx 忽略 TCP 请求附带的转发地址，API 按直接连接地址限流，多名访客可能共用同一额度。

### 1. 核对入口与网络隔离

以下只读命令供部署时核对命名空间、Pod 标签、地址和现有策略。节点声明的 Pod CIDR 可作参考，还要核对是否有地址转换。

```sh
kubectl get nodes -o custom-columns=NAME:.metadata.name,POD-CIDRS:.spec.podCIDRs
kubectl -n kube-system get pods -l app.kubernetes.io/name=traefik -o wide --show-labels
kubectl -n dev get pods -l 'app in (vimpaste,vimpaste-api)' -o wide --show-labels
kubectl -n dev get networkpolicy -o yaml
```

- 核对 [Traefik 入口配置](https://doc.traefik.io/traefik/reference/install-configuration/entrypoints/)。保持 `forwardedHeaders.insecure` 关闭。若 Traefik 前还有负载均衡器，只将其已确认的来源写入 `forwardedHeaders.trustedIPs`。
- 核对 [network-policy.yaml](network-policy.yaml) 中的选择器。示例放行 `kube-system` 的 Traefik Pod 到 `dev` 的 web TCP 80，以及 `dev` 的 web Pod 到同命名空间的 API TCP 3000。API Service 保持 [ClusterIP](api-service.yaml)，Ingress 只指向 web。
- 确认集群网络插件执行 [NetworkPolicy](https://kubernetes.io/docs/concepts/services-networking/network-policies/)。多条策略的放行范围会合并，需同时检查是否有其他策略放开了这些端口。先验证来源隔离和就绪探针，再启用网段信任。

### 2. 合并环境变量

将下面两段分别合并到对应 Deployment 的 `spec.template.spec.containers[]`。保留现有镜像、探针、资源限制和其他环境变量，已有同名变量时更新其值。以下片段不能作为完整 Deployment 提交。

web 的 `deployment.yaml` 使用下列配置。nginx 启动时渲染模板，从可信入口提供的地址列表中只取最后一项，再向 API 转发单个地址。

```yaml
- name: vimpaste
  env:
    - name: NGINX_TRUSTED_INGRESS
      value: '10.42.0.0/16'
```

API 的 [api-deployment.yaml](api-deployment.yaml) 使用下列配置。Fastify 只信任直连的指定代理，旧值 `true` 和单独的正整数跳数会导致启动校验失败。

```yaml
- name: api
  env:
    - name: TRUST_PROXY
      value: '10.42.0.0/16'
```

### 3. 发布与验收

1. 备份 PostgreSQL，按[分享功能升级说明](../../docs/share-links.md#上线与验证)先升级 API，再升级 web。API 启动时执行 `prisma migrate deploy`。确保使用支持上述配置的镜像。
2. 核对两个 Deployment 的滚动更新状态，并从正常入口检查存活和数据库就绪接口。将示例域名替换为实际站点。

```sh
kubectl -n dev rollout status deployment/vimpaste-api
kubectl -n dev rollout status deployment/vimpaste
SITE=https://vimpaste.example.com
curl -fsS "$SITE/api/healthz"
curl -fsS "$SITE/api/readyz"
```

3. 两个接口都应返回 HTTP 200。用测试账号验证登录、生成分享、匿名阅读、密码验证和撤销。使用两个不同出口 IP 核对响应中的 `X-RateLimit-Remaining` 独立变化。若所有访客共用额度，逐段检查代理看到的来源地址和配置，避免扩大信任范围。
4. 当前 API 使用单副本，进程重启后限流和退避记录清零。扩容前需改用共享计数和原子预占。

### 4. 回退

代理配置有误时，在 GitOps 中将新版 API 的 `TRUST_PROXY` 设为 `"false"`，将新版 web 的 `NGINX_TRUSTED_INGRESS` 设为 `"unix:"`，重新创建对应 Pod。此时可能暂时共用限流额度。若网络策略误拦截，先关闭相应代理信任，再恢复此前可用的策略或修正选择器，复查入口和探针。回退应用版本时另按[分享数据回退说明](../../docs/share-links.md#上线与验证)处理旧链接。

## 数据库与密钥

- [postgres-statefulset.yaml](postgres-statefulset.yaml) 和 [postgres-service.yaml](postgres-service.yaml) 提供独立 PostgreSQL 17 与持久卷。浏览器只保留界面偏好，请按[数据可靠性说明](../../docs/self-hosting.md#数据可靠性请务必阅读)安排备份。
- [sealed-secret.yaml](sealed-secret.yaml) 使用 strict scope，目标为 `dev/vimpaste-api-secrets`。变更名称、命名空间或轮换密钥时，使用目标集群的公共证书重新执行 `kubeseal`，不要提交明文密钥。
