/**
 * 片段库满 30 条时的清退（匿名本地路径）。
 *
 * 覆盖三件事：
 *   1. 置顶条目不参与清退——最旧的那条被置顶时，候选顺延到下一条；
 *   2. 被清退的条目不是被抹掉，而是移入回收站（写墓碑），腾出位置后可以恢复；
 *   3. 全部条目都已置顶时不清退：保存对话框说明原因，只留「取消」。
 */
import { expect, test, type Page } from '@playwright/test'
import {
  HISTORY_KEY,
  openLibrary,
  openTrash,
  readHistory,
  openRowMenu,
  saveButton,
  setDoc,
} from './helpers'

/** 预置 30 条（上限）片段：i 越大越旧；pinnedIndexes 指定哪几条置顶 */
async function seedFullLibrary(page: Page, pinnedIndexes: number[]): Promise<void> {
  await page.goto('/')
  await page.evaluate(
    ({ key, pinned }) => {
      const now = Date.now()
      const entries = Array.from({ length: 30 }, (_, i) => ({
        id: `a${i}`,
        title: `在用 ${i}`,
        content: `content-${i}`,
        langId: 'plaintext',
        createdAt: now,
        updatedAt: now - i * 1000,
        pinned: pinned.includes(i),
      }))
      localStorage.setItem(key, JSON.stringify(entries))
    },
    { key: HISTORY_KEY, pinned: pinnedIndexes },
  )
  await page.reload()
  await expect(page.locator('.editor-view .cm-content')).toBeVisible()
}

/** 在编辑器里写一条新片段并点保存（此时片段库已满，命名框里会说明清退谁） */
async function saveNew(page: Page, text: string): Promise<void> {
  await setDoc(page, text)
  const button = saveButton(page)
  await expect(button).toBeEnabled()
  await button.click()
  await expect(page.locator('.save-name-popover')).toBeVisible()
}

test.describe('片段库满时的清退（本地路径）', () => {
  test('置顶条目不参与清退；被清退的条目进回收站并可恢复', async ({ page }) => {
    // 最旧的「在用 29」置顶：候选顺延到「在用 28」
    await seedFullLibrary(page, [29])
    await saveNew(page, 'echo evicted')

    const popover = page.locator('.save-name-popover')
    await expect(popover).toContainText('把最久未更新的「在用 28」移入回收站')
    await expect(popover).toContainText('30 天内可恢复')
    // 不再是「无法恢复」
    await expect(popover).not.toContainText('无法恢复')

    await popover.getByRole('button', { name: '移入回收站并保存' }).click()
    await expect(page.getByRole('status')).toContainText('已保存到本机')
    await expect(page.getByRole('status')).toContainText('把最早的「在用 28」移入回收站')

    // 存储里：在用仍是 30 条，被清退的那条带着墓碑留着（没有被抹掉）
    const history = await readHistory(page)
    expect(history.filter((s) => s.deletedAt == null)).toHaveLength(30)
    expect(history).toHaveLength(31)
    const evicted = history.find((s) => s.title === '在用 28')
    expect(typeof evicted?.deletedAt).toBe('number')
    // 置顶的最旧条目还在库里
    expect(history.find((s) => s.title === '在用 29')?.deletedAt).toBeFalsy()

    // 回收站里看得到它（匿名版不标「未同步」）
    await openLibrary(page)
    await openTrash(page)
    const trashList = page.getByRole('region', { name: '回收站列表' })
    await expect(trashList.getByRole('button', { name: '恢复「在用 28」' })).toBeVisible()
    await expect(page.getByText('未同步')).toHaveCount(0)

    // 片段库满着时恢复会被拒绝（不挤掉另一条）；先删一条再恢复
    await trashList.getByRole('button', { name: '恢复「在用 28」' }).click()
    await expect(page.getByRole('status')).toContainText('片段库已满')

    await page.getByRole('button', { name: '返回片段库' }).click()
    await openRowMenu(page, '在用 0')
    await page.getByRole('menuitem', { name: '删除', exact: true }).click()
    await page.getByRole('button', { name: /^确认删除「在用 0」/ }).click()

    await openTrash(page)
    await page
      .getByRole('region', { name: '回收站列表' })
      .getByRole('button', { name: '恢复「在用 28」' })
      .click()
    await expect(page.getByRole('status')).toHaveText('已恢复到片段库')
    await page.getByRole('button', { name: '返回片段库' }).click()
    await expect(page.locator('.row-list .row-main').filter({ hasText: '在用 28' })).toBeVisible()
  })

  test('全部条目都已置顶：不清退，命名框说明原因并只留「取消」', async ({ page }) => {
    await seedFullLibrary(
      page,
      Array.from({ length: 30 }, (_, i) => i),
    )
    await saveNew(page, 'echo blocked')

    const popover = page.locator('.save-name-popover')
    await expect(popover).toContainText('每一条都已置顶')
    await expect(popover).toContainText('请先取消置顶，或删除一条')
    await expect(popover.getByRole('button', { name: /并保存/ })).toHaveCount(0)
    await expect(popover.getByRole('button', { name: '取消' })).toBeFocused()

    await popover.getByRole('button', { name: '取消' }).click()
    await expect(popover).toHaveCount(0)

    // 一条都没动：没有新条目落盘，也没有任何条目被清退
    const history = await readHistory(page)
    expect(history).toHaveLength(30)
    expect(history.every((s) => s.deletedAt == null)).toBe(true)
  })
})
