import { describe, expect, it } from 'vitest'
import { suggestTitle, SUGGESTED_TITLE_MAX_CHARS } from '../../src/utils/suggestTitle'

const K3S = [
  "curl -sfL https://get.k3s.io | K3S_TOKEN='YOUR_TOKEN' sh -s - server \\",
  '  --server https://10.10.0.11:6443 \\',
  '  --flannel-iface eth1',
].join('\n')

describe('suggestTitle · 命令', () => {
  it('程序名 + 第一个 URL 的主机名 + 管道里的 shell', () => {
    expect(suggestTitle(K3S, 'command')).toBe('curl · get.k3s.io | sh')
  })

  it('程序名 + 子命令（遇到选项就停）', () => {
    expect(suggestTitle('kubectl get pods -A', 'command')).toBe('kubectl get pods')
    expect(suggestTitle('kubectl get pods -n kube-system -o wide', 'command')).toBe(
      'kubectl get pods',
    )
  })

  it('子命令最多两个，且只认简单小写单词', () => {
    expect(suggestTitle('docker run --rm -it nginx:latest', 'command')).toBe('docker run')
    expect(suggestTitle('git commit -m "修一下"', 'command')).toBe('git commit')
    expect(suggestTitle('docker compose up -d', 'command')).toBe('docker compose up')
  })

  it('跳过前导的赋值与包装命令，取 basename', () => {
    expect(suggestTitle('K3S_TOKEN=abc /usr/local/bin/kubectl get nodes', 'command')).toBe(
      'kubectl get nodes',
    )
    expect(suggestTitle('sudo apt-get install -y curl', 'command')).toBe('apt-get install')
  })

  it('URL 的主机名去掉端口与用户信息，只取第一个', () => {
    expect(
      suggestTitle('curl https://user:pw@api.example.com:8443/v1 https://other.test', 'command'),
    ).toBe('curl · api.example.com')
  })

  it('管道右侧不是 shell 就不进标题', () => {
    expect(suggestTitle('kubectl get pods | grep Running', 'command')).toBe('kubectl get pods')
  })

  it('只认出一个程序名时退回第一行（单词标题没有信息量）', () => {
    expect(suggestTitle('export API_KEY="你的 API Key"', 'command')).toBe(
      'export API_KEY="你的 API Key"',
    )
    expect(suggestTitle('cd ~/proj && npm run build', 'command')).toBe('cd ~/proj && npm run build')
    expect(suggestTitle('ssh -i ~/.ssh/id_ed25519 root@<IP>', 'command')).toBe(
      'ssh -i ~/.ssh/id_ed25519 root@<IP>',
    )
  })

  it('跳过脚本开头的 shebang 与 set -e 样板行', () => {
    expect(
      suggestTitle('#!/usr/bin/env bash\nset -euo pipefail\nkubectl get nodes -o wide', 'command'),
    ).toBe('kubectl get nodes')
    expect(suggestTitle('#!/bin/sh\nset -e\nrsync -av src/ host:/srv', 'command')).toBe(
      'rsync -av src/ host:/srv',
    )
  })

  it('认不出程序名时退回第一行', () => {
    expect(suggestTitle('# 注释：先做这个\nls', 'command')).toBe('# 注释：先做这个')
    expect(suggestTitle('', 'command')).toBe('（空）')
  })
})

describe('suggestTitle · Prompt', () => {
  it('取第一句，并去掉变量语法', () => {
    expect(suggestTitle('你是资深 SRE。请为 {{service}} 写一份 {{kind}}。', 'prompt')).toBe(
      '你是资深 SRE',
    )
    expect(suggestTitle('请用 {{语言}} 写一段说明，面向 {{读者}}。', 'prompt')).toBe(
      '请用 语言 写一段说明，面向 读者',
    )
    expect(suggestTitle('把 [请填写] 换成 [[正式标题]]，再补 ${name}', 'prompt')).toBe(
      '把 请填写 换成 正式标题，再补 name',
    )
  })

  it('句末标点不进标题', () => {
    expect(suggestTitle('总结一下这段日志！', 'prompt')).toBe('总结一下这段日志')
    expect(suggestTitle('Rewrite this, please.', 'prompt')).toBe('Rewrite this, please')
  })

  it('截断到 40 字（含省略号）', () => {
    const title = suggestTitle(`${'字'.repeat(80)}。`, 'prompt')
    expect(title).toHaveLength(SUGGESTED_TITLE_MAX_CHARS)
    expect(title.endsWith('…')).toBe(true)
  })

  it('换行也算句末；整段没有句号时取全文', () => {
    expect(suggestTitle('第一行说明\n第二行细节', 'prompt')).toBe('第一行说明')
    expect(suggestTitle('只有一句话没有句号', 'prompt')).toBe('只有一句话没有句号')
  })

  it('整句都是变量语法时退回第一行', () => {
    expect(suggestTitle('{{a}}\n后面才是正文', 'prompt')).toBe('{{a}}')
  })
})
