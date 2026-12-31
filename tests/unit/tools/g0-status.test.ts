// [F-G0RECLAIM-01] 固定的短根与盘余量，不借用真实槽；进程访问的逐类计数见 g0-idle.test.ts。
import type * as ChildProcess from 'node:child_process'
import { spawnSync } from 'node:child_process'
import type * as Fs from 'node:fs'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reportStatus } from '../../../scripts/g0-round.mjs'

let root: string
let slots: string
let low: boolean
let probe: string | null
const visible = { examined: 5, unavailable: { status: 0, fd: 0, locations: 0, maps: 0, tables: 0 } }
vi.mock('../../utils/g0-locations.mjs', () => ({
  roundLocations: () => ({ project: root, archive: join(root, 'archive'), slots })
}))
vi.mock('node:fs', async (load) => ({
  ...await load<typeof Fs>(),
  statfsSync: (path: string) => ({ type: 0xef53, bsize: 4096, bavail: low && path === '/tmp' ? 2 : 8_000_000 })
}))
vi.mock('node:child_process', async (load) => {
  const native = await load<typeof ChildProcess>()
  return { ...native, spawnSync(cmd: string, args: string[], options: ChildProcess.SpawnSyncOptions) {
    if (cmd === 'python3' && args[0] === '-I' && args[1]?.endsWith('/g0_idle.py') && args[2] === '--visibility') {
      return { status: probe === null ? 1 : 0, stdout: probe, stderr: 'private-proc-error' }
    }
    return native.spawnSync(cmd, args, options)
  } }
})

async function status(...args: string[]) {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    const code = await reportStatus(args)
    const output = String(log.mock.calls[0]?.[0])
    expect(output).not.toContain(root)
    expect(output).not.toContain('private-')
    return { code, report: JSON.parse(output) }
  } finally {
    log.mockRestore()
  }
}

function occupy(count: number) {
  mkdirSync(slots, { mode: 0o700 })
  for (let i = 0; i < count; i++) mkdirSync(join(slots, `r${String(i).padStart(2, '0')}`), { mode: 0o700 })
}

describe.skipIf(process.platform !== 'linux')('G0 单轮只读预检', () => {
  beforeEach(() => {
    root = mkdtempSync('/tmp/g0st-')
    slots = join(root, 'slots')
    low = false
    probe = JSON.stringify(visible)
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('普通轮需要一槽；首次运行目录尚不存在也不签发、不建档', async () => {
    const { code, report } = await status('app')
    expect(code).toBe(0)
    expect(report).toMatchObject({ slots: { needed: 1, free: 16, shortage: 0 }, disk: { ok: true }, visibility: visible })
    expect(readdirSync(root)).toEqual([])
  })

  it('全组按十格计算，已有空目录也算占用；W7 两格恰好够，均不读写槽内容', async () => {
    occupy(14)
    writeFileSync(join(slots, 'r01/grant.json'), 'private-not-a-receipt')
    symlinkSync(join(root, 'missing'), join(slots, 'r01/foreign'))
    const before = readdirSync(root, { recursive: true }).sort()
    const all = await status('--group', 'all')
    expect(all.code).toBe(3)
    expect(all.report.slots).toMatchObject({ needed: 10, free: 2, shortage: 8 })
    const w7 = await status('--group', 'w7')
    expect(w7.code).toBe(0)
    expect(w7.report.slots).toMatchObject({ needed: 2, free: 2, shortage: 0 })
    expect(readdirSync(root, { recursive: true }).sort()).toEqual(before)
  })

  it.each(['槽名是链接', '槽根是文件', '父目录权限不符'])('%s：资源未知，不能当空闲', async (mode) => {
    occupy(0)
    const slot = join(slots, 'r00')
    if (mode === '槽名是链接') symlinkSync(root, slot)
    else if (mode === '槽根是文件') writeFileSync(slot, 'private-data')
    else chmodSync(slots, 0o755)
    const { code, report } = await status('app')
    expect(code).toBe(1)
    expect(report.slots).toMatchObject({ free: null, shortage: null })
    expect(existsSync(join(root, 'archive'))).toBe(false)
  })

  it('空槽充足但实际 /tmp 余量不达标时单列低盘', async () => {
    low = true
    const { code, report } = await status('app')
    expect(code).toBe(3)
    expect(report.disk).toMatchObject({ ok: false, reason: 'disk-low' })
    expect(report.slots.shortage).toBe(0)
  })

  it('可见性受限不等于资源不足，同时缺槽时仍保留两种结果', async () => {
    probe = JSON.stringify({ ...visible, unavailable: { ...visible.unavailable, fd: 2 } })
    const app = await status('app')
    expect(app.code).toBe(4)
    expect(app.report.slots.shortage).toBe(0)
    occupy(16)
    const all = await status('--group', 'all')
    expect(all.code).toBe(3)
    expect(all.report.slots.shortage).toBe(10)
    expect(all.report.visibility.unavailable.fd).toBe(2)
  })

  it.each([null, '{}', 'private-invalid', JSON.stringify({ ...visible, examined: 0 }),
    JSON.stringify({ ...visible, unavailable: { fd: 0 } })])('检查失败或报告残缺时可见性未知：%#', async (value) => {
    probe = value
    const result = await status('app')
    expect(result.code).toBe(4)
    expect(result.report.visibility).toBeNull()
    expect(result.report.slots.shortage).toBe(0)
  })

  it.each([['app', '--root', 'private-path'], ['--group', 'bad'], ['--group', 'w7', 'extra']])('命令行拒绝非法参数：%#', (...args) => {
    const result = spawnSync(process.execPath, ['scripts/g0-round.mjs', 'status', ...args], { encoding: 'utf8' })
    expect(result.status).toBe(2)
    expect(result.stderr).toContain('status')
    expect(result.stderr).not.toContain('private-')
    expect(result.stdout).toBe('')
  })
})
