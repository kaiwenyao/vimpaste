import { describe, expect, it } from 'vitest'
import { isQuickAccessKey, quickAccessKeyLabel } from '../../src/utils/quickAccessKey'

const key = (mods: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>>) => ({
  key: 'k',
  code: 'KeyK',
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
})

describe('快速取用快捷键：不和编辑器抢键', () => {
  it('macOS：只认 Cmd+K（Ctrl+K 是编辑器的「删除到行尾」）', () => {
    for (const mode of ['standard', 'vim', 'emacs'] as const) {
      expect(isQuickAccessKey(key({ metaKey: true }), mode, true)).toBe(true)
      expect(isQuickAccessKey(key({ ctrlKey: true }), mode, true)).toBe(false)
      expect(isQuickAccessKey(key({ metaKey: true, shiftKey: true }), mode, true)).toBe(false)
      expect(quickAccessKeyLabel(mode, true)).toBe('Cmd+K')
    }
  })

  it('Windows / Linux：普通与 Vim 键位用 Ctrl+K', () => {
    for (const mode of ['standard', 'vim'] as const) {
      expect(isQuickAccessKey(key({ ctrlKey: true }), mode, false)).toBe(true)
      expect(isQuickAccessKey(key({ altKey: true }), mode, false)).toBe(false)
      expect(quickAccessKeyLabel(mode, false)).toBe('Ctrl+K')
    }
  })

  it('Windows / Linux 的 Emacs 键位：Ctrl+K 与 Ctrl+Shift+K 都留给编辑器，改用 Alt+K', () => {
    expect(isQuickAccessKey(key({ ctrlKey: true }), 'emacs', false)).toBe(false)
    expect(isQuickAccessKey(key({ ctrlKey: true, shiftKey: true }), 'emacs', false)).toBe(false)
    expect(isQuickAccessKey(key({ altKey: true }), 'emacs', false)).toBe(true)
    // AltGr（Ctrl+Alt）是输入字符用的，不算
    expect(isQuickAccessKey(key({ altKey: true, ctrlKey: true }), 'emacs', false)).toBe(false)
    expect(quickAccessKeyLabel('emacs', false)).toBe('Alt+K')
  })

  it('Alt 组合下 key 变成别的字符时按物理键位认', () => {
    expect(isQuickAccessKey({ ...key({ altKey: true }), key: '˚' }, 'emacs', false)).toBe(true)
  })
})
