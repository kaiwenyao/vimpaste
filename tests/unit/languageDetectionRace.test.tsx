import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { detectLanguage } from '../../src/detection/language'
import type * as LanguageModule from '../../src/detection/language'
import type { LangId } from '../../src/detection/language'

/**
 * 自动语言检测是异步的：用户可能在 highlight.js 评分还没回来时就手动选了语言。
 * 这里用可控的 deferred 精确复现「检测已发出、结果晚到」的时序。
 */
vi.mock('../../src/detection/language', async () => {
  const actual = await vi.importActual<typeof LanguageModule>('../../src/detection/language')
  return { ...actual, detectLanguage: vi.fn(actual.detectLanguage) }
})

import App from '../../src/App'
import { createTestSession } from './cloudTestUtils'

const detectMock = vi.mocked(detectLanguage)
const K3S = "curl -sfL https://get.k3s.io | K3S_TOKEN='YOUR_TOKEN' sh -s - server"

function renderApp() {
  const context = createTestSession([])
  return render(<App initialSession={context.session} initialCollections={[]} />)
}

beforeEach(() => {
  localStorage.clear()
  window.location.hash = ''
  detectMock.mockReset()
})

afterEach(() => {
  cleanup()
})

describe('自动语言检测与手动选择', () => {
  it('已发出的检测结果晚到时，不能覆盖用户手动选择的语言', async () => {
    let resolveDetection!: (id: LangId) => void
    detectMock.mockImplementationOnce(
      () =>
        new Promise<LangId>((resolve) => {
          resolveDetection = resolve
        }),
    )
    renderApp()
    window.__vimpaste?.setDoc(K3S)

    await waitFor(() => expect(detectMock).toHaveBeenCalled(), { timeout: 2000 })
    const select = await screen.findByRole('combobox', { name: '语言' })
    fireEvent.change(select, { target: { value: 'json' } })
    expect(select).toHaveValue('json')
    expect(document.querySelector('.lang-mode')).toHaveTextContent('手动')

    resolveDetection('shell')
    // 给 Promise 回调与 React 渲染各一个回合：仍必须是用户选择的 json
    await waitFor(() => expect(document.querySelector('.lang-mode')).toHaveTextContent('手动'))
    expect(select).toHaveValue('json')
    expect(screen.queryByText('自动识别')).toBeNull()
  })
})
