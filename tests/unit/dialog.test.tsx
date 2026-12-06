/**
 * 共享 Dialog 的焦点策略（设计文档 P1「键盘与焦点」）：
 *   打开后焦点进入弹窗 → Tab / Shift+Tab 只在弹窗内循环 → 背景不可交互 → 关闭回到触发按钮。
 * 危险确认默认聚焦「取消」。
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useRef, useState, type ReactNode, type RefObject } from 'react'
import { Dialog } from '../../src/components/Dialog'
import { ConfirmDialog } from '../../src/components/ConfirmDialog'

type User = ReturnType<typeof userEvent.setup>

/**
 * 和真实调用方一样：弹窗默认关着，点「触发」才打开，关闭回调真正把它关掉。
 * 「触发」获得焦点的那次渲染发生在打开之前——正是 Dialog 记下触发元素的时机。
 */
function Openable({
  children,
  onClosed,
  onClose,
  initialFocusRef,
}: {
  children: ReactNode
  onClosed?: () => void
  onClose?: () => void
  initialFocusRef?: RefObject<HTMLElement | null>
}) {
  const [open, setOpen] = useState(false)
  const close = () => {
    setOpen(false)
    onClose?.()
  }
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        触发
      </button>
      <button type="button">背景里的按钮</button>
      {open && (
        <Dialog
          open
          onClose={close}
          onClosed={onClosed}
          title="测试弹窗"
          initialFocusRef={initialFocusRef}
        >
          {children}
        </Dialog>
      )}
    </>
  )
}

const Form = (
  <>
    <p>说明文字</p>
    <input type="text" aria-label="名称" />
    <select aria-label="类型">
      <option value="a">A</option>
    </select>
    <button type="button">提交</button>
  </>
)

async function open(user: User) {
  await user.click(screen.getByRole('button', { name: '触发' }))
  return screen.getByRole('dialog', { name: '测试弹窗' })
}

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

describe('Dialog：焦点进入、循环、回到触发点', () => {
  it('打开后焦点进入弹窗正文（第一个可聚焦元素），而不是留在触发按钮上', async () => {
    const user = userEvent.setup()
    render(<Openable>{Form}</Openable>)
    const dialog = await open(user)
    expect(within(dialog).getByRole('textbox', { name: '名称' })).toHaveFocus()
  })

  it('Tab 在弹窗内循环：末尾绕回开头，Shift+Tab 反向，永远不会落到背景', async () => {
    const user = userEvent.setup()
    render(<Openable>{Form}</Openable>)
    const dialog = await open(user)
    const inDialog = within(dialog)

    // 名称 → 类型 → 提交 → 关闭 → （绕回）名称
    await user.tab()
    expect(inDialog.getByRole('combobox', { name: '类型' })).toHaveFocus()
    await user.tab()
    expect(inDialog.getByRole('button', { name: '提交' })).toHaveFocus()
    await user.tab()
    expect(inDialog.getByRole('button', { name: '关闭' })).toHaveFocus()
    await user.tab()
    expect(inDialog.getByRole('textbox', { name: '名称' })).toHaveFocus()

    // 反向：名称 → 关闭 → 提交 → 类型
    await user.tab({ shift: true })
    expect(inDialog.getByRole('button', { name: '关闭' })).toHaveFocus()
    await user.tab({ shift: true })
    expect(inDialog.getByRole('button', { name: '提交' })).toHaveFocus()
    await user.tab({ shift: true })
    expect(inDialog.getByRole('combobox', { name: '类型' })).toHaveFocus()

    expect(screen.getByRole('button', { name: '背景里的按钮' })).not.toHaveFocus()
  })

  it('弹窗打开期间背景 inert（不可聚焦、不进读屏），关闭后撤销', async () => {
    const user = userEvent.setup()
    // testing-library 把应用挂在一个 div 里，这个 div 就是 body 下除弹窗以外的「背景」
    const { container } = render(<Openable>{Form}</Openable>)
    expect(container).not.toHaveAttribute('inert')

    await open(user)
    expect(container).toHaveAttribute('inert')

    await user.click(screen.getByRole('button', { name: '关闭' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(container).not.toHaveAttribute('inert')
  })

  it.each([
    ['关闭按钮', (user: User) => user.click(screen.getByRole('button', { name: '关闭' }))],
    ['Esc', (user: User) => user.keyboard('{Escape}')],
    [
      '点击遮罩',
      (user: User) =>
        user.click(screen.getByRole('dialog', { name: '测试弹窗' }).parentElement as HTMLElement),
    ],
  ])('通过%s关闭后，焦点回到触发按钮', async (_way, close) => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<Openable onClose={onClose}>{Form}</Openable>)
    await open(user)
    await close(user)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: '触发' })).toHaveFocus()
  })

  it('点击弹窗内部不会当作点击遮罩而关闭', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<Openable onClose={onClose}>{Form}</Openable>)
    await open(user)
    await user.click(screen.getByRole('button', { name: '提交' }))
    expect(onClose).not.toHaveBeenCalled()
  })

  it('initialFocusRef 指定初始焦点（按任务设置）', async () => {
    const user = userEvent.setup()
    function WithTarget() {
      const [open, setOpen] = useState(false)
      const ref = useRef<HTMLButtonElement | null>(null)
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            触发
          </button>
          {open && (
            <Dialog open onClose={() => setOpen(false)} title="测试弹窗" initialFocusRef={ref}>
              <input type="text" aria-label="名称" />
              <button ref={ref} type="button">
                提交
              </button>
            </Dialog>
          )}
        </>
      )
    }
    render(<WithTarget />)
    await user.click(screen.getByRole('button', { name: '触发' }))
    expect(screen.getByRole('button', { name: '提交' })).toHaveFocus()
  })

  it('表单的 autoFocus 已把焦点放进弹窗时不被覆盖；关闭后仍回到真正的触发按钮', async () => {
    const user = userEvent.setup()
    render(
      <Openable>
        <input type="text" aria-label="名称" autoFocus />
      </Openable>,
    )
    await open(user)
    expect(screen.getByRole('textbox', { name: '名称' })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '触发' })).toHaveFocus()
  })

  it('触发元素已不在页面时通知 onClosed，由调用方决定焦点去向', async () => {
    const user = userEvent.setup()
    const onClosed = vi.fn()
    const { unmount } = render(
      <Openable onClosed={onClosed}>
        <button type="button">提交</button>
      </Openable>,
    )
    await open(user)
    unmount()
    expect(onClosed).toHaveBeenCalledTimes(1)
  })

  it('单选组只停靠选中的那一项；收起的 <details> 里的内容不可达', async () => {
    const user = userEvent.setup()
    render(
      <Openable>
        <fieldset>
          <legend>键位</legend>
          <label>
            <input type="radio" name="mode" value="a" /> A
          </label>
          <label>
            <input type="radio" name="mode" value="b" defaultChecked /> B
          </label>
          <label>
            <input type="radio" name="mode" value="c" /> C
          </label>
        </fieldset>
        <details>
          <summary>更多</summary>
          <button type="button">收起的按钮</button>
        </details>
        <button type="button">末尾</button>
      </Openable>,
    )
    await open(user)
    // 初始焦点：正文第一个停靠点是选中的 B（A、C 不是停靠点）
    expect(screen.getByRole('radio', { name: 'B' })).toHaveFocus()
    await user.tab()
    expect(screen.getByText('更多')).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: '末尾' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: '关闭' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('radio', { name: 'B' })).toHaveFocus()
  })

  it('禁用的按钮不是停靠点', async () => {
    const user = userEvent.setup()
    render(
      <Openable>
        <button type="button" disabled>
          不可点
        </button>
        <button type="button">可点</button>
      </Openable>,
    )
    await open(user)
    expect(screen.getByRole('button', { name: '可点' })).toHaveFocus()
  })
})

