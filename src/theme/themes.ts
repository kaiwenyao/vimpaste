/** 颜色主题：非敏感偏好，保存在 localStorage（见 storage/prefs.ts）。 */

/** 实际写到 <html data-theme> 上的十二套配色（T3 Code 的四套强调色各有深浅两版，外加 P5R 红黑） */
export const THEME_IDS = [
  'dark',
  'light',
  'contrast',
  'grove',
  'ocean',
  'ember',
  'iris',
  'grove-light',
  'ocean-light',
  'ember-light',
  'iris-light',
  'p5r',
] as const

export type ThemeId = (typeof THEME_IDS)[number]

/** 用户可选的偏好：比实际配色多一个「跟随系统」 */
export const THEME_PREFERENCE_IDS = ['system', ...THEME_IDS] as const

export type ThemePreference = (typeof THEME_PREFERENCE_IDS)[number]

export interface ThemeInfo {
  id: ThemePreference
  label: string
}

export const THEMES: ThemeInfo[] = [
  { id: 'system', label: '跟随系统' },
  { id: 'dark', label: '深色' },
  { id: 'light', label: '浅色' },
  { id: 'contrast', label: '高对比' },
  { id: 'grove-light', label: 'Grove 浅色' },
  { id: 'grove', label: 'Grove 深色' },
  { id: 'ocean-light', label: 'Ocean 浅色' },
  { id: 'ocean', label: 'Ocean 深色' },
  { id: 'ember-light', label: 'Ember 浅色' },
  { id: 'ember', label: 'Ember 深色' },
  { id: 'iris-light', label: 'Iris 浅色' },
  { id: 'iris', label: 'Iris 深色' },
  { id: 'p5r', label: 'P5R 红黑' },
]

/** 没有保存过主题时的默认偏好：跟随系统的明暗设置 */
export const DEFAULT_THEME: ThemePreference = 'system'

/** 浏览器地址栏 / 状态栏用的底色：与 tokens.css 的 --bg-app 一致 */
export const THEME_COLORS: Record<ThemeId, string> = {
  dark: '#000000',
  light: '#fcfcfc',
  contrast: '#000000',
  grove: '#1b2821',
  ocean: '#17212b',
  ember: '#291e1a',
  iris: '#1d1929',
  'grove-light': '#f3f7f4',
  'ocean-light': '#f5f7f8',
  'ember-light': '#f9f7f5',
  'iris-light': '#f8f7f9',
  p5r: '#c8102e',
}

/** 同步 <meta name="theme-color">，让移动浏览器的地址栏跟随主题（首帧由 theme-init.js 负责） */
export function applyThemeColor(theme: ThemeId): void {
  if (typeof document === 'undefined') return
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (meta) meta.content = THEME_COLORS[theme]
}

/** 跟随系统时监听的媒体查询：命中即浅色，否则深色 */
export const SYSTEM_THEME_QUERY = '(prefers-color-scheme: light)'

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && (THEME_IDS as readonly string[]).includes(value)
}

export function isThemePreference(value: unknown): value is ThemePreference {
  return typeof value === 'string' && (THEME_PREFERENCE_IDS as readonly string[]).includes(value)
}

/** 系统当前偏好的配色（读不到 matchMedia 时按深色处理） */
export function systemTheme(): ThemeId {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'dark'
  try {
    return window.matchMedia(SYSTEM_THEME_QUERY).matches ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

/** 偏好 → 实际配色：「跟随系统」按系统当前明暗解析成具体的一套 */
export function resolveTheme(preference: ThemePreference): ThemeId {
  return preference === 'system' ? systemTheme() : preference
}
