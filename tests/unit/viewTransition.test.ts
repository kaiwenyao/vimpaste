import { afterEach, describe, expect, it, vi } from 'vitest'
import { describeRouteTransition, type Route } from '../../src/router'
import { withViewTransition } from '../../src/utils/viewTransition'

const editor: Route = { view: 'editor' }
const saved: Route = { view: 'saved' }
const detailA: Route = { view: 'detail', id: 'a' }
const detailB: Route = { view: 'detail', id: 'b' }
const trash: Route = { view: 'trash' }

describe('describeRouteTransition', () => {
  it('换页：按导航顺序（编辑器 → 片段库 → 回收站）给出方向', () => {
    expect(describeRouteTransition(editor, saved)).toEqual({ kind: 'page', dir: 'next' })
    expect(describeRouteTransition(saved, editor)).toEqual({ kind: 'page', dir: 'prev' })
    expect(describeRouteTransition(editor, trash)).toEqual({ kind: 'page', dir: 'next' })
    expect(describeRouteTransition(trash, detailA)).toEqual({ kind: 'page', dir: 'prev' })
    expect(describeRouteTransition(detailA, editor)).toEqual({ kind: 'page', dir: 'prev' })
  })

  it('片段库与详情算同一页：只换条目，不扫屏', () => {
    expect(describeRouteTransition(saved, detailA)).toEqual({ kind: 'item', dir: 'next' })
    expect(describeRouteTransition(detailA, detailB)).toEqual({ kind: 'item', dir: 'next' })
    expect(describeRouteTransition(detailB, saved)).toEqual({ kind: 'item', dir: 'next' })
  })
})

type Starter = (update: () => void) => { finished: Promise<void> }

function deferred() {
  let resolve!: () => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function stubStart(impl: Starter) {
  const start = vi.fn(impl)
  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    writable: true,
    value: start,
  })
  return start
}

const root = document.documentElement
const savedMatchMedia = window.matchMedia

afterEach(() => {
  delete (document as unknown as Record<string, unknown>).startViewTransition
  delete root.dataset.vt
  delete root.dataset.vtDir
  window.matchMedia = savedMatchMedia
})

describe('withViewTransition', () => {
  it('启动转场之前写好 data-vt / data-vt-dir，转场结束后清除', async () => {
    const done = deferred()
    let seen: { vt?: string; dir?: string } = {}
    const update = vi.fn()
    stubStart((cb) => {
      seen = { vt: root.dataset.vt, dir: root.dataset.vtDir }
      cb()
      return { finished: done.promise }
    })

    withViewTransition(update, { kind: 'page', dir: 'prev' })

    expect(seen).toEqual({ vt: 'page', dir: 'prev' })
    expect(update).toHaveBeenCalledTimes(1)
    expect(root.dataset.vt).toBe('page')

    done.resolve()
    await done.promise
    await Promise.resolve()
    expect(root.dataset.vt).toBeUndefined()
    expect(root.dataset.vtDir).toBeUndefined()
  })

  it('前一次转场晚结束时不会清掉后一次的标记；被跳过的转场同样会清理', async () => {
    const first = deferred()
    const second = deferred()
    const queue = [first, second]
    stubStart((cb) => {
      cb()
      return { finished: queue.shift()!.promise }
    })

    withViewTransition(() => {}, { kind: 'page', dir: 'next' })
    withViewTransition(() => {}, { kind: 'item', dir: 'next' })
    expect(root.dataset.vt).toBe('item')

    first.reject(new Error('skipped'))
    await first.promise.catch(() => {})
    await Promise.resolve()
    expect(root.dataset.vt).toBe('item')

    second.resolve()
    await second.promise
    await Promise.resolve()
    expect(root.dataset.vt).toBeUndefined()
  })

  it('不传 meta 时不留下任何标记', () => {
    stubStart((cb) => {
      cb()
      return { finished: new Promise(() => {}) }
    })
    root.dataset.vt = 'page'
    withViewTransition(() => {})
    expect(root.dataset.vt).toBeUndefined()
  })

  it('reduced motion：直接更新，不启动转场也不写标记', () => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes('prefers-reduced-motion: reduce'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia
    const start = stubStart((cb) => {
      cb()
      return { finished: Promise.resolve() }
    })
    const update = vi.fn()

    withViewTransition(update, { kind: 'page', dir: 'next' })

    expect(update).toHaveBeenCalledTimes(1)
    expect(start).not.toHaveBeenCalled()
    expect(root.dataset.vt).toBeUndefined()
  })

  it('不支持 View Transitions：普通更新', () => {
    const update = vi.fn()
    withViewTransition(update, { kind: 'page', dir: 'next' })
    expect(update).toHaveBeenCalledTimes(1)
    expect(root.dataset.vt).toBeUndefined()
  })

  it('启动转场抛错：退回普通更新并清掉标记', () => {
    stubStart(() => {
      throw new Error('InvalidStateError')
    })
    const update = vi.fn()
    withViewTransition(update, { kind: 'page', dir: 'next' })
    expect(update).toHaveBeenCalledTimes(1)
    expect(root.dataset.vt).toBeUndefined()
  })
})
