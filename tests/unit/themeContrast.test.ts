/**
 * 十二套主题的对比度守护（设计文档「配色、字体和控件」的验收目标）：
 *   正文、说明、语法注释 ≥ 4.5∶1；可操作边界与焦点指示 ≥ 3∶1。
 * 直接解析 src/styles/tokens.css 的实际取值来算，改了色值而没达标时这里会红。
 */
/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
// vitest 配了 css: false，CSS 导入在测试里是空串——直接读源文件（路径相对项目根，即 vitest 的 cwd）
const css = readFileSync('src/styles/tokens.css', 'utf8')
// 分隔条的线色从 base.css 里读（见下方 RESIZER_*），不在测试里写死令牌名
const base = readFileSync('src/styles/base.css', 'utf8')

type RGB = [number, number, number, number]

function block(selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`))
  if (!match) throw new Error(`tokens.css 里找不到主题块 ${selector}`)
  const out: Record<string, string> = {}
  for (const decl of match[1].split(';')) {
    const i = decl.indexOf(':')
    if (i !== -1) out[decl.slice(0, i).trim()] = decl.slice(i + 1).trim()
  }
  return out
}

function color(value: string): RGB {
  const hex = value.match(/^#([0-9a-f]{6})$/i)
  if (hex) {
    const n = parseInt(hex[1], 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1]
  }
  const fn = value.match(
    /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/,
  )
  if (fn) return [+fn[1], +fn[2], +fn[3], fn[4] === undefined ? 1 : +fn[4]]
  throw new Error(`不认识的颜色值：${value}`)
}

function luminance([r, g, b]: RGB): number {
  const channel = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

/** 半透明色叠在不透明底色上（WCAG 对比度按最终合成后的颜色算） */
function blend(top: RGB, under: RGB): RGB {
  return [0, 1, 2].map((i) => Math.round(top[i] * top[3] + under[i] * (1 - top[3]))) as RGB
}

function contrast(a: RGB, b: RGB): number {
  const la = luminance(a)
  const lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

const THEMES: Record<string, Record<string, string>> = {
  dark: block(':root'),
  light: block("[data-theme='light']"),
  contrast: block("[data-theme='contrast']"),
  grove: block("[data-theme='grove']"),
  ocean: block("[data-theme='ocean']"),
  ember: block("[data-theme='ember']"),
  iris: block("[data-theme='iris']"),
  'grove-light': block("[data-theme='grove-light']"),
  'ocean-light': block("[data-theme='ocean-light']"),
  'ember-light': block("[data-theme='ember-light']"),
  'iris-light': block("[data-theme='iris-light']"),
  p5r: block("[data-theme='p5r']"),
}

const SYNTAX = [
  'keyword',
  'control',
  'string',
  'number',
  'comment',
  'variable',
  'func',
  'operator',
  'def',
  'tag',
  'attr',
  'meta',
  'link',
  'heading',
  'invalid',
]

/** [前景, 背景, 最低对比度, 场景] */
const TEXT_PAIRS: [string, string, number, string][] = [
  ['--text', '--bg-app', 4.5, '正文 / 应用背景'],
  ['--text', '--bg-chrome', 4.5, '正文 / 导航与操作栏'],
  ['--text', '--bg-surface', 4.5, '正文 / 编辑与预览表面'],
  ['--text', '--bg-raised', 4.5, '正文 / 悬停'],
  ['--text', '--bg-control', 4.5, '正文 / 控件底'],
  ['--text', '--bg-hover', 4.5, '正文 / 悬停底'],
  ['--text', '--accent-soft', 4.5, '正文 / 选中行底'],
  ['--text', '--pending-bg', 4.5, '正文 / 待处理底'],
  ['--text-2', '--bg-app', 4.5, '次级文字 / 应用背景'],
  ['--text-2', '--bg-chrome', 4.5, '次级文字 / 导航与操作栏'],
  ['--text-2', '--bg-surface', 4.5, '次级文字 / 编辑与预览表面'],
  ['--text-2', '--bg-raised', 4.5, '次级文字 / 悬停'],
  ['--text-2', '--bg-control', 4.5, '次级文字 / 控件底'],
  ['--text-2', '--bg-hover', 4.5, '次级文字 / 悬停底'],
  ['--text-3', '--bg-app', 4.5, '行号与计数 / 应用背景'],
  ['--text-3', '--bg-chrome', 4.5, '行号与计数 / 导航与操作栏'],
  ['--text-3', '--bg-surface', 4.5, '行号与计数 / 编辑与预览表面'],
  ['--text-3', '--bg-raised', 4.5, '行号与计数 / 浮层（变量面板里的说明文字）'],
  // 悬停行（片段库行、收藏夹行）：元信息的颜色不随悬停底色掉到门槛以下
  ['--text-3', '--bg-hover', 4.5, '行号与计数 / 悬停底'],
  // 当前行的行号：--text-2 叠在当前行槽位底上（src/editor/theme.ts 的 .cm-activeLineGutter）
  ['--text-2', '--active-line-gutter', 4.5, '当前行号 / 当前行槽位'],
  ['--accent-ink', '--bg-app', 4.5, '主色文字 / 应用背景'],
  ['--accent-ink', '--bg-chrome', 4.5, '主色文字 / 导航与操作栏'],
  ['--accent-ink', '--bg-surface', 4.5, '主色文字 / 编辑与预览表面'],
  ['--accent-ink', '--accent-soft', 4.5, '主色文字 / 选中行底'],
  ['--accent-ink-hover', '--bg-app', 4.5, '链接悬停文字 / 应用背景'],
  ['--accent-ink-hover', '--bg-chrome', 4.5, '链接悬停文字 / 导航与操作栏'],
  ['--accent-ink-hover', '--bg-surface', 4.5, '链接悬停文字 / 编辑与预览表面'],
  ['--accent-ink-hover', '--accent-soft', 4.5, '链接悬停文字 / 选中行底'],
  ['--on-accent', '--accent', 4.5, '主按钮字 / 主操作底'],
  ['--on-accent', '--accent-hover', 4.5, '主按钮字 / 主操作悬停'],
  ['--pending', '--bg-surface', 4.5, '待处理文字 / 编辑表面'],
  ['--pending', '--pending-bg', 4.5, '待处理文字 / 占位符底'],
  ['--success', '--bg-surface', 4.5, '成功文字 / 编辑表面'],
  ['--success', '--success-bg', 4.5, '成功文字 / 成功底'],
  ['--danger', '--bg-surface', 4.5, '错误文字 / 编辑表面'],
  ['--danger', '--danger-bg', 4.5, '错误文字 / 错误底'],
  ['--danger', '--bg-chrome', 4.5, '错误文字 / 导航与操作栏'],
  ['--visual', '--visual-bg', 4.5, '可视模式徽标'],
  ...SYNTAX.map((name): [string, string, number, string] => [
    `--syn-${name}`,
    '--bg-surface',
    4.5,
    `语法 ${name} / 编辑表面`,
  ]),
  ...SYNTAX.map((name): [string, string, number, string] => [
    `--syn-${name}`,
    '--active-line',
    4.5,
    `语法 ${name} / 当前行`,
  ]),
]

const BOUNDARY_PAIRS: [string, string, number, string][] = [
  ['--accent', '--bg-app', 3, '主操作底与焦点环 / 应用背景'],
  ['--accent', '--bg-chrome', 3, '主操作底与焦点环 / 导航与操作栏'],
  ['--accent', '--bg-surface', 3, '焦点环 / 编辑表面'],
  ['--accent', '--bg-control', 3, '焦点环 / 控件底'],
  ['--accent', '--bg-raised', 3, '焦点环 / 悬停'],
  ['--border-strong', '--bg-app', 3, '可操作边界 / 应用背景'],
  ['--border-strong', '--bg-chrome', 3, '可操作边界 / 导航与操作栏'],
  ['--border-strong', '--bg-surface', 3, '可操作边界 / 编辑表面'],
  ['--border-strong', '--bg-control', 3, '可操作边界 / 控件底'],
  ['--border-strong', '--bg-raised', 3, '可操作边界 / 悬停'],
  // 悬停底上的描边按钮（.btn.outline:hover）：边界不能因底色变亮/变暗而失效
  ['--border-strong', '--bg-hover', 3, '可操作边界 / 悬停底'],
]

/** 分隔条（src/components/Resizer.tsx，样式在 base.css 的 .resizer）：静止态的 border-left，
 * 以及悬停 / 键盘聚焦 / 拖拽时换成的 border-left-color。从样式表里读实际的令牌来验，
 * 改了线色而对比度不够时下面会红——静止态是发现这个控件的前提，不能只靠悬停才显形。 */
function resizerLine(pattern: RegExp): string {
  const match = base.match(pattern)
  if (!match) throw new Error(`base.css 的 .resizer 里找不到：${pattern}`)
  return match[1]
}

const RESIZER_IDLE = resizerLine(/\n\.resizer\s*\{[^}]*?border-left:\s*[^;]*var\((--[\w-]+)\)/)
const RESIZER_ACTIVE = resizerLine(
  /\.resizer:hover[^{]*\{[^}]*?border-left-color:\s*var\((--[\w-]+)\)/,
)

/** 分隔条两侧的底色：列表栏（应用背景）、预览表面与编辑器（编辑表面）、停靠面板（导航与操作栏） */
const RESIZER_SIDES: [string, string][] = [
  ['--bg-app', '列表一侧'],
  ['--bg-surface', '预览与编辑器一侧'],
  ['--bg-chrome', '停靠面板一侧'],
]

/** 解析一对颜色并算对比度：带透明度的背景先叠在编辑表面上，带透明度的前景再叠上去 */
function ratio(theme: Record<string, string>, fgName: string, bgName: string): number {
  const surface = color(theme['--bg-surface'])
  const bg = color(theme[bgName])
  const base = bg[3] < 1 ? blend(bg, surface) : bg
  const fg = color(theme[fgName])
  return contrast(fg[3] < 1 ? blend(fg, base) : fg, base)
}

describe.for(Object.entries(THEMES))('主题 %s 的对比度', ([name, theme]) => {
  it('正文、说明、语法注释 ≥ 4.5∶1', () => {
    const failing = TEXT_PAIRS.filter(([fg, bg, min]) => ratio(theme, fg, bg) < min).map(
      ([fg, bg, , label]) => `${label}：${ratio(theme, fg, bg).toFixed(2)}∶1`,
    )
    expect(failing).toEqual([])
  })

  it('可操作边界与焦点指示 ≥ 3∶1', () => {
    const failing = BOUNDARY_PAIRS.filter(([fg, bg, min]) => ratio(theme, fg, bg) < min).map(
      ([fg, bg, , label]) => `${label}：${ratio(theme, fg, bg).toFixed(2)}∶1`,
    )
    expect(failing).toEqual([])
  })

  it('分隔条静止态与悬停 / 聚焦 / 拖拽态的线在两侧底色上 ≥ 3∶1', () => {
    const states: [string, string][] = [
      [RESIZER_IDLE, '静止'],
      [RESIZER_ACTIVE, '悬停 / 聚焦 / 拖拽'],
    ]
    const failing = states.flatMap(([fg, state]) =>
      RESIZER_SIDES.filter(([bg]) => ratio(theme, fg, bg) < 3).map(
        ([bg, side]) => `分隔条${state}态（${fg}）/ ${side}：${ratio(theme, fg, bg).toFixed(2)}∶1`,
      ),
    )
    expect(failing).toEqual([])
  })

  it('主按钮对比度与主题基准一致', () => {
    const expected: Record<string, number> = {
      light: 6.71,
      dark: 4.65,
      contrast: 17.25,
      grove: 9.69,
      ocean: 8.17,
      ember: 7.88,
      iris: 5.51,
      'grove-light': 4.97,
      'ocean-light': 4.96,
      'ember-light': 4.93,
      'iris-light': 5.58,
      p5r: 17.81,
    }
    expect(ratio(theme, '--on-accent', '--accent')).toBeCloseTo(expected[name], 1)
  })
})

describe('十二套主题用同一套语义变量', () => {
  it('每个主题块都定义了界面用到的全部颜色令牌（缺一个就会有地方不随主题变）', () => {
    const required = [
      ...new Set(
        [
          ...TEXT_PAIRS,
          ...BOUNDARY_PAIRS,
          ['--visual-bg', '--bg-surface', 0] as [string, string, number],
        ]
          .flatMap(([fg, bg]) => [fg, bg])
          .filter((token) => token.startsWith('--')),
      ),
    ]
    for (const [name, theme] of Object.entries(THEMES)) {
      expect(
        required.filter((token) => !(token in theme)),
        `主题 ${name} 缺少的令牌`,
      ).toEqual([])
    }
  })
})
