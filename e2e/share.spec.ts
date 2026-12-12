import { test, expect } from './fixtures'
import { finishSave, isNarrow, openDetail, openLibrary, setDoc, startNew } from './helpers'

const token = 'a'.repeat(43)
const content = '请把 {{text}} 翻译成中文。\n保留原始格式。'
test.use({ permissions: ['clipboard-read', 'clipboard-write'] })

for (const password of ['', '分享密码-2026']) {
  test(
    password ? '分享带密码的 Prompt，验证后可读' : '公开分享 Prompt，匿名可读',
    async ({ page, server }) => {
      let active = false
      await page.route('**/api/snippets/*/share', async (route) => {
        const request = route.request()
        const row = server.rows[0]!
        expect(request.url()).toContain(row.id)
        if (request.method() === 'POST') {
          expect(request.postDataJSON()).toEqual({
            baseUpdatedAt: row.updatedAt,
            ...(password ? { password } : {}),
          })
          active = true
        } else if (request.method() === 'DELETE') {
          expect(request.postDataJSON()).toEqual({ token })
          active = false
          return route.fulfill({ json: { ok: true, data: { revoked: true } } })
        }
        const data = active
          ? { token, hasPassword: !!password, createdAt: Date.now(), current: true }
          : null
        await route.fulfill({ json: { ok: true, data } })
      })
      await page.goto('/')
      await startNew(page, 'Prompt')
      await setDoc(page, content)
      if (isNarrow(page)) {
        await page.getByRole('button', { name: '更多操作', exact: true }).click()
        await page.getByRole('menuitem', { name: '保存并分享' }).click()
      } else {
        await page.getByRole('button', { name: '保存并分享' }).click()
      }
      await expect(page.locator('.save-name-popover')).toBeVisible()
      await finishSave(page)
      const dialog = page.getByRole('dialog', { name: '分享片段' })
      await expect(dialog.getByLabel('访问密码（可选）')).toBeVisible()
      expect(active).toBe(false)
      if (password) {
        const input = dialog.getByLabel('访问密码（可选）')
        await input.fill('  短密码  ')
        await expect(dialog.getByRole('button', { name: '生成链接' })).toBeDisabled()
        await expect(dialog.getByText(/请至少输入 8 个字符/)).toBeVisible()
        await input.fill(password)
      }
      await dialog.getByRole('button', { name: '生成链接' }).click()
      const url = await dialog.getByLabel('分享链接').inputValue()
      expect(url).toBe(new URL('/share#' + token, page.url()).href)
      await dialog.getByRole('button', { name: '复制链接' }).click()
      await expect(dialog.getByText('已复制')).toBeVisible()
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url)
      await page.keyboard.press('Escape')

      const { title, kind, langId } = server.rows[0]!
      const reader = await page.context().newPage()
      const apiRequests: string[] = []
      await reader.route('**/api/**', async (route) => {
        const req = route.request()
        const path = new URL(req.url()).pathname
        apiRequests.push(path)
        const body = req.postDataJSON()
        expect(body.token).toBe(token)
        if (!active)
          return route.fulfill({
            status: 404,
            json: { ok: false, error: { code: 'SHARE_NOT_FOUND', message: '已撤销' } },
          })
        if (password && !body.password)
          return route.fulfill({ json: { ok: true, data: { locked: true } } })
        if (password && body.password !== password)
          return route.fulfill({
            status: 403,
            json: { ok: false, error: { code: 'WRONG_PASSWORD', message: '密码错误' } },
          })
        return route.fulfill({
          json: { ok: true, data: { locked: false, snippet: { title, kind, langId, content } } },
        })
      })
      await reader.goto(url)
      if (password) {
        await reader.getByLabel('访问密码').fill('错误')
        await reader.getByRole('button', { name: '查看片段' }).click()
        await expect(reader.getByRole('alert')).toHaveText('密码错误')
        await expect(reader.getByText(title)).toHaveCount(0)
        await reader.getByLabel('访问密码').fill(password)
        await reader.getByRole('button', { name: '查看片段' }).click()
      }
      await expect(reader.getByRole('heading', { name: title })).toBeVisible()
      await expect(reader.locator('.cm-content')).toContainText('保留原始格式')
      await reader.getByRole('button', { name: '复制原文' }).click()
      await expect(reader.getByText('已复制')).toBeVisible()
      expect(await reader.evaluate(() => navigator.clipboard.readText())).toBe(content)
      expect(
        await reader.evaluate(() => JSON.stringify([localStorage, sessionStorage])),
      ).not.toContain(token)
      await page.bringToFront()
      await openLibrary(page)
      const detail = await openDetail(page, title)
      await detail.getByRole('button', { name: /^片段操作/ }).click()
      await page.getByRole('menuitem', { name: '分享', exact: true }).click()
      await expect(dialog.getByLabel('分享链接')).toHaveValue(url)
      await dialog.getByRole('button', { name: '撤销链接' }).click()
      await dialog.getByRole('button', { name: '确认撤销' }).click()
      await expect(dialog.getByRole('button', { name: '生成链接' })).toBeVisible()
      await reader.reload()
      await expect(reader.getByRole('alert')).toContainText('已撤销')
      expect([...new Set(apiRequests)]).toEqual(['/api/shares/read'])
      await reader.close()
    },
  )
}

test('长原文单独滚动，同页切换到另一个链接立即清空旧内容', async ({ page }) => {
  await page.route('**/api/shares/read', async (route) => {
    const data =
      route.request().postDataJSON().token === token
        ? {
            locked: false,
            snippet: {
              title: '长命令',
              content: 'echo test\n'.repeat(9000),
              kind: 'command',
              langId: 'shell',
            },
          }
        : { locked: true }
    await route.fulfill({ json: { ok: true, data } })
  })
  await page.goto('/share#' + token)
  const scroller = page.locator('.cm-scroller')
  await expect(scroller).toBeVisible()
  await expect.poll(() => scroller.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
  await scroller.evaluate((el) => {
    el.scrollTop = el.scrollHeight
  })
  await expect(page.getByRole('button', { name: '复制原文' })).toBeInViewport()
  await page.goto('/share#' + 'b'.repeat(43))
  await expect(page.getByLabel('访问密码')).toBeVisible()
  await expect(page.getByText('长命令')).toHaveCount(0)
  await expect(scroller).toHaveCount(0)
})
