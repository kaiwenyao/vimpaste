/**
 * 自托管登录版（cloud 构建 + 模拟 API）：只在 cloud-desktop / cloud-mobile 两个项目里运行。
 * 服务端全部由 page.route 模拟，不依赖真实服务器。
 *
 * 覆盖设计文档里「本地与登录」的验收条件：
 *   - 仅本机条目从第一次保存起不发送正文；
 *   - 选择同步的条目在服务器确认后更新为「已同步」，同步失败时仍能看到实际状态；
 *   - 全库同步情况在账号菜单里，长账号名不改变导航与动作的位置；
 *   - 回收站保留期取部署（服务端）配置。
 */
import { expect, test, type Page } from '@playwright/test'
import { cloudCacheStorage, type Snippet } from '../src/storage/snippets'
import {
  K3S,
  K3S_ROW,
  contextBar,
  getDoc,
  isNarrow,
  nav,
  openDetail,
  openLibrary,
  pageOverflow,
  row,
  openRowMenu,
  saveButton,
  setDoc,
  startNew,
} from './helpers'

const LONG_EMAIL =
  'operations-team-lead.with-a-very-long-account-name@example-company-with-a-long-domain.example.com'
const RETENTION_DAYS = 45
const CLOUD_CACHE_KEY = cloudCacheStorage(7).key

interface PushedChange {
  id: string
  kind: string
  title: string
  content: string
}

interface MockServer {
  pushed: PushedChange[]
  deletes: string[]
  /** 让后续的推送失败（模拟服务端 500 / 断网），再恢复 */
  setBroken(broken: boolean): void
}

async function mockServer(
  page: Page,
  opts: {
    loggedIn?: boolean
    serverTrash?: Record<string, unknown>[]
    collections?: { id: number; name: string; color: string; order: number }[]
  } = {},
): Promise<MockServer> {
  const state = { broken: false }
  const server: MockServer = {
    pushed: [],
    deletes: [],
    setBroken(broken: boolean) {
      state.broken = broken
    },
  }
  await page.route('**/api/**', async (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    const ok = (data: unknown, meta?: Record<string, unknown>) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, data, ...(meta ? { meta } : {}) }),
      })
    const fail = () =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ ok: false, error: { code: 'INTERNAL', message: '服务器开小差' } }),
      })

    if (path === '/api/auth/me') {
      return opts.loggedIn === false
        ? route.fulfill({
            status: 401,
            contentType: 'application/json',
            body: JSON.stringify({ ok: false, error: { code: 'UNAUTHORIZED', message: '未登录' } }),
          })
        : ok({ user: { id: 7, email: LONG_EMAIL, name: null } })
    }
    if (path === '/api/snippets/sync' && req.method() === 'POST') {
      const body = req.postDataJSON() as { since: number; changes: PushedChange[] }
      if (body.changes.length > 0) {
        if (state.broken) return fail()
        server.pushed.push(...body.changes)
      }
      return ok({
        applied: body.changes.map((c) => c.id),
        conflicts: [],
        pulled: [],
        now: Date.now(),
      })
    }
    if (path === '/api/snippets/trash' && req.method() === 'GET') {
      const items = opts.serverTrash ?? []
      return ok(items, { total: items.length, retentionDays: RETENTION_DAYS })
    }
    if (path === '/api/collections' && req.method() === 'GET') return ok(opts.collections ?? [])
    if (req.method() === 'DELETE') {
      if (state.broken) return fail()
      server.deletes.push(path)
      return ok({ count: 1 })
    }
    // 没模拟到的接口如实回 404：回一个形状不对的 data 只会把页面弄崩，查不出原因
    return route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ ok: false, error: { code: 'NOT_FOUND', message: `mock: ${path}` } }),
    })
  })
  return server
}

/**
 * 账号入口：桌面是导航上的「账号」菜单；窄屏在「更多」→「账号与同步」打开的账号对话框里。
 * 两个地方都有完整邮箱、全库同步情况和「立即同步」。
 */
async function openAccount(page: Page): Promise<Locator> {
  if (isNarrow(page)) {
    await nav(page).getByRole('button', { name: '更多', exact: true }).click()
    await page.getByRole('menuitem', { name: '账号与同步' }).click()
    const dialog = page.getByRole('dialog', { name: '账号', exact: true })
    await expect(dialog).toBeVisible()
    return dialog
  }
  await nav(page).getByRole('button', { name: '账号', exact: true }).click()
  const menu = page.getByRole('menu', { name: '账号', exact: true })
  await expect(menu).toBeVisible()
  return menu
}

