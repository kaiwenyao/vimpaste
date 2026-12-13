import { expect, test, type Page } from './fixtures'
import {
  K3S,
  K3S_ROW,
  K3S_TITLE,
  backToList,
  copyButton,
  getDoc,
  isNarrow,
  nav,
  openDetail,
  openLibrary,
  pageOverflow,
  placeholderNav,
  saveViaToolbar,
  setDoc,
  startNew,
} from './helpers'

const PROMPT6 = [
  '你是资深 SRE。请为 {{service}} 写一份 {{kind}}，面向 {{audience}}。',
  '',
  '背景：集群运行在 {{cluster}}，最近 {{window}} 内 {{symptom}}。',
  '',
  '要求：',
  '1. 先给出结论，再给证据',
  '2. 输出格式：Markdown 表格',
].join('\n')
const LONG_COMMAND = `curl -sfL https://get.k3s.io | K3S_TOKEN='YOUR_TOKEN' sh -s - server --server https://10.10.0.11:6443 ${'x'.repeat(400)}`

/** 正文区可见高度与实际行高 */
function editorBox(page: Page) {
  return page.evaluate(() => {
    const scroller = document.querySelector('.cm-scroller') as HTMLElement
    const content = document.querySelector('.cm-content') as HTMLElement
    const rect = scroller.getBoundingClientRect()
    return {
      visibleHeight: scroller.clientHeight,
      lineHeight: parseFloat(getComputedStyle(content).lineHeight),
      // 正文区完整落在视口里（没被导航 / 动作条 / 软键盘遮住）
      top: rect.top,
      bottom: rect.bottom,
      viewportHeight: window.innerHeight,
    }
  })
}

