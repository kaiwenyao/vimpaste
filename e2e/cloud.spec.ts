import { expect, test, e2eSnippet, type Page } from './fixtures'
import {
  K3S,
  contextBar,
  getDoc,
  nav,
  openDetail,
  openLibrary,
  openRowMenu,
  readHistory,
  saveButton,
  setDoc,
} from './helpers'

async function expectOnlyPrefs(page: Page): Promise<void> {
  const storage = await page.evaluate(async () => ({
    local: Object.keys(localStorage),
    session: Object.keys(sessionStorage),
    databases: (await indexedDB.databases()).map((db) => db.name),
  }))
  expect(storage.local.filter((key) => key !== 'vimpaste.prefs.v1')).toEqual([])
  expect(storage.session).toEqual([])
  expect(storage.databases).toEqual([])
}

test.describe('Phase 3 云端工作区', () => {
  test('未登录只有登录页；登录后才挂载工作区', async ({ page, server }) => {
    server.authenticated = false
    await page.goto('/')
    await expect(page.getByRole('heading', { name: '登录 VimPaste' })).toBeVisible()
    await expect(nav(page)).toHaveCount(0)
    await expect(page.locator('.cm-content')).toHaveCount(0)
    await page.getByRole('textbox', { name: '邮箱' }).fill('e2e@example.com')
    await page.getByLabel('密码').fill('password-123')
    await page.getByRole('button', { name: '登录', exact: true }).click()
    await expect(nav(page)).toBeVisible()
    await expect(page.locator('.cm-content')).toBeVisible()
  })

  test('保存直接写服务端，确认后才显示已保存', async ({ page, server }) => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route('**/api/snippets', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      await gate
      return route.fallback()
    })
    await page.goto('/')
    await setDoc(page, 'echo direct-cloud')
    await saveButton(page).click()
    await page
      .locator('.save-name-popover')
      .getByRole('textbox', { name: '片段标题' })
      .press('Enter')
    await expect(contextBar(page)).toContainText('保存中…')
    expect(server.rows).toHaveLength(0)
    release()
    await expect(page.getByRole('status')).toHaveText('已保存')
    expect(server.rows.map((row) => row.content)).toEqual(['echo direct-cloud'])
    await expectOnlyPrefs(page)
  })

  test('500 保留正文并可重试；离线时保存置灰', async ({ page, server, context }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    server.setBroken(true)
    await saveButton(page).click()
    await page
      .locator('.save-name-popover')
      .getByRole('textbox', { name: '片段标题' })
      .press('Enter')
    await expect(page.getByRole('alert')).toContainText('内容还在编辑器里')
    expect(await getDoc(page)).toBe(K3S)
    server.setBroken(false)
    await page.getByRole('button', { name: '重试保存' }).click()
    await page
      .locator('.save-name-popover')
      .getByRole('textbox', { name: '片段标题' })
      .press('Enter')
    await expect(page.getByRole('status')).toHaveText('已保存')

    await context.setOffline(true)
    await expect(page.getByRole('button', { name: '离线，无法保存' })).toBeDisabled()
    await expect(contextBar(page)).toContainText('离线 · 无法保存')
    await context.setOffline(false)
    await expect(page.getByRole('button', { name: '当前内容已保存到片段库' })).toBeDisabled()
  })

  test('401 后原地重新登录并自动重试同一个创建请求', async ({ page, server }) => {
    let first = true
    await page.route('**/api/snippets', async (route) => {
      if (route.request().method() === 'POST' && first) {
        first = false
        return route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({ ok: false, error: { code: 'UNAUTHORIZED', message: '过期' } }),
        })
      }
      return route.fallback()
    })
    await page.goto('/')
    await setDoc(page, 'echo reauth-e2e')
    await saveButton(page).click()
    await page
      .locator('.save-name-popover')
      .getByRole('textbox', { name: '片段标题' })
      .press('Enter')
    await expect(page.getByRole('dialog', { name: '登录已过期' })).toBeVisible()
    expect(await getDoc(page)).toBe('echo reauth-e2e')
    await page.getByLabel('密码').fill('password-123')
    await page.getByRole('button', { name: '重新登录' }).click()
    await expect(page.getByRole('status')).toHaveText('已保存')
    expect(server.rows.map((row) => row.content)).toEqual(['echo reauth-e2e'])
  })

  test('409 冲突可用我的版本覆盖，使用服务端新版本号', async ({ page, server }) => {
    server.seed([{ id: 'entry', title: '原片段', content: 'echo old', updatedAt: 100 }])
    await page.goto('/')
    await openLibrary(page)
    const detail = await openDetail(page, /^原片段/)
    await detail.getByRole('button', { name: '在编辑器中打开' }).click()
    server.rows[0] = e2eSnippet({
      ...server.rows[0],
      title: '服务端新版',
      content: 'echo server',
      updatedAt: 200,
    })
    await setDoc(page, 'echo mine')
    await saveButton(page).click()
    await expect(page.getByRole('dialog', { name: '这条片段已在别处更新' })).toBeVisible()
    await page.getByRole('button', { name: '用我的版本覆盖' }).click()
    await expect(page.getByRole('status')).toHaveText('已保存对「服务端新版」的修改')
    expect(server.rows[0].content).toBe('echo mine')
  })

  test('一次性迁移：关闭不删，全部上传后才清旧键', async ({ page, server }) => {
    await page.addInitScript(() => {
      if (sessionStorage.getItem('legacy-seeded')) return
      sessionStorage.setItem('legacy-seeded', '1')
      const now = Date.now()
      localStorage.setItem(
        'vimpaste.history.v1',
        JSON.stringify([
          {
            id: 'anonymous',
            title: '匿名',
            content: 'echo anonymous',
            langId: 'shell',
            createdAt: now,
            updatedAt: now,
          },
        ]),
      )
      localStorage.setItem(
        'vimpaste.snippets.v2.7',
        JSON.stringify([
          {
            id: 'pending',
            title: '待同步',
            content: 'echo pending',
            langId: 'shell',
            syncState: 'pending',
            createdAt: now,
            updatedAt: now,
          },
          {
            id: 'local',
            title: '仅本机',
            content: 'echo local',
            langId: 'shell',
            localOnly: true,
            syncState: 'local',
            createdAt: now,
            updatedAt: now,
          },
        ]),
      )
      localStorage.setItem('vimpaste.syncqueue.v1.7', JSON.stringify({ upserts: [], deletes: [] }))
    })
    await page.goto('/')
    const dialog = page.getByRole('dialog', { name: /这台浏览器上还有 3 条/ })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('checkbox', { name: /仅本机/ })).not.toBeChecked()
    await dialog.getByRole('button', { name: '关闭', exact: true }).click()
    expect(await page.evaluate(() => localStorage.getItem('vimpaste.history.v1'))).not.toBeNull()

    await page.reload()
    const again = page.getByRole('dialog', { name: /这台浏览器上还有 3 条/ })
    await again.getByRole('checkbox', { name: /仅本机/ }).check()
    await again.getByRole('button', { name: '上传勾选的 3 条' }).click()
    await expect(again).toHaveCount(0)
    expect(server.rows).toHaveLength(3)
    expect(await page.evaluate(() => localStorage.getItem('vimpaste.history.v1'))).toBeNull()
    expect(await page.evaluate(() => localStorage.getItem('vimpaste.snippets.v2.7'))).toBeNull()
  })

  test('保存、导入、删除、恢复之后浏览器都只有 prefs', async ({ page, server }) => {
    await page.goto('/')
    await setDoc(page, 'echo storage-guard')
    await saveButton(page).click()
    await page
      .locator('.save-name-popover')
      .getByRole('textbox', { name: '片段标题' })
      .press('Enter')
    await expect(page.getByRole('status')).toHaveText('已保存')
    await expectOnlyPrefs(page)

    await openLibrary(page)
    await page.getByRole('button', { name: '片段库操作' }).click()
    await page.getByRole('menuitem', { name: '从 JSON 导入' }).click()
    await page.getByLabel('选择要导入的 JSON 文件').setInputFiles({
      name: 'import.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({
          exportedAt: new Date().toISOString(),
          snippets: [{ id: 'imported', title: '导入', content: 'echo imported', langId: 'shell' }],
        }),
      ),
    })
    await page.getByRole('button', { name: '导入 1 条' }).click()
    await expect(page.getByRole('status')).toHaveText('已导入 1 条')
    await expectOnlyPrefs(page)

    await openRowMenu(page, /^echo storage-guard/)
    await page.getByRole('menuitem', { name: '删除', exact: true }).click()
    await page.getByRole('button', { name: /确认删除/ }).click()
    await expectOnlyPrefs(page)
    await page.getByRole('button', { name: /^回收站（/ }).click()
    await page
      .getByRole('region', { name: '回收站列表' })
      .getByRole('button', { name: /恢复/ })
      .click()
    await expectOnlyPrefs(page)
    expect((await readHistory(page)).filter((row) => row.deletedAt == null)).toHaveLength(2)
    expect(server.writes.some((write) => write.path === '/api/snippets/batch')).toBe(true)
  })
})

