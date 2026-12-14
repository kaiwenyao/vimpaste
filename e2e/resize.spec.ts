import { expect, test, type Locator, type Page } from './fixtures'
import { isNarrow, openEditorView, openLibrary, openPropsPanel, pageOverflow } from './helpers'

const LIST = /调整片段列表宽度/
const PANEL = /调整面板宽度/

/** 1280px 宽的桌面上：片段库左栏默认 380px（34% 夹在 300–380 之间），右侧面板默认 320px */
const DEFAULT_LIST = 380
const DEFAULT_PANEL = 320
/** 分隔条能拖到的范围：这一栏最窄 240px，另一栏至少保留 360px */
const MIN = 240
const OTHER_MIN = 360
const DESKTOP = 1280

function width(locator: Locator): Promise<number> {
  return locator.evaluate((el) => Math.round(el.getBoundingClientRect().width))
}

/**
 * 断言栏宽。测试默认 reduced motion：样式表给所有属性留了 0.01ms 的过渡，
 * 布局要等一两帧才跟上，所以轮询而不是读一次。
 */
async function expectWidth(locator: Locator, expected: number): Promise<void> {
  await expect.poll(() => width(locator), { message: `栏宽应为 ${expected}px` }).toBe(expected)
}

/** 用鼠标把分隔条横向拖动 dx 像素（从命中区正中按下） */
async function drag(page: Page, handle: Locator, dx: number): Promise<void> {
  const box = await handle.boundingBox()
  expect(box).not.toBeNull()
  const x = box!.x + box!.width / 2
  const y = box!.y + box!.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y, { steps: 4 })
  await page.mouse.up()
}

