/**
 * [F-TESTSYS-01 T1 首片·返工] 校准门单测（自 test-run-root-reclaim.test.ts 按职责
 * 拆出——独审 FAIL「calibrated:false 仍放行删除」的返工红探针组）。
 *
 * 钉死语义：无有效校准记录（未校准）、仿冒（schema 不符）、替换（parent 与本轮
 * 实际父目录不符）、迟到（calibratedAt 晚于本轮创建）——即使回执/观察/工件全部
 * 合格也一律保留（零读取零归档零删除）；轮内符号链接=可疑，有界删除遇链接即
 * 中止整轮保留，链接与目标原样（不跟随）。校准记录本体的读取核验
 * （0600/常规文件/schema/字段/峰值下限形态）=loadCalibration，本组经直传记录
 * 对象钉 reclaimRound 的覆盖判定；两道闸（loadCalibration 校 record、
 * calibrationCovers 校 round 绑定）任一不过即保留。
 * 夹具=真实临时 fs（mkdtemp 轮根＋全合格工件），期望值逐字面内联；win32 早退。
 */
import { closeSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CLI_OBSERVED_SCHEMA,
  LEAF_REPORT_SCHEMA,
  RECEIPT_FILE,
  ROUND_SCHEMA,
  WORKER_OBSERVED_SCHEMA,
  WORKER_REPORT_SCHEMA,
  createRoundRoot,
  updateReceiptCliExit,
  writeJsonExclusive
} from '../utils/test-run-root.mjs'
import { CALIBRATION_SCHEMA, CALIBRATION_MARGIN, defaultCalibrationDir, loadCalibration } from '../utils/test-run-root-calibration.mjs'
import { reclaimRound } from '../utils/test-run-root-reclaim.mjs'
import type { RoundRoot } from '../utils/test-run-root.mjs'

const EXT4 = 0xef53
const statfsOk = (): { type: number; bsize: number; bavail: number } => ({ type: EXT4, bsize: 4096, bavail: 2_000_000 })

/** 实测口径：逐文件字节求和（与实现 measuredBytes 同口径） */
function measuredBytes(dir: string): number {
  let sum = 0
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, d.name)
    if (d.isDirectory()) sum += measuredBytes(full)
    else sum += readFileSync(full).length
  }
  return sum
}
/** 构建接地 fixture 原件并**实测**其字节（记录=实测值，不手算） */
function groundedFixture(home: string): { fixtureDir: string; measured: number } {
  const fixtureDir = join(home, 'fixture')
  const roundDir = join(fixtureDir, 't1run-ut-x')
  mkdirSync(roundDir, { recursive: true, mode: 0o700 })
  writeFileSync(join(roundDir, 'payload.bin'), Buffer.alloc(4084, 7))
  writeFileSync(join(roundDir, 'round-receipt.json'), JSON.stringify(groundedReceipt(), null, 2) + '\n', { mode: 0o600 })
  return { fixtureDir, measured: measuredBytes(fixtureDir) }
}
function groundedRecord(fixtureDir: string, measured: number, over: Record<string, unknown> = {}): Record<string, unknown> {
  const receipt = groundedReceipt()
  return {
    schema: CALIBRATION_SCHEMA,
    calibratedAt: '2025-12-01T00:00:00.000Z', // 早于原件创建签名时点（非迟到）
    parent: '/var/tmp',
    fsType: EXT4,
    peakBytes: measured,
    floorBytes: measured * CALIBRATION_MARGIN,
    node: 'v24.20.0',
    playwright: '1.62.1',
    scope: 'loader 单测夹具（真实字节实测自 fixture 原件）',
    fixtureDir,
    // [r5] 创建签名：runId+createdAt+dirs 与原件盘面回执同源（loader 逐项对账）
    rounds: [{ runId: receipt.runId, createdAt: receipt.createdAt, dirs: receipt.dirs, bytes: measured }],
    ...over
  }
}
/** 结构完整的轮回执形状（值=夹具标注；loader C2 要求区分实测轮原件与任意静态文件；
 *  [r5] createdAt+dirs=创建签名，记录 rounds[] 须与之一致否则不采信） */
