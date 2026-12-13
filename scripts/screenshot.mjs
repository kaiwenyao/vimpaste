/**
 * 生成 README 截图：桌面与移动视口下的编辑器与片段库。
 * 先 `npm run build && npm run preview`（默认 4173 端口），再 `node scripts/screenshot.mjs`。
 * 片段库里是几条示例片段，只为展示列表与预览的版式。
 *
 * 主题：`THEME=p5r node scripts/screenshot.mjs` 拍 P5R 红黑，输出 `docs/p5r-*.png`；
 * 不带 THEME 时拍默认深色，输出沿用 `docs/screenshot-*.png`。`PREFIX` 可以单独改文件名前缀。
 *
 * 应用是云端登录版，所以脚本拦截 `/api/**` 给出最小可用服务端（会话 + 片段 + 收藏夹 + 标签），
 * 不依赖真实服务器；响应信封与 e2e/fixtures.ts 的 `ok()` 一致。
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { chromium } from '@playwright/test'

const BASE = process.env.BASE ?? 'http://localhost:4173/'
const THEME = process.env.THEME ?? 'dark'
const PREFIX = process.env.PREFIX ?? (THEME === 'dark' ? 'screenshot' : THEME)

const K3S = [
  "curl -sfL https://get.k3s.io | K3S_TOKEN='YOUR_TOKEN' sh -s - server \\",
  '  --server https://10.10.0.11:6443 \\',
  '  --node-ip 10.10.0.12 \\',
  '  --advertise-address 10.10.0.12 \\',
  '  --flannel-iface eth1',
].join('\n')

const PROMPT = [
  '你是资深 SRE。请为 {{service}} 写一份 {{kind}}，面向 {{audience}}。',
  '',
  '背景：集群运行在 {{cluster}}，最近 {{window}} 内 {{symptom}}。',
  '',
  '要求：',
  '1. 先给出结论，再给证据',
  '2. 输出格式：Markdown 表格',
].join('\n')

const KUBECTL =
  'kubectl get pods -A -o wide | grep -v Running\n' +
  'kubectl describe pod -n kube-system $(kubectl get pods -n kube-system --field-selector=status.phase!=Running -o name | head -1)'

const H = 3600_000
const now = Date.now()
const sample = (id, kind, content, langId, extra = {}) => ({
  id,
  kind,
  title: content.split('\n')[0].replace(/ \\$/, ''),
  content,
  langId,
  tags: [],
  pinned: false,
  createdAt: now - 26 * H,
  updatedAt: now - 5 * H,
  ...extra,
})
const SEED = [
  sample('shot-1', 'command', K3S, 'shell', {
    tags: ['k3s', 'install'],
    note: '内网离线安装 k3s server 的标准三步',
    pinned: true,
    createdAt: now - 2 * H,
    updatedAt: now - 2 * H,
  }),
  sample('shot-2', 'prompt', PROMPT, 'markdown', { tags: ['sre', '报告'] }),
  sample('shot-3', 'command', KUBECTL, 'shell', {
    createdAt: now - 3 * 24 * H,
    updatedAt: now - 3 * 24 * H,
  }),
]

/** 示例片段 → 服务端返回的 ApiSnippet 形状（src/cloud/api.ts） */
const ROWS = SEED.map((item) => ({
  id: item.id,
  kind: item.kind,
  title: item.title,
  titleAuto: false,
  content: item.content,
  note: item.note ?? null,
  langId: item.langId,
  pinned: item.pinned,
  usageCount: 0,
  lastUsedAt: null,
  collectionId: null,
  tags: item.tags,
  createdAt: item.createdAt,
  updatedAt: item.updatedAt,
  deletedAt: null,
}))

const USER = { id: 7, email: 'screenshot@example.com', name: null }

