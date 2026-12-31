// [F-G0RECLAIM-01 G0.4] 真签发、独立父层、隔离短根。任何测试都不把实际槽根交给目录工具。
import {
  chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync,
  symlinkSync, writeFileSync
} from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { finishRound } from '../../utils/g0-finish.mjs'
import { encodeForSnapshot } from '../../utils/e2e-first-failure'
import { g0DirSig, g0SlotName } from '../../utils/g0-identity'
import { seedRound, file, json, wrapper } from './g0-evidence-fixture'

let root: string
vi.mock('../../utils/g0-locations.mjs', () => ({
  roundLocations: () => ({ project: join(root, 'repo'), archive: join(root, 'archive'), slots: join(root, 'slots') })
}))

async function fixture(mode = 'pass') {
  const round = await seedRound(root, mode, process.ppid)
  const source = round.grant.root.path
  const profile = join(source, 'tmp/profile')
  const data = join(profile, 'database')
  writeFileSync(data, '本轮私有内容')
  const grant = join(source, 'grant.json')
  const retained = join(source, 'retained.json')
  const registration = `${round.aDir}.json`
  chmodSync(registration, 0o600)
  const finish = () => {
    const result = finishRound(round.context, { wrapper })
    expect(result.action).toBe('retain')
    expect(result.check.idle).toBe(false)
    expect(existsSync(source)).toBe(true)
    expect(existsSync(join(round.dir, '../environment'))).toBe(false)
    expect(readFileSync(join(root, 'slots', g0SlotName(1), 'marker'), 'utf8')).toBe('旁槽')
    return result
  }
  return { ...round, finish, source, data, profile, receipt: grant, retained, registration }
}

type Fixture = Awaited<ReturnType<typeof fixture>>
function replace(path: string) {
  renameSync(path, join(root, 'first'))
  mkdirSync(path, { mode: 0o700 })
}

