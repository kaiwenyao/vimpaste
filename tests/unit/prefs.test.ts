import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_PREFS, loadPrefs, savePrefs } from '../../src/storage/prefs'
import { resolveTheme, systemTheme } from '../../src/theme/themes'

const KEY = 'vimpaste.prefs.v1'

const savedMatchMedia = window.matchMedia

/** 系统明暗偏好桩：setup.ts 里默认 matches=false（深色） */
function systemPrefersLight(prefersLight: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: prefersLight && query.includes('prefers-color-scheme: light'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  })
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: savedMatchMedia,
  })
})

describe('prefs（非敏感偏好）', () => {
  it('默认：Vim 键位、字号 14、提示未关闭、跟随系统主题、不记住变量填写值、长行不折行', () => {
    systemPrefersLight(false)
    expect(loadPrefs()).toEqual(DEFAULT_PREFS)
    expect(DEFAULT_PREFS.editorMode).toBe('vim')
    expect(DEFAULT_PREFS.fontSize).toBe(14)
    expect(DEFAULT_PREFS.rememberVarValues).toBe(false)
    expect(DEFAULT_PREFS.lineWrap).toBe(false)
    expect(DEFAULT_PREFS.theme).toBe('system')
  })

  it('没有存过主题时偏好是「跟随系统」，实际配色按系统明暗解析', () => {
    systemPrefersLight(true)
    expect(loadPrefs().theme).toBe('system')
    expect(systemTheme()).toBe('light')
    expect(resolveTheme('system')).toBe('light')

    systemPrefersLight(false)
    expect(resolveTheme('system')).toBe('dark')
    // 显式选过的主题不被系统偏好覆盖
    expect(resolveTheme('light')).toBe('light')
    expect(resolveTheme('contrast')).toBe('contrast')

    // 已经选过主题的用户：偏好原样保留
    savePrefs({ ...DEFAULT_PREFS, theme: 'contrast' })
    expect(loadPrefs().theme).toBe('contrast')
  })

  it('保存后读取一致', () => {
    savePrefs({
      editorMode: 'emacs',
      fontSize: 18,
      hintDismissed: true,
      theme: 'light',
      rememberVarValues: true,
      lineWrap: true,
    })
    expect(loadPrefs()).toEqual({
      editorMode: 'emacs',
      fontSize: 18,
      hintDismissed: true,
      theme: 'light',
      rememberVarValues: true,
      lineWrap: true,
    })
  })

  it('损坏数据回落默认值', () => {
    systemPrefersLight(false)
    expect(loadPrefs()).toEqual(DEFAULT_PREFS)
    localStorage.setItem(KEY, '{not json')
    expect(loadPrefs()).toEqual(DEFAULT_PREFS)
  })

  it('未知字段与非法值被丢弃（白名单，含旧版历史开关字段）；旧版 vimEnabled=false 迁移优先', () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        editorMode: 'nano',
        fontSize: 999,
        evil: 'x',
        doc: 'secret',
        vimEnabled: false,
        historyEnabled: false,
        historyPanelOpen: false,
        rememberVarValues: 'yes',
        lineWrap: 'yes',
      }),
    )
    const prefs = loadPrefs()
    expect(prefs).toEqual({
      editorMode: 'standard',
      fontSize: 20,
      hintDismissed: false,
      theme: 'system',
      rememberVarValues: false,
      lineWrap: false,
    })
    expect(JSON.stringify(prefs)).not.toContain('secret')
  })

  it('长行折行：只有显式的 true 才开启（旧偏好没有这个字段时保持横向滚动）', () => {
    localStorage.setItem(KEY, JSON.stringify({ lineWrap: true }))
    expect(loadPrefs().lineWrap).toBe(true)
    localStorage.setItem(KEY, JSON.stringify({ lineWrap: 1 }))
    expect(loadPrefs().lineWrap).toBe(false)
  })

  it('非法 editorMode 且无旧版字段时回落默认', () => {
    localStorage.setItem(KEY, JSON.stringify({ editorMode: 'nano' }))
    expect(loadPrefs().editorMode).toBe('vim')
  })

  it('旧版本 vimEnabled=false 迁移为普通编辑器模式（旧偏好没有的字段取默认）', () => {
    localStorage.setItem(KEY, JSON.stringify({ vimEnabled: false }))
    expect(loadPrefs()).toEqual({
      editorMode: 'standard',
      fontSize: 14,
      hintDismissed: false,
      theme: 'system',
      rememberVarValues: false,
      lineWrap: false,
    })
  })

  it('savePrefs 后 localStorage 中不存在编辑内容字段', () => {
    savePrefs({
      editorMode: 'vim',
      fontSize: 14,
      hintDismissed: false,
      theme: 'contrast',
      rememberVarValues: false,
      lineWrap: false,
    })
    const raw = localStorage.getItem(KEY) ?? ''
    expect(raw).toBe(
      JSON.stringify({
        editorMode: 'vim',
        fontSize: 14,
        hintDismissed: false,
        theme: 'contrast',
        rememberVarValues: false,
        lineWrap: false,
      }),
    )
  })
})
