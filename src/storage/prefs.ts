/**
 * 非敏感偏好存储：只允许保存显式白名单内的偏好
 * （编辑器键位、字号、颜色主题、提示关闭状态、命令长行折行、未填变量策略、片段库排序、
 * 片段库左栏与编辑页右侧面板的宽度）。
 * 编辑器内容绝不写入 localStorage / sessionStorage / IndexedDB / URL / 日志。
 */

import { isEditorMode, normalizeFontSize } from '../editor/editorMode'
import type { EditorMode } from '../editor/editorMode'
import { isUnfilledStrategy } from '../detection/variables'
import type { UnfilledStrategy } from '../detection/variables'
import { DEFAULT_THEME, isThemePreference } from '../theme/themes'
import type { ThemePreference } from '../theme/themes'
import { normalizePaneWidth } from '../utils/pane'

export type LibrarySort = 'updated' | 'used' | 'title'

export interface Prefs {
  editorMode: EditorMode
  fontSize: number
  hintDismissed: boolean
  /** 颜色主题偏好；'system' = 跟随系统的明暗设置（没有保存过主题时的默认值） */
  theme: ThemePreference
  /**
   * 命令的长行自动折行。null = 从没选过：桌面默认横向滚动（绝不改变内容），
   * 窄屏默认折行——390 px 下不折行时第一行的占位符会落在可视区外。
   * 用户显式选过 true / false 之后，以选过的值为准，不再随屏幕宽度改变。
   */
  lineWrap: boolean | null
  /**
   * 「填充并复制」时还有未填变量怎么办：keep = 保留原占位符（默认），blank = 留空。
   * 只记策略，不记任何填写的值。
   */
  unfilledStrategy: UnfilledStrategy
  /** 片段库排序：最近更新 / 最近使用 / 标题（默认保持原来的最近更新） */
  librarySort: LibrarySort
  /** 片段库左栏宽度（px）。null = 从没拖过：用样式表里的默认宽度 */
  libraryListWidth: number | null
  /** 编辑页右侧面板宽度（px）。null = 从没拖过：用默认的 --side-panel-w */
  sidePanelWidth: number | null
}

const STORAGE_KEY = 'vimpaste.prefs.v1'

export const DEFAULT_PREFS: Prefs = {
  /** 桌面新用户的默认键位；触屏新用户由 preferredEditorMode() 改成普通编辑器 */
  editorMode: 'vim',
  fontSize: 14,
  hintDismissed: false,
  theme: DEFAULT_THEME,
  lineWrap: null,
  unfilledStrategy: 'keep',
  librarySort: 'updated',
  libraryListWidth: null,
  sidePanelWidth: null,
}

/**
 * 新用户首开的键位：触屏设备（`(pointer: coarse)`）默认「普通编辑器」，桌面默认 Vim。
 * 触屏上的 Normal 模式基本用不上，没用过 Vim 的人点进正文直接打字会被当成命令吞掉。
 * 只在偏好里没有 editorMode 时生效——已经选过键位的用户不受影响。
 */
export function preferredEditorMode(): EditorMode {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function')
    return DEFAULT_PREFS.editorMode
  try {
    return window.matchMedia('(pointer: coarse)').matches ? 'standard' : DEFAULT_PREFS.editorMode
  } catch {
    return DEFAULT_PREFS.editorMode
  }
}

function sanitize(raw: unknown): Prefs {
  const source = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  // 兼容旧版本：只存过 vimEnabled 布尔值时迁移为 editorMode
  const legacyVimEnabled = typeof source.vimEnabled === 'boolean' ? source.vimEnabled : null
  return {
    editorMode: isEditorMode(source.editorMode)
      ? source.editorMode
      : legacyVimEnabled === false
        ? 'standard'
        : legacyVimEnabled === true
          ? 'vim'
          : preferredEditorMode(),
    fontSize: normalizeFontSize(source.fontSize),
    hintDismissed:
      typeof source.hintDismissed === 'boolean'
        ? source.hintDismissed
        : DEFAULT_PREFS.hintDismissed,
    // 已有的主题选择原样保留；从没选过（或值非法）时跟随系统
    theme: isThemePreference(source.theme) ? source.theme : DEFAULT_THEME,
    // 只有显式的 true / false 才算数；其它值（含旧版本没有这个字段）视为「没选过」
    lineWrap: typeof source.lineWrap === 'boolean' ? source.lineWrap : null,
    unfilledStrategy: isUnfilledStrategy(source.unfilledStrategy)
      ? source.unfilledStrategy
      : DEFAULT_PREFS.unfilledStrategy,
    librarySort:
      source.librarySort === 'used' || source.librarySort === 'title'
        ? source.librarySort
        : DEFAULT_PREFS.librarySort,
    // 只接受有限的数值并夹进范围；其它值（含旧版本没有这个字段）视为「没拖过」
    libraryListWidth: normalizePaneWidth(source.libraryListWidth),
    sidePanelWidth: normalizePaneWidth(source.sidePanelWidth),
  }
}

export function loadPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULT_PREFS, editorMode: preferredEditorMode() }
    return sanitize(JSON.parse(raw))
  } catch {
    return { ...DEFAULT_PREFS, editorMode: preferredEditorMode() }
  }
}

export function savePrefs(prefs: Prefs): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs))
  } catch {
    /* 存储不可用（如隐私模式）时静默忽略：偏好丢失可接受，内容本来就不落盘 */
  }
}

/**
 * 实际生效的折行：用户显式选过就听用户的（桌面与窄屏都一样）；
 * 从没选过时窄屏默认折行、桌面默认横向滚动。
 */
export function effectiveLineWrap(pref: boolean | null, isDesktop: boolean): boolean {
  return pref ?? !isDesktop
}