test.describe('视口与布局健壮性（桌面 + 移动）', () => {
  test('页面无横向溢出，核心控件可见', async ({ page }) => {
    await page.goto('/')
    expect(await pageOverflow(page)).toBeLessThanOrEqual(1)
    await expect(copyButton(page)).toBeVisible()
    await expect(page.getByRole('navigation', { name: '全局导航' })).toBeVisible()
    // 状态栏显示云端连接，不再显示匿名「仅本机」徽标。
    await expect(page.locator('.statusbar .privacy')).toContainText('已连接 · 云端保存')
    await expect(
      nav(page).getByRole('button', { name: isNarrow(page) ? '更多' : '账号', exact: true }),
    ).toBeVisible()
    // 占位符数量为零时导航收起
    await expect(placeholderNav(page)).toHaveCount(0)
    // 保存 / 复制在上下文栏（窄屏在底部动作条）里位置固定：同一行
    const boxes = await page.evaluate(() => {
      const save = document.querySelector('.save-btn')?.getBoundingClientRect()
      const copy = document.querySelector('.copy-btn')?.getBoundingClientRect()
      return save && copy ? { save: save.top, copy: copy.top, dleft: save.left - copy.left } : null
    })
    expect(boxes).not.toBeNull()
    expect(Math.abs((boxes?.save ?? 0) - (boxes?.copy ?? 1))).toBeLessThanOrEqual(1)
  })

  test('仓库入口在顶栏：桌面是图标链接，窄屏收在「更多」菜单里', async ({ page, context }) => {
    const repoUrl = 'https://github.com/kaiwenyao/vimpaste'
    // 新窗口不去真的访问 github.com：用一段占位 HTML 接住请求
    await context.route('https://github.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<title>repo</title>' }),
    )
    await page.goto('/')
    const before = page.url()

    if (isNarrow(page)) {
      // 窄屏顶栏保持「品牌 / 编辑器 / 片段库 / ☰」，仓库入口在菜单里
      const trigger = nav(page).getByRole('button', { name: '更多', exact: true })
      await trigger.click()
      const link = page
        .getByRole('menu', { name: '更多' })
        .getByRole('menuitem', { name: 'GitHub 仓库' })
      await expect(link).toBeVisible()
      await expect(link).toHaveAttribute('href', repoUrl)
      await expect(link).toHaveAttribute('target', '_blank')
      // 外链条目也在方向键 / Esc 的路线上
      await page.keyboard.press('Escape')
      await expect(trigger).toBeFocused()
    } else {
      const link = nav(page).getByRole('link', { name: 'VimPaste 在 GitHub 上（新窗口打开）' })
      await expect(link).toBeVisible()
      await expect(link).toHaveAttribute('href', repoUrl)
      await expect(link).toHaveAttribute('target', '_blank')
      await expect(link).toHaveAttribute('rel', 'noreferrer noopener')
      // 点开是新窗口：当前页留在编辑器
      const popupPromise = page.waitForEvent('popup')
      await link.click()
      const popup = await popupPromise
      await popup.waitForLoadState('domcontentloaded')
      expect(popup.url()).toBe(repoUrl)
      await popup.close()
      expect(page.url()).toBe(before)
    }
  })

  test('移动/桌面视口都能完成粘贴与复制', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.goto('/')
    await page.evaluate((t) => navigator.clipboard.writeText(t), 'echo hello-vimpaste')
    await page.locator('.editor-view .cm-content').click()
    await page.keyboard.press('ControlOrMeta+v')
    expect(await getDoc(page)).toBe('echo hello-vimpaste')

    await copyButton(page).click()
    await expect(page.getByRole('status')).toHaveText('已复制全部内容')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('echo hello-vimpaste')
  })

  test('读取剪贴板被拒时将焦点交给正文，并提示相应的系统粘贴方式', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          readText: async () => {
            throw new Error('模拟剪贴板权限被拒')
          },
        },
      })
    })
    await page.goto('/')
    await page.getByRole('button', { name: '粘贴内容' }).click()
    await expect(page.locator('.editor-view .cm-content')).toBeFocused()
    await expect(page.getByRole('status')).toHaveText(
      isNarrow(page)
        ? '无法读取剪贴板，请长按正文，在系统菜单里选择「粘贴」'
        : '无法读取剪贴板，请按 Ctrl/Cmd+V 粘贴',
    )
  })

  test('长命令行横向滚动且不破坏布局', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, `echo ${'x'.repeat(2000)}`)
    await page.locator('.editor-view .cm-content').click()
    await page.keyboard.press('$')
    await page.waitForTimeout(100)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(1)
    // 窄屏默认折行；桌面默认横向滚动，且横滚只发生在编辑器内部
    const scroller = page.locator('.cm-scroller')
    if (isNarrow(page)) {
      await expect(page.locator('.editor-view .cm-content')).toHaveClass(/cm-lineWrapping/)
      expect(await scroller.evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(
        (await scroller.evaluate((el) => el.clientWidth)) + 1,
      )
    } else {
      expect(await scroller.evaluate((el) => el.scrollWidth)).toBeGreaterThan(
        await scroller.evaluate((el) => el.clientWidth),
      )
    }
    expect(await getDoc(page)).toBe(`echo ${'x'.repeat(2000)}`)
  })
})

const VIEWPORTS: [number, number][] = [
  [1280, 800],
  [1024, 768],
  [390, 844],
  [320, 480],
]