function groundedReceipt(): Record<string, unknown> {
  return {
    schema: ROUND_SCHEMA,
    runId: 't1run-ut-x',
    createdAt: '2026-01-01T00:00:00.000Z',
    topology: 'host>cli>worker>leaf',
    slots: { cli: { role: 'cli' }, worker: { role: 'worker' }, leaf: { role: 'leaf' } },
    dirs: { tmp: { dev: 1, ino: 1 }, xdg: { dev: 1, ino: 2 }, observed: { dev: 1, ino: 3 }, proof: { dev: 1, ino: 4 }, logs: { dev: 1, ino: 5 } }
  }
}

const rounds: RoundRoot[] = []
const tempDirs: string[] = []

/** 逐层放开权限后删除（0500/只读夹具的自清理；不删不属于本测试的对象） */
function deepRemove(p: string): void {
  try {
    rmSync(p, { recursive: true, force: true })
    return
  } catch {
    chmodSync(p, 0o700)
  }
  rmSync(p, { recursive: true, force: true })
}

afterEach(() => {
  for (const r of rounds.splice(0)) {
    try {
      closeSync(r.fd)
    } catch {
      // 已关闭即免
    }
    deepRemove(r.root.path)
  }
  for (const d of tempDirs.splice(0)) deepRemove(d)
})

function freshDir(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(d)
  return d
}
function newRound(): RoundRoot {
  const parent = freshDir('t1-cal-ut-')
  // [返工②] 正控夹具=校准在场创建（floorSource=calibrated）：删除准入必须覆盖
  // 创建事实——未校准创建的轮任何校准对象都不得放行（见下方绕过反例）。
  const r = createRoundRoot({ parent, deps: { statfs: statfsOk }, floorBytes: 655_360, floorSource: 'calibrated' })
  if (!r.ok) throw new Error(`夹具轮根创建失败：${r.reason}`)
  rounds.push(r.round)
  return r.round
}

/** 未校准创建的轮（budget.calibrated=false——绕过反例的创建事实面） */
function newUncalibratedRound(): RoundRoot {
  const parent = freshDir('t1-cal-ut-')
  const r = createRoundRoot({ parent, deps: { statfs: statfsOk } })
  if (!r.ok) throw new Error(`夹具轮根创建失败：${r.reason}`)
  rounds.push(r.round)
  return r.round
}

/** 合格校准记录夹具（schema 单源=回收模块常量） */
function calFix(round: RoundRoot, over: Record<string, unknown> = {}): Record<string, unknown> {
  const parent = round.root.path.slice(0, round.root.path.length - round.runId.length - 1)
  return {
    schema: CALIBRATION_SCHEMA,
    calibratedAt: '2026-01-01T00:00:00.000Z',
    parent,
    fsType: round.budget.fsType,
    peakBytes: 65_536,
    floorBytes: 655_360,
    node: 'v24.20.0',
    playwright: '1.62.1',
    scope: '单测夹具：一次性轮单轮峰值×10 留量',
    ...over
  }
}

/** 全合格工件（身份闭合/tmp 归属/HOME 全部指向本轮；模拟三层真实正常退出盘面） */
function fabricateCompletion(round: RoundRoot): void {
  updateReceiptCliExit(round, { pid: 200, code: 0, signal: null, argv: ['pw', 'test'] })
  writeJsonExclusive(round.artifacts.cliObserved, {
    schema: CLI_OBSERVED_SCHEMA, role: 'cli', host: 200, code: 0,
    children: [{ registered: true, spawn: { pid: 300, args: ['node', 'workerProcessEntry.js'] }, exit: { code: 0, signal: null }, close: { code: 0, signal: null } }]
  })
  writeJsonExclusive(round.artifacts.workerObserved, {
    schema: WORKER_OBSERVED_SCHEMA, role: 'worker', host: 300, code: 0,
    children: [{ registered: true, spawn: { pid: 400, args: ['node', 'leaf.mjs'] }, exit: { code: 0, signal: null }, close: { code: 0, signal: null } }]
  })
  writeJsonExclusive(round.artifacts.workerReport, {
    schema: WORKER_REPORT_SCHEMA, runId: round.runId, nonce: round.nonce, role: 'worker',
    identity: { pid: 300, starttime: 311, bootId: 'boot' },
    tmp: { env: round.tmp.path, real: round.tmp.real }, home: round.home,
    leaf: { pid: 400, exit: { code: 0, signal: null }, close: { code: 0, signal: null }, reportPath: round.artifacts.leafReport },
    observedCount: 1
  })
  writeJsonExclusive(round.artifacts.leafReport, {
    schema: LEAF_REPORT_SCHEMA, runId: round.runId, nonce: round.nonce, role: 'leaf',
    identity: { pid: 400, starttime: 411, bootId: 'boot' },
    tmp: { env: round.tmp.path, real: round.tmp.real }, home: round.home,
    proofPath: round.artifacts.leafProof, proofBytes: 12
  })
  writeFileSync(round.artifacts.leafProof, 'leaf-proof\n')
  writeFileSync(round.artifacts.cliStdoutLog, '  1 passed (360ms)\n')
  writeFileSync(round.artifacts.cliStderrLog, '')
}

