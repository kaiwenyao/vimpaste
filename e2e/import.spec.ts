/**
 * JSON 备份闭环（docs/ui-ux-optimization.md 第 14 项）：
 * 导出全部为 JSON → 清空本地 → 再导入同一份文件，片段库恢复一致；
 * 导入前先给出「新增几条 / 跳过几条重复」的预览，原始文件只在本地解析。
 */
import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import {
  HISTORY_KEY,
  K3S,
  openLibrary,
  readHistory,
  saveViaToolbar,
  setDoc,
  startNew,
} from './helpers'

const DOCKER = 'docker run -d -p 80:80 nginx'

test.describe('导出后再导入', () => {
  test('导出全部为 JSON，清空后导入同一份文件，正文与条数一致', async ({ page }) => {
    await page.goto('/')
    await setDoc(page, K3S)
    await saveViaToolbar(page)
    await startNew(page, '命令')
    await setDoc(page, DOCKER)
    await saveViaToolbar(page)
    await openLibrary(page)
    await expect(page.locator('.row-list .row')).toHaveCount(2)

    // 导出：拿到浏览器实际下载的文件
    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: '片段库操作' }).click()
    await page.getByRole('menuitem', { name: '导出全部为 JSON' }).click()
    const download = await downloadPromise
    const path = await download.path()
    expect(path).not.toBeNull()
    const exported = await readFile(path!, 'utf8')

    // 清空本地片段库，模拟换一台设备 / 重装后恢复
    await page.evaluate((key) => localStorage.removeItem(key), HISTORY_KEY)
    await page.reload()
    await openLibrary(page)
    await expect(page.locator('.row-list .row')).toHaveCount(0)

    // 导入：文件选择器只把内容交给本机解析
    await page.getByRole('button', { name: '片段库操作' }).click()
    const chooserPromise = page.waitForEvent('filechooser')
    await page.getByRole('menuitem', { name: '从 JSON 导入' }).click()
    const chooser = await chooserPromise
    await chooser.setFiles({
      name: 'vimpaste-export.json',
      mimeType: 'application/json',
      buffer: Buffer.from(exported, 'utf8'),
    })

    const dialog = page.getByRole('dialog', { name: '从 JSON 导入' })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('将新增 2 条，跳过 0 条重复')
    await dialog.getByRole('button', { name: '导入 2 条' }).click()
    await expect(page.getByRole('status')).toContainText('已导入 2 条')

    const history = await readHistory(page)
    expect(history).toHaveLength(2)
    expect(history.map((s) => s.content).sort()).toEqual([K3S, DOCKER].sort())
    await expect(page.locator('.row-list .row')).toHaveCount(2)
  })
})