test.describe('四种视口下的布局', () => {
  for (const [width, height] of VIEWPORTS) {
    test(`${width}×${height}：命令 / 六变量 Prompt / 片段库 / 详情都无横向溢出，正文可见可输入`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height })
      await page.goto('/')

      // —— 长命令：横滚只在编辑器内 ——
      await setDoc(page, LONG_COMMAND)
      await expect.poll(() => pageOverflow(page)).toBeLessThanOrEqual(1)
      // CodeMirror 的首次布局在 rAF 里完成：等正文区真的有高度再量
      await expect.poll(async () => (await editorBox(page)).visibleHeight).toBeGreaterThan(0)
      let box = await editorBox(page)
      expect(box.top).toBeGreaterThanOrEqual(0)
      expect(box.bottom).toBeLessThanOrEqual(box.viewportHeight + 1)
      // 正文区至少放得下几行
      expect(box.visibleHeight).toBeGreaterThan(box.lineHeight * 3)

      // —— 六变量 Prompt：正文不被变量数量挤占（先把命令存起来，新建时不弹未保存确认）——
      await saveViaToolbar(page)
      await startNew(page, 'Prompt')
      await setDoc(page, PROMPT6)
      await expect(page.locator('.editor-view .cm-vp-placeholder')).toHaveCount(6)
      expect(await pageOverflow(page)).toBeLessThanOrEqual(1)
      await expect.poll(async () => (await editorBox(page)).visibleHeight).toBeGreaterThan(0)
      box = await editorBox(page)
      // 390 × 844、无软键盘、面板关闭：正文区至少可见 12 个 24px 的行高
      if (width === 390 && height === 844) {
        expect(box.lineHeight).toBeGreaterThanOrEqual(24)
        expect(box.visibleHeight).toBeGreaterThanOrEqual(12 * 24)
      }
      // 320 × 480：正文仍可见
      expect(box.visibleHeight).toBeGreaterThan(box.lineHeight * 3)

      // 能输入：点正文后进入插入模式键入，内容随之变化
      // （G 先到最后一行：小屏上正文比视口高，点到的可能是中间某一行）
      await page.locator('.editor-view .cm-content').click()
      await page.keyboard.press('G')
      await page.keyboard.press('A')
      await page.keyboard.insertText('补充一行')
      await page.keyboard.press('Escape')
      expect((await getDoc(page)).endsWith('补充一行')).toBe(true)

      // —— 片段库与详情 ——
      await saveViaToolbar(page)
      await openLibrary(page)
      await expect(page.locator('.row-list .row')).toHaveCount(2)
      expect(await pageOverflow(page)).toBeLessThanOrEqual(1)
      // 长标题的命令：标题在行里单行省略，详情里完整显示
      await openDetail(page, K3S_ROW)
      await expect(page.getByRole('article').locator('.detail-title')).toContainText(K3S_TITLE)
      expect(await pageOverflow(page)).toBeLessThanOrEqual(1)
      await backToList(page)
      await openDetail(page, /^你是资深 SRE/)
      expect(await pageOverflow(page)).toBeLessThanOrEqual(1)
      await backToList(page)
      // 回收站
      await page.getByRole('button', { name: /^回收站（/ }).click()
      await expect(page.getByRole('heading', { name: '回收站' })).toBeVisible()
      expect(await pageOverflow(page)).toBeLessThanOrEqual(1)
    })
  }

  test('390×844 软键盘弹起：状态栏收起，动作条贴在键盘上方，正文仍可滚动', async ({ page }) => {
    // 模拟软键盘：visual viewport 缩到不足窗口高度的 75%（应用据此打上 data-keyboard）
    await page.addInitScript(() => {
      const vv = window.visualViewport
      if (!vv) return
      Object.defineProperty(vv, 'height', { configurable: true, get: () => 300 })
    })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')
    await setDoc(page, K3S)
    await expect(page.locator('html')).toHaveAttribute('data-keyboard', '')
    await expect(page.locator('.statusbar')).toBeHidden()
    await expect(copyButton(page)).toBeVisible()
    const copy = await copyButton(page).boundingBox()
    expect(copy).not.toBeNull()
    // 动作条在（被键盘占去后）可视区域之内
    expect((copy?.y ?? Infinity) + (copy?.height ?? 0)).toBeLessThanOrEqual(300)
    // 正文区仍可见
    // 等异步会话入口产生的首帧布局完成，再读取 CodeMirror 的可视高度。
    await expect
      .poll(async () => {
        const current = await editorBox(page)
        return current.visibleHeight / current.lineHeight
      })
      .toBeGreaterThan(2)
    const box = await editorBox(page)
    expect(box.visibleHeight).toBeGreaterThan(box.lineHeight * 2)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(1)
  })
})