describe('ConfirmDialog：危险确认默认聚焦取消', () => {
  function ConfirmHarness({ onConfirm, message }: { onConfirm: () => void; message: string }) {
    const [open, setOpen] = useState(false)
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          删除
        </button>
        {open && (
          <ConfirmDialog
            title="删除「curl 命令」？"
            message={message}
            confirmLabel="移入回收站"
            onConfirm={onConfirm}
            onClose={() => setOpen(false)}
          />
        )}
      </>
    )
  }

  it('初始焦点在「取消」：直接回车只是关闭，绝不会触发危险动作', async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn()
    render(
      <ConfirmHarness onConfirm={onConfirm} message="这条命令会移入回收站，14 天内仍可恢复。" />,
    )
    await user.click(screen.getByRole('button', { name: '删除' }))
    const dialog = screen.getByRole('dialog', { name: '删除「curl 命令」？' })
    expect(dialog).toHaveTextContent('14 天内仍可恢复')
    expect(within(dialog).getByRole('button', { name: '取消' })).toHaveFocus()

    await user.keyboard('{Enter}')
    expect(onConfirm).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '删除' })).toHaveFocus()
  })

  it('确认按钮是红色文字的具体动作名；Shift+Tab 可达，回车确认才触发', async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn()
    render(<ConfirmHarness onConfirm={onConfirm} message="这条命令会移入回收站。" />)
    await user.click(screen.getByRole('button', { name: '删除' }))
    const confirm = screen.getByRole('button', { name: '移入回收站' })
    expect(confirm).toHaveClass('destructive')
    // 停靠点顺序：关闭 → 移入回收站 → 取消；从取消反向一步就是确认
    await user.tab({ shift: true })
    expect(confirm).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('Esc 与点遮罩都只关闭，绝不触发确认', async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn()
    const onClose = vi.fn()
    render(
      <ConfirmDialog
        title="清空回收站？"
        message="将永久删除 3 条片段。"
        confirmLabel="清空回收站"
        onConfirm={onConfirm}
        onClose={onClose}
      />,
    )
    user.keyboard('{Escape}')
    user.click(screen.getByRole('dialog', { name: '清空回收站？' }).parentElement as HTMLElement)
    // 两条路径都只走 onClose
    return waitFor(() => expect(onClose).toHaveBeenCalledTimes(2)).then(() => {
      expect(onConfirm).not.toHaveBeenCalled()
    })
  })

  it('busy 时确认与取消都不可点', () => {
    render(
      <ConfirmDialog
        busy
        title="删除收藏夹？"
        message="其中的 3 条片段会变为未分类。"
        onConfirm={() => {}}
        onClose={() => {}}
      />,
    )
    expect(screen.getByRole('button', { name: '确认删除' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '取消' })).toBeDisabled()
  })
})