/** 最小云端服务端：只给截图用得到的接口，其余一律 404（与 e2e/fixtures.ts 的信封一致） */
async function mockApi(context) {
  await context.route('**/api/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const json = (status, payload) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) })
    const ok = (data, meta) => json(200, { ok: true, data, ...(meta ? { meta } : {}) })

    if (url.pathname === '/api/auth/me') return ok({ user: USER })
    if (url.pathname === '/api/snippets' && method === 'GET') {
      const rows = [...ROWS].sort((a, b) => b.updatedAt - a.updatedAt)
      return ok(rows, { total: rows.length })
    }
    if (url.pathname === '/api/snippets/trash' && method === 'GET') {
      return ok([], { total: 0, retentionDays: 30 })
    }
    if (url.pathname === '/api/collections') return ok([])
    if (url.pathname === '/api/tags') return ok([])
    return json(404, {
      ok: false,
      error: { code: 'NOT_FOUND', message: `mock: ${method} ${url.pathname}` },
    })
  })
}

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
mkdirSync(path.join(root, 'docs'), { recursive: true })

const browser = await chromium.launch()

/** 打开页面：主题固定写进偏好，截图不随本机系统外观变化 */
async function open(viewport, touch = false) {
  const context = await browser.newContext({ viewport, colorScheme: 'dark', hasTouch: touch })
  await mockApi(context)
  await context.addInitScript(
    (prefs) => {
      if (localStorage.getItem('vimpaste.prefs.v1')) return
      localStorage.setItem('vimpaste.prefs.v1', JSON.stringify(prefs))
    },
    { theme: THEME, hintDismissed: true },
  )
  const page = await context.newPage()
  await page.goto(BASE)
  // 等登录门放行、工作区接管（CloudGate 异步恢复会话）
  await page.waitForFunction(() => window.__vimpaste !== undefined)
  // 等语言包加载完，编辑器里才有高亮
  await page.waitForTimeout(500)
  return page
}

/**
 * 编辑器里放入 K3s 命令。selectPlaceholder = 选中第一个占位符（展示 ]v 导航效果）；
 * 窄屏上不选：选中会把编辑器横滚到占位符，每行的开头反而看不到了。
 */
async function showCommand(page, selectPlaceholder) {
  await page.evaluate((t) => window.__vimpaste.setDoc(t), K3S)
  await page.waitForTimeout(1200)
  if (!selectPlaceholder) return
  await page.evaluate(() => document.querySelector('.cm-content')?.focus())
  await page.evaluate(() => window.__vimpaste.setSel(0))
  await page.keyboard.press(']')
  await page.keyboard.press('v')
  await page.waitForTimeout(300)
}

const save = (name, buffer) => writeFileSync(path.join(root, 'docs', name), buffer)

/** 截图前确认主题真的生效（拍错主题的图比不拍更糟） */
async function assertTheme(page) {
  const actual = await page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    bg: window.getComputedStyle(document.body).backgroundColor,
  }))
  if (actual.theme !== THEME) throw new Error(`期望主题 ${THEME}，实际 ${actual.theme}`)
  console.log(`theme=${actual.theme} body=${actual.bg}`)
}

// —— 桌面：编辑器 + 片段库（列表 / 预览）——
{
  const page = await open({ width: 1280, height: 800 })
  await assertTheme(page)
  await showCommand(page, true)
  save(`${PREFIX}-desktop.png`, await page.screenshot())
  console.log('desktop screenshot done')

  await page.locator('.nav-link', { hasText: '片段库' }).click()
  await page.locator('.row-main').first().click()
  await page.waitForTimeout(400)
  save(`${PREFIX}-library.png`, await page.screenshot())
  console.log('library screenshot done')
  await page.context().close()
}

// —— 移动：编辑器 + 片段库（单列）——
{
  const page = await open({ width: 412, height: 915 }, true)
  await assertTheme(page)
  await showCommand(page, false)
  save(`${PREFIX}-mobile.png`, await page.screenshot())
  console.log('mobile screenshot done')

  // 窄屏用 hash 路由进片段库：触屏点击会在导航项上留下 sticky hover，截图会多出一块悬停底色
  await page.evaluate(() => {
    window.location.hash = '#/saved'
  })
  await page.waitForTimeout(400)
  save(`${PREFIX}-mobile-library.png`, await page.screenshot())
  console.log('mobile library screenshot done')
  await page.context().close()
}

await browser.close()
