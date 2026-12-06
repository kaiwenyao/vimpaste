/**
 * 「填充变量」字段模型（detection/variables）：
 *   - 命令占位符与 Prompt 变量共用同一套字段；
 *   - 相同的占位文本合并成一个字段，填一次，所有出现位置一起替换；
 *   - 允许部分填写：未填字段按 keep（保留原占位符）/ blank（留空）处理；
 *   - 填充是纯函数：原文不被修改。
 */
import { describe, expect, it } from 'vitest'
import {
  collectFillFields,
  fillProgress,
  fillTemplate,
  isUnfilledStrategy,
} from '../../src/detection/variables'

const CMD = [
  "curl -sfL https://get.k3s.io | K3S_TOKEN='YOUR_TOKEN' sh -s - server \\",
  '  --server https://<HOST>:6443 \\',
  '  --token YOUR_TOKEN',
].join('\n')

describe('collectFillFields：命令占位符去重', () => {
  it('相同的占位文本合并成一个字段，记录全部出现位置', () => {
    const fields = collectFillFields(CMD, 'command')
    expect(fields.map((f) => f.key)).toEqual(['YOUR_TOKEN', '<HOST>'])
    const token = fields[0]
    expect(token.label).toBe('YOUR_TOKEN')
    expect(token.occurrences).toHaveLength(2)
    for (const o of token.occurrences) {
      expect(CMD.slice(o.start, o.end)).toBe('YOUR_TOKEN')
    }
    expect(fields[1].occurrences).toHaveLength(1)
  })

  it('识别各类命令占位写法：${X}、<IP>、*_HERE、env 赋值里的占位值', () => {
    const text = [
      'export API_KEY="你的 API Key"',
      'echo ${PASSWORD}',
      'ssh user@<IP_ADDRESS>',
      'cp $YOUR_PATH_HERE /tmp',
    ].join('\n')
    expect(collectFillFields(text, 'command').map((f) => f.key)).toEqual([
      '你的 API Key',
      '${PASSWORD}',
      '<IP_ADDRESS>',
      '$YOUR_PATH_HERE',
    ])
  })

  it('Prompt：{{变量}} 与 [请填写…] 都是字段；{{ 名字 }} 与 {{名字}} 合并', () => {
    const text = '请用 {{ 语言 }} 写一段说明，面向 {{语言}}。背景：[请填写背景]'
    const fields = collectFillFields(text, 'prompt')
    expect(fields.map((f) => f.key)).toEqual(['{{语言}}', '[请填写背景]'])
    expect(fields[0].label).toBe('语言')
    expect(fields[0].occurrences).toHaveLength(2)
    expect(fields[1].label).toBe('[请填写背景]')
  })

  it('没有占位符时没有字段', () => {
    expect(collectFillFields('echo hello', 'command')).toEqual([])
    expect(collectFillFields('', 'prompt')).toEqual([])
  })
})

describe('fillTemplate：部分填写的两种策略', () => {
  const fields = collectFillFields(CMD, 'command')

  it('填一次，所有出现位置一起替换', () => {
    const out = fillTemplate(CMD, fields, { YOUR_TOKEN: 'abc123' })
    expect(out).toBe(CMD.replaceAll('YOUR_TOKEN', 'abc123'))
    // 原文逐字不变
    expect(CMD).toContain("K3S_TOKEN='YOUR_TOKEN'")
  })

  it('未填的字段默认保留原占位符（keep）', () => {
    const out = fillTemplate(CMD, fields, { YOUR_TOKEN: 'abc123' }, 'keep')
    expect(out).toContain('<HOST>')
    expect(out).not.toContain('YOUR_TOKEN')
  })

  it('未填的字段可以留空（blank）', () => {
    const out = fillTemplate(CMD, fields, { YOUR_TOKEN: 'abc123' }, 'blank')
    expect(out).toContain('--server https://:6443')
    expect(out).not.toContain('<HOST>')
    expect(out).not.toContain('YOUR_TOKEN')
  })

  it('只含空白的值视为未填；没有可替换内容时原样返回', () => {
    expect(fillTemplate(CMD, fields, { YOUR_TOKEN: '   ' }, 'blank')).toBe(
      CMD.replaceAll('YOUR_TOKEN', '').replace('<HOST>', ''),
    )
    expect(fillTemplate(CMD, fields, {}, 'keep')).toBe(CMD)
    expect(fillTemplate('echo hello', [], {}, 'blank')).toBe('echo hello')
  })

  it('fillProgress 给出已填数与未填字段', () => {
    expect(fillProgress(fields, { YOUR_TOKEN: 'x' })).toMatchObject({ filled: 1 })
    expect(fillProgress(fields, {}).unfilled.map((f) => f.key)).toEqual(['YOUR_TOKEN', '<HOST>'])
    expect(fillProgress(fields, { YOUR_TOKEN: 'x', '<HOST>': 'h' }).unfilled).toEqual([])
  })

  it('策略白名单：只有 keep / blank', () => {
    expect(isUnfilledStrategy('keep')).toBe(true)
    expect(isUnfilledStrategy('blank')).toBe(true)
    expect(isUnfilledStrategy('delete')).toBe(false)
    expect(isUnfilledStrategy(undefined)).toBe(false)
  })
})
