import type { ReactNode } from 'react'
import { Dialog } from './Dialog'
import type { EditorMode } from '../editor/editorMode'
import { IconShield } from './icons'
import { isMacPlatform, quickAccessKeyLabel } from '../utils/quickAccessKey'

function Row({ keys, desc }: { keys: ReactNode; desc: ReactNode }) {
  return (
    <div className="help-row">
      <kbd>{keys}</kbd>
      <span>{desc}</span>
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="help-section">
      <h3>{title}</h3>
      {children}
    </section>
  )
}

function Fold({
  title,
  open = false,
  children,
}: {
  title: string
  open?: boolean
  children: ReactNode
}) {
  return (
    <details className="help-fold" open={open}>
      <summary>{title}</summary>
      {children}
    </details>
  )
}

export interface HelpDialogProps {
  open: boolean
  onClose: () => void
  /** 当前键位：它的按键表排在最前并默认展开，其它键位折叠在后面 */
  editorMode: EditorMode
  /** 自托管登录版才显示收藏夹说明：匿名版根本没有收藏夹这回事 */
  cloudMode?: boolean
  /** 是否已登录：隐私说明按「本地版 / 未登录 / 已登录」三种情况分别说清楚 */
  loggedIn?: boolean
  /** 回收站保留天数（登录版取服务端配置） */
  retentionDays?: number
  /** 触屏（窄屏）：标题改为「使用帮助」，开头先讲触屏流程 */
  touch?: boolean
}

