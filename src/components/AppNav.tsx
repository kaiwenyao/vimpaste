import { THEMES } from '../theme/themes'
import type { ThemePreference } from '../theme/themes'
import { Menu, NewMenu } from './Menu'
import { IconGithub, IconHelp, IconMenu, IconSettings, IconShield, IconUser } from './icons'

/** 仓库地址：顶栏的图标入口与窄屏菜单共用同一份 */
export const REPO_URL = 'https://github.com/kaiwenyao/vimpaste'
const REPO_LABEL = 'VimPaste 在 GitHub 上（新窗口打开）'

/** 片段库、详情、回收站都算「片段库」这一页 */
export type AppView = 'editor' | 'library'

export interface AccountNavState {
  email: string
  onOpenAccount: () => void
}

export interface AppNavProps {
  view: AppView
  savedCount: number
  isDesktop: boolean
  onOpenEditor: () => void
  onOpenLibrary: () => void
  onNewCommand: () => void
  onNewPrompt: () => void
  /** 「清空编辑器」：桌面放进「新建 ▾」菜单的分隔线之后，仍走确认框 */
  onClearEditor: () => void
  onOpenSettings: () => void
  onOpenHelp: () => void
  theme: ThemePreference
  onThemeChange: (theme: ThemePreference) => void
  account: AccountNavState
  /** 云端保存说明：窄屏菜单底部常驻 */
  privacyLabel: string
}

/**
 * 全局导航（固定一行）：「编辑器」「片段库」「新建」和设置。
 * 账号、帮助、主题、GitHub 各归入相应菜单；长账号名只在账号菜单内展开，
 * 所以它的长度不会改变导航与各处动作的位置。
 */
export function AppNav({
  view,
  savedCount,
  isDesktop,
  onOpenEditor,
  onOpenLibrary,
  onNewCommand,
  onNewPrompt,
  onClearEditor,
  onOpenSettings,
  onOpenHelp,
  theme,
  onThemeChange,
  account,
  privacyLabel,
}: AppNavProps) {
  // nav-mark 是当前页背后的那块标记：默认主题不显示，P5R 主题里是一块平行四边形，
  // 切页时借 View Transitions 从一个链接飞到另一个（src/styles/p5r.css）。
  // 文字包在 nav-label 里，转场中才能叠在飞行的标记之上。
  const mark = <span className="nav-mark" aria-hidden="true" />
  const links = (
    <div className="nav-links">
      <button
        type="button"
        className="nav-link"
        aria-current={view === 'editor' ? 'page' : undefined}
        onClick={onOpenEditor}
      >
        {view === 'editor' && mark}
        <span className="nav-label nav-label-editor">编辑器</span>
      </button>
      <button
        type="button"
        className="nav-link"
        aria-current={view === 'library' ? 'page' : undefined}
        onClick={onOpenLibrary}
      >
        {view === 'library' && mark}
        <span className="nav-label nav-label-library">
          片段库
          {savedCount > 0 && <span className="nav-count">{savedCount}</span>}
        </span>
      </button>
    </div>
  )

  return (
    <nav className="app-nav" aria-label="全局导航">
      <button type="button" className="brand" aria-label="VimPaste" onClick={onOpenEditor}>
        {/* 品牌标记是静态的 >_ ：不闪烁，不抢注意 */}
        <span className="brand-mark" aria-hidden="true">
          <span>&gt;</span>
          <span className="brand-underscore">_</span>
        </span>
        <span className="brand-name" aria-hidden="true">
          VimPaste
        </span>
      </button>

      {links}
      <span className="spacer" />

      {isDesktop ? (
        <>
          <NewMenu
            onNewCommand={onNewCommand}
            onNewPrompt={onNewPrompt}
            onClearEditor={onClearEditor}
          />
          <button
            type="button"
            className="btn ghost nav-settings"
            aria-label="设置"
            title="编辑器设置（外观、键位）"
            onClick={onOpenSettings}
          >
            <IconSettings size={16} />
            <span aria-hidden="true">设置</span>
          </button>
          {/* 帮助就在设置旁边：不用再进设置弹窗才能看到快捷键 */}
          <button
            type="button"
            className="btn ghost nav-help"
            aria-label="帮助"
            title="快捷键与使用帮助（?）"
            onClick={onOpenHelp}
          >
            <IconHelp size={16} />
            <span aria-hidden="true">帮助</span>
          </button>
          <a
            className="btn ghost icon nav-github"
            href={REPO_URL}
            target="_blank"
            rel="noreferrer noopener"
            aria-label={REPO_LABEL}
            title={REPO_LABEL}
          >
            <IconGithub size={16} />
          </a>
          <Menu
            label="账号"
            triggerClassName="btn ghost nav-account"
            trigger={
              <>
                <IconUser size={15} />
                <span aria-hidden="true">账号</span>
              </>
            }
            triggerTitle="账号"
            entries={[
              {
                type: 'info',
                content: (
                  <>
                    <strong className="menu-info-title">{account.email}</strong>
                    <span className="menu-info-line">片段保存在你的服务器</span>
                  </>
                ),
              },
              { type: 'separator' },
              { type: 'item', label: '账号设置', onSelect: account.onOpenAccount },
            ]}
          />
        </>
      ) : (
        <Menu
          label="更多"
          triggerTitle="全局菜单：新建、外观、设置与帮助"
          trigger={<IconMenu size={16} />}
          entries={[
            { type: 'item', label: '新建命令', onSelect: onNewCommand },
            { type: 'item', label: '新建 Prompt', onSelect: onNewPrompt },
            { type: 'separator' },
            { type: 'heading', label: '外观' },
            ...THEMES.map((t) => ({
              type: 'radio' as const,
              label: t.label,
              checked: theme === t.id,
              onSelect: () => onThemeChange(t.id),
            })),
            { type: 'separator' },
            { type: 'item', label: '编辑器设置', onSelect: onOpenSettings },
            // 触屏上没有键盘可「快捷键」，入口叫「使用帮助」，内容先讲触屏流程
            { type: 'item', label: '使用帮助', onSelect: onOpenHelp },
            // 仓库入口与顶栏同一处：窄屏收在菜单里，不在导航上再塞一枚图标
            {
              type: 'link',
              label: 'GitHub 仓库',
              href: REPO_URL,
              icon: <IconGithub size={15} />,
            },
            { type: 'separator' as const },
            { type: 'item' as const, label: '账号', onSelect: account.onOpenAccount },
            { type: 'separator' },
            // 页脚样式：小字 + 盾牌图标，不可聚焦，看起来不像一个可以点的菜单项
            {
              type: 'footer',
              content: (
                <>
                  <IconShield size={13} />
                  <span>{privacyLabel}</span>
                </>
              ),
            },
          ]}
        />
      )}
    </nav>
  )
}
