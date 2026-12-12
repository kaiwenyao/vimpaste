import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SnippetPreview } from '../../src/components/SnippetPreview'
import { createEditor } from '../../src/editor/createEditor'
import type { EditorCallbacks } from '../../src/editor/createEditor'

/**
 * Markdown 轻高亮的回归测试。
 * 这里不只看语言下拉框：直接检查 CodeMirror 渲染出的带类 token span，
 * 以及主题为这些 tag 写入的实际样式（标题 / 粗体的字重、行内代码的等宽字体等）。
 */

const MARKDOWN = [
  '## 我的考试信息',
  '',
  '- 列表项 **重点** 和 `文件`',
  '',
  '> 引用一行',
  '',
  '[链接](https://example.com)',
  '',
  '```ts',
  '# 这是代码里的井号',
  'const 值 = 1',
  '```',
].join('\n')

/** 正文里由语法高亮产生的 span（排除占位符装饰） */
function styledTokens(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('.cm-content span[class]')].filter(
    (el) => !el.classList.contains('cm-vp-placeholder'),
  )
}

function tokenByText(root: HTMLElement, text: string): HTMLElement | undefined {
  return styledTokens(root).find((el) => el.textContent === text)
}

function tokenTexts(root: HTMLElement): string[] {
  return styledTokens(root).map((el) => el.textContent ?? '')
}

function tokenPairs(root: HTMLElement): [string, string][] {
  return styledTokens(root)
    .map((el) => [el.textContent ?? '', el.className] as [string, string])
    .sort(([a], [b]) => a.localeCompare(b))
}

/** CodeMirror 每个逻辑行是一个 .cm-line；textContent 会吞掉换行，这里按行还原 */
function lineText(root: HTMLElement): string {
  return [...root.querySelectorAll('.cm-content .cm-line')]
    .map((el) => el.textContent ?? '')
    .join('\n')
}

function callbacks(): EditorCallbacks {
  return {
    onDocChanged: vi.fn(),
    onCursor: vi.fn(),
    onPlaceholderCount: vi.fn(),
    onVimMode: vi.fn(),
  }
}

function mountEditor(kind: 'command' | 'prompt') {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const api = createEditor(host, callbacks(), { editorMode: 'standard', kind })
  return { host, api }
}

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