/** 首次保存的命名框：登录版的去向选择也并在这一个框里（不是阻塞式弹窗） */
function namePopover(page: Page): Locator {
  return page.getByRole('group', { name: '给这条片段起个标题' })
}

/** 登录版把一条新片段存成「仅本机」：命名框里选「仅本机」，确认按钮的文案随之变化 */
async function saveAsLocalOnly(page: Page) {
  await saveButton(page).click()
  const popover = namePopover(page)
  await popover.getByRole('radio', { name: /^仅本机/ }).check()
  await popover.getByRole('button', { name: '仅保存在本机' }).click()
}

async function seedCloudSnippets(
  page: Page,
  entries: Pick<Snippet, 'id' | 'title' | 'collectionId'>[],
) {
  await page.addInitScript(
    ({ key, entries }) => {
      if (localStorage.getItem(key) !== null) return
      const now = Date.now()
      localStorage.setItem(
        key,
        JSON.stringify(
          entries.map((entry) => ({
            ...entry,
            content: `echo ${entry.id}`,
            langId: 'shell',
            kind: 'command',
            syncState: 'synced',
            createdAt: now,
            updatedAt: now,
          })),
        ),
      )
    },
    { key: CLOUD_CACHE_KEY, entries },
  )
}

test.describe('登录版：首次保存的去向', () => {
  test('「仅本机」的正文从第一次保存起就不会发送；「同步」的条目在服务器确认后标为已同步', async ({
    page,
  }) => {
    const server = await mockServer(page)
    await page.goto('/')
    await expect(nav(page).getByRole('button', { name: /^(账号|更多)$/ })).toBeVisible()

    // —— 仅本机 ——
    await setDoc(page, K3S)
    await saveButton(page).click()
    const popover = namePopover(page)
    await expect(popover).toBeVisible()
    // 不是阻塞式弹窗：没有遮罩，焦点落在预填了建议标题的输入框
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(popover.getByRole('textbox', { name: '片段标题' })).toHaveValue(
      'curl · get.k3s.io | sh',
    )
    // 默认去向是同步
    const syncChoice = popover.getByRole('radio', { name: /同步到我的服务器/ })
    await expect(syncChoice).toBeChecked()
    await popover.getByRole('radio', { name: /^仅本机/ }).check()
    await popover.getByRole('button', { name: '仅保存在本机' }).click()
    await expect(page.getByRole('status')).toHaveText('已保存到本机')
    // 当前条目的去向写在上下文栏里
    await expect(contextBar(page)).toContainText('已保存 · 仅本机')

    // 等防抖窗口过去，再主动触发一次同步：仍然没有任何请求带上这段正文
    await page.waitForTimeout(2600)
    const account = await openAccount(page)
    await account.getByText('立即同步', { exact: true }).click()
    await page.waitForTimeout(600)
    expect(server.pushed).toHaveLength(0)

    // 详情里的「仅本机」是开着的；列表行也标出来
    await openLibrary(page)
    await expect(row(page, K3S_ROW)).toContainText('仅本机')

    // —— 同步到我的服务器 ——
    await nav(page).getByRole('button', { name: '编辑器', exact: true }).click()
    await startNew(page, '命令')
    await setDoc(page, 'echo push-me')
    await saveButton(page).click()
    await namePopover(page).getByRole('button', { name: '保存并同步' }).click()
    await expect(page.getByRole('status')).toHaveText('已保存在本机 · 待同步')
    await expect(contextBar(page)).toContainText('已保存 · 待同步')
    // 服务器确认后更新
    await expect
      .poll(() => server.pushed.map((c) => c.content), { timeout: 8000 })
      .toEqual(['echo push-me'])
    await expect(contextBar(page)).toContainText('已保存 · 已同步')

    // 当前片段的状态与全库同步情况分开：后者只在账号菜单 / 对话框里
    const account2 = await openAccount(page)
    await expect(account2).toContainText('上次同步')
    await expect(account2).not.toContainText('待同步')
    await page.keyboard.press('Escape')
  })

  test('同步失败时仍能看到这个片段的实际状态，并可从账号菜单重试', async ({ page }) => {
    const server = await mockServer(page)
    server.setBroken(true)
    await page.goto('/')
    await setDoc(page, 'echo retry-me')
    await saveButton(page).click()
    await namePopover(page).getByRole('button', { name: '保存并同步' }).click()
    // 已经写在本机：播报如实说「已保存在本机 · 待同步」
    await expect(page.getByRole('status')).toHaveText('已保存在本机 · 待同步')
    expect(await getDoc(page)).toBe('echo retry-me')

    // 推送失败：这一条标成「同步失败」，内容没有丢
    await expect(contextBar(page)).toContainText('已保存 · 同步失败', { timeout: 8000 })
    const account = await openAccount(page)
    await expect(account).toContainText('同步暂停')
    await page.keyboard.press('Escape')

    // 服务端恢复后从账号菜单重试：变为已同步
    server.setBroken(false)
    const account2 = await openAccount(page)
    await account2.getByText('立即同步', { exact: true }).click()
    await expect(contextBar(page)).toContainText('已保存 · 已同步', { timeout: 8000 })
    expect(server.pushed.map((c) => c.content)).toEqual(['echo retry-me'])
  })

  test('长账号名只在账号菜单里展开，不改变导航与动作的位置', async ({ page }) => {
    await mockServer(page)
    await page.goto('/')
    const navBox = (await nav(page).boundingBox())?.height
    const saveBefore = (await saveButton(page).boundingBox())?.x
    expect(navBox).toBeLessThanOrEqual(60)
    // 导航上不出现邮箱（窄屏连「账号」两个字都不出现）
    await expect(nav(page)).not.toContainText(LONG_EMAIL)
    await expect(page.locator('.context-bar')).not.toContainText(LONG_EMAIL)

    const account = await openAccount(page)
    // 完整邮箱在这里展开
    await expect(account.locator('strong').filter({ hasText: LONG_EMAIL })).toHaveCount(1)
    // 浮层整个落在视口里（长邮箱在浮层内折行）
    const box = await account.boundingBox()
    const viewport = page.viewportSize()
    expect(box).not.toBeNull()
    expect(box?.x ?? -1).toBeGreaterThanOrEqual(0)
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual((viewport?.width ?? 0) + 1)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(1)
    await page.keyboard.press('Escape')

    expect((await nav(page).boundingBox())?.height).toBe(navBox)
    expect((await saveButton(page).boundingBox())?.x).toBe(saveBefore)
  })

  test('回收站保留期取服务端配置：删除确认、回收站说明都写部署的天数', async ({ page }) => {
    const now = Date.now()
    await mockServer(page, {
      serverTrash: [
        {
          id: 'srv-1',
          kind: 'command',
          title: '另一台设备删的',
          content: 'echo gone',
          note: null,
          langId: 'shell',
          pinned: false,
          usageCount: 0,
          lastUsedAt: null,
          collectionId: null,
          tags: [],
          createdAt: now - 100_000,
          updatedAt: now - 100_000,
          deletedAt: now - 1000,
        },
      ],
    })
    await page.goto('/')
    await setDoc(page, K3S)
    await saveAsLocalOnly(page)

    // 片段库里的删除确认写的是服务端配置的保留期
    await openLibrary(page)
    await expect(row(page, /^另一台/)).toHaveCount(0) // 别的设备删的不在片段库里
    await openRowMenu(page, K3S_ROW)
    await page.getByRole('menuitem', { name: '删除', exact: true }).click()
    const confirm = page.getByRole('dialog', { name: /^删除「curl · get\.k3s\.io/ })
    await expect(confirm).toContainText(`${RETENTION_DAYS} 天内仍可恢复`)
    await confirm.getByRole('button', { name: '取消' }).click()

    // 回收站：服务端的墓碑 + 部署配置的保留天数
    await page.getByRole('button', { name: /^回收站（/ }).click()
    await expect(page.getByRole('heading', { name: '回收站' })).toBeVisible()
    await expect(page.getByText(new RegExp(`保留 ${RETENTION_DAYS} 天`))).toBeVisible()
    const trashList = page.getByRole('region', { name: '回收站列表' })
    await expect(trashList.getByText('另一台设备删的')).toBeVisible()
    await expect(trashList.getByText(new RegExp(`剩余 ${RETENTION_DAYS} 天`))).toBeVisible()
  })

  test('登录版的属性面板里有收藏夹；行菜单可把条目移到收藏夹', async ({ page }) => {
    await mockServer(page, {
      collections: [
        { id: 1, name: 'default', color: '#c96442', order: 0 },
        { id: 2, name: '运维手册', color: '#3f8f7d', order: 1 },
      ],
    })
    await page.goto('/')
    await expect
      .poll(() => page.evaluate(() => document.body.textContent?.includes('运维手册') ?? false))
      .toBe(true)
    await setDoc(page, K3S)
    await saveAsLocalOnly(page)

    await openLibrary(page)
    await expect(page.getByRole('region', { name: '收藏夹' })).toBeVisible()
    await openRowMenu(page, K3S_ROW)
    await page.getByRole('menuitemradio', { name: '运维手册' }).click()
    await expect(row(page, K3S_ROW)).toContainText('运维手册')
  })

  test('在收藏夹里清空：按弹窗所报条数移入回收站', async ({ page }) => {
    await mockServer(page, {
      collections: [
        { id: 1, name: '运维手册', color: '#3f8f7d', order: 0 },
        { id: 2, name: '工作笔记', color: '#5a7fb8', order: 1 },
      ],
    })
    await seedCloudSnippets(page, [
      { id: 'ops-entry', title: '运维条目', collectionId: 1 },
      { id: 'notes-entry', title: '笔记条目', collectionId: 2 },
    ])
    await page.goto('/')
    await openLibrary(page)
    await page.getByRole('button', { name: /^运维手册/ }).click()
    await expect(row(page, /^运维条目/)).toBeVisible()
    await expect(row(page, /^笔记条目/)).toHaveCount(0)
    await page.getByRole('button', { name: '片段库操作' }).click()
    await page.getByRole('menuitem', { name: '清空片段库' }).click()
    const confirm = page.getByRole('dialog', { name: '清空片段库？' })
    await expect(confirm).toContainText('范围包括所有收藏夹')
    await confirm.getByRole('button', { name: '确认把 2 条片段全部移入回收站' }).click()
    await expect(page.getByRole('status')).toHaveText('已把 2 条片段移入回收站')
    await page.getByRole('button', { name: /^全部收藏夹/ }).click()
    await expect(page.getByText('片段库是空的')).toBeVisible()
  })

  test('切换到仅本机须先写入本机，再删除服务器副本', async ({ page }) => {
    const server = await mockServer(page)
    await seedCloudSnippets(page, [{ id: 'synced-example', title: '同步片段' }])
    await page.goto('/')
    await openLibrary(page)
    const detail = await openDetail(page, /^同步片段/)
    const entryMenu = detail.getByRole('button', { name: '片段操作：「同步片段」' })
    const localOnly = page.getByRole('menuitemcheckbox', { name: '仅本机（不同步）' })

    await page.evaluate((cacheKey) => {
      const setItem = Storage.prototype.setItem
      Storage.prototype.setItem = function (key, value) {
        if (key === cacheKey) throw new DOMException('模拟写入失败', 'QuotaExceededError')
        setItem.call(this, key, value)
      }
    }, CLOUD_CACHE_KEY)
    await entryMenu.click()
    await localOnly.click()
    await expect(page.getByRole('status')).toHaveText('未能更改保存去向，本机存储写入失败')
    await entryMenu.click()
    await expect(localOnly).not.toBeChecked()

    // 冲刷队列，确认写入失败也没有把删除留到下一次同步。
    await page.keyboard.press('Escape')
    const account = await openAccount(page)
    const synced = page.waitForResponse((response) => response.url().endsWith('/api/snippets/sync'))
    await account.getByRole(isNarrow(page) ? 'button' : 'menuitem', { name: '立即同步' }).click()
    await synced
    expect(server.deletes).toEqual([])

    // 刷新恢复写入，重试应成功标记并发送删除请求。
    await page.reload()
    await entryMenu.click()
    await localOnly.click()
    await expect.poll(() => server.deletes).toEqual(['/api/snippets/synced-example'])
    await entryMenu.click()
    await expect(localOnly).toBeChecked()
  })
})