describe.skipIf(process.platform !== 'linux')('G0 本次签发与整槽归属（只读）', () => {
  beforeEach(() => {
    root = mkdtempSync('/tmp/g0st-')
    mkdirSync(join(root, 'repo/test-results'), { recursive: true })
    const other = join(root, 'slots', g0SlotName(1))
    mkdirSync(other, { recursive: true, mode: 0o700 })
    writeFileSync(join(other, 'marker'), '旁槽')
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    rmSync(root, { recursive: true, force: true })
  })

  it.each(['pass', 'unsealed', 'direct'])('%s：独立证明归属，不靠封账或 PID 消失，留存原判读', async (mode) => {
    const f = await fixture(mode)
    linkSync(f.data, join(f.profile, 'second'))
    const r = f.finish()
    expect(r.check).toEqual({ passed: true, complete: mode !== 'unsealed', persisted: true, interrupted: false, bound: true, idle: false })
    const decision = json(join(f.dir, 'decision.json'))
    expect(decision.action).toBe('retain')
    expect(decision.storage.tree.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(decision.storage.tree.files).toBeGreaterThan(0)
    expect(JSON.stringify(decision).includes(json(f.receipt).nonce)).toBe(false)
    expect(statSync(f.data).nlink).toBe(2)
  })

  it('直接启动：保全入口、确认逻辑和模块声明，归属核验不漏编译依赖', async () => {
    const f = await fixture('direct')
    const compiled = 'fixture-out-12345'
    const dir = join(f.aDir, compiled)
    mkdirSync(dir, { mode: 0o700 })
    writeFileSync(join(dir, 'entry.js'), "import './confirm-verify.js'")
    writeFileSync(join(dir, 'confirm-verify.js'), 'export {}')
    file(join(dir, 'package.json'), { type: 'module' })
    const result = f.finish()
    expect(result.check.complete).toBe(true)
    expect(result.check.bound, result.storage.reason).toBe(true)
    expect(readFileSync(join(f.dir, 'attempts', json(f.registration).attemptId, compiled, 'confirm-verify.js'), 'utf8')).toBe('export {}')
  })

  it.each(['同题重开', '跨题共用', '缺少尝试目录'])('%s：只认同一次用例中已登记的共用关系', async (mode) => {
    const f = await fixture()
    const second = '2'.repeat(32)
    const dir = join(f.grant.attempts.path, second)
    mkdirSync(dir, { mode: 0o700 })
    const sig = g0DirSig(dir)
    if (!sig.ok) throw new Error(sig.reason)
    file(`${dir}.json`, { ...json(f.registration), attemptDir: sig.value, attemptId: second })
    chmodSync(`${dir}.json`, 0o600)
    if (mode === '缺少尝试目录') renameSync(dir, join(root, 'unpaired'))
    else {
      const record = f.input.records[0]!
      const attachment = record.attachments[0]!
      const audit = JSON.parse(attachment.body!.toString('utf8'))
      const another = { ...audit.attempts[0], attemptId: second, launchId: 'L2' }
      if (mode === '同题重开') {
        audit.attempts.push(another)
        attachment.body = Buffer.from(JSON.stringify(audit))
      } else {
        const body = Buffer.from(JSON.stringify({ ...audit, caseId: 'other', attempts: [another] }))
        f.input.records.push({ ...record, testId: 'other', attachments: [{ ...attachment, body }] })
      }
      file(join(f.results, 'round-summary-input-latest.json'), encodeForSnapshot(f.input))
    }
    // 故意不补 T2 行；只核归属，不把新增的登记当作已封账。
    const result = f.finish()
    expect(result.check.complete).toBe(false)
    expect(result.check.bound).toBe(mode === '同题重开')
  })

  const faults: [string, (f: Fixture) => void, RegExp][] = [
    ['非本次签发', ({ dir }) => {
      const p = join(dir, 'issued.json')
      file(p, { ...json(p), callId: 'old' })
    }, /签发/],
    ['T2 换轮', ({ dir }) => {
      const p = join(dir, 'issued.json')
      const issued = json(p)
      file(p, { ...issued, t2: { ...issued.t2, runId: 'lr-20261220T000000-aaaaaa' } })
    }, /T2/],
    ['同槽替换', ({ source }) => replace(source), /根|槽/],
    ['tmp 被替换', ({ source }) => replace(join(source, 'tmp')), /tmp/],
    ['xdg 身份变化', ({ source }) => replace(join(source, 'xdg')), /xdg/],
    ['attempts 被替换', ({ source }) => replace(join(source, 'attempts')), /attempts/],
    ['槽根权限不符', ({ source }) => chmodSync(source, 0o750), /权限|根/],
    ['回执同文换 inode', ({ receipt }) => {
      renameSync(receipt, join(root, 'first'))
      writeFileSync(receipt, readFileSync(join(root, 'first')), { mode: 0o600 })
    }, /grant/],
    ['签发后原地篡改回执', ({ receipt }) => file(receipt, { ...json(receipt), nonce: '9'.repeat(32) }), /grant/],
    ['owner 启动时刻变更', ({ retained }) => {
      const doc = json(retained)
      file(retained, { ...doc, owner: { ...doc.owner, starttime: doc.owner.starttime + 1 } })
    }, /retained/],
    ['收口标记缺席', ({ retained }) => renameSync(retained, join(root, 'first')), /retained/],
    ['收口标记换同文', ({ retained }) => {
      renameSync(retained, join(root, 'first'))
      writeFileSync(retained, readFileSync(join(root, 'first')), { mode: 0o600 })
    }, /retained/],
    ['未确认收口', ({ dir }) => {
      const p = join(dir, 'retained.json')
      file(p, { ...json(p), retained: false })
    }, /留置/],
    ['登记夹换新', ({ aDir }) => replace(aDir), /attempt/],
    ['登记轮号有误', ({ registration }) => file(registration, { ...json(registration), runId: '8'.repeat(32) }), /登记/],
    ['profile 同名换新', ({ profile }) => replace(profile), /profile/],
    ['登记指向旁槽', ({ registration }) => {
      const doc = json(registration)
      file(registration, { ...doc, userData: { ...doc.userData, path: join(root, 'slots', g0SlotName(1)) } })
    }, /profile/],
    ['未知根对象', ({ source }) => writeFileSync(join(source, 'extra'), '异物'), /extra/],
    ['未登记 profile', ({ source }) => mkdirSync(join(source, 'tmp/unknown')), /unknown/],
    ['登记内未知原件', ({ aDir }) => writeFileSync(join(aDir, 'unknown.json'), '{}'), /unknown/],
    ['不能按预算豁免锁名', ({ profile }) => symlinkSync(root, join(profile, 'SingletonSocket')), /SingletonSocket/],
    ['外部硬链接', ({ data }) => linkSync(data, join(root, 'outside')), /硬链接/],
    ['旁槽同名替换', () => {
      const path = join(root, 'slots', g0SlotName(1))
      replace(path)
      writeFileSync(join(path, 'marker'), '旁槽')
    }, /旁槽/]
  ]
  it.each(faults)('%s：拒绝确认归属并保留检查原因', async (_, change, reason) => {
    const f = await fixture()
    change(f)
    const result = f.finish()
    expect(result.check.bound).toBe(false)
    expect(json(join(f.dir, 'decision.json')).storage?.reason).toMatch(reason)
  })
})

describe.skipIf(process.platform !== 'linux')('G0 隔离移存：低层排他换名不授予真实轮处置权', () => {
  it.each([
    ['整槽移出', 'ok', false, '原件'],
    ['已有空目标', 'EEXIST', true, '空'],
    ['竞争创建目标', 'EEXIST', true, '空'],
    ['跨盘', 'EXDEV', true, '无'],
    ['换名前同名目录替换', '核对失败', true, '无'],
    ['换名前同长内容变化', '核对失败', true, '无'],
    ['换名后内容变化', '核对失败', false, '变化'],
    ['同步失败', 'EIO', false, '原件'],
    ['重复执行', 'ENOENT', false, '原件']
  ] as const)('%s：检查源、目标和旁槽实物', (scenario, status, occupied, destination) => {
    const run = spawnSync('python3', ['-I', 'tests/unit/tools/g0-move-fixture.py', scenario], { encoding: 'utf8' })
    expect(run.status, run.stderr).toBe(0)
    expect(JSON.parse(run.stdout)).toEqual({ status, occupied, destination, side: '不动', evidence: '可读' })
  })
})
