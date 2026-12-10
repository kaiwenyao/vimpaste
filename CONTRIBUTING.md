# 贡献指南

## 开发流程

```bash
npm install
npm run dev
```

## 提交前必须通过的质量门槛

```bash
npm run lint
npm run typecheck
npm test -- --run
npm run build          # 云端登录版 → dist/
npm run test:e2e       # 先构建一次，再跑四个 Playwright 项目
```

## 端到端测试

Playwright 分四个项目：`desktop` / `mobile` 覆盖编辑器工作区，`cloud-desktop` / `cloud-mobile` 覆盖登录门、同步、回收站与收藏夹。所有项目使用同一份构建，并默认通过请求拦截以测试账号登录，不需要真实服务器。只跑其中一部分：

```bash
npx playwright test --project=mobile
npx playwright test e2e/saved.spec.ts
```

`reuseExistingServer` 在本机默认开启：如果已有 `npm run preview` 在跑，改完代码要先重新 `npm run build`，否则测的还是旧产物。

## 约定

- 提交信息使用简洁的祈使句（如 `feat: 占位符导航`）。
- 保持隐私红线：不要把编辑内容持久化到任何 Web 存储、URL 或日志；不要引入第三方分析、远程字体或会上传内容的服务。
- 新增依赖前请说明用途，保持自托管与无第三方上报的架构。
- 改动涉及用户可见行为时，请同步更新 README 与帮助面板文案。
- 界面改动要同时过桌面（≥1024px）与窄屏两套布局：保存 / 复制、属性与变量面板、各类菜单在两种布局下入口不同。`e2e/helpers.ts` 里的入口函数已经按布局分支，新用例请复用它们，不要直接写死某一侧的选择器。
