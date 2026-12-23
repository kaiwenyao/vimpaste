// =============================================================================
// VimPaste 持续集成流水线（测试 + 构建 + 镜像推送）
// =============================================================================
// 运行形态：在常驻 Ubuntu 构建节点（标签 docker-builder）上直接运行。节点以普通
// 用户 jenkins 运行（在 docker 组），自身不装 Node.js，代码检查、测试与构建都
// 通过 docker run 在 node:24-alpine 容器中执行，镜像构建与推送直接用宿主机的
// docker CLI。PostgreSQL 测试库是每次构建独立启动的临时容器（tmpfs 存储、不
// 映射宿主机端口，通过共享网络命名空间用 127.0.0.1:5432 访问），post 阶段清理。
//
// 与 firmament 的差异：本项目只做测试与构建，没有部署阶段；镜像推送到
// GitHub Container Registry（ghcr.io），标签只打 commit 短 SHA，不打 latest，
// 每个 commit 的镜像不可变，可随时按 SHA 回溯。
// =============================================================================
pipeline {
    agent { label 'docker-builder' }

    options {
        // 常驻节点上卡死的构建会一直占用 executor，超时时间留足 npm 与镜像构建余量
        timeout(time: 30, unit: 'MINUTES')
    }

    environment {
        // BUILD_TAG 含 Jenkins 任务名（可能带 / 等 Docker 容器名不允许的字符）与末尾构建编号，只替换非法字符、不截断，保证每个构建名字唯一
        PG_CONTAINER = ('vimpaste-pg-' + env.BUILD_TAG).replaceAll('[^a-zA-Z0-9_.-]', '-')
    }

    stages {
        stage('1. 拉取代码') {
            steps {
                checkout scm
            }
        }

        stage('2. 代码检查与单元测试') {
            steps {
                // 先启动本构建专用的 PostgreSQL（不映射宿主机端口，避免并发构建冲突），
                // 与后续 npm ci 并行初始化；node 容器用 --network container:... 共享其网络
                echo '启动测试数据库...'
                sh '''
                    docker run -d --init \
                        --name "$PG_CONTAINER" \
                        --cpus 1 --memory 512m \
                        --tmpfs /var/lib/postgresql/data:rw,size=256m \
                        -e POSTGRES_USER=vimpaste \
                        -e POSTGRES_PASSWORD=vimpaste \
                        -e POSTGRES_DB=vimpaste \
                        postgres:17-alpine
                '''

                echo '安装依赖...'
                sh 'docker run --rm --init --user "$(id -u):$(id -g)" --cpus 2 --memory 4g -v "$WORKSPACE:$WORKSPACE" -w "$PWD" -e HOME=/tmp -e NO_COLOR=1 node:24-alpine npm ci'
                echo '正在运行 ESLint 代码检查...'
                sh 'docker run --rm --init --user "$(id -u):$(id -g)" --cpus 2 --memory 4g -v "$WORKSPACE:$WORKSPACE" -w "$PWD" -e HOME=/tmp -e NO_COLOR=1 node:24-alpine npm run lint'
                echo '正在运行 TypeScript 类型检查...'
                sh 'docker run --rm --init --user "$(id -u):$(id -g)" --cpus 2 --memory 4g -v "$WORKSPACE:$WORKSPACE" -w "$PWD" -e HOME=/tmp -e NO_COLOR=1 node:24-alpine npm run typecheck'
                // --run 强制 vitest 跑一遍就退出，不进入 watch 模式
                echo '正在运行单元测试（Vitest）...'
                sh 'docker run --rm --init --user "$(id -u):$(id -g)" --cpus 2 --memory 4g -v "$WORKSPACE:$WORKSPACE" -w "$PWD" -e HOME=/tmp -e NO_COLOR=1 node:24-alpine npm test -- --run'

                // v2：server/ 是独立 npm 包，用自己的工具链跑质量门
                echo '安装 server 依赖...'
                dir('server') {
                    sh 'docker run --rm --init --user "$(id -u):$(id -g)" --cpus 2 --memory 4g -v "$WORKSPACE:$WORKSPACE" -w "$PWD" -e HOME=/tmp -e NO_COLOR=1 node:24-alpine npm ci'
                    echo '正在运行 server ESLint...'
                    sh 'docker run --rm --init --user "$(id -u):$(id -g)" --cpus 2 --memory 4g -v "$WORKSPACE:$WORKSPACE" -w "$PWD" -e HOME=/tmp -e NO_COLOR=1 node:24-alpine npm run lint'
                    echo '正在运行 server 类型检查...'
                    sh 'docker run --rm --init --user "$(id -u):$(id -g)" --cpus 2 --memory 4g -v "$WORKSPACE:$WORKSPACE" -w "$PWD" -e HOME=/tmp -e NO_COLOR=1 node:24-alpine npm run typecheck'
                }

                // postgres 首次初始化会先起一个只监听 unix socket 的临时服务，
                // 必须用 pg_isready -h 127.0.0.1 探测 TCP 端口，避免误判已就绪
                echo '正在等待测试数据库就绪...'
                sh '''
                    timeout=60
                    until docker exec "$PG_CONTAINER" pg_isready -h 127.0.0.1 -U vimpaste -d vimpaste >/dev/null 2>&1; do
                        timeout=$((timeout - 2))
                        if [ "$timeout" -le 0 ]; then
                            echo 'PostgreSQL 测试容器 60 秒内未就绪，容器日志如下：'
                            docker logs "$PG_CONTAINER" || true
                            exit 1
                        fi
                        sleep 2
                    done
                '''

                echo '正在应用测试库迁移...'
                // Prisma CLI 从 schema.prisma 的 env("DATABASE_URL") 读取迁移目标；
                // TEST_DATABASE_URL 仅供 Vitest 的测试辅助代码使用。
                dir('server') {
                    sh 'docker run --rm --init --user "$(id -u):$(id -g)" --cpus 2 --memory 4g -v "$WORKSPACE:$WORKSPACE" -w "$PWD" -e HOME=/tmp -e NO_COLOR=1 --network "container:$PG_CONTAINER" -e DATABASE_URL=postgresql://vimpaste:vimpaste@127.0.0.1:5432/vimpaste node:24-alpine npx prisma migrate deploy'
                    echo '正在运行 server 集成测试（Vitest + Prisma）...'
                    // server/package.json 的 test 脚本已经是 vitest --run，不能重复传 --run。
                    sh 'docker run --rm --init --user "$(id -u):$(id -g)" --cpus 2 --memory 4g -v "$WORKSPACE:$WORKSPACE" -w "$PWD" -e HOME=/tmp -e NO_COLOR=1 --network "container:$PG_CONTAINER" -e TEST_DATABASE_URL=postgresql://vimpaste:vimpaste@127.0.0.1:5432/vimpaste node:24-alpine npm test'
                }
            }
        }

        stage('3. 构建项目') {
            steps {
                // npm run build = tsc -b + vite build + scripts/check-build.mjs
                //（构建产物缺失或 gzip 体积超出预算时以非零退出码失败）
                echo '构建前端项目...'
                sh 'docker run --rm --init --user "$(id -u):$(id -g)" --cpus 2 --memory 4g -v "$WORKSPACE:$WORKSPACE" -w "$PWD" -e HOME=/tmp -e NO_COLOR=1 node:24-alpine npm run build'
            }
        }

        stage('4. 构建并推送镜像') {
            // 不区分分支与 PR：任何构建（包括 PR 构建）都推送镜像，
            // 便于在合入前就能拿 PR 的镜像到真实环境（如 k3s）验证。
            // 标签是本次 commit 的短 SHA，各分支/PR 的镜像互不覆盖。
            steps {
                script {
                    // GitHub Container Registry 登录凭据：专用凭据 ghcr-token
                    //（usernamePassword 类型）：用户名 = kaiwenyao，密码 = 勾选了
                    // write:packages 的 classic PAT。该凭据只用于推镜像，权限
                    // 最小化；git 拉取/推送等其他用途仍走 github-token。
                    withCredentials([usernamePassword(credentialsId: 'ghcr-token', usernameVariable: 'GHCR_USER', passwordVariable: 'GHCR_PASS')]) {
                        def gitCommit = sh(returnStdout: true, script: 'git rev-parse --short HEAD').trim()

                        // 镜像名 ghcr.io/<GitHub 用户名>/vimpaste，标签 = commit 短 SHA。
                        // ghcr 要求命名空间全小写，这里统一 toLowerCase 兜底。
                        def image = "ghcr.io/${env.GHCR_USER.toLowerCase()}/vimpaste:${gitCommit}"
                        def apiImage = "ghcr.io/${env.GHCR_USER.toLowerCase()}/vimpaste-api:${gitCommit}"

                        // 节点常驻：DOCKER_CONFIG 放在工作区外的临时目录，不写 $HOME/.docker，
                        // 也不进入构建上下文，结束后无论成败都删除。
                        withEnv([
                            "DOCKER_CONFIG=${env.WORKSPACE_TMP}/docker-config",
                            "IMAGE=${image}",
                            "API_IMAGE=${apiImage}"
                        ]) {
                            try {
                                // --password-stdin 避免令牌出现在进程命令行中
                                sh 'mkdir -p "$DOCKER_CONFIG" && echo "$GHCR_PASS" | docker login ghcr.io -u "$GHCR_USER" --password-stdin'

                                // 两个镜像的 build + push 放在同一个 sh 进程里持锁执行：同一 commit 的分支/PR 构建并发
                                // build、push 同一标签时会在共享 Docker 守护进程上互相顶掉 manifest，用 flock 互斥这一段即可
                                sh '''
                                    set -eu

                                    mkdir -p "$HOME/.cache/vimpaste-ci"
                                    exec 9>"$HOME/.cache/vimpaste-ci/publish.lock"
                                    flock 9

                                    echo "准备推送镜像: $IMAGE"
                                    # 只打 commit 短 SHA 标签并推送；按需求不打 latest
                                    docker build -t "$IMAGE" .
                                    docker push "$IMAGE"

                                    # v2：API 镜像（server/Dockerfile 多阶段）
                                    echo "准备推送 API 镜像: $API_IMAGE"
                                    docker build -t "$API_IMAGE" -f server/Dockerfile .
                                    docker push "$API_IMAGE"
                                '''
                            } finally {
                                sh 'rm -rf "$DOCKER_CONFIG"'
                            }
                        }
                    }
                }
            }
        }

        // GitOps 落地：把 k3s-home 中 vimpaste 的镜像更新为本次构建的镜像，
        // 并直接 commit + push 到 k3s-home main；清单已是当前镜像时跳过。
        stage('5. 更新 GitOps 清单') {
            when {
                branch 'main'
            }

            steps {
                withCredentials([
                    usernamePassword(
                        credentialsId: 'k3s-home-write',
                        usernameVariable: 'GITOPS_USER',
                        passwordVariable: 'GITOPS_TOKEN'
                    )
                ]) {
                    sh '''
                        set -eu

                        rm -rf gitops-repo

                        # 常驻节点上并发构建不能共用固定 askpass 路径，放到本构建临时目录并随退出删除
                        mkdir -p "$WORKSPACE_TMP"
                        ASKPASS=$(mktemp "$WORKSPACE_TMP/git-askpass.XXXXXX")
                        trap 'rm -f "$ASKPASS"' EXIT

                        cat > "$ASKPASS" <<'EOF'
#!/bin/sh
case "$1" in
  *Username*) echo "$GITOPS_USER" ;;
  *Password*) echo "$GITOPS_TOKEN" ;;
esac
EOF

                        chmod 700 "$ASKPASS"

                        GIT_ASKPASS="$ASKPASS" \
                        GIT_TERMINAL_PROMPT=0 \
                        git clone https://github.com/kaiwenyao/k3s-home.git gitops-repo

                        NEW_IMAGE="ghcr.io/kaiwenyao/vimpaste:$(git rev-parse --short HEAD)"
                        NEW_API_IMAGE="ghcr.io/kaiwenyao/vimpaste-api:$(git rev-parse --short HEAD)"

                        echo "部署镜像: $NEW_IMAGE / $NEW_API_IMAGE"

                        sed -i \
                          "s#image: ghcr.io/kaiwenyao/vimpaste:.*#image: ${NEW_IMAGE}#" \
                          gitops-repo/apps/vimpaste/deployment.yaml

                        sed -i \
                          "s#image: ghcr.io/kaiwenyao/vimpaste-api:.*#image: ${NEW_API_IMAGE}#" \
                          gitops-repo/apps/vimpaste/api-deployment.yaml

                        if git -C gitops-repo diff --quiet; then
                            echo "GitOps 清单已经是当前镜像，无需更新"
                            exit 0
                        fi

                        git -C gitops-repo config user.name "Jenkins"
                        git -C gitops-repo config user.email "jenkins@vimpaste.local"

                        git -C gitops-repo add apps/vimpaste
                        git -C gitops-repo commit -m "deploy(vimpaste): ${NEW_IMAGE##*:}"

                        GIT_ASKPASS="$ASKPASS" \
                        GIT_TERMINAL_PROMPT=0 \
                        git -C gitops-repo push origin main
                    '''
                }
            }
        }
    }

    post {
        success {
            echo "✅ 测试、构建与镜像推送成功"
        }
        failure {
            echo "❌ 测试、构建或推送失败，请检查日志"
        }
        always {
            script {
                // 各步清理互不影响：即使没拿到 agent 或某步失败，也不掩盖真实构建结果
                try {
                    sh 'docker rm -f -v "$PG_CONTAINER" || true'
                } catch (err) {
                    echo "清理 PostgreSQL 测试容器时出错（已忽略）：${err}"
                }
                try {
                    cleanWs()
                } catch (err) {
                    echo "清理工作空间时出错（已忽略）：${err}"
                }
            }
        }
    }
}
