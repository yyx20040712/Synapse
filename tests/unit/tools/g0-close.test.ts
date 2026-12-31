// [F-G0RECLAIM-01] 使用本例私有主目录。close 只读本会话的收尾记录，不能凭槽名再次处置。
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import type * as Os from 'node:os'
import type * as G0Identity from '../../utils/g0-identity'
import { dirname, join, relative } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reportClose } from '../../../scripts/g0-round.mjs'
import { beginRound } from '../../utils/g0-evidence.mjs'
import { file } from './g0-evidence-fixture'

let home: string
const session = 'sess_9a822e24-ef16-41cc-bcf4-633abc5549bd'
vi.mock('node:os', async load => {
  const os = await load<typeof Os>()
  return { ...os, userInfo: () => ({ ...os.userInfo(), homedir: home }) }
})
vi.mock('../../utils/g0-identity.ts', async load => ({
  ...await load<typeof G0Identity>(), g0BaseFor: () => join(home, 'slots')
}))

function start() {
  const { callId } = beginRound(['npm', 'run', 'test:e2e'])
  const record = readdirSync(home, { recursive: true, encoding: 'utf8' }).find(f => f.endsWith(`${callId}/evidence/request.json`))!
  const dir = join(home, dirname(record))
  return { callId, dir, root: dirname(dir) }
}

function completed(passed: boolean, action = 'reclaim') {
  const round = start()
  const { callId, root, dir } = round
  const decision = join(dir, 'decision.json')
  file(decision, { callId, slot: 'r00', check: { passed, bound: true, complete: true, idle: true, interrupted: false, persisted: true },
    recommendation: 'reclaim', action: 'retain' })
  file(join(root, 'verified.json'), { callId, decision: createHash('sha256').update(readFileSync(decision)).digest('hex'), requested: 'reclaim' })
  file(join(root, 'result.json'), { moved: true, slotReleased: true, action, error: action === 'reclaim' ? null : '故障' })
  return round
}

async function close(...args: string[]) {
  const lines: string[] = []
  const stdout = vi.spyOn(console, 'log').mockImplementation(s => lines.push(String(s)))
  const stderr = vi.spyOn(console, 'error').mockImplementation(s => lines.push(String(s)))
  try {
    const code = await reportClose(args)
    const text = lines.join('\n')
    expect(text).not.toContain(session)
    expect(text).not.toContain(home)
    return { code, text }
  } finally {
    stdout.mockRestore()
    stderr.mockRestore()
  }
}

describe.skipIf(process.platform !== 'linux')('G0 会话结束检查', () => {
  beforeEach(() => {
    home = mkdtempSync('/tmp/g0cl-')
    vi.stubEnv('ZCODE_SESSION_ID', session)
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(home, { recursive: true, force: true })
  })

  it('无测试时不建档、不占槽；不接受显式路径或代查其他会话', async () => {
    expect(await close()).toMatchObject({ code: 0, text: expect.stringContaining('0 轮') })
    expect((await close('--session', 'other')).code).toBe(2)
    expect(readdirSync(home)).toEqual([])
  })

  it('同项目不同会话和同会话不同仓库互不认领，原始会话号不落路径', async () => {
    const first = start()
    expect(relative(home, first.root)).not.toContain(session)
    vi.stubEnv('ZCODE_SESSION_ID', 'sess_8b852a7e-5075-42de-a348-e82077cc3312')
    expect((await close()).code).toBe(0)
    const second = start()
    expect(dirname(second.root)).not.toBe(dirname(first.root))
    vi.stubEnv('ZCODE_SESSION_ID', session)
    const original = process.cwd()
    try {
      process.chdir(home)
      expect((await close()).code).toBe(0)
    } finally { process.chdir(original) }
    expect((await close()).code).toBe(1)
  })

  it('失败已清理和成功已清理均完成收尾，失败另计；重复执行不碰复用同名的当前槽', async () => {
    completed(false)
    completed(true)
    const peer = join(home, 'slots/r00')
    mkdirSync(peer, { recursive: true, mode: 0o700 })
    writeFileSync(join(peer, 'keep'), '其他轮')
    const before = statSync(peer).ino
    const summary = await close()
    expect(summary.code).toBe(0)
    expect(summary.text).toContain('2 轮')
    expect(summary.text).toContain('已释放 2')
    expect(summary.text).toContain('测试失败 1')
    expect(await close()).toEqual(summary)
    expect(statSync(peer).ino).toBe(before)
    expect(readFileSync(join(peer, 'keep'), 'utf8')).toBe('其他轮')
  })

  it.each(['未结束', '仅建议', '删除中断', '错轮', '缺席'])('%s 不能报告已完成，保留原件', async mode => {
    const r = mode === '未结束' ? start() : completed(true, mode === '删除中断' ? 'partial' : 'reclaim')
    if (mode === '仅建议') rmSync(join(r.root, 'result.json'))
    if (mode === '错轮') file(join(r.root, 'verified.json'), { callId: 'foreign' })
    if (mode === '缺席') rmSync(join(r.dir, 'request.json'))
    const before = readdirSync(r.root, { recursive: true }).sort()
    const report = await close()
    expect(report.code).toBe(1)
    expect(report.text).toContain('待处理 1')
    expect(readdirSync(r.root, { recursive: true }).sort()).toEqual(before)
  })

  it('清理没有回执也保留已确认的测试失败数，两个结果不互相覆盖', async () => {
    const failed = completed(false)
    rmSync(join(failed.root, 'result.json'))
    const report = await close()
    expect(report.code).toBe(1)
    expect(report.text).toContain('测试失败 1')
    expect(report.text).toContain('待处理 1')
  })

  it('人工清理只认移存后的原目录和原回执；仍有临时内容不销项，不改写原判定', async () => {
    const { root, dir, callId } = start()
    const env = join(root, 'environment')
    mkdirSync(env, { mode: 0o700 })
    mkdirSync(join(env, 'attempts'))
    const stamp = (name: string) => {
      const path = join(env, name)
      file(path, { runId: 'original' })
      const { dev, ino } = statSync(path)
      return { dev, ino, sha256: createHash('sha256').update(readFileSync(path)).digest('hex') }
    }
    const { dev, ino } = statSync(env)
    file(join(dir, 'issued.json'), { callId, grant: { root: { dev, ino }, runId: 'original' }, stamp: stamp('grant.json') })
    file(join(dir, 'retained.json'), { callId, runId: 'original', retained: true, stamp: stamp('retained.json') })
    const decision = join(dir, 'decision.json')
    file(decision, { callId, check: { passed: true }, recommendation: 'retain', action: 'retain' })
    const original = readFileSync(decision, 'utf8')
    mkdirSync(join(env, 'tmp'))
    expect((await close()).code).toBe(1)
    rmSync(join(env, 'tmp'), { recursive: true })
    expect((await close()).code).toBe(0)
    expect(readFileSync(decision, 'utf8')).toBe(original)
    file(join(env, 'retained.json'), { runId: 'other' })
    expect((await close()).code).toBe(1)
  })

  it('无会话标识时不回退到全局目录', async () => {
    vi.stubEnv('ZCODE_SESSION_ID', undefined)
    expect(await close()).toMatchObject({ code: 2, text: expect.stringContaining('会话') })
  })
})