test.describe('分隔条：拖动 / 键盘调整两栏宽度', () => {
  test('片段库：悬停是 col-resize，拖动改左栏宽度（夹在最小 / 最大之间），双击恢复默认', async ({
    page,
  }) => {
    test.skip(isNarrow(page), '窄屏是单列，没有分隔条')
    await page.goto('/')
    await openLibrary(page)
    const list = page.locator('.library-list-col')
    const preview = page.locator('.library-preview')
    const handle = page.getByRole('separator', { name: LIST })
    await expect(handle).toBeVisible()
    await expect(handle).toHaveCSS('cursor', 'col-resize')
    await expectWidth(list, DEFAULT_LIST)

    // 拖宽 80px：预览区跟着变窄
    await drag(page, handle, 80)
    await expectWidth(list, DEFAULT_LIST + 80)
    await expect(handle).toHaveAttribute('aria-valuenow', String(DEFAULT_LIST + 80))

    // 往左拖过头：停在最小宽度
    await drag(page, handle, -600)
    await expectWidth(list, MIN)
    // 往右拖过头：预览区至少保留 360px
    await drag(page, handle, 1000)
    await expectWidth(list, DESKTOP - OTHER_MIN)
    expect(await width(preview)).toBeGreaterThanOrEqual(OTHER_MIN)

    // 双击恢复默认
    await handle.dblclick()
    await expectWidth(list, DEFAULT_LIST)
  })

  test('片段库：拖拽期间整页都是 col-resize 且不选中文字；指针离开分隔条后仍然跟着走', async ({
    page,
  }) => {
    test.skip(isNarrow(page), '窄屏是单列，没有分隔条')
    await page.goto('/')
    await openLibrary(page)
    const list = page.locator('.library-list-col')
    const handle = page.getByRole('separator', { name: LIST })
    const box = await handle.boundingBox()
    expect(box).not.toBeNull()
    const x = box!.x + box!.width / 2
    const y = box!.y + box!.height / 2

    await page.mouse.move(x, y)
    await page.mouse.down()
    // 指针移进预览区（离开了分隔条）：宽度仍然跟着指针走
    await page.mouse.move(x + 120, y, { steps: 4 })
    await expect(page.locator('body')).toHaveClass(/is-resizing-col/)
    expect(await page.evaluate(() => getComputedStyle(document.body).cursor)).toBe('col-resize')
    expect(await page.evaluate(() => getComputedStyle(document.body).userSelect)).toBe('none')
    await expectWidth(list, DEFAULT_LIST + 120)

    await page.mouse.up()
    await expect(page.locator('body')).not.toHaveClass(/is-resizing-col/)
    await expectWidth(list, DEFAULT_LIST + 120)
  })

  test('片段库：键盘聚焦分隔条后方向键每次 16px，Home / End 到最小 / 最大，回车恢复默认', async ({
    page,
  }) => {
    test.skip(isNarrow(page), '窄屏是单列，没有分隔条')
    await page.goto('/')
    await openLibrary(page)
    const list = page.locator('.library-list-col')
    const handle = page.getByRole('separator', { name: LIST })
    await handle.focus()
    await expect(handle).toBeFocused()
    // 读屏能读出 separator、当前值与范围
    await expect(handle).toHaveAttribute('aria-orientation', 'vertical')
    await expect(handle).toHaveAttribute('aria-valuenow', String(DEFAULT_LIST))
    await expect(handle).toHaveAttribute('aria-valuemin', String(MIN))
    await expect(handle).toHaveAttribute('aria-valuemax', String(DESKTOP - OTHER_MIN))

    await page.keyboard.press('ArrowRight')
    await expectWidth(list, DEFAULT_LIST + 16)
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await expectWidth(list, DEFAULT_LIST - 16)
    await expect(handle).toHaveAttribute('aria-valuenow', String(DEFAULT_LIST - 16))

    await page.keyboard.press('Home')
    await expectWidth(list, MIN)
    await page.keyboard.press('End')
    await expectWidth(list, DESKTOP - OTHER_MIN)
    await page.keyboard.press('Enter')
    await expectWidth(list, DEFAULT_LIST)
    // 回车只归分隔条：片段库的「Enter 预览选中项」不会跟着触发
    expect(page.url()).toMatch(/#\/saved$/)
  })

  test('片段库：宽度只记在本机偏好里，刷新后保留；双击恢复默认后刷新仍是默认', async ({ page }) => {
    test.skip(isNarrow(page), '窄屏是单列，没有分隔条')
    await page.goto('/')
    await openLibrary(page)
    await drag(page, page.getByRole('separator', { name: LIST }), 60)
    await expectWidth(page.locator('.library-list-col'), DEFAULT_LIST + 60)

    const readPrefs = () =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem('vimpaste.prefs.v1') ?? '{}') as Record<string, unknown>,
      )
    await expect.poll(async () => (await readPrefs()).libraryListWidth).toBe(DEFAULT_LIST + 60)

    await page.reload()
    await openLibrary(page)
    await expectWidth(page.locator('.library-list-col'), DEFAULT_LIST + 60)

    await page.getByRole('separator', { name: LIST }).dblclick()
    await expectWidth(page.locator('.library-list-col'), DEFAULT_LIST)
    await page.reload()
    await openLibrary(page)
    await expectWidth(page.locator('.library-list-col'), DEFAULT_LIST)
    await expect.poll(async () => (await readPrefs()).libraryListWidth).toBeNull()
  })

  test('编辑页右侧面板：往左拖左缘变宽，刷新后保留；窗口变窄后夹回上限', async ({ page }) => {
    test.skip(isNarrow(page), '窄屏的面板是贴底对话框，没有分隔条')
    await page.goto('/')
    await openPropsPanel(page)
    const panel = page.locator('.side-panel')
    const handle = page.getByRole('separator', { name: PANEL })
    await expect(handle).toHaveCSS('cursor', 'col-resize')
    await expectWidth(panel, DEFAULT_PANEL)

    // 面板在分隔条右侧：往左拖是变宽
    await drag(page, handle, -80)
    await expectWidth(panel, DEFAULT_PANEL + 80)
    await expect(handle).toHaveAttribute('aria-valuenow', String(DEFAULT_PANEL + 80))

    // 面板开关不记在偏好里，但宽度记：刷新后重新打开还是这个宽度
    await page.reload()
    await openPropsPanel(page)
    await expectWidth(page.locator('.side-panel'), DEFAULT_PANEL + 80)

    // 窗口变窄：记住的宽度超过新的上限时，编辑器不会被挤没
    await drag(page, page.getByRole('separator', { name: PANEL }), -400)
    await expectWidth(page.locator('.side-panel'), DEFAULT_PANEL + 480)
    await page.setViewportSize({ width: 1024, height: 800 })
    await expectWidth(page.locator('.side-panel'), 1024 - OTHER_MIN)
    await expect(page.locator('.editor-view .cm-content')).toBeVisible()
  })

  test('窄屏：不显示分隔条，布局不变', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')
    await openLibrary(page)
    await expect(page.getByRole('separator')).toHaveCount(0)
    // 单列：列表栏占满整行
    await expectWidth(page.locator('.library-list-col'), 390)
    expect(await pageOverflow(page)).toBeLessThanOrEqual(1)

    await openEditorView(page)
    await openPropsPanel(page)
    await expect(page.getByRole('separator')).toHaveCount(0)
  })
})
