/**
 * [F-TESTSYS-01 T1-lock handoff·证据/退出纪律定向测试] launch-free 锁定
 * profile-lock-exit-evidence.ts 合约（零 Xvfb/零 Electron/零起窗）：
 * - 四态判定：initiated-no-handle / handle-obtained（关闭失败或未知）一律不许
 *   allProvenExited=true；not-started＋exit-proven 组合放行。
 * - 仿真退出（真实 node 子进程）：真实退出=exit-proven；活进程未退出=initiated-
 *   no-handle；SIGKILL 后等真实 exit 事件=exit-proven。
 * - 归档失败负例：源缺失/输出路径被文件占用——逐份独立尝试（其余仍复制、原件保留）、
 *   AggregateError 首败保序（最后失败不得抹第一）。
 * - toError 包装非 Error 值。
 */
import { afterAll, describe, expect, it } from 'vitest'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  archiveReceipts,
  ensureRealExit,
  judgeAllProvenExited,
  spawnProbe,
  stateOfExitedChild,
  toError,
  type LaunchExitState
} from './profile-lock-exit-evidence'

const keptDirs: string[] = []

function freshDir(name: string): string {
  const d = mkdtempSync(join(tmpdir(), `lp-exit-${name}-`))
  keptDirs.push(d)
  return d
}

afterAll(() => {
  for (const d of keptDirs) rmSync(d, { recursive: true, force: true })
})

describe('四态退出证据判定（judgeAllProvenExited）', () => {
  it('全 exit-proven（含 not-started）→ true', () => {
    const states: LaunchExitState[] = ['exit-proven', 'not-started', 'exit-proven', 'not-started']
    expect(judgeAllProvenExited(states)).toBe(true)
    expect(judgeAllProvenExited([])).toBe(true)
  })
  it('已发起无句柄 → false（不许记全证实）', () => {
    expect(judgeAllProvenExited(['exit-proven', 'initiated-no-handle'])).toBe(false)
  })
  it('已得句柄未证实退出（关闭失败/未知）→ false', () => {
    expect(judgeAllProvenExited(['exit-proven', 'handle-obtained'])).toBe(false)
    expect(judgeAllProvenExited(['handle-obtained', 'initiated-no-handle', 'exit-proven'])).toBe(false)
  })
})

describe('仿真退出（真实 node 子进程）', () => {
  it('真实退出事件=exit-proven；活进程未退出=initiated-no-handle', async () => {
    const exited = spawn(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'ignore' })
    await ensureRealExit(exited, '正常退出子进程', 10_000)
    expect(stateOfExitedChild(exited), '真实退出=exit-proven').toBe('exit-proven')
    const live = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' })
    try {
      expect(stateOfExitedChild(live), '活进程尚无退出证据=initiated-no-handle').toBe('initiated-no-handle')
    } finally {
      live.kill('SIGKILL')
      await ensureRealExit(live, '收尾杀', 10_000)
    }
    expect(stateOfExitedChild(live), 'SIGKILL 后见真实退出事件=exit-proven').toBe('exit-proven')
  })
  it('spawnProbe 超时杀路径给出真实退出证据（与未退出可区分）', async () => {
    const hang = spawnProbe({ executable: process.execPath, argv: ['-e', 'setInterval(()=>{},1000)'], env: { PATH: process.env.PATH ?? '' }, timeoutMs: 800 })
    await expect(hang.exited).rejects.toThrow(/超时被杀/)
    await ensureRealExit(hang.child, '超时杀收尾', 10_000)
    expect(stateOfExitedChild(hang.child)).toBe('exit-proven')
  })
})