test.describe('会话恢复、后台加载与标签', () => {
  test('会话恢复遇到 5xx：显示无法连接服务器并可重试，不算被登出', async ({ page }) => {
    let failing = true
    await page.route('**/api/auth/me', async (route) => {
      if (!failing) return route.fallback()
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: false,
          error: { code: 'UNAVAILABLE', message: '服务器暂时不可用' },
        }),
      })
    })

    await page.goto('/')
    await expect(page.getByRole('heading', { name: '无法连接服务器' })).toBeVisible()
    await expect(page.getByRole('textbox', { name: '邮箱' })).toHaveCount(0)

    failing = false
    await page.getByRole('button', { name: '重试' }).click()
    await expect(nav(page)).toBeVisible()
    await expect(page.locator('.cm-content')).toBeVisible()
  })

  test('首屏不等片段库：编辑器先可用，列表显示加载中然后出现条目', async ({ page, server }) => {
    server.seed([{ id: 'seeded', title: '已保存的命令', content: 'echo seeded' }])
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route('**/api/snippets*', async (route) => {
      const url = new URL(route.request().url())
      if (route.request().method() !== 'GET' || url.pathname !== '/api/snippets') {
        return route.fallback()
      }
      await gate
      return route.fallback()
    })

    await page.goto('/')
    await expect(page.locator('.cm-content')).toBeVisible()
    await openLibrary(page)
    const list = page.getByRole('region', { name: '片段列表' })
    await expect(list.getByText('正在加载片段库…')).toBeVisible()
    await expect(page.locator('.row-list .row')).toHaveCount(0)

    release()
    await expect(page.locator('.row-list .row')).toHaveCount(1)
    await expect(list.getByText('正在加载片段库…')).toHaveCount(0)
  })

  test('片段库加载失败：编辑器仍可用，片段库页可重试', async ({ page, server }) => {
    server.seed([{ id: 'later', title: '稍后可见', content: 'echo later' }])
    let failing = true
    await page.route('**/api/snippets*', async (route) => {
      const url = new URL(route.request().url())
      if (route.request().method() !== 'GET' || url.pathname !== '/api/snippets') {
        return route.fallback()
      }
      if (!failing) return route.fallback()
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: false,
          error: { code: 'INTERNAL', message: '服务器开小差' },
        }),
      })
    })

    await page.goto('/')
    // 片段库失败不挡编辑器
    await expect(page.locator('.cm-content')).toBeVisible()
    await openLibrary(page)
    const list = page.getByRole('region', { name: '片段列表' })
    await expect(list.getByText('片段库加载失败')).toBeVisible()

    failing = false
    await list.getByRole('button', { name: '重试' }).click()
    await expect(page.locator('.row-list .row')).toHaveCount(1)
    await expect(list.getByText('片段库加载失败')).toHaveCount(0)
  })

  test('标签可搜索、可筛选，列表行显示前两个标签', async ({ page, server }) => {
    server.seed([
      {
        id: 'deploy',
        title: 'Deploy k3s',
        content: 'kubectl apply -f deploy.yaml',
        tags: ['k3s', '部署', 'infra'],
      },
      { id: 'pods', title: 'List pods', content: 'kubectl get pods', tags: ['k8s'] },
    ])
    await page.goto('/')
    await openLibrary(page)
    await expect(page.locator('.row-list .row')).toHaveCount(2)

    const deployRow = page.locator('.row').filter({ hasText: 'Deploy k3s' })
    const tags = deployRow.locator('.row-tag')
    await expect(tags).toHaveCount(2)
    await expect(tags).toHaveText(['#k3s', '#部署'])

    // 搜索纳入标签；#tag 只匹配标签
    const search = page.getByRole('searchbox', { name: '搜索片段' })
    await search.fill('#部署')
    await expect(page.locator('.row-list .row')).toHaveCount(1)
    await expect(deployRow).toBeVisible()

    await search.fill('k8s')
    await expect(page.locator('.row-list .row')).toHaveCount(1)
    await expect(page.locator('.row-list .row')).toContainText('List pods')

    // 标签筛选
    await search.fill('')
    await page.getByLabel('标签').selectOption('部署')
    await expect(page.locator('.row-list .row')).toHaveCount(1)
    await expect(deployRow).toBeVisible()
    await page.getByLabel('标签').selectOption('')
    await expect(page.locator('.row-list .row')).toHaveCount(2)
  })

  test('连续置顶不会误报「已在别处更新」', async ({ page, server }) => {
    server.seed([{ id: 'pin', title: 'Pin me', content: 'echo pin' }])
    await page.route('**/api/snippets/*', async (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback()
      // 让第一个 PATCH 悬着，第二个点击落在请求飞行中
      await new Promise((resolve) => setTimeout(resolve, 400))
      return route.fallback()
    })
    await page.goto('/')
    await openLibrary(page)

    await openRowMenu(page, /^Pin me/)
    await page.getByRole('menuitem', { name: '置顶', exact: true }).click()
    await openRowMenu(page, /^Pin me/)
    await page.getByRole('menuitem', { name: '取消置顶', exact: true }).click()

    await expect.poll(() => server.rows[0].pinned).toBe(false)
    await expect(page.getByRole('dialog', { name: '这条片段已在别处更新' })).toHaveCount(0)
  })

  test('导入上传期间对话框保留并显示进度', async ({ page, server }) => {
    server.seed([{ id: 'keep', title: '已有', content: 'echo keep' }])
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route('**/api/snippets/batch', async (route) => {
      await gate
      return route.fallback()
    })
    await page.goto('/')
    await openLibrary(page)
    await page.getByRole('button', { name: '片段库操作' }).click()
    await page.getByRole('menuitem', { name: '从 JSON 导入' }).click()
    await page.getByLabel('选择要导入的 JSON 文件').setInputFiles({
      name: 'import.json',
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({
          exportedAt: new Date().toISOString(),
          snippets: [{ id: 'imported', title: '导入', content: 'echo imported', langId: 'shell' }],
        }),
      ),
    })
    const dialog = page.getByRole('dialog', { name: '从 JSON 导入' })
    await dialog.getByRole('button', { name: '导入 1 条' }).click()
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('status')).toContainText('正在写入服务器')
    release()
    await expect(page.getByRole('status')).toHaveText('已导入 1 条')
    await expect(dialog).toHaveCount(0)
  })
})