test.describe('未登录的云端构建', () => {
  test('未登录时与本地版一致：直接保存到本机，导航标明「未登录 · 仅本机」', async ({ page }) => {
    await mockServer(page, { loggedIn: false })
    await page.goto('/')
    await setDoc(page, K3S)
    await saveButton(page).click()
    // 没有去向选择：只有命名框，回车即存本机
    const popover = namePopover(page)
    await expect(popover.getByRole('radio')).toHaveCount(0)
    await page.keyboard.press('Enter')
    await expect(page.getByRole('status')).toHaveText('已保存到本机')
    await expect(contextBar(page)).toContainText('已保存')

    // 登录入口 → 账号对话框；Esc 关闭后焦点回来
    // （桌面上是导航的「账号」菜单里的一项；窄屏在「更多」菜单里）
    const accountButton = isNarrow(page)
      ? await (async () => {
          await nav(page).getByRole('button', { name: '更多', exact: true }).click()
          return page.getByRole('menuitem', { name: '登录或注册' })
        })()
      : await (async () => {
          await nav(page).getByRole('button', { name: '账号', exact: true }).click()
          return page
            .getByRole('menu', { name: '账号' })
            .getByRole('menuitem', { name: '登录或注册' })
        })()
    await accountButton.click()
    const dialog = page.getByRole('dialog', { name: '登录 VimPaste 云端' })
    await expect(dialog.getByRole('textbox', { name: '邮箱' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })
})
