# VimPaste UI / UX 现代化（第三轮）

基线 `02f244c`，日期 2026 年 12 月。目标是在不换视觉身份的前提下，把覆盖层、视图切换、片段库检索与使用记录做一次平台化升级。

## 覆盖层：原生 dialog + popover

- 对话框改为原生 `<dialog>` + `showModal()`：top layer、`::backdrop`、背景 inert、焦点限制、`Esc` / 返回手势与关闭后的焦点归还都由浏览器负责。`closedby="any"` 支持点遮罩关闭；Safari 还不支持 `closedby`，用按下/抬起都在弹窗外侧的指针位置兜底。
- 唯一保留的自写逻辑是首尾 Tab 的闭合：Chromium 在最后一个可聚焦元素之后会先把焦点交给 `document.body`，不拦一下焦点环会消失。其余 Tab 行为仍交给浏览器。
- `prefers-reduced-motion`、`@starting-style`、`transition-behavior: allow-discrete` 与 `overlay` 负责进出场；不支持 discrete top-layer 过渡的环境（含 jsdom）立即卸载。
- 菜单是 `popover="auto"`：点外关闭、Esc、top layer 由平台负责。位置用 CSS anchor positioning（`position-area` + `position-try-fallbacks`）；不支持 anchor positioning 的浏览器退回贴底的固定浮层。菜单仍保留完整的 ARIA menu 键盘契约（↑↓/Home/End/Tab 离开/Enter）。
- 首次保存的命名框同样是 popover，锚定保存按钮；Esc 仍按「用建议标题保存」处理，点外关闭等价取消。

## 视图切换

`#/`、`#/saved`、`#/saved/:id`、`#/trash` 之间的 hash 路由更新包在 `document.startViewTransition` 里（`flushSync` 保证浏览器截到新状态）。导航单独命名、不参与淡出；内容 120ms 淡出、180ms 淡入 + 6px 上移。`prefers-reduced-motion: reduce` 或不支持 View Transitions 时就是一次普通更新。

## 片段库检索

- 搜索区是 `<search>`，输入 `type="search"`；有内容时显示「清除搜索」，并隐藏 WebKit 自带取消按钮。结果计数用 `<output aria-live="polite">` 播报「N 条结果」。
- 过滤用 `useDeferredValue`，输入不被 500 条内容的 `toLowerCase/includes` 阻塞。
- 命中在标题与备注里用 `<mark class="hl">` 高亮；标题/备注都没命中、正文命中时，第二行显示正文里的命中上下文（前后各 24 字符）。
- `Esc` 在搜索框有内容时先清空，再按一次才把焦点交回列表；无结果态给出「清除搜索与筛选」。

## 排序与使用记录

- `librarySort` 是本机偏好：`updated`（默认，最近更新）/ `used`（最近使用）/ `title`（标题）。置顶条目永远在前；组内按所选排序。快速取用面板空查询时也按「置顶 → 最近使用 → 更新时间」排列。
- `Snippet` 增加可选的 `usageCount` / `lastUsedAt`。每次成功复制（编辑器、片段库、快速取用、填充并复制、详情内填充）先本地 +1；**不改 `updatedAt`、不触发同步队列**。
- 登录版如果条目已同步，再 fire-and-forget `POST /api/snippets/:id/usage`：服务端原子 `usageCount+1`、`lastUsedAt=now`，推进 `syncedAt`（其它设备增量拉取看得到）但不推进 `updatedAt`（避免内容冲突）。
- 服务端所有更新路径对 usage 取 `max(库内, 负载)`，`lastUsedAt` 只向前；过期的离线负载不会把计数改小。客户端拉取合并同样取 max。
- 详情「属性与同步详情」显示「用过 N 次 · 最近 …」；没有记录时不显示这一行。

## 视觉精修

- 新增动效令牌（120/180ms、`--ease-out`）、`--focus-width`、`--radius-xs`、`--fs-subtitle`/`--lh-subtitle`。按钮有 1px 按压反馈；标题 `text-wrap: balance`、段落 `text-wrap: pretty`。
- 导航当前项改为底部 2px 强调线；1024–1279px 时「设置 / 帮助」收成图标。上下文栏始终显示类型 chip，保存/复制前加分隔线；编辑条的「折行」从 checkbox 换成 `aria-pressed` 按钮。
- 列表行行首加类型字形（CSS 生成，不进入行文本），标题/备注单行省略，选中态沿用左侧强调条。列宽改为 `clamp(300px, 34%, 380px)`，空间还给预览。
- 设置的颜色主题从 `<select>` 换成 4 张带三色色板的单选卡；强制颜色模式下用 `outline` 标出选中项。字号滑块保留实时预览。
- 主题切换同步 `<meta name="theme-color">`；`theme-init.js` 首帧就写对，`main.tsx` 现在会解析「跟随系统」，不再把 `system` 写进 `data-theme`。
- `prefers-contrast: more` 提升边框可见度；`forced-colors: active` 给按钮、标签、选中行、弹窗与主题卡补边框/轮廓。

## 测试

- jsdom 不实现原生 dialog / popover：`src/test/setup.ts` 补最小桩；`tests/unit/dialog.test.tsx` 保留打开、初始焦点、cancel、关闭与 `onClosed`，Tab 循环/背景 inert/焦点归还移到 `e2e/dialog.spec.ts`。
- Playwright 默认 `reducedMotion: 'reduce'`；`e2e/motion.spec.ts` 用 `no-preference` 验证确实调用了 `startViewTransition`，另一条验证 reduced motion 下不调用。
- `e2e/saved.spec.ts` 覆盖搜索高亮/计数/清除、排序持久化、复制后的使用计数与「最近使用」顺序。
- 服务端 `server/tests/usage.test.ts` 覆盖 401、归属/墓碑 404、自增、`updatedAt` 不变、`syncedAt` 前进、过期 sync/upsert 不降低 usage。
