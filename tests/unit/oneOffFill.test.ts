import { describe, expect, it } from 'vitest'
import {
  hasFilledPlaceholders,
  isOneOffFill,
  restorePlaceholders,
} from '../../src/detection/oneOffFill'

const K3S = [
  "curl -sfL https://get.k3s.io | K3S_TOKEN='YOUR_TOKEN' sh -s - server \\",
  '  --server https://10.10.0.11:6443 \\',
  '  --flannel-iface eth1',
].join('\n')

describe('isOneOffFill · 只在占位符位置改动', () => {
  it('把 YOUR_TOKEN 换成真实值：只是填了值', () => {
    expect(isOneOffFill(K3S, K3S.replace('YOUR_TOKEN', 'K10f8a...real'), 'command')).toBe(true)
  })

  it('多处占位符都被填掉：仍然是只填写', () => {
    const saved = 'ssh <USER>@<HOST> -p <PORT>'
    expect(isOneOffFill(saved, 'ssh root@10.0.0.1 -p 2222', 'command')).toBe(true)
  })

  it('占位符被删掉（填成空）也算只动了占位符', () => {
    expect(isOneOffFill('echo <TOKEN> done', 'echo  done', 'command')).toBe(true)
  })

  it('占位符之外还有改动：不算', () => {
    expect(isOneOffFill(K3S, `${K3S}\n--node-label x=1`, 'command')).toBe(false)
    expect(isOneOffFill('ssh <USER>@<HOST>', 'ssh <USER>@<HOST> -t bash', 'command')).toBe(false)
  })

  it('没有占位符、或内容没变：不算', () => {
    expect(isOneOffFill('ls -la', 'ls -la /tmp', 'command')).toBe(false)
    expect(isOneOffFill(K3S, K3S, 'command')).toBe(false)
  })

  it('Prompt 用自己的规则集：{{变量}} 与 [请填写]', () => {
    const saved = '请为 {{service}} 写一份 [请填写] 报告。'
    expect(isOneOffFill(saved, '请为 支付服务 写一份 周报 报告。', 'prompt')).toBe(true)
    expect(isOneOffFill(saved, '请为 支付服务 写一份 [请填写] 报告（详细版）。', 'prompt')).toBe(
      false,
    )
  })

  it('环境变量赋值的占位值同样算占位符', () => {
    const saved = 'export API_KEY="你的 API Key"\npython bot.py'
    expect(
      isOneOffFill(saved, saved.replace('你的 API Key', 'sk-real-1234567890'), 'command'),
    ).toBe(true)
  })
})

describe('restorePlaceholders · 还原成模板', () => {
  it('把填进去的值换回占位符，其余一字不动', () => {
    const filled = K3S.replace('YOUR_TOKEN', 'K10f8a...real')
    expect(restorePlaceholders(K3S, filled, 'command')).toBe(K3S)
  })

  it('对不齐（占位符之外也有改动）时返回 null', () => {
    expect(restorePlaceholders(K3S, `${K3S} --extra`, 'command')).toBeNull()
    expect(restorePlaceholders('ls -la', 'ls -la /tmp', 'command')).toBeNull()
  })
})

describe('hasFilledPlaceholders · 占位符被填了值（别处也可以有改动）', () => {
  it('占位符文本消失即视为被填', () => {
    const current = `${K3S.replace('YOUR_TOKEN', 'real-token')}\n--node-label x=1`
    expect(isOneOffFill(K3S, current, 'command')).toBe(false)
    expect(hasFilledPlaceholders(K3S, current, 'command')).toBe(true)
  })

  it('占位符都还在、只是改了别处：不算', () => {
    expect(hasFilledPlaceholders(K3S, `${K3S} --node-label x=1`, 'command')).toBe(false)
  })

  it('内容没变：不算', () => {
    expect(hasFilledPlaceholders(K3S, K3S, 'command')).toBe(false)
  })
})
