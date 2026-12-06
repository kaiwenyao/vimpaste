import { THEMES } from '../theme/themes'
import type { ThemePreference } from '../theme/themes'
import { Menu, NewMenu } from './Menu'
import { IconHelp, IconMenu, IconSettings, IconShield, IconUser } from './icons'

/** 片段库、详情、回收站都算「片段库」这一页 */
export type AppView = 'editor' | 'library'

/** 账号入口的状态：全库同步情况放进这里，不与「当前片段」的保存状态混在一起 */
export interface AccountNavState {
  loggedIn: boolean
  /** 完整邮箱只在账号菜单里展开；导航按钮上不放账号名 */
  email: string | null
  /** 一行同步说明（上次同步时间 / 同步中 / 同步暂停） */
  syncSummary: string
  syncing: boolean
  onOpenAccount: () => void
  onRetrySync: () => void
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
  /** null = 匿名构建（没有账号这回事） */
  account: AccountNavState | null
  /** 匿名 / 未登录时的隐私说明：窄屏菜单底部常驻 */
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
  const links = (
    <div className="nav-links">
      <button
        type="button"
        className="nav-link"
        aria-current={view === 'editor' ? 'page' : undefined}
        onClick={onOpenEditor}
      >
        编辑器
      </button>
      <button
        type="button"
        className="nav-link"
        aria-current={view === 'library' ? 'page' : undefined}
        onClick={onOpenLibrary}
      >
        片段库
        {savedCount > 0 && <span className="nav-count">{savedCount}</span>}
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
          {account && (
            <Menu
              label="账号"
              triggerClassName="btn ghost nav-account"
              trigger={
                <>
                  <IconUser size={15} />
                  <span aria-hidden="true">{account.loggedIn ? '账号' : '登录'}</span>
                </>
              }
              triggerTitle={account.loggedIn ? '账号与同步' : '登录以同步片段库'}
              entries={
                account.loggedIn
                  ? [
                      {
                        type: 'info',
                        // 完整邮箱与全库同步情况只在这个菜单里展开
                        content: (
                          <>
                            <strong className="menu-info-title">{account.email}</strong>
                            <span className="menu-info-line">{account.syncSummary}</span>
                          </>
                        ),
                      },
                      { type: 'separator' },
                      {
                        type: 'item',
                        label: account.syncing ? '同步中…' : '立即同步',
                        onSelect: account.onRetrySync,
                      },
                      { type: 'item', label: '账号设置', onSelect: account.onOpenAccount },
                    ]
                  : [{ type: 'item', label: '登录或注册', onSelect: account.onOpenAccount }]
              }
            />
          )}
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
            ...(account
              ? [
                  { type: 'separator' as const },
                  account.loggedIn
                    ? {
                        type: 'item' as const,
                        label: '账号与同步',
                        onSelect: account.onOpenAccount,
                      }
                    : {
                        type: 'item' as const,
                        label: '登录或注册',
                        onSelect: account.onOpenAccount,
                      },
                ]
              : []),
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