describe('归档（archiveReceipts）失败负例', () => {
  it('全在场→逐份归档成功、无 AggregateError', async () => {
    const src = freshDir('src-ok')
    const out = freshDir('out-ok')
    writeFileSync(join(src, 'a.json'), '{"role":"a"}\n', { mode: 0o600 })
    writeFileSync(join(src, 'b.json'), '{"role":"b"}\n', { mode: 0o600 })
    const entries = await archiveReceipts(out, [
      { role: 'probe-a', source: join(src, 'a.json') },
      { role: 'probe-b', source: join(src, 'b.json') }
    ], (role) => `${role}-runX.json`)
    expect(entries.every((e) => e.copied)).toBe(true)
    expect(existsSync(join(out, 'probe-a-runX.json'))).toBe(true)
    expect(existsSync(join(out, 'probe-b-runX.json'))).toBe(true)
  })
  it('一份源缺失→其余仍归档（分别尝试），AggregateError 首败保序', async () => {
    const src = freshDir('src-miss')
    const out = freshDir('out-miss')
    writeFileSync(join(src, 'ok.json'), '{"role":"ok"}\n', { mode: 0o600 })
    // probe-a 缺失（首败），probe-b 在场
    let thrown: unknown
    try {
      await archiveReceipts(out, [
        { role: 'probe-a', source: join(src, 'missing.json') },
        { role: 'probe-b', source: join(src, 'ok.json') }
      ], (role) => `${role}-runX.json`)
    } catch (e) {
      thrown = e
    }
    expect(thrown, '缺失源须抛 AggregateError').toBeInstanceOf(AggregateError)
    const agg = thrown as AggregateError
    expect(agg.errors.length).toBe(1)
    expect(String(agg.errors[0])).toContain('probe-a')
    expect(String(agg.message)).toContain('probe-a')
    expect(existsSync(join(out, 'probe-b-runX.json')), '另一份仍应独立归档成功').toBe(true)
    expect(agg).toMatchObject({ entries: [
      { role: 'probe-a', copied: false, archived: null },
      { role: 'probe-b', copied: true, archived: 'probe-b-runX.json', error: null }
    ] })
  })
  it('输出路径被文件占用→全部失败、首败保序、原件保留', async () => {
    const src = freshDir('src-ro')
    const host = freshDir('host-ro')
    writeFileSync(join(src, 'a.json'), '{"role":"a"}\n', { mode: 0o600 })
    writeFileSync(join(src, 'b.json'), '{"role":"b"}\n', { mode: 0o600 })
    // Windows 不用 POSIX 权限位拒写；普通文件占据父路径在两平台都阻止建目录。
    const occupied = join(host, 'occupied')
    writeFileSync(occupied, 'not a directory\n')
    let thrown: unknown
    try {
      await archiveReceipts(join(occupied, 'out'), [
        { role: 'probe-a', source: join(src, 'a.json') },
        { role: 'probe-b', source: join(src, 'b.json') }
      ], (role) => `${role}-runX.json`)
    } catch (e) {
      thrown = e
    }
    expect(thrown, '无法建立输出目录须抛 AggregateError').toBeInstanceOf(AggregateError)
    const agg = thrown as AggregateError
    expect(agg.errors.length).toBe(2)
    expect(String(agg.errors[0])).toContain('probe-a')
    expect(existsSync(join(src, 'a.json')), '唯一原件保留').toBe(true)
    expect(existsSync(join(src, 'b.json')), '唯一原件保留').toBe(true)
  })
  it('归档后输出目录恰含与成功份数一致的文件（无旁写）', async () => {
    const src = freshDir('src-count')
    const out = freshDir('out-count')
    writeFileSync(join(src, 'a.json'), '{}\n', { mode: 0o600 })
    await archiveReceipts(out, [{ role: 'probe-a', source: join(src, 'a.json') }], (role) => `${role}-r.json`)
    expect(readdirSync(out).length).toBe(1)
  })
})

describe('toError 与四态单源一致性', () => {
  it('非 Error 值包装为 Error 且不丢信息', () => {
    const e = toError('字符串失败')
    expect(e).toBeInstanceOf(Error)
    expect(e.message).toContain('字符串失败')
    const origin = new Error('原失败')
    expect(toError(origin)).toBe(origin)
  })
})