export function HelpDialog({
  open,
  onClose,
  editorMode,
  cloudMode = false,
  loggedIn = false,
  retentionDays = 30,
  touch = false,
}: HelpDialogProps) {
  const vim = editorMode === 'vim'
  // 快速取用的按键按平台与键位挑，不和编辑器抢键（见 utils/quickAccessKey.ts）
  const mac = isMacPlatform()
  const quickKey = quickAccessKeyLabel(editorMode, mac)
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={touch ? '使用帮助' : '快捷键与使用帮助'}
      closeLabel="关闭帮助"
      className="dialog-wide"
    >
      {touch && (
        <Section title="触屏流程">
          <p className="help-flow">
            <span>粘贴命令</span>
            <span aria-hidden="true">→</span>
            <span>跳到占位符</span>
            <span aria-hidden="true">→</span>
            <span>填充并复制</span>
          </p>
          <Row keys="粘贴" desc="点正文后用系统菜单粘贴；空编辑器里点「粘贴内容」直接读剪贴板" />
          <Row
            keys="‹ ›"
            desc="上下文行上的「上一个 / 下一个占位符」，跳到后直接输入替换（数量写成「3 处」）"
          />
          <Row
            keys="填充并复制"
            desc="带占位符的片段：填好值再复制，片段原文不变；片段库列表行尾的按钮直接就是它"
          />
          <Row keys="长按一行" desc="片段库列表里长按一行：置顶、移到收藏夹、删除等其余操作" />
          <Row keys="底部动作条" desc="保存与复制固定在底部；属性、变量与折行在上下文行的「⋯」里" />
          <p className="help-note">
            触屏上默认折行显示长命令，第一行的占位符不用横向滑动就能看到；在「⋯」里可以改成横向滚动。
          </p>
        </Section>
      )}

      <Section title="复制与保存">
        <p className="help-flow">
          <span>粘贴命令</span>
          <span aria-hidden="true">→</span>
          {vim ? <kbd>]v</kbd> : <span>定位变量</span>}
          <span>跳到变量</span>
          <span aria-hidden="true">→</span>
          <span>替换</span>
          <span aria-hidden="true">→</span>
          <kbd>Ctrl/Cmd+↵</kbd>
          <span>复制</span>
        </p>
        {vim && <Row keys="]v / [v" desc="跳到下一个 / 上一个占位符（并选中，可直接替换）" />}
        <Row
          keys="‹ ›"
          desc="编辑条上的「上一个 / 下一个占位符」按钮，任何键位下都可点（Ctrl/Cmd+F 搜索）"
        />
        <Row keys="Ctrl/Cmd+Enter" desc="复制全部内容（编辑器聚焦时）" />
        <Row
          keys="Ctrl/Cmd+S"
          desc="保存：新片段进片段库，编辑已有片段时写回这一条。这是唯一的保存入口，不会自动保存"
        />
        <Row keys="Esc" desc="关闭对话框或面板" />
        <Row keys="?" desc="打开这份帮助（焦点不在正文或输入框里时）" />
        <p className="help-note">
          没有任何自动保存：未保存的内容在刷新或关闭页面后即消失。「这一条存没存、同步没同步」
          只写在上下文栏里，状态栏只放模式、光标与计数。
        </p>
        <p className="help-note">
          编辑已有片段时，输入与粘贴都只修改这一条——哪怕把正文删光再重输，保存的仍是它；
          要开始新的一条，用导航上的「新建命令 / 新建 Prompt」（窄屏在 ☰ 菜单里）， 或在「新建
          ▾」菜单里选「清空编辑器」（窄屏在编辑器上下文行的「⋯」里）。
        </p>
      </Section>

      <Section title="片段库">
        <Row keys="/" desc="聚焦搜索框" />
        <Row keys="j / k 或 ↓ / ↑" desc="移动选中项，选中项自动滚进可视区" />
        <Row keys="Enter" desc="预览选中项（窄屏为进入详情页）" />
        <Row keys="y" desc="复制选中项；有占位符时打开「填充并复制」" />
        <Row keys="e" desc="在编辑器中打开选中项" />
        <Row keys="Esc" desc="从搜索框回到列表" />
        <p className="help-note">
          这些按键只在焦点不在输入框里时生效：搜索框里的 j、k、y、e 仍然是文字。 列表只有一个 Tab
          停靠点（当前选中项），读屏会把焦点所在的那一行连同标题、备注与元信息一起播报。
        </p>
      </Section>

      <Section title="快速取用">
        <Row keys={quickKey} desc="打开快速取用面板（任何位置都能按，包括编辑器里）" />
        <Row keys="↑ / ↓" desc="选择条目；第一行固定是「新建命令」和「新建 Prompt」" />
        <Row keys="Enter" desc="复制选中项；有占位符时进入「填充并复制」" />
        <Row keys="Shift+Enter" desc="在编辑器中打开选中项" />
        <Row keys="Esc" desc="关闭面板" />
        <p className="help-note">
          关键词同时匹配标题、正文与备注。
          {mac
            ? 'macOS 上用 Cmd+K；Ctrl+K 留给编辑器的「删除到行尾」。'
            : editorMode === 'emacs'
              ? '当前是 Emacs 键位：Ctrl+K 是「删除到行尾」、Ctrl+Shift+K 是「删除整行」，所以快速取用改用 Alt+K。'
              : 'Emacs 键位下改用 Alt+K（Ctrl+K 在那里是「删除到行尾」）。'}
        </p>
      </Section>

      <Section title="键位">
        <p className="help-note">
          新用户首开按设备选默认键位：桌面是 Vim，触屏设备是「普通编辑器」。已经选过键位的不受影响。
          状态栏左下角的模式徽标是一枚按钮，点开就能在三种键位之间切换，不必进设置； 空白编辑器的
          Vim 键位提示里也可以一键「切换到普通编辑器」。
        </p>
      </Section>

      <Section title="填充变量与填充并复制">
        <p className="help-note">
          命令里的 <code>YOUR_TOKEN</code>、<code>&lt;IP&gt;</code>、<code>${'{X}'}</code>{' '}
          等占位符， 与 Prompt 的 <code>{'{{变量}}'}</code>、<code>[请填写…]</code>{' '}
          共用「填充变量」面板。
          相同的占位文本合并成一个字段，填一次，复制结果里的所有出现位置一起替换；
          编辑器里的原文永远不变。聚焦字段时正文会高亮它的全部出现位置，并显示出现次数。
        </p>
        <p className="help-note">
          允许只填一部分。还有未填字段时，可以选「保留原占位符」或「留空」，选择只记在偏好里。
          Prompt 的桌面主按钮是「填充并复制 · x/y」：没填完时打开面板并聚焦第一个未填字段，
          全部填完时直接复制；「复制原模板」是次要按钮。命令的主按钮仍是「复制全部」，
          填充入口在编辑条或窄屏「⋯」菜单里。填写的值默认不落盘，只有打开「在这台设备记住填写的值」才写本机。
        </p>
      </Section>

      <Fold title="保存前的提醒与自动标题">
        <Row
          keys="回车 / Esc"
          desc="新片段第一次保存时，保存按钮旁会弹出一个轻量命名框（预填建议标题，不是阻塞式弹窗）：回车按输入框里的标题保存，Esc 用建议标题保存；点「取消」或点在框外则不保存。登录版的保存去向与片段库已满的提示也并在这一个框里"
        />
        <Row
          keys="一次性填写"
          desc="编辑已保存片段时，如果改动只发生在原占位符的位置，上下文栏会提示「看起来是一次性填写：复制后可以放弃修改」，并给出「放弃修改」；「保存修改」同时降为次要按钮"
        />
        <Row
          keys="疑似密钥"
          desc="保存前在本机做一次检查：原占位符位置被填入了值，或正文里出现 sk- / ghp_ / github_pat_ / AKIA / xox[bp]- / JWT / 私钥块 / 32 位以上的 hex 或 base64 串时，先弹确认框（默认聚焦「取消」）：可「保存为模板（还原占位符）」（有已保存版本可对照时才有）、「仍然保存」或「取消」"
        />
        <Row
          keys="自动标题"
          desc="不填标题时用建议标题：命令取「程序名 + 子命令 + 第一个 URL 的主机名」（如 curl · get.k3s.io | sh、kubectl get pods），Prompt 取第一句并去掉 {{}}、[] 等变量语法。自动生成的标题在片段库里用次要色显示，悬停提示「点击补一个标题」，点一下就能就地补标题"
        />
        <p className="help-note">
          疑似密钥检测只在这台设备上完成，命中的内容不会写入日志，也不会发送到网络；它只多问一次，
          选「仍然保存」照常入库。
        </p>
      </Fold>
      <Fold title="Vim 模式按键" open={vim}>
        <Row keys="h j k l" desc="移动；w/b/e 词级移动；0/$ 行首/行尾；gg/G 文件首/尾" />
        <Row keys="f{char} / t{char}" desc="行内查找字符 / 查找前一个字符" />
        <Row keys="i a o" desc="插入（前/后/下一行）；Esc 返回 Normal" />
        <Row keys="x r" desc="删除字符 / 替换字符" />
        <Row keys="d c y" desc="删除/修改/复制，可搭配 w、iw、f{char} 等" />
        <Row keys="/ 与 ?" desc="向下/向上搜索；n/N 下一个/上一个匹配" />
        <Row keys="u / Ctrl+r" desc="撤销 / 重做" />
        <Row keys="v / V" desc="字符/行可视模式" />
        <Row keys="]v / [v" desc="下一个 / 上一个占位符" />
      </Fold>

      <Fold title="Emacs 模式按键" open={editorMode === 'emacs'}>
        <Row keys="Ctrl+a / Ctrl+e" desc="行首 / 行尾" />
        <Row keys="Ctrl+k" desc="删除光标到行尾" />
        <Row keys="Ctrl+b / Ctrl+f" desc="后退 / 前进一个字符" />
        <Row keys="Meta+b / Meta+f" desc="后退 / 前进一个词" />
        <p className="help-note">占位符用编辑条上的「上一个 / 下一个占位符」按钮跳转。</p>
      </Fold>

      <Fold title="普通编辑器模式" open={editorMode === 'standard'}>
        <p className="help-note">
          标准文本框行为：方向键、Home / End、Shift 选择与系统快捷键都与系统一致。占位符用编辑条上的
          「上一个 / 下一个占位符」按钮跳转。浏览器刷新、关闭标签页等系统快捷键不受影响。
        </p>
      </Fold>

      <Fold title="回收站与删除">
        <Row keys="片段库 · ⋯ · 删除" desc="确认后移入回收站，可恢复" />
        <Row keys="详情 · ⋯ · 删除" desc="同上；确认框里写明保留天数" />
        <Row keys="片段库 · 回收站" desc="打开回收站：列表 + 只读预览，恢复，或彻底删除单条" />
        <Row keys="回收站 · 清空回收站" desc="一次性彻底删除全部回收站内容（确认框，不可恢复）" />
        {!cloudMode && (
          <Row
            keys="片段库已满"
            desc={`再存一条新片段时，最久未更新的非置顶条目会移入回收站（${retentionDays} 天内可恢复）；全部条目都已置顶时不会清退，需要先取消置顶或删除一条。`}
          />
        )}
        <p className="help-note">
          删除的条目会在回收站保留 {retentionDays}{' '}
          天，期间可以随时恢复或手动彻底删除；到期后自动清除。
          彻底删除与清空回收站不可恢复。「清空片段库」的确认框会显示整个片段库的条数。
          片段库满了再保存时，置顶条目不会被清退，被清退的条目进回收站而不是直接消失。
          {cloudMode && loggedIn ? '范围包括所有收藏夹。' : ''}
        </p>
      </Fold>

      <Fold title="导出与导入">
        <Row keys="片段库 · ⋯ · 导出全部为 JSON" desc="把片段库导出成一个文件，留作备份或搬家" />
        <Row
          keys="片段库 · ⋯ · 从 JSON 导入"
          desc="读取「导出全部为 JSON」产生的文件；文件只在本机解析，不上传"
        />
        <p className="help-note">
          导入前会先说明「将新增几条、跳过几条重复」：id 相同，或 id
          不同但正文完全相同的条目都算重复。
          超出条数上限时会先说明会怎么处理——置顶条目不会被清退，被清退的条目进回收站，
          {retentionDays} 天内仍可恢复。
          {cloudMode && loggedIn ? '登录版导入的条目按默认去向进入同步队列。' : ''}
        </p>
      </Fold>

      {cloudMode && loggedIn && (
        <Fold title="收藏夹">
          <Row keys="片段库 · ⋯ · 移到收藏夹" desc="把条目移动到收藏夹（也可以移回「未分类」）" />
          <Row keys="详情 · ⋯ · 移到收藏夹" desc="选「新建收藏夹…」可以现建现用" />
          <Row keys="片段库 · 收藏夹面板" desc="点名称筛选；点铅笔改名、换颜色、上下移排序、删除" />
          <p className="help-note">
            每个条目只属于一个收藏夹；面板上的数字是各收藏夹里的条目数。删除收藏夹不会删掉片段，
            它们只会变成「未分类」。default 是系统收藏夹（新片段的默认落点），不能重命名或删除，
            但可以换颜色和调整顺序。
          </p>
        </Fold>
      )}

      <Fold title="隐私">
        <div className="help-privacy">
          <span className="help-privacy-mark" aria-hidden="true">
            <IconShield size={16} />
          </span>
          {cloudMode ? (
            loggedIn ? (
              <p>
                编辑、语言识别与占位符替换都在本机完成。保存新片段时由你选去向：标为「仅本机」的片段，
                正文不会发送到服务器；选择同步的片段会上传到你自托管的服务器，以便在其它设备上使用，
                可在详情改为「仅本机」。本机写入成功后，应用会请求服务器移除副本。
              </p>
            ) : (
              <p>
                未登录时与本地版一样：编辑与识别全在本机完成，内容不会上传。登录后，保存新片段时可以选
                「仅本机」或「同步到我的服务器」，之后也能在详情里改成「仅本机」。
              </p>
            )
          ) : (
            <p>
              无后端、无账号、无统计。编辑、语言识别、占位符标记与高亮全部在本机完成，没有服务器：
              编辑内容不会写入 URL，也不会发送到网络。
            </p>
          )}
        </div>
        <p className="help-note">
          只有你点「保存」（Ctrl/Cmd+S）时内容才会写进这台设备的片段库；「填充变量」时填写的值可以选是否在本机记住，
          默认不记。键位模式、字号等偏好同样只保存在本机。
          浏览器扩展或操作系统级剪贴板同步工具不在本应用控制范围内。
        </p>
      </Fold>

      <p className="help-note font-license">
        界面字体 Inter 与 JetBrains Mono 以 SIL Open Font License 1.1
        授权，随构建产物一并发布，不从第三方服务器加载。
      </p>
    </Dialog>
  )
}
