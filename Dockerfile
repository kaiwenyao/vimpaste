# =============================================================================
# VimPaste 容器镜像
# =============================================================================
# 多阶段构建：
#   阶段一（node）—— 安装依赖并执行完整构建（tsc + vite build + 体积预算检查）
#   阶段二（nginx）—— 只拷贝 dist 静态产物，由 nginx 托管 SPA
#
# 唯一的前端产物固定由根路径托管，与 nginx 的 SPA / API 同源反代配置一致。
# =============================================================================

# ---------- 阶段一：构建 ----------
FROM node:24-alpine AS build
WORKDIR /app

# 先只拷贝 lockfile 安装依赖，充分利用 Docker 层缓存：
# 源码改动不会触发 node_modules 重新下载
COPY package.json package-lock.json ./
RUN npm ci

COPY . .

RUN npm run build

# ---------- 阶段二：运行 ----------
FROM nginx:1.29-alpine

COPY --from=build /app/dist /usr/share/nginx/html
# 官方 nginx 入口替换模板变量。默认不信任任何 TCP 来源的转发头。
ENV NGINX_TRUSTED_INGRESS=unix:
COPY nginx.conf /etc/nginx/templates/default.conf.template

EXPOSE 80