// 灰名单自检：本组不触碰 ROUND_SCHEMA 之外的路径面（防误删面恒为自有夹具轮根）
describe.skipIf(process.platform === 'win32')('校准门（未核实证据不自动开删除）', () => {
  it('未校准（无校准记录）→ 即使回执/工件全合格也保留，根完整', () => {
    const round = newRound()
    fabricateCompletion(round)
    const r = reclaimRound({ round, archiveDir: freshDir('t1-cal-arch-'), calibration: null })
    expect(r.status, '未校准绝不放行删除').toBe('retained')
    if (r.status === 'retained') expect(r.reasons.join('|')).toContain('未校准')
    expect(existsSync(join(round.root.path, RECEIPT_FILE))).toBe(true)
  })

  it('仿冒校准（schema 不符）→ 保留', () => {
    const round = newRound()
    fabricateCompletion(round)
    const r = reclaimRound({ round, archiveDir: freshDir('t1-cal-arch-'), calibration: calFix(round, { schema: 'fake/1' }) })
    expect(r.status).toBe('retained')
    if (r.status === 'retained') expect(r.reasons.join('|')).toContain('校准')
    expect(existsSync(round.root.path)).toBe(true)
  })

  it('替换校准（parent 与本轮实际父目录不符）→ 保留', () => {
    const round = newRound()
    fabricateCompletion(round)
    const r = reclaimRound({ round, archiveDir: freshDir('t1-cal-arch-'), calibration: calFix(round, { parent: '/elsewhere' }) })
    expect(r.status).toBe('retained')
    if (r.status === 'retained') expect(r.reasons.join('|')).toContain('校准')
    expect(existsSync(round.root.path)).toBe(true)
  })

  it('迟到校准（calibratedAt 晚于本轮创建）→ 保留', () => {
    const round = newRound()
    fabricateCompletion(round)
    const late = new Date(Date.parse(round.createdAt) + 60_000).toISOString()
    const r = reclaimRound({ round, archiveDir: freshDir('t1-cal-arch-'), calibration: calFix(round, { calibratedAt: late }) })
    expect(r.status).toBe('retained')
    if (r.status === 'retained') expect(r.reasons.join('|')).toContain('迟到')
    expect(existsSync(round.root.path)).toBe(true)
  })

  it('轮内符号链接拒删：有界删除遇链接即中止整轮保留，链接与目标原样', () => {
    const round = newRound()
    fabricateCompletion(round)
    const outside = join(freshDir('t1-cal-outside-'), 'victim.txt')
    writeFileSync(outside, 'do-not-touch')
    symlinkSync(outside, join(round.root.path, 'observed', 'danger-link'))
    const r = reclaimRound({ round, archiveDir: freshDir('t1-cal-arch-'), calibration: calFix(round) })
    expect(r.status, '轮内符号链接=可疑，中止删除整轮保留').toBe('retained')
    if (r.status === 'retained') expect(r.reasons.join('|')).toContain('符号链接')
    expect(readFileSync(outside, 'utf-8'), '链接目标原样（不跟随）').toBe('do-not-touch')
    expect(existsSync(join(round.root.path, 'observed', 'danger-link')), '链接本身原样').toBe(true)
  })

  it('[返工 r4 红/B] createdAt 单源不可采信：伪造回执 createdAt 早于校准仍被双源判定拒', () => {
    const round = newRound()
    fabricateCompletion(round)
    // 伪造盘面回执 createdAt 提前到校准时点之前（迟到判定若只读回执即被绕过）
    const disk = JSON.parse(readFileSync(join(round.root.path, RECEIPT_FILE), 'utf-8')) as Record<string, unknown>
    disk['createdAt'] = '2025-06-01T00:00:00.000Z'
    rmSync(join(round.root.path, RECEIPT_FILE))
    writeJsonExclusive(join(round.root.path, RECEIPT_FILE), disk)
    const archiveDir = freshDir('t1-cal-arch-')
    const r = reclaimRound({ round, archiveDir, calibration: calFix(round) })
    expect(r.status, 'createdAt 须与创建快照双源对账').toBe('retained')
    if (r.status === 'retained') expect(r.reasons.join('|')).toContain('createdAt')
    expect(existsSync(round.root.path)).toBe(true)
  })

  it('[返工 r4 红/C1] runId 路径逃逸（../）→ 不采信', () => {
    const home = freshDir('t1-cal-load-')
    const fixtureDir = join(home, 'fixture')
    mkdirSync(fixtureDir, { recursive: true, mode: 0o700 }) // 真实 fixtureDir 在场（通过存在性检查，逃逸成为唯一违规面）
    const evil = join(home, 'evil')
    mkdirSync(evil, { recursive: true, mode: 0o700 })
    writeFileSync(join(evil, 'payload.bin'), Buffer.alloc(4084, 7))
    writeFileSync(join(evil, 'round-receipt.json'), JSON.stringify(groundedReceipt(), null, 2) + '\n', { mode: 0o600 })
    const measured = measuredBytes(evil) // 记录字节=逃逸目标实测值（构造「仅靠路径逃逸即可通过」的反例）
    const recPath = join(home, 'rec.json')
    const rec = groundedRecord(fixtureDir, measured, { rounds: [{ runId: '../evil', bytes: measured }] })
    writeFileSync(recPath, JSON.stringify(rec, null, 2) + '\n', { mode: 0o600 })
    const r = loadCalibration(recPath)
    expect(r.ok, 'runId 含 ../ 须拒（路径逃逸）').toBe(false)
  })

  it('[返工 r4 红/C2] 空回执/缺回执的自证 fixture → 不采信（校准自证非通用放行）', () => {
    const home = freshDir('t1-cal-load-')
    const fixtureDir = join(home, 'fixture')
    const roundDir = join(fixtureDir, 't1run-ut-x')
    mkdirSync(roundDir, { recursive: true, mode: 0o700 })
    writeFileSync(join(roundDir, 'payload.bin'), Buffer.alloc(4084, 7))
    writeFileSync(join(roundDir, 'round-receipt.json'), '{\n}\n', { mode: 0o600 }) // 空回执自证
    const measured = measuredBytes(fixtureDir)
    const recPath = join(home, 'rec.json')
    writeFileSync(recPath, JSON.stringify(groundedRecord(fixtureDir, measured), null, 2) + '\n', { mode: 0o600 })
    const r = loadCalibration(recPath)
    expect(r.ok, '空回执自证须拒（区分实测轮原件与任意静态文件）').toBe(false)
  })

  it('[返工 r6 红/缺键] rounds 项缺 dirs 键（sig=undefined）→ loadCalibration 结构化拒绝、绝不裸抛', () => {
    const home = freshDir('t1-cal-load-')
    const fixtureDir = groundedFixture(home).fixtureDir
    const recPath = join(home, 'rec.json')
    const rec = groundedRecord(fixtureDir, measuredBytes(fixtureDir))
    const rounds = rec.rounds as Array<Record<string, unknown>>
    delete rounds[0]!.dirs // 缺 dirs 键（r5 实现此处 sig=undefined 绕过判空→sig[k] 裸抛 TypeError）
    writeFileSync(recPath, JSON.stringify(rec, null, 2) + '\n', { mode: 0o600 })
    let thrown = null
    let r = null
    try {
      r = loadCalibration(recPath)
    } catch (e) {
      thrown = e
    }
    expect(thrown, '正式入口不得裸抛（loader 必须结构化返回）').toBeNull()
    expect(r !== null && r.ok, '缺创建签名须结构化拒绝').toBe(false)
    if (r !== null && !r.ok) expect(r.reason).toContain('不采信')
  })

  it('[返工 r6 红/缺键] rounds 项为 null/字符串 → 结构化拒绝、绝不裸抛', () => {
    const home = freshDir('t1-cal-load-')
    const fixtureDir = groundedFixture(home).fixtureDir
    const recPath = join(home, 'rec.json')
    for (const bad of [null, 'not-an-object', 42]) {
      const rec = groundedRecord(fixtureDir, measuredBytes(fixtureDir))
      rec.rounds = [bad]
      writeFileSync(recPath, JSON.stringify(rec, null, 2) + '\n', { mode: 0o600 })
      let thrown = null
      let r = null
      try {
        r = loadCalibration(recPath)
      } catch (e) {
        thrown = e
      }
      expect(thrown, `rounds 项=${JSON.stringify(bad)} 不得裸抛`).toBeNull()
      expect(r !== null && r.ok, '形态不符须结构化拒绝').toBe(false)
    }
  })

  it('[返工 r5 红/C-签名] fixture 原件回执 dirs 与记录创建签名不一致 → 不采信', () => {
    const home = freshDir('t1-cal-load-')
    const { fixtureDir, measured } = groundedFixture(home)
    const recPath = join(home, 'rec.json')
    const fakeSig = { tmp: { dev: 9, ino: 9 }, xdg: { dev: 9, ino: 9 }, observed: { dev: 9, ino: 9 }, proof: { dev: 9, ino: 9 }, logs: { dev: 9, ino: 9 } }
    const rec = groundedRecord(fixtureDir, measured, { rounds: [{ runId: 't1run-ut-x', createdAt: '2026-01-01T00:00:00.000Z', dirs: fakeSig, bytes: measured }] })
    writeFileSync(recPath, JSON.stringify(rec, null, 2) + '\n', { mode: 0o600 })
    const r = loadCalibration(recPath)
    expect(r.ok, '创建签名（dirs 身份）与原件盘面回执不一致须拒').toBe(false)
    if (!r.ok) expect(r.reason).toContain('创建签名')
  })

  it('[返工 r5/B 补·r7 数据口径] 真实创建＜校准＜伪造回执：迟到门被伪造值穿过，仅双源拦下', () => {
    const round = newRound()
    fabricateCompletion(round)
    // [r7 口径] 以创建快照 round.createdAt 派生真实创建时间，构造时序：
    // 真实创建 < 校准 calibratedAt < 伪造回执 createdAt——校准真的晚于创建、
    // 回执伪造更晚：迟到门若只读回执即被伪造值穿过（校准早于伪造值=不迟到）；
    // 拦下只能来自双源门（回执 createdAt ≠ 创建快照 createdAt）。断言区分来源：
    // 必须点名「双源不一致」而非「迟到」。
    const createdMs = Date.parse(round.createdAt)
    expect(Number.isNaN(createdMs), '夹具前提：创建快照 createdAt 可解析').toBe(false)
    const calibratedAt = new Date(createdMs + 86_400_000).toISOString() // 真实创建 +1 天
    const forgedReceiptCreated = new Date(createdMs + 200 * 86_400_000).toISOString() // 真实创建 +200 天（更晚）
    const disk = JSON.parse(readFileSync(join(round.root.path, RECEIPT_FILE), 'utf-8')) as Record<string, unknown>
    disk['createdAt'] = forgedReceiptCreated
    rmSync(join(round.root.path, RECEIPT_FILE))
    writeJsonExclusive(join(round.root.path, RECEIPT_FILE), disk)
    const archiveDir = freshDir('t1-cal-arch-')
    const cal = calFix(round, { calibratedAt })
    const r = reclaimRound({ round, archiveDir, calibration: cal })
    expect(r.status, '伪造迟到方向同样保留').toBe('retained')
    if (r.status === 'retained') {
      // [r7 口径] 来源区分：双源理由（回执 createdAt ≠ 创建快照）必须在场且是
      // 决定性拦截；「迟到」信号系对伪造时间戳的如实评估（伪造值确实晚于校准），
      // 两者并发时保留判定仍由双源承载——若实现仅有迟到门，伪造值会穿过。
      expect(r.reasons.join('|'), '拦截来源必须是双源（非迟到门）').toContain('双源不一致')
    }
    expect(existsSync(round.root.path)).toBe(true)
  })

  it('[返工 r4 红/C3] fixtureDir 越出校准记录所在区（realpath 逃逸）→ 不采信', () => {
    const home = freshDir('t1-cal-load-')
    const recDir = join(home, 'calibration')
    mkdirSync(recDir, { recursive: true, mode: 0o700 })
    const outside = mkdtempSync(join(tmpdir(), 't1-cal-outside-')) // 记录区之外的任意目录
    const fixtureDir = join(outside, 'fixture')
    const roundDir = join(fixtureDir, 't1run-ut-x')
    mkdirSync(roundDir, { recursive: true, mode: 0o700 })
    writeFileSync(join(roundDir, 'payload.bin'), Buffer.alloc(4084, 7))
    writeFileSync(join(roundDir, 'round-receipt.json'), JSON.stringify(groundedReceipt(), null, 2) + '\n', { mode: 0o600 })
    const measured = measuredBytes(fixtureDir)
    const recPath = join(recDir, 'rec.json')
    writeFileSync(recPath, JSON.stringify(groundedRecord(fixtureDir, measured), null, 2) + '\n', { mode: 0o600 })
    const r = loadCalibration(recPath)
    expect(r.ok, 'fixtureDir 越出记录所在校准区须拒').toBe(false)
  })

  it('[返工②红] 校准对象绕不过未校准创建：budget.calibrated=false 的轮即使工件全合格＋形状合格校准对象也保留', () => {
    const round = newUncalibratedRound()
    expect(round.budget.calibrated, '夹具前提：创建快照 calibrated=false').toBe(false)
    fabricateCompletion(round)
    const r = reclaimRound({ round, archiveDir: freshDir('t1-cal-arch-'), calibration: calFix(round, { floorBytes: round.budget.floorBytes }) })
    expect(r.status, '任何 calibrated:false 不删——校准门必须覆盖创建事实').toBe('retained')
    if (r.status === 'retained') expect(r.reasons.join('|')).toContain('未校准')
    expect(existsSync(join(round.root.path, RECEIPT_FILE)), '根完整').toBe(true)
  })
})


