import { describe, expect, it } from 'vitest'
import { fillContent, fillFields, hasFillFields } from '../../src/utils/fill'

describe('utils/fill（已保存片段的「填充并复制」）', () => {
  it('prompt：按 {{变量}} 生成表单，替换只影响复制出去的内容', () => {
    const content = '请为 {{service}} 写一份报告，重点是 {{重点}}'
    expect(fillFields('prompt', content).map((f) => f.label)).toEqual(['service', '重点'])
    expect(fillFields('prompt', content).map((f) => f.key)).toEqual(['{{service}}', '{{重点}}'])
    expect(hasFillFields('prompt', content)).toBe(true)
    expect(
      fillContent('prompt', content, { '{{service}}': 'billing', '{{重点}}': '成本' }),
    ).toBe('请为 billing 写一份报告，重点是 成本')
    // 没填的变量保持原样，绝不破坏模板
    expect(fillContent('prompt', content, { '{{service}}': 'billing' })).toBe(
      '请为 billing 写一份报告，重点是 {{重点}}',
    )
  })

  it('command：按识别出的占位符去重，同名占位一次填写、全部替换', () => {
    const content = 'ssh <HOST> -p <PORT>\nscp <HOST>:/tmp ./'
    expect(fillFields('command', content).map((f) => f.key)).toEqual(['<HOST>', '<PORT>'])
    expect(fillContent('command', content, { '<HOST>': '10.0.0.1', '<PORT>': '2222' })).toBe(
      'ssh 10.0.0.1 -p 2222\nscp 10.0.0.1:/tmp ./',
    )
    // 只填一部分：其余保持原样
    expect(fillContent('command', content, { '<HOST>': '10.0.0.1' })).toBe(
      'ssh 10.0.0.1 -p <PORT>\nscp 10.0.0.1:/tmp ./',
    )
  })

  it('没有可填占位符时如实返回空表单（调用方据此直接复制原文）', () => {
    expect(fillFields('command', 'docker run -d -p 80:80 nginx')).toEqual([])
    expect(hasFillFields('command', 'docker run -d -p 80:80 nginx')).toBe(false)
    expect(fillContent('command', 'docker run -d -p 80:80 nginx', {})).toBe(
      'docker run -d -p 80:80 nginx',
    )
    // Prompt 的 [请填写…] 也是可填字段（与编辑器面板一致）
    expect(fillFields('prompt', '请总结 [待填写] 的内容').map((f) => f.key)).toEqual(['[待填写]'])
  })

  it('两套规则按 kind 分开，不互相串', () => {
    // 命令形态下 {{变量}} 不算占位符；prompt 形态下 <HOST> 不算变量
    expect(fillFields('command', 'echo {{name}}')).toEqual([])
    expect(fillFields('prompt', 'ssh <HOST>')).toEqual([])
  })

  it('空值等于没填：不会把占位符替换成空串', () => {
    expect(fillContent('command', 'ssh <HOST>', { '<HOST>': '' })).toBe('ssh <HOST>')
    expect(fillContent('prompt', '你好 {{name}}', { '{{name}}': '' })).toBe('你好 {{name}}')
  })
})
