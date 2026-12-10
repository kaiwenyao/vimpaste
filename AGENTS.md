# Agent / 贡献约定

## 浏览器支持策略

目标：**Baseline 2025**（Chrome / Edge 131+、Firefox 134+、Safari 18.3+）。

- **Baseline 广泛可用**：直接用，不写回退。
- **Newly available**（Popover、View Transitions、`@starting-style`）：必须特性检测或 `@supports`；缺失时保持原来的即时行为。
- **非 Baseline**（CSS anchor positioning、`closedby`、`overlay`、`transition-behavior: allow-discrete`）：提供 `@supports` 或指针位置降级，不加载 polyfill。
- 新增覆盖层优先用原生 `<dialog>` / Popover API，不要再手写焦点陷阱、`inert` 背景或 `getBoundingClientRect` 定位。
- jsdom 不实现 dialog / popover：单测在 `src/test/setup.ts` 用最小桩；焦点循环、Esc、点外关闭等真实行为交给 Playwright（`e2e/dialog.spec.ts`）。

## 常用命令

```bash
npm run lint
npm run typecheck
npm test -- --run
npm run build
npm run test:e2e          # 会先构建唯一的云端登录版产物
cd server && npm run lint && npm run typecheck
```

测试默认 `reducedMotion: 'reduce'`，动效不会影响断言；`e2e/motion.spec.ts` 单独覆盖正常模式。

## 设计约束

- 颜色、字号、间距、圆角、动效都走 `src/styles/tokens.css` 的令牌；三套主题共用同一套骨架。
- 对比度由 `tests/unit/themeContrast.test.ts` 守护：正文/说明/注释 ≥ 4.5∶1，可操作边界/焦点 ≥ 3∶1。
- 不引入 UI 框架、远程字体、Service Worker 或第三方 polyfill。
- 片段内容只写服务端；浏览器只存 `vimpaste.prefs.v1` 白名单内的界面偏好，不引入第三方上报。