describe('SnippetPreview 的 Markdown 轻高亮', () => {
  it('中文标题、列表、粗体、行内代码、引用、链接与代码围栏都实际渲染出 token', async () => {
    const { container } = render(
      <SnippetPreview content={MARKDOWN} kind="prompt" langId="markdown" wrap />,
    )
    await waitFor(() => expect(styledTokens(container).length).toBeGreaterThan(0))

    const heading = tokenByText(container, '## 我的考试信息')
    const listMarker = tokenByText(container, '- ')
    const strong = tokenByText(container, '**重点**')
    const code = tokenByText(container, '`文件`')
    const quote = tokenByText(container, '> 引用一行')
    const link = tokenByText(container, '[链接](https://example.com)')
    const fence = tokenByText(container, '```ts')
    const commentInsideFence = tokenByText(container, '# 这是代码里的井号')
    const constInsideFence = tokenByText(container, 'const 值 = 1')

    expect(heading).toBeTruthy()
    expect(listMarker).toBeTruthy()
    expect(strong).toBeTruthy()
    expect(code).toBeTruthy()
    expect(quote).toBeTruthy()
    expect(link).toBeTruthy()
    expect(fence).toBeTruthy()
    // 围栏内部即使以 # 开头也不能被当成标题；整行与相邻代码行同一套等宽样式
    expect(commentInsideFence).toBeTruthy()
    expect(commentInsideFence?.className).toBe(constInsideFence?.className)
    expect(commentInsideFence?.className).not.toBe(heading?.className)

    // 主题确实落到样式上：标题 / 粗体加粗、行内代码等宽、链接带下划线
    expect(getComputedStyle(heading!).fontWeight).toBe('600')
    expect(getComputedStyle(strong!).fontWeight).toBe('600')
    expect(getComputedStyle(code!).fontFamily.toLowerCase()).toContain('mono')
    expect(link?.className).not.toBe(heading?.className)
    // 正文逐字保留：源码标记不被隐藏
    expect(lineText(container)).toBe(MARKDOWN)
  })

  it('Markdown → 纯文本 → Markdown 反复切换时高亮正确增删，正文不变', async () => {
    const { container, rerender } = render(
      <SnippetPreview content={MARKDOWN} kind="prompt" langId="markdown" wrap />,
    )
    await waitFor(() => expect(styledTokens(container).length).toBeGreaterThan(0))
    const highlighted = tokenTexts(container)

    rerender(<SnippetPreview content={MARKDOWN} kind="prompt" langId="plaintext" wrap />)
    await waitFor(() => expect(styledTokens(container)).toEqual([]))
    expect(lineText(container)).toBe(MARKDOWN)

    rerender(<SnippetPreview content={MARKDOWN} kind="prompt" langId="markdown" wrap />)
    await waitFor(() => expect(tokenTexts(container)).toEqual(highlighted))
    expect(lineText(container)).toBe(MARKDOWN)

    rerender(<SnippetPreview content={MARKDOWN} kind="prompt" langId="plaintext" wrap />)
    await waitFor(() => expect(styledTokens(container)).toEqual([]))
    expect(lineText(container)).toBe(MARKDOWN)
  })

  it('快速把命令的异步语言切回 Markdown 时，晚到的旧语言包不覆盖最新选择', async () => {
    const { container, rerender } = render(
      <SnippetPreview
        content={'## 标题\ndef 函数():\n  return 1'}
        kind="command"
        langId="powershell"
        wrap
      />,
    )
    // 不等 PowerShell 语言包加载完就切到 Markdown：旧请求必须被取消
    rerender(
      <SnippetPreview
        content={'## 标题\ndef 函数():\n  return 1'}
        kind="command"
        langId="markdown"
        wrap
      />,
    )
    await waitFor(() => expect(tokenByText(container, '## 标题')).toBeTruthy())
    // 再给晚到的旧语言包一个落地机会，确认它没有把 Markdown 高亮冲掉
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100))
    })
    expect(tokenByText(container, '## 标题')).toBeTruthy()
    expect(styledTokens(container).some((el) => el.textContent === 'def')).toBe(false)
  })

  it('从围栏未闭合的片段切到另一条：解析状态不残留', async () => {
    const { container, rerender } = render(
      <SnippetPreview content={'```ts\nconst 未闭合 = 1'} kind="prompt" langId="markdown" wrap />,
    )
    await waitFor(() => expect(styledTokens(container).length).toBeGreaterThan(0))

    rerender(
      <SnippetPreview content={'## 新标题\n\n**粗体**'} kind="prompt" langId="markdown" wrap />,
    )
    await waitFor(() => expect(tokenByText(container, '## 新标题')).toBeTruthy())
    // 若上一份文档「仍在围栏内」的状态泄漏过来，这两行会被当成代码，不会出现标题 / 粗体
    expect(tokenByText(container, '**粗体**')).toBeTruthy()
    expect(container.querySelector('.cm-content .cm-line')?.textContent).toBe('## 新标题')
  })

  it('编辑器与只读预览对同一段 Markdown 产生完全相同的 token', async () => {
    const { host, api } = mountEditor('prompt')
    api.setDoc(MARKDOWN)
    await api.setLanguage('markdown')
    await waitFor(() => expect(tokenPairs(host).length).toBeGreaterThan(0))
    const editorTokens = tokenPairs(host)

    const { container } = render(
      <SnippetPreview content={MARKDOWN} kind="prompt" langId="markdown" wrap />,
    )
    await waitFor(() => expect(tokenPairs(container).length).toBeGreaterThan(0))
    expect(tokenPairs(container)).toEqual(editorTokens)
    expect(lineText(host)).toBe(MARKDOWN)
  })

  it('编辑器快速切换语言：早发起的慢语言包不能覆盖后选的 Markdown', async () => {
    const { host, api } = mountEditor('command')
    api.setDoc('## 标题\ndef 函数():\n  return 1')
    const slow = api.setLanguage('powershell')
    const latest = api.setLanguage('markdown')
    await Promise.all([slow, latest])
    await waitFor(() => expect(tokenByText(host, '## 标题')).toBeTruthy())
    expect(styledTokens(host).some((el) => el.textContent === 'def')).toBe(false)
    expect(lineText(host)).toBe('## 标题\ndef 函数():\n  return 1')
  })
})
