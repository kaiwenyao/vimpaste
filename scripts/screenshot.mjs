/**
 * 生成 README 截图：桌面与移动视口下的编辑器与片段库。
 * 先 `npm run build && npm run preview`（默认 4173 端口），再 `node scripts/screenshot.mjs`。
 * 片段库里是几条示例片段，只为展示列表与预览的版式。
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { chromium } from '@playwright/test'

const BASE = process.env.BASE ?? 'http://localhost:4173/vimpaste/'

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

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
mkdirSync(path.join(root, 'docs'), { recursive: true })

const browser = await chromium.launch()

/** 打开页面并放入示例片段；主题固定为深色，截图不随本机系统外观变化 */
async function open(viewport, touch = false) {
  const context = await browser.newContext({ viewport, colorScheme: 'dark', hasTouch: touch })
  await context.addInitScript((seed) => {
    if (localStorage.getItem('vimpaste.history.v1')) return
    localStorage.setItem('vimpaste.history.v1', JSON.stringify(seed))
    localStorage.setItem(
      'vimpaste.prefs.v1',
      JSON.stringify({ theme: 'dark', hintDismissed: true }),
    )
  }, SEED)
  const page = await context.newPage()
  await page.goto(BASE)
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

// —— 桌面：编辑器 + 片段库（列表 / 预览）——
{
  const page = await open({ width: 1280, height: 800 })
  await showCommand(page, true)
  save('screenshot-desktop.png', await page.screenshot())
  console.log('desktop screenshot done')

  await page.locator('.nav-link', { hasText: '片段库' }).click()
  await page.locator('.row-main').first().click()
  await page.waitForTimeout(400)
  save('screenshot-library.png', await page.screenshot())
  console.log('library screenshot done')
  await page.context().close()
}

// —— 移动：编辑器 + 片段库（单列）——
{
  const page = await open({ width: 412, height: 915 }, true)
  await showCommand(page, false)
  save('screenshot-mobile.png', await page.screenshot())
  console.log('mobile screenshot done')

  await page.locator('.nav-link', { hasText: '片段库' }).click()
  await page.waitForTimeout(400)
  save('screenshot-mobile-library.png', await page.screenshot())
  console.log('mobile library screenshot done')
  await page.context().close()
}

await browser.close()