// ── [返工 r3] loader 不得只查形状：校准记录必须锚定自有 fixture 原件的实测字节 ──
describe.skipIf(process.platform === 'win32')('loadCalibration 形状之外的事实核验（fixture 原件实测）', () => {

  it('接地记录（fixture 原件字节=实测、floor=实测峰值×留量）→ 采信', () => {
    const home = freshDir('t1-cal-load-')
    const { fixtureDir, measured } = groundedFixture(home)
    const recPath = join(home, 'rec.json')
    writeFileSync(recPath, JSON.stringify(groundedRecord(fixtureDir, measured), null, 2) + '\n', { mode: 0o600 })
    const ok = loadCalibration(recPath)
    expect(ok.ok, '接地记录应采信').toBe(true)
    expect(defaultCalibrationDir().includes('.cache')).toBe(true)
  })

  it('[返工 r3 红] fixture 原件实际字节与记录不符（原件被改）→ 不采信', () => {
    const home = freshDir('t1-cal-load-')
    const { fixtureDir, measured } = groundedFixture(home)
    writeFileSync(join(fixtureDir, 't1run-ut-x', 'extra.bin'), Buffer.alloc(4096, 1)) // 写入在记录之后：实际字节≠记录
    const recPath = join(home, 'rec.json')
    writeFileSync(recPath, JSON.stringify(groundedRecord(fixtureDir, measured), null, 2) + '\n', { mode: 0o600 })
    const r = loadCalibration(recPath)
    expect(r.ok, '只查形状=假绿；必须实测 fixture 原件字节').toBe(false)
    if (!r.ok) expect(r.reason).toContain('不采信')
  })

  it('[返工 r3 红] floor 与峰值×留量的确定性关系不符（任意填数）→ 不采信', () => {
    const home = freshDir('t1-cal-load-')
    const { fixtureDir, measured } = groundedFixture(home)
    const recPath = join(home, 'rec.json')
    writeFileSync(recPath, JSON.stringify(groundedRecord(fixtureDir, measured, { floorBytes: measured * 7 }), null, 2) + '\n', { mode: 0o600 })
    const r = loadCalibration(recPath)
    expect(r.ok, 'floor 必须等于峰值×既定留量倍数').toBe(false)
  })
})
