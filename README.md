# VimPaste

**为 AI 生成命令与 Prompt 准备的、支持 Vim 的自托管临时代码编辑器与片段库。**

AI 返回的安装命令和 Prompt 模板里常夹着 `YOUR_TOKEN`、`<IP_ADDRESS>`、`{{变量}}` 等需要替换的内容。直接在终端里修改很难定位光标，还容易弄坏引号与续行符。VimPaste 把这一步搬到浏览器里：**粘贴 → 自动识别语言与占位符 → `]v` 跳位或面板填充 → 一键复制**。编辑与识别在浏览器本地完成，登录自托管账号后片段可跨设备同步与分享。

[界面预览](#界面预览) · [核心特性](#核心特性) · [主题外观](#主题外观) · [快捷键](#快捷键) · [快速部署](#快速部署) · [隐私与安全](#隐私与安全) · [本地开发](#本地开发)

## 界面预览

| 桌面编辑器                                          | 桌面片段库                                          |
| --------------------------------------------------- | --------------------------------------------------- |
| ![VimPaste 桌面编辑器](docs/screenshot-desktop.png) | ![VimPaste 桌面片段库](docs/screenshot-library.png) |

<details>
<summary>查看移动端界面截图</summary>

<br />

<table>
  <tr>
    <td align="center"><img src="docs/screenshot-mobile.png" alt="VimPaste 移动编辑器" width="260" /><br /><sub>移动编辑器</sub></td>
    <td align="center"><img src="docs/screenshot-mobile-library.png" alt="VimPaste 移动片段库" width="260" /><br /><sub>移动片段库</sub></td>
  </tr>
</table>

</details>

## 核心特性

### 编辑器与多键位

- **CodeMirror 6 内核**：支持语法高亮、当前行高亮、括号匹配与页内搜索（`Ctrl/Cmd+F`）。不做任何自动格式化，粘贴什么、复制出去的就是什么。
- **命令与 Prompt 双形态**：**命令**使用等宽字体与行号，桌面默认横向滚动（可按需切换显示折行，不改动内容），窄屏默认折行；**Prompt** 使用无衬线字体、软换行、无行号，支持 Markdown 轻高亮。
- **三种键位模式**：支持 **Vim**、**普通编辑器** 与 **Emacs**（readline 常用键位）。新用户按设备自动选择默认键位（桌面默认 Vim，触屏设备默认普通编辑器），点击状态栏左下角的模式徽标即可随时切换。

### 占位符识别与变量填充

- **自动识别占位符**：识别 `YOUR_TOKEN`、`REPLACE_ME`、`<IP_ADDRESS>`、`${PASSWORD}`、`$YOUR_TOKEN`、`*_HERE` 及环境变量赋值中的占位值（如 `export API_KEY="你的 API Key"`、`DEEPSEEK_API_KEY=sk-xxx`、`GITHUB_TOKEN=""`），真实配置值不误标；同时识别 Prompt 中的 `{{变量}}` 与 `[请填写…]`。
- **两种替换工作流**：
  - **原地替换**：Vim Normal 模式下用 `]v` / `[v` 跳转并选中占位符直接替换（任意键位下也可点击编辑条上的 `‹` / `›`）。
  - **模板填充（「填充变量」面板）**：命令与 Prompt 共用，相同占位文本自动合并为一个字段，聚焦字段时全文高亮全部出现位置；「填充并复制」直接产出替换结果而不改写编辑器原文，未填字段可选择保留原占位符或留空。填写值仅保存在当前页面内存中。
- **语言自动识别**：Shell 特征优先（Shebang、管道进 `sh`、`sh -s -`、续行反斜杠、环境变量赋值等），再由 highlight.js 在受限候选语言（Shell/Bash、PowerShell、YAML、JSON、JavaScript、TypeScript、Python、SQL、Dockerfile、Nginx，未命中回落纯文本）内评分并按需加载语言包，支持手动覆盖或恢复自动识别。

### 云端片段库与分享

- **显式手动保存**：只有点击「保存」或按 `Ctrl/Cmd+S` 才写入服务端，复制不会顺带入库。支持首次保存自动标题建议、保存前本地疑似密钥检测提醒，以及基于 `baseUpdatedAt` 的乐观并发冲突处理（另存为新片段 / 覆盖 / 放弃修改）。
- **检索、组织与只读预览**：支持收藏夹（自定义名称、颜色与排序）、标签（`#tag` 与多词 AND 检索）、置顶、全文搜索与命中高亮、排序（最近更新 / 最近使用 / 标题）与使用次数统计。桌面采用可拖动分隔条的双栏布局，预览与详情复用只读 CodeMirror 实例，支持语法高亮、虚拟滚动以及直接「填充并复制」。
- **回收站与导入导出**：删除的条目进入回收站（默认保留 30 天，可恢复、彻底删除或清空）；支持全量 JSON 导出，以及本地解析去重预览后的事务性批量导入（单批最多 500 条）。
- **[分享链接](docs/share-links.md)**：一键生成免登录只读快照链接，可选访问密码（Argon2id 哈希 + 限流退避）。原文后续修改不会影响已发布快照，撤销链接或移入回收站后立即失效。

### 高效工作流与现代 Web

- **快速取用面板**：任意位置按 `Cmd+K`（macOS）/ `Ctrl+K`（Windows & Linux；Emacs 键位为 `Alt+K`）搜索片段，`Enter` 直接复制或进入填充，`Shift+Enter` 在编辑器中打开。
- **现代浏览器 API**：基于原生 `<dialog>`、Popover API、CSS Anchor Positioning 与 View Transitions（尊重 `prefers-reduced-motion`），不支持的浏览器优雅降级。不注册 Service Worker 离线缓存，每次打开即线上最新版本。

## 主题外观

内置 **12 套配色主题**（默认「跟随系统」，首帧同步上色无闪烁），共用同一套语义令牌与对比度守护（正文 ≥ 4.5∶1，可操作边界 ≥ 3∶1）：

- **基础**：深色、浅色（对齐 T3 Code 配色）、高对比
- **T3 Code 调色板**：Grove、Ocean、Ember、Iris（各含浅色与深色两版）
- **P5R 红黑**：取自《女神异闻录 5 皇家版》预告信——红地、墨板、纸白剪纸主操作，直角硬边阴影与粗斜体标题，并附带专属的平行四边形 View Transitions 动效（导航光标飞跃、斜切扫屏、片段库行光标滑动；开启系统「减少动态效果」时仅保留静态样式）。

<details>
<summary>查看 P5R 红黑主题截图（桌面与移动端）</summary>

<br />

| P5R 桌面编辑器                          | P5R 桌面片段库                          |
| --------------------------------------- | --------------------------------------- |
| ![P5R 桌面编辑器](docs/p5r-desktop.png) | ![P5R 桌面片段库](docs/p5r-library.png) |

<table>
  <tr>
    <td align="center"><img src="docs/p5r-mobile.png" alt="P5R 移动编辑器" width="240" /><br /><sub>P5R 移动编辑器</sub></td>
    <td align="center"><img src="docs/p5r-mobile-library.png" alt="P5R 移动片段库" width="240" /><br /><sub>P5R 移动片段库</sub></td>
  </tr>
</table>

</details>

## 快捷键

### 全局与编辑器

| 按键               | 作用                                                              |
| ------------------ | ----------------------------------------------------------------- |
| `]v` / `[v`        | Vim Normal 模式下跳转到下一个 / 上一个占位符并选中                |
| `Ctrl/Cmd+Enter`   | 复制全部内容（编辑器聚焦时）                                      |
| `Ctrl/Cmd+S`       | 保存当前内容到片段库（唯一保存入口）                              |
| `Ctrl/Cmd+F`       | 打开编辑器内搜索                                                  |
| `Cmd+K` / `Ctrl+K` | 任意位置打开快速取用面板（Windows/Linux 的 Emacs 键位为 `Alt+K`） |
| `?`                | 打开快捷键与使用帮助（焦点不在正文或输入框内时）                  |
| `Esc`              | 返回 Vim Normal 模式，或关闭当前对话框 / 菜单                     |

### 片段库（`#/saved`）

焦点不在输入框内时支持纯键盘浏览与取用：

| 按键                   | 作用                                       |
| ---------------------- | ------------------------------------------ |
| `/`                    | 聚焦搜索框                                 |
| `j` / `k` 或 `↓` / `↑` | 移动选中项                                 |
| `Enter`                | 预览选中项（窄屏进入详情页）               |
| `y`                    | 复制选中项（有占位符时打开「填充并复制」） |
| `e`                    | 在编辑器中打开选中项                       |
| `Esc`                  | 从搜索框清空或返回列表                     |

> 完整的 Vim / Emacs 按键表与触屏操作说明可在应用内按 `?`（或点击导航「帮助」）查看。

## 快速部署

使用 Docker Compose 一键启动 PostgreSQL 17、API（Fastify）与前端（Nginx）：

```bash
git clone https://github.com/kaiwenyao/vimpaste.git
cd vimpaste
docker compose up -d
```

- 访问地址：<http://localhost:8080>
- 健康检查：`curl http://localhost:8080/api/healthz`
- 本地 Compose 默认开放注册（`DISABLE_REGISTRATION=false`），可在页面直接注册账号；生产环境默认关闭注册，需用 `npm run create-user` 创建账号。

> [!IMPORTANT]
> 会话 Cookie 带有 `Secure` 属性，除 `localhost` 外必须在 **HTTPS** 下访问，否则登录不会生效。

更多环境变量、反向代理限流、数据备份与 K3s 部署说明见：

- [自托管部署指南](docs/self-hosting.md)
- [K3s 部署清单](deploy/k3s/README.md)
- [分享链接设计说明](docs/share-links.md)

## 隐私与安全

- **本地优先处理**：编辑、语言识别、占位符解析、语法高亮与疑似密钥检测均在浏览器本地完成；无第三方分析、广告或远程字体（Inter 与 JetBrains Mono 随构建产物同源分发），生产构建注入严格同源 CSP。
- **浏览器不存正文**：服务端 PostgreSQL 是片段数据的唯一存放处。未保存草稿与变量填写值仅存于当前标签页内存中，浏览器仅在 `localStorage`（`vimpaste.prefs.v1`）保存键位、主题、字号、折行、排序与栏宽等非敏感偏好。
- **自行做好备份**：服务端明文存储片段内容且应用不自动备份，请定期使用片段库的「导出全部为 JSON」并为 PostgreSQL 配置备份或快照。

完整的数据流、偏好白名单、旧版数据迁移与安全边界请参阅 [docs/privacy.md](docs/privacy.md) 与 [SECURITY.md](SECURITY.md)。

## 本地开发

**技术栈**：前端 React 19 + TypeScript + CodeMirror 6 + Vite；后端 Fastify + Prisma + PostgreSQL 17。  
**环境要求**：Node.js 20.19+（推荐 22 / 24）。

```bash
# 前端开发服务器
npm install
npm run dev

# 服务端开发服务器（需本地运行 Postgres，详见 docs/self-hosting.md）
cd server
npm install
npm run dev
```

### 常用检查与测试

```bash
# 前端
npm run lint              # ESLint
npm run typecheck         # TypeScript 类型检查
npm test -- --run         # Vitest 单元测试
npm run build             # 类型检查 + 生产构建 + 产物体积检查
npm run test:e2e          # Playwright 端到端测试（首次需执行 npx playwright install chromium）

# 服务端
cd server
npm run lint && npm run typecheck
TEST_DATABASE_URL=postgresql://vimpaste:vimpaste@localhost:5432/vimpaste_test npm test -- --run
```

测试项目划分、提交流程与代码规范详见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## License

[MIT](LICENSE)
