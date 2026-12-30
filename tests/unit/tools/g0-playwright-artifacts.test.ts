// [F-G0RECLAIM-01] 平台启动前必须已有独立目录和本题登记，不能等进程退出后猜目录归属。
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { platformLaunch } from '../../utils/e2e-launch-platform'
import { G0_ENV_RUN_ID } from '../../utils/g0-identity'

const info = vi.hoisted(() => ({ testId: 'case', retry: 1, attachments: [] as Array<{ name: string; body: Buffer }> }))
const starts = vi.hoisted(() => [] as Array<{ path?: string; registered: number }>)
vi.mock('@playwright/test', () => ({
  test: { info: () => info },
  _electron: {
    launch: async (opts: { artifactsDir?: string }) => {
      starts.push({ path: opts.artifactsDir, registered: info.attachments.length })
    }
  }
}))

describe.skipIf(process.platform !== 'linux')('G0 Playwright 启动目录', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'g0-pw-'))
    vi.stubEnv('TMPDIR', root)
    vi.stubEnv('SYNAPSE_E2E_CALL_ID', 'call')
    vi.stubEnv(G0_ENV_RUN_ID, 'round')
    info.attachments.length = starts.length = 0
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(root, { recursive: true })
  })

  it('同一用例重启：每次都向平台传入新目录，启动前登记本次重试的实际目录身份', async () => {
    const options = { args: ['.'], env: { SYNAPSE_USER_DATA: join(root, 'profile') } }
    await platformLaunch(options)
    await platformLaunch(options)
    expect(starts.map(s => s.registered)).toEqual([1, 2])
    expect(starts[0]!.path).not.toBe(starts[1]!.path)
    for (const [i, start] of starts.entries()) {
      const path = start.path!
      expect(dirname(path)).toBe(root)
      expect(path).not.toBe(options.env.SYNAPSE_USER_DATA)
      const { dev, ino } = statSync(path)
      const entry = info.attachments[i]!
      expect(entry.name).toBe('g0-case-directory')
      expect(JSON.parse(entry.body.toString())).toMatchObject({
        callId: 'call', runId: 'round', caseId: 'case', retry: 1, kind: 'playwright', dir: { path, dev, ino }
      })
    }
  })

  it('无法建目录时不启动；无调用号仍交平台自行管理', async () => {
    vi.stubEnv('TMPDIR', join(root, 'missing'))
    const options = { args: ['.'], env: {} }
    await expect(platformLaunch(options)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(starts).toHaveLength(0)
    vi.stubEnv('SYNAPSE_E2E_CALL_ID', undefined)
    await platformLaunch(options)
    expect(starts).toEqual([{ path: undefined, registered: 0 }])
  })
})
