import { describe, expect, it } from 'vitest'
import {
  findSuspectedSecrets,
  hasNewSuspectedSecret,
  hasSuspectedSecret,
} from '../../src/detection/secrets'

const kinds = (text: string): string[] => findSuspectedSecrets(text).map((hit) => hit.kind)

describe('疑似密钥检测 · 正例', () => {
  it('sk- 前缀（OpenAI / Anthropic 风格）', () => {
    expect(hasSuspectedSecret('export OPENAI_API_KEY=sk-abcdefghijklmnopqrstuvwxyz012345')).toBe(
      true,
    )
    expect(kinds('sk-ant-api03-abcdefghijklmnopqrstuvwxyz')).toEqual(['openai-key'])
  })

  it('GitHub token：ghp_ / gho_ / github_pat_', () => {
    expect(
      hasSuspectedSecret(
        'git clone https://x@github.com/y.git # ghp_abcdefghijklmnopqrstuvwxyz012345',
      ),
    ).toBe(true)
    expect(kinds('GITHUB_TOKEN=github_pat_11ABCDEFG0abcdefghijklmnopqrstuv')).toEqual([
      'github-token',
    ])
  })

  it('AWS Access Key ID（AKIA）', () => {
    expect(kinds('AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE')).toEqual(['aws-key'])
  })

  it('Slack token（xoxb- / xoxp-）', () => {
    expect(kinds('SLACK_BOT_TOKEN=xoxb-123456789012-abcdefghijkl')).toEqual(['slack-token'])
    expect(kinds('xoxp-123456789012-abcdefghijkl')).toEqual(['slack-token'])
  })

  it('JWT 与私钥块', () => {
    expect(
      kinds(
        'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk',
      ),
    ).toEqual(['jwt'])
    expect(kinds('-----BEGIN RSA PRIVATE KEY-----')).toEqual(['private-key'])
  })

  it('长度 ≥ 32 的 hex 串（前面有凭据语境）', () => {
    expect(kinds('export API_KEY=0123456789abcdef0123456789abcdef')).toEqual(['long-hex'])
    expect(kinds('curl -H "Authorization: Bearer 0123456789abcdef0123456789abcdef"')).toEqual([
      'long-hex',
    ])
    expect(kinds('password: 0123456789abcdef0123456789abcdef')).toEqual(['long-hex'])
  })

  it('长度 ≥ 32 的 base64 串（字母与数字混合）', () => {
    expect(kinds('TOKEN=dGhpcyBpcyBhIHZlcnkgbG9uZyBiYXNlNjQgc2VjcmV0')).toEqual(['long-base64'])
  })

  it('命中只给种类与位置，不带内容', () => {
    const [hit] = findSuspectedSecrets('AKIAIOSFODNN7EXAMPLE')
    expect(Object.keys(hit).sort()).toEqual(['end', 'kind', 'start'])
  })
})

describe('疑似密钥检测 · 反例', () => {
  it('占位符本身不算', () => {
    expect(
      hasSuspectedSecret("curl -sfL https://get.k3s.io | K3S_TOKEN='YOUR_TOKEN' sh -s -"),
    ).toBe(false)
    expect(hasSuspectedSecret('export API_KEY="你的 API Key"')).toBe(false)
    expect(hasSuspectedSecret('docker run --name REPLACE_ME -e TOKEN=$YOUR_TOKEN nginx')).toBe(
      false,
    )
  })

  it('短串、长单词与普通命令不算', () => {
    expect(hasSuspectedSecret('kubectl get pods -n kube-system -o wide')).toBe(false)
    expect(hasSuspectedSecret('sk-short')).toBe(false)
    expect(hasSuspectedSecret('ghp_tooShort')).toBe(false)
    expect(hasSuspectedSecret('AKIA123')).toBe(false)
    expect(hasSuspectedSecret('a_very_long_identifier_without_any_digits_at_all_here')).toBe(false)
  })

  it('没有凭据语境的长串不算：commit SHA、镜像摘要、校验和、公钥', () => {
    expect(hasSuspectedSecret('git checkout 3f2a9c1d8e7b6a5f4e3d2c1b0a9f8e7d6c5b4a39')).toBe(false)
    expect(
      hasSuspectedSecret(
        'docker pull nginx@sha256:0d17b565c37bcbd895e9d92315a05c1c3c9a29f762b011a10c54a66cd53c9b31',
      ),
    ).toBe(false)
    expect(
      hasSuspectedSecret(
        'echo "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855  a.iso" | sha256sum -c',
      ),
    ).toBe(false)
    expect(hasSuspectedSecret('sha256:0123456789abcdef0123456789abcdef')).toBe(false)
    // 语境只看同一行：上一行的 TOKEN= 不连带下一行的摘要
    expect(
      hasSuspectedSecret('TOKEN=$X\ngit checkout 3f2a9c1d8e7b6a5f4e3d2c1b0a9f8e7d6c5b4a39'),
    ).toBe(false)
  })

  it('URL 里的长路径与主机名不算', () => {
    expect(
      hasSuspectedSecret(
        'curl https://example.com/download/0123456789abcdef0123456789abcdef/v1/release.tar.gz',
      ),
    ).toBe(false)
  })

  it('空内容与超长内容不扫描', () => {
    expect(findSuspectedSecrets('')).toEqual([])
    expect(findSuspectedSecrets('x'.repeat(200_001))).toEqual([])
  })
})

describe('只提醒新出现的疑似密钥', () => {
  const KEY = 'export OPENAI_API_KEY=sk-abcdefghijklmnopqrstuvwxyz012345'

  it('新片段：有就提醒', () => {
    expect(hasNewSuspectedSecret(KEY, null)).toBe(true)
  })

  it('已保存版本里本来就有的那串：上次已经确认过，不再每次都问', () => {
    expect(hasNewSuspectedSecret(`${KEY}\necho done`, KEY)).toBe(false)
  })

  it('改成了另一串：仍然提醒', () => {
    expect(
      hasNewSuspectedSecret('export OPENAI_API_KEY=sk-zyxwvutsrqponmlkjihgfedcba987654', KEY),
    ).toBe(true)
  })
})
