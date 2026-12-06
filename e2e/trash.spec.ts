/**
 * 回收站端到端（未登录 / 本地路径）。
 *
 * 覆盖用户真正在意的三件事：
 *   1. 删除后条目不再立刻消失——它去回收站了，刷新页面还在；
 *   2. 能恢复（回到片段库）也能彻底删除（真的没了，而且要走确认框）；
 *   3. 保留期与到期清除是可见、可解释的（「剩余 N 天」+ 打开即清理过期墓碑）。
 */
import { expect, test, type Page } from '@playwright/test'
import {
  K3S,
  K3S_ROW,
  clearEditor,
  HISTORY_KEY,
  isNarrow,
  openEditorView,
  openLibrary,
  openTrash,
  pageOverflow,
  readHistory,
  row,
  openRowMenu,
  saveViaToolbar,
  setDoc,
} from './helpers'

const ITEM = K3S_ROW
const DAY = 24 * 60 * 60 * 1000

/** 桌面右侧预览也有同名恢复 / 删除按钮：行内动作统一限定在列表里 */
function trashList(page: Page) {
  return page.getByRole('region', { name: '回收站列表' })
}

/** 存一条 K3S 片段，然后在片段库里把它删除（进回收站） */
async function saveAndDelete(page: Page) {
  await page.goto('/')
  await setDoc(page, K3S)
  await saveViaToolbar(page)
  await openLibrary(page)
  // 删除要先过确认框：行菜单 → 删除 → 确认
  await openRowMenu(page, ITEM)
  await page.getByRole('menuitem', { name: '删除', exact: true }).click()
  await page
    .getByRole('dialog', { name: /^删除「curl · get\.k3s\.io/ })
    .getByRole('button', { name: /^确认删除「curl · get\.k3s\.io/ })
    .click()
  await expect(page.getByText('片段库是空的')).toBeVisible()
}

