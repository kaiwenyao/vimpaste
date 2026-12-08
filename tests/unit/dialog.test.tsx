/**
 * 原生 <dialog> 封装：React 的 open → showModal / close、初始焦点、
 * cancel（Esc / 返回手势）与关闭后的 onClosed。
 *
 * Tab 循环、背景 inert、Esc 的真实按键与关闭后的焦点归还由浏览器负责，
 * 在 e2e/dialog.spec.ts 里用真实 Chromium 验证；jsdom 不实现这些行为。
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useRef, useState, type ReactNode, type RefObject } from 'react'
import { Dialog } from '../../src/components/Dialog'
import { ConfirmDialog } from '../../src/components/ConfirmDialog'

type User = ReturnType<typeof userEvent.setup>

/** 和真实调用方一样：弹窗默认关着，点「触发」才打开，关闭回调真正把它关掉。 */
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

describe('Dialog：原生 dialog 的打开 / 初始焦点 / 关闭', () => {
  it('打开后有 dialog 语义与可访问名称，焦点进入正文第一个控件', async () => {
    const user = userEvent.setup()
    render(<Openable>{Form}</Openable>)
    const dialog = await open(user)
    expect(dialog).toHaveAttribute('aria-labelledby')
    expect(within(dialog).getByRole('textbox', { name: '名称' })).toHaveFocus()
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

  it('关闭按钮只关闭一次，并通知 onClosed', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    const onClosed = vi.fn()
    render(
      <Openable onClose={onClose} onClosed={onClosed}>
        {Form}
      </Openable>,
    )
    await open(user)
    await user.click(screen.getByRole('button', { name: '关闭' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await waitFor(() => expect(onClosed).toHaveBeenCalledTimes(1))
  })

  it('cancel（Esc / 返回手势）只回调 onClose，不直接卸载', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<Openable onClose={onClose}>{Form}</Openable>)
    await open(user)
    const dialog = screen.getByRole('dialog')
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('点击弹窗内部不会当作关闭', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<Openable onClose={onClose}>{Form}</Openable>)
    await open(user)
    await user.click(screen.getByRole('button', { name: '提交' }))
    expect(onClose).not.toHaveBeenCalled()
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

  it('初始焦点跳过禁用的按钮', async () => {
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

  it('单选组只停靠选中的那一项', async () => {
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
        <button type="button">末尾</button>
      </Openable>,
    )
    await open(user)
    expect(screen.getByRole('radio', { name: 'B' })).toHaveFocus()
  })

  it('表单自己 autoFocus 的控件不被初始焦点覆盖', async () => {
    const user = userEvent.setup()
    render(
      <Openable>
        <input type="text" aria-label="名称" autoFocus />
      </Openable>,
    )
    await open(user)
    expect(screen.getByRole('textbox', { name: '名称' })).toHaveFocus()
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
  })

  it('确认按钮是红色文字的具体动作名', async () => {
    const user = userEvent.setup()
    render(<ConfirmHarness onConfirm={vi.fn()} message="这条命令会移入回收站。" />)
    await user.click(screen.getByRole('button', { name: '删除' }))
    expect(screen.getByRole('button', { name: '移入回收站' })).toHaveClass('destructive')
  })

  it('busy 时确认与取消都不可点', () => {
    render(
      <ConfirmDialog
        busy
        title="删除收藏夹？"
        message="其中的 3 条片段会变为未分类。"
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: '取消' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '确认删除' })).toBeDisabled()
  })
})
