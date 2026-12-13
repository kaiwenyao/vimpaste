/**
 * 首帧前应用颜色主题，避免闪一下默认主题。
 * CSP 不允许内联脚本（script-src 'self'），所以放在这个同源的独立文件里、同步加载。
 * 规则与 src/storage/prefs.ts 一致：没有保存过偏好（或偏好是「跟随系统」）时跟随系统明暗。
 */
;(function () {
  try {
    var stored = JSON.parse(localStorage.getItem('vimpaste.prefs.v1') || 'null')
    var theme = stored && stored.theme
    // 'system' / 缺失 / 非法值一律按「跟随系统」处理
    // 地址栏 / 状态栏的底色跟着首帧主题走（与 src/theme/themes.ts 的 THEME_COLORS 一致），键即合法主题
    var colors = {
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
    if (typeof theme !== 'string' || !Object.prototype.hasOwnProperty.call(colors, theme)) {
      theme = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
    }
    document.documentElement.dataset.theme = theme
    var meta = document.querySelector('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', colors[theme] || colors.dark)
  } catch {
    /* 读不到偏好（隐私模式等）：沿用默认主题 */
  }
})()
