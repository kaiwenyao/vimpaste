import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_PREFS, effectiveLineWrap, loadPrefs, savePrefs } from '../../src/storage/prefs'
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

/** 触屏设备（pointer: coarse）：setup.ts 的默认桩只命中桌面宽度查询 */
function touchDevice(coarse: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: coarse && query.includes('pointer: coarse'),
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
  it('默认：Vim 键位、字号 14、提示未关闭、跟随系统主题、不记住变量填写值、折行没选过', () => {
    systemPrefersLight(false)
    expect(loadPrefs()).toEqual(DEFAULT_PREFS)
    expect(DEFAULT_PREFS.editorMode).toBe('vim')
    expect(DEFAULT_PREFS.fontSize).toBe(14)
    // null = 从没选过：桌面横向滚动、窄屏折行（见 effectiveLineWrap）
    expect(DEFAULT_PREFS.lineWrap).toBeNull()
    expect(DEFAULT_PREFS.unfilledStrategy).toBe('keep')
    expect(DEFAULT_PREFS.theme).toBe('system')
  })

  it('折行的实际生效值：没选过时窄屏折行、桌面不折行；显式选过就听用户的', () => {
    expect(effectiveLineWrap(null, false)).toBe(true)
    expect(effectiveLineWrap(null, true)).toBe(false)
    expect(effectiveLineWrap(false, false)).toBe(false)
    expect(effectiveLineWrap(true, true)).toBe(true)
  })

  it('未填变量的处理方式：默认保留原占位符；只有 keep / blank 被接受', () => {
    localStorage.setItem(KEY, JSON.stringify({ unfilledStrategy: 'blank' }))
    expect(loadPrefs().unfilledStrategy).toBe('blank')
    localStorage.setItem(KEY, JSON.stringify({ unfilledStrategy: 'delete-everything' }))
    expect(loadPrefs().unfilledStrategy).toBe('keep')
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

    // T3 Code 配色与 P5R 红黑是显式的固定主题：白名单接受并原样保留，不受系统明暗影响
    for (const theme of [
      'grove',
      'ocean',
      'ember',
      'iris',
      'grove-light',
      'ocean-light',
      'ember-light',
      'iris-light',
      'p5r',
    ] as const) {
      expect(resolveTheme(theme)).toBe(theme)
      savePrefs({ ...DEFAULT_PREFS, theme })
      expect(loadPrefs().theme).toBe(theme)
    }

    // 已经选过主题的用户：偏好原样保留
    savePrefs({ ...DEFAULT_PREFS, theme: 'contrast' })
    expect(loadPrefs().theme).toBe('contrast')
  })

  it('新用户首开的键位按设备选：触屏（pointer: coarse）默认普通编辑器，桌面默认 Vim', () => {
    // 触屏：没有存过 editorMode → 普通编辑器（Normal 模式在触屏上基本用不上）
    touchDevice(true)
    expect(loadPrefs().editorMode).toBe('standard')
    // 桌面：仍是 Vim
    touchDevice(false)
    expect(loadPrefs().editorMode).toBe('vim')

    // 偏好里没有 editorMode 的老数据：同样按设备决定
    touchDevice(true)
    localStorage.setItem(KEY, JSON.stringify({ fontSize: 16 }))
    expect(loadPrefs().editorMode).toBe('standard')
  })

  it('已保存的键位偏好不被设备覆盖', () => {
    touchDevice(true)
    localStorage.setItem(KEY, JSON.stringify({ editorMode: 'vim' }))
    expect(loadPrefs().editorMode).toBe('vim')
    localStorage.setItem(KEY, JSON.stringify({ editorMode: 'emacs' }))
    expect(loadPrefs().editorMode).toBe('emacs')
    // 旧版 vimEnabled=true 明确选过 Vim：触屏也不改
    localStorage.setItem(KEY, JSON.stringify({ vimEnabled: true }))
    expect(loadPrefs().editorMode).toBe('vim')
  })

  it('保存后读取一致', () => {
    savePrefs({
      editorMode: 'emacs',
      fontSize: 18,
      hintDismissed: true,
      theme: 'light',
      lineWrap: true,
      unfilledStrategy: 'blank',
      librarySort: 'used',
    })
    expect(loadPrefs()).toEqual({
      editorMode: 'emacs',
      fontSize: 18,
      hintDismissed: true,
      theme: 'light',
      lineWrap: true,
      unfilledStrategy: 'blank',
      librarySort: 'used',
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
        lineWrap: 'yes',
        unfilledStrategy: 'nope',
      }),
    )
    const prefs = loadPrefs()
    expect(prefs).toEqual({
      editorMode: 'standard',
      fontSize: 20,
      hintDismissed: false,
      theme: 'system',
      lineWrap: null,
      unfilledStrategy: 'keep',
      librarySort: 'updated',
    })
    expect(JSON.stringify(prefs)).not.toContain('secret')
  })

  it('长行折行：显式的 true / false 都算数，其它值与旧偏好缺字段一律视为「没选过」', () => {
    localStorage.setItem(KEY, JSON.stringify({ lineWrap: true }))
    expect(loadPrefs().lineWrap).toBe(true)
    // 显式关掉：窄屏也不再默认折行
    localStorage.setItem(KEY, JSON.stringify({ lineWrap: false }))
    expect(loadPrefs().lineWrap).toBe(false)
    localStorage.setItem(KEY, JSON.stringify({ lineWrap: 1 }))
    expect(loadPrefs().lineWrap).toBeNull()
    localStorage.setItem(KEY, JSON.stringify({}))
    expect(loadPrefs().lineWrap).toBeNull()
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
      lineWrap: null,
      unfilledStrategy: 'keep',
      librarySort: 'updated',
    })
  })

  it('savePrefs 后 localStorage 中不存在编辑内容字段', () => {
    savePrefs({
      editorMode: 'vim',
      fontSize: 14,
      hintDismissed: false,
      theme: 'contrast',
      lineWrap: false,
      unfilledStrategy: 'keep',
      librarySort: 'updated',
    })
    const raw = localStorage.getItem(KEY) ?? ''
    expect(raw).toBe(
      JSON.stringify({
        editorMode: 'vim',
        fontSize: 14,
        hintDismissed: false,
        theme: 'contrast',
        lineWrap: false,
        unfilledStrategy: 'keep',
        librarySort: 'updated',
      }),
    )
  })
})