test.describe('回收站（本地路径）', () => {
  test('删除进回收站：内容仍在本地存储里，刷新后回收站仍能看到并可恢复', async ({ page }) => {
    await saveAndDelete(page)

    // 删除不等于抹掉：内容仍在存储里，带 deletedAt 墓碑
    let history = await readHistory(page)
    expect(history).toHaveLength(1)
    expect(history[0].deletedAt).not.toBeNull()

    // 片段库标题行的入口显示条数；回收站里有刚删的条目与剩余天数
    await openTrash(page)
    await expect(
      trashList(page).getByRole('button', { name: /^恢复「curl · get\.k3s\.io/ }),
    ).toBeVisible()
    await expect(trashList(page).getByText(/剩余 30 天/)).toBeVisible()
    await expect(page.getByText(/保留 30 天/)).toBeVisible()
    // 匿名版没有服务器：本地墓碑一律 pending，但界面上不该出现「未同步」
    await expect(page.getByText('未同步')).toHaveCount(0)
    await expect(page.getByLabel('尚未同步到服务器')).toHaveCount(0)
    // 每一行自带删除时间
    await expect(page.locator('.trash-row .row-meta').first()).toContainText('删除于 ')

    // 预览：桌面右侧直接显示全文；窄屏点进去看全文
    if (isNarrow(page)) {
      await page.locator('.trash-row .row-main').first().click()
      await expect(page.getByRole('article', { name: /回收站内容/ })).toContainText('curl -sfL')
      await page.getByRole('button', { name: '返回回收站列表' }).click()
    } else {
      await expect(page.getByRole('region', { name: '回收站预览' })).toContainText('curl -sfL')
    }

    // 刷新（#/trash 直达）：仍在回收站页面，条目还在
    await page.reload()
    await expect(page.getByRole('heading', { name: '回收站' })).toBeVisible()
    await expect(
      trashList(page).getByRole('button', { name: /^恢复「curl · get\.k3s\.io/ }),
    ).toBeVisible()

    // 恢复 → 回收站清空
    await trashList(page)
      .getByRole('button', { name: /^恢复「curl · get\.k3s\.io/ })
      .click()
    await expect(trashList(page).getByText('回收站是空的')).toBeVisible()
    history = await readHistory(page)
    expect(history[0].deletedAt).toBeFalsy()

    // 回到片段库：条目回来了
    await page.getByRole('button', { name: '返回片段库' }).click()
    await expect(page.locator('.library:not(.trash-page)')).toBeVisible()
    await expect(row(page, ITEM)).toBeVisible()
  })

  test('浏览器后退键可用：#/trash ↔ #/saved 之间往返', async ({ page }) => {
    await saveAndDelete(page)
    await openTrash(page)

    await page.goBack()
    await expect(page.locator('.library:not(.trash-page)')).toBeVisible()
    await expect(row(page, ITEM)).toHaveCount(0) // 已删除，不在片段库里

    await page.goForward()
    await expect(page.getByRole('heading', { name: '回收站' })).toBeVisible()
    await expect(
      trashList(page).getByRole('button', { name: /^恢复「curl · get\.k3s\.io/ }),
    ).toBeVisible()
  })

  test('保留期说明与列表同处一列，不被甩到页面最左；页面无横向溢出', async ({ page }) => {
    await saveAndDelete(page)
    await openTrash(page)

    // 说明块的文字与列表行左对齐（块本身贴边，靠内边距缩进）
    const lefts = await page.evaluate(() => {
      const note = document.querySelector('.trash-note') as HTMLElement
      const noteLeft =
        note.getBoundingClientRect().left + parseFloat(getComputedStyle(note).paddingLeft)
      const rowLeft = document.querySelector('.trash-row')?.getBoundingClientRect().left ?? -1
      return { noteLeft, rowLeft, viewport: document.documentElement.clientWidth }
    })
    // 列表行有 8px 内边距；说明与行卡片在同一列即可（不要求像素级贴齐）
    expect(Math.abs(lefts.noteLeft - lefts.rowLeft)).toBeLessThanOrEqual(12)
    expect(lefts.noteLeft).toBeGreaterThan(0)
    expect(lefts.noteLeft).toBeLessThan(lefts.viewport / 2)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(1)
  })

  test('彻底删除：单条与清空回收站都要确认，取消不删，确认后存储里再无痕迹', async ({ page }) => {
    await saveAndDelete(page)
    await openTrash(page)

    // 单条彻底删除：先弹确认框（焦点在取消），存储不变
    await trashList(page)
      .getByRole('button', { name: /^彻底删除「curl · get\.k3s\.io/ })
      .click()
    const purge = page.getByRole('dialog', { name: /^彻底删除「curl · get\.k3s\.io/ })
    await expect(purge).toContainText('这条内容会立即从这台设备上删除，无法恢复。')
    await expect(purge.getByRole('button', { name: '取消' })).toBeFocused()
    expect(await readHistory(page)).toHaveLength(1)
    // 按 Esc：只关闭，不删
    await page.keyboard.press('Escape')
    await expect(purge).toBeHidden()
    expect(await readHistory(page)).toHaveLength(1)
    // 再来一次并确认：真的删了
    await trashList(page)
      .getByRole('button', { name: /^彻底删除「curl · get\.k3s\.io/ })
      .click()
    await purge.getByRole('button', { name: /^确认彻底删除「curl · get\.k3s\.io/ }).click()
    await expect(trashList(page).getByText('回收站是空的')).toBeVisible()
    expect(await readHistory(page)).toHaveLength(0)

    // 再来一条，用「清空回收站」：同样先确认
    await saveAndDelete(page)
    await openTrash(page)
    await page.getByRole('button', { name: '清空回收站' }).click()
    const empty = page.getByRole('dialog', { name: '清空回收站？' })
    await expect(empty).toContainText('回收站里的 1 条内容会全部删除，无法恢复。')
    await empty.getByRole('button', { name: '取消' }).click()
    expect(await readHistory(page)).toHaveLength(1)
    await page.getByRole('button', { name: '清空回收站' }).click()
    await empty.getByRole('button', { name: /^确认清空回收站/ }).click()
    await expect(trashList(page).getByText('回收站是空的')).toBeVisible()
    expect(await readHistory(page)).toHaveLength(0)
  })

  test('「清空片段库」把条目送进回收站，可整批恢复', async ({ page }) => {
    await page.goto('/')
    // 两次入库之间用「清空编辑器」断开与当前条目的关联，否则第二次保存是更新同一条
    await setDoc(page, K3S)
    await saveViaToolbar(page)
    await clearEditor(page)
    await setDoc(page, 'docker run -d -p 80:80 nginx')
    await saveViaToolbar(page)

    await openLibrary(page)
    await expect(page.locator('.row-list .row')).toHaveCount(2)
    await page.getByRole('button', { name: '片段库操作' }).click()
    await page.getByRole('menuitem', { name: '清空片段库' }).click()
    await page.getByRole('button', { name: '全部移入回收站' }).click()
    await expect(page.getByText('片段库是空的')).toBeVisible()

    // 两条都进了回收站，不是被抹掉
    await openTrash(page)
    await expect(page.locator('.trash-row')).toHaveCount(2)

    await trashList(page)
      .getByRole('button', { name: /^恢复「/ })
      .first()
      .click()
    await expect(page.locator('.trash-row')).toHaveCount(1)
    const history = await readHistory(page)
    expect(history.filter((s) => s.deletedAt === null)).toHaveLength(1)
  })

  test('删除后撤销：不用进回收站就能把条目要回来', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    await saveViaToolbar(page)
    await openLibrary(page)
    await openRowMenu(page, ITEM)
    await page.getByRole('menuitem', { name: '删除', exact: true }).click()
    await page.getByRole('button', { name: /^确认删除「curl · get\.k3s\.io/ }).click()

    await expect(page.getByRole('status')).toContainText('已把「curl · get.k3s.io')
    await page.getByRole('button', { name: '撤销' }).click()
    await expect(page.getByRole('status')).toHaveText('已恢复到片段库')
    await expect(row(page, ITEM)).toBeVisible()
    expect((await readHistory(page))[0].deletedAt).toBeFalsy()
  })

  test('超过 30 天的墓碑：打开应用即清除，回收站与存储里都不再出现', async ({ page }) => {
    await page.goto('/')
    await page.evaluate(
      ({ key, day }) => {
        const now = Date.now()
        localStorage.setItem(
          key,
          JSON.stringify([
            {
              id: 'fresh',
              title: '今天删的',
              content: 'echo fresh',
              langId: 'shell',
              createdAt: 1,
              updatedAt: 2,
              deletedAt: now - 1000,
            },
            {
              id: 'expired',
              title: '31 天前删的',
              content: 'echo old',
              langId: 'shell',
              createdAt: 3,
              updatedAt: 4,
              deletedAt: now - 31 * day,
            },
          ]),
        )
      },
      { key: HISTORY_KEY, day: DAY },
    )

    await page.reload()
    await page.evaluate(() => {
      window.location.hash = '/trash'
    })
    await expect(page.getByRole('heading', { name: '回收站' })).toBeVisible()

    // 到期的没了，没到期的还在
    await expect(trashList(page).getByText('今天删的')).toBeVisible()
    await expect(trashList(page).getByText('31 天前删的')).toHaveCount(0)

    // 而且是真的从存储里清掉了（不是只隐藏）
    await expect
      .poll(async () => (await readHistory(page)).map((r) => r.id).join(','))
      .toBe('fresh')
  })

  test('片段库为空时回收站入口仍可用；片段仍在库里（回收站为空 ≠ 片段没了）', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    await saveViaToolbar(page)

    await openLibrary(page)
    await openTrash(page)
    await expect(trashList(page).getByText('回收站是空的')).toBeVisible()

    await page.getByRole('button', { name: '返回片段库' }).click()
    await expect(row(page, ITEM)).toBeVisible()
    // 从回收站也能直接回编辑器
    await openEditorView(page)
    expect(await page.evaluate(() => window.__vimpaste?.getDoc() ?? '')).toBe(K3S)
    await openLibrary(page)
    if (isNarrow(page)) await expect(page.getByRole('button', { name: /^回收站（/ })).toBeVisible()
  })
})
