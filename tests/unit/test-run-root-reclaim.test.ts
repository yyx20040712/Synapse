/**
 * [F-TESTSYS-01 T1 首片·返工 r4 拆件] tests/utils/test-run-root-reclaim.mjs 单测
 * 第二职责：归档先行/身份复核/条件回收的真实临时 fs 行为（删除准入纯逻辑组已拆至
 * test-run-root-eligibility.test.ts；校准门组在 test-run-root-calibration.test.ts）。
 *
 * 裁决锚（handoff-approved-execution.md 第 20 行）：假标记/符号链接/替换根/异主
 * 一律保留不碰；归档先行，归档失败不删；部分删除如实上报；[返工 r3/r4] 归档后
 * 根替换、枚举后子目录替换（原语执行中途注入缝）一律拒删且换入对象原样；回执
 * budget 伪造双源不一致必留。POSIX 专有用例（chmod/uid）win32 早退。
 */
import { chmodSync, closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CLI_OBSERVED_SCHEMA,
  LEAF_REPORT_SCHEMA,
  RECEIPT_FILE,
  RECLAIM_RECORD_SCHEMA,
  WORKER_OBSERVED_SCHEMA,
  WORKER_REPORT_SCHEMA,
  createRoundRoot,
  updateReceiptCliExit,
  writeJsonExclusive,
  removeTreeVerified
} from '../utils/test-run-root.mjs'
import { CALIBRATION_SCHEMA } from '../utils/test-run-root-calibration.mjs'
import { reclaimRound } from '../utils/test-run-root-reclaim.mjs'
import type { RoundRoot, VerifiedIdentity } from '../utils/test-run-root.mjs'

const EXT4 = 0xef53
const statfsOk = (): { type: number; bsize: number; bavail: number } => ({ type: EXT4, bsize: 4096, bavail: 2_000_000 })

const rounds: RoundRoot[] = []
const tempDirs: string[] = []

/** 逐层放开权限后删除（0500 卡删夹具的自清理；不删不属于本测试的对象） */
function deepRemove(p: string): void {
  try {
    rmSync(p, { recursive: true, force: true })
    return
  } catch {
    // 权限卡删 → 递归放开后重试
  }
  chmodTree(p)
  rmSync(p, { recursive: true, force: true })
}

function chmodTree(p: string): void {
  try {
    chmodSync(p, 0o700)
    for (const name of readdirSync(p)) {
      const full = join(p, name)
      if (lstatSync(full).isDirectory()) chmodTree(full)
      else chmodSync(full, 0o700)
    }
  } catch {
    // 消失/不可读即止（外层 rm 兜底）
  }
}

afterEach(() => {
  for (const r of rounds.splice(0)) {
    try {
      closeSync(r.fd)
    } catch {
      // 已关闭（reclaim 内部关闭）即跳过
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
  const parent = freshDir('t1-rm-ut-')
  // [返工②] 正控夹具=校准在场创建：删除准入覆盖创建事实（calibrated:false 不删）
  const r = createRoundRoot({ parent, deps: { statfs: statfsOk }, floorBytes: 655_360, floorSource: 'calibrated' })
  if (!r.ok) throw new Error(`夹具轮根创建失败：${r.reason}`)
  rounds.push(r.round)
  return r.round
}


describe.skipIf(process.platform === 'win32')('归档与回收（archiveRoundEvidence/reclaimRound——归档先行、身份复核、条件删除；win32 平台守卫拒绝，not_run）', () => {
  /** 按真实轮根动态构建合格工件（身份闭合/tmp 归属/HOME 全部指向本轮） */
  function buildArtifacts(round: RoundRoot): Record<string, unknown>[] {
    return [
      { schema: CLI_OBSERVED_SCHEMA, role: 'cli', host: 200, code: 0, children: [{ registered: true, spawn: { pid: 300, args: ['node', 'workerProcessEntry.js'] }, exit: { code: 0, signal: null }, close: { code: 0, signal: null } }] },
      { schema: WORKER_OBSERVED_SCHEMA, role: 'worker', host: 300, code: 0, children: [{ registered: true, spawn: { pid: 400, args: ['node', 'leaf.mjs'] }, exit: { code: 0, signal: null }, close: { code: 0, signal: null } }] },
      {
        schema: WORKER_REPORT_SCHEMA,
        runId: round.runId,
        nonce: round.nonce,
        role: 'worker',
        identity: { pid: 300, starttime: 311, bootId: 'boot' },
        tmp: { env: round.tmp.path, real: round.tmp.real },
        home: round.home,
        leaf: { pid: 400, exit: { code: 0, signal: null }, close: { code: 0, signal: null }, reportPath: round.artifacts.leafReport },
        observedCount: 1
      },
      {
        schema: LEAF_REPORT_SCHEMA,
        runId: round.runId,
        nonce: round.nonce,
        role: 'leaf',
        identity: { pid: 400, starttime: 411, bootId: 'boot' },
        tmp: { env: round.tmp.path, real: round.tmp.real },
        home: round.home,
        proofPath: round.artifacts.leafProof,
        proofBytes: 12
      }
    ]
  }

  /** 在真实轮根内布设全套合格工件（模拟三层真实正常退出后的盘面） */
  function fabricateCompletion(round: RoundRoot): void {
    updateReceiptCliExit(round, { pid: 200, code: 0, signal: null, argv: ['pw', 'test'] })
    const [cliObserved, workerObserved, workerReport, leafReport] = buildArtifacts(round)
    writeJsonExclusive(round.artifacts.cliObserved, cliObserved)
    writeJsonExclusive(round.artifacts.workerObserved, workerObserved)
    writeJsonExclusive(round.artifacts.workerReport, workerReport)
    writeJsonExclusive(round.artifacts.leafReport, leafReport)
    writeFileSync(round.artifacts.leafProof, 'leaf-proof\n')
    writeFileSync(round.artifacts.cliStdoutLog, '  1 passed (360ms)\n')
    writeFileSync(round.artifacts.cliStderrLog, '')
  }

  /** 合格校准记录夹具（返工：删除须经校准门；schema 单源=回收模块常量） */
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

  it('正控回收：校准在场→归档先行→身份复核→根删除→归档含全部工件与 reclaim 记录', () => {
    const round = newRound()
    fabricateCompletion(round)
    const archiveDir = freshDir('t1-rm-arch-')
    const r = reclaimRound({ round, archiveDir, calibration: calFix(round) })
    expect(r.status).toBe('reclaimed')
    if (r.status !== 'reclaimed') return
    expect(existsSync(round.root.path)).toBe(false)
    const archivePath = join(archiveDir, round.runId)
    const copied = readdirSync(archivePath).sort()
    expect(copied).toContain(RECEIPT_FILE)
    expect(copied).toContain('cli-observed-children.json')
    expect(copied).toContain('worker-observed-children.json')
    expect(copied).toContain('worker-report.json')
    expect(copied).toContain('leaf-report.json')
    expect(copied).toContain('leaf-proof.txt')
    expect(copied).toContain('cli-stdout.log')
    const receiptCopy = JSON.parse(readFileSync(join(archivePath, RECEIPT_FILE), 'utf-8')) as Record<string, unknown>
    expect(receiptCopy['runId']).toBe(round.runId)
    const record = JSON.parse(readFileSync(join(archivePath, 'reclaim.json'), 'utf-8')) as Record<string, unknown>
    expect(record['schema']).toBe(RECLAIM_RECORD_SCHEMA)
    expect(record['rootPath']).toBe(round.root.path)
  })

  it('回执缺失/假标记/替换根/异主 → 一律保留且根完整', () => {
    // 回执缺失（spawn 前崩溃形态）
    const r1 = newRound()
    rmSync(join(r1.root.path, RECEIPT_FILE))
    const a1 = freshDir('t1-rm-arch-')
    expect(reclaimRound({ round: r1, archiveDir: a1, calibration: calFix(r1) }).status).toBe('retained')
    expect(existsSync(r1.root.path)).toBe(true)
    // 假标记（盘上回执 schema 被换）
    const r2 = newRound()
    rmSync(join(r2.root.path, RECEIPT_FILE))
    writeJsonExclusive(join(r2.root.path, RECEIPT_FILE), { schema: 'fake/1', runId: r2.runId })
    expect(reclaimRound({ round: r2, archiveDir: freshDir('t1-rm-arch-'), calibration: calFix(r2) }).status).toBe('retained')
    expect(existsSync(r2.root.path)).toBe(true)
    // 替换根（同路径新建目录：创建时 fd 锚定的 ino 与盘面失配；工件齐全仍不放行）
    const r3 = newRound()
    fabricateCompletion(r3)
    const receiptCopy = readFileSync(join(r3.root.path, RECEIPT_FILE), 'utf-8')
    const [c3, w3, wr3, l3] = buildArtifacts(r3)
    rmSync(r3.root.path, { recursive: true })
    mkdirSync(join(r3.root.path, 'observed'), { recursive: true, mode: 0o700 })
    mkdirSync(join(r3.root.path, 'proof'), { recursive: true, mode: 0o700 })
    mkdirSync(join(r3.root.path, 'logs'), { recursive: true, mode: 0o700 })
    writeFileSync(join(r3.root.path, RECEIPT_FILE), receiptCopy)
    writeJsonExclusive(join(r3.root.path, 'observed', 'cli-observed-children.json'), c3)
    writeJsonExclusive(join(r3.root.path, 'observed', 'worker-observed-children.json'), w3)
    writeJsonExclusive(join(r3.root.path, 'observed', 'worker-report.json'), wr3)
    writeJsonExclusive(join(r3.root.path, 'observed', 'leaf-report.json'), l3)
    writeFileSync(join(r3.root.path, 'proof', 'leaf-proof.txt'), 'leaf-proof\n')
    writeFileSync(join(r3.root.path, 'logs', 'cli-stdout.log'), '  1 passed\n')
    writeFileSync(join(r3.root.path, 'logs', 'cli-stderr.log'), '')
    const res3 = reclaimRound({ round: r3, archiveDir: freshDir('t1-rm-arch-'), calibration: calFix(r3) })
    expect(res3.status).toBe('retained')
    if (res3.status === 'retained') expect(res3.reasons.join('|')).toContain('身份')
    expect(existsSync(r3.root.path)).toBe(true)
    // 异主（selfUid 注入为非本进程 uid）
    const r4 = newRound()
    fabricateCompletion(r4)
    expect(reclaimRound({ round: r4, archiveDir: freshDir('t1-rm-arch-'), calibration: calFix(r4), selfUid: (typeof process.getuid === 'function' ? process.getuid() : 0) + 1 }).status).toBe('retained')
    expect(existsSync(r4.root.path)).toBe(true)
  })

  it('符号链接根不碰：保留且链接目标内容原样（fd 保持开——锚定面不提前拆）', () => {
    if (process.platform === 'win32') return
    const round = newRound()
    fabricateCompletion(round)
    // [返工③缺陷修正] 不再预先 closeSync(round.fd)：fd 是身份锚，提前关闭会把
    // 用例退化成「fd 不可用」路径而非「符号链接拒识」路径；关闭交由 reclaim finally。
    const target = join(freshDir('t1-rm-target-'), 'real-dir')
    mkdirSync(target, { recursive: true })
    writeFileSync(join(target, 'precious.txt'), 'keep')
    rmSync(round.root.path, { recursive: true })
    symlinkSync(target, round.root.path)
    const r = reclaimRound({ round, archiveDir: freshDir('t1-rm-arch-'), calibration: calFix(round) })
    expect(r.status).toBe('retained')
    expect(readFileSync(join(target, 'precious.txt'), 'utf-8')).toBe('keep')
  })

  it('归档失败不删：归档路径被文件占据时整轮保留', () => {
    const round = newRound()
    fabricateCompletion(round)
    const blocked = join(freshDir('t1-rm-block-'), 'blocked')
    writeFileSync(blocked, 'file occupies the archive path')
    const r = reclaimRound({ round, archiveDir: blocked, calibration: calFix(round) })
    expect(r.status).toBe('retained')
    if (r.status === 'retained') expect(r.reasons.join('|')).toContain('归档')
    expect(existsSync(join(round.root.path, RECEIPT_FILE))).toBe(true)
  })

  it('部分删除如实上报：卡删条目保留、归档证据已在', () => {
    if (process.platform === 'win32') return
    const round = newRound()
    fabricateCompletion(round)
    const stuck = join(round.root.path, 'observed', 'stuck-x')
    mkdirSync(stuck)
    writeFileSync(join(stuck, 'inner.txt'), 'x')
    chmodSync(stuck, 0o500)
    const archiveDir = freshDir('t1-rm-arch-')
    const r = reclaimRound({ round, archiveDir, calibration: calFix(round) })
    expect(r.status).toBe('retained')
    if (r.status === 'retained') {
      expect(r.partial).toBe(true)
      expect(r.remaining, '残留清单如实（根级仍存 observed）').toContain('observed')
      expect(existsSync(join(stuck, 'inner.txt')), '卡删条目原样').toBe(true)
    }
    expect(existsSync(join(archiveDir, round.runId, RECEIPT_FILE)), '删除前证据已归档').toBe(true)
  })

  it('不合格回执直接保留：证据文件缺一即不删（回执缺档负控）', () => {
    const round = newRound()
    updateReceiptCliExit(round, { pid: 200, code: 0, signal: null, argv: [] })
    const archiveDir = freshDir('t1-rm-arch-')
    const r = reclaimRound({ round, archiveDir, calibration: calFix(round) })
    expect(r.status).toBe('retained')
    if (r.status === 'retained') expect(r.reasons.length).toBeGreaterThan(0)
    expect(existsSync(join(round.root.path, RECEIPT_FILE))).toBe(true)
  })

  it('并行/历史不互删：回收 A 不动 B 与外来目录；随后回收 B 各自清零', () => {
    const parent = freshDir('t1-rm-par-')
    const mk = (): RoundRoot => {
      const r = createRoundRoot({ parent, deps: { statfs: statfsOk }, floorBytes: 655_360, floorSource: 'calibrated' })
      if (!r.ok) throw new Error('夹具创建失败')
      rounds.push(r.round)
      return r.round
    }
    const a = mk()
    const b = mk()
    const foreign = join(parent, 't1run-foreign-keep')
    mkdirSync(foreign, { mode: 0o700 })
    writeFileSync(join(foreign, 'keep.txt'), 'foreign')
    fabricateCompletion(a)
    fabricateCompletion(b)
    const archiveDir = freshDir('t1-rm-arch-')
    expect(reclaimRound({ round: a, archiveDir, calibration: calFix(a) }).status).toBe('reclaimed')
    expect(existsSync(b.root.path)).toBe(true)
    expect(existsSync(join(foreign, 'keep.txt'))).toBe(true)
    expect(reclaimRound({ round: b, archiveDir, calibration: calFix(b) }).status).toBe('reclaimed')
    expect(existsSync(a.root.path)).toBe(false)
    expect(existsSync(join(foreign, 'keep.txt'))).toBe(true)
    expect(readdirSync(parent)).toEqual(['t1run-foreign-keep'])
  })


  it('[返工 r4 红/D1] 原语执行中途根替换（onLevel 注入缝）：换入他人文件不删、漂移即中止', () => {
    const round = newRound()
    fabricateCompletion(round)
    const outside = join(freshDir('t1-rm-swap-'), 'victim.txt')
    writeFileSync(outside, 'do-not-touch')
    const archiveDir = freshDir('t1-rm-arch-')
    const r = reclaimRound({
      round,
      archiveDir,
      calibration: calFix(round),
      deps: {
        // [r4] 注入缝=onLevel（原语每层枚举后回调）：根层枚举完成后、逐项操作前
        // 把根整目录同名换新并塞入他人文件——真原语继续执行，逐操作前父绑定再核
        // 必须在此判定漂移并中止（不是委托前换入的旧形态）。
        removeTree: (p: string, fd: number, expected: VerifiedIdentity, knownDirs?: Record<string, VerifiedIdentity>) =>
          removeTreeVerified(p, fd, expected, knownDirs, (dir) => {
            rmSync(dir, { recursive: true })
            mkdirSync(dir, { mode: 0o700 })
            writeFileSync(join(dir, 'victim.txt'), 'do-not-touch')
          })
      }
    })
    expect(r.status, '执行中途根替换=路径↔fd 漂移，须中止').toBe('retained')
    if (r.status === 'retained') expect(r.reasons.join('|')).toContain('漂移')
    expect(readFileSync(outside, 'utf-8'), '窗口内换入的他人文件原样').toBe('do-not-touch')
  })

  it('[返工 r5 红/D-file] 枚举后同名文件换入：round-receipt.json 被换新（ino 失配）→ 拒删且换入文件原样', () => {
    const round = newRound()
    fabricateCompletion(round)
    const archiveDir = freshDir('t1-rm-arch-')
    const r = reclaimRound({
      round,
      archiveDir,
      calibration: calFix(round),
      deps: {
        // [r5] 注入缝=onLevel：根层枚举完成后、逐项 unlink 前，把枚举在案的
        // round-receipt.json 同名换新（不同内容）——身份快照对账必须中止。
        removeTree: (p: string, fd: number, expected: VerifiedIdentity, knownDirs?: Record<string, VerifiedIdentity>) =>
          removeTreeVerified(p, fd, expected, knownDirs, (dir) => {
            if (dir === p) {
              rmSync(join(dir, 'round-receipt.json'))
              writeFileSync(join(dir, 'round-receipt.json'), 'swapped-in-content', { mode: 0o600 })
            }
          })
      }
    })
    expect(r.status, '枚举后同名换入=身份快照失配，须中止').toBe('retained')
    if (r.status === 'retained') expect(r.reasons.join('|')).toContain('枚举')
    expect(readFileSync(join(round.root.path, 'round-receipt.json'), 'utf-8'), '换入文件本身原样未损').toBe('swapped-in-content')
  })

  it('[返工 r5 红/D-extra] 白名单外子目录枚举后同名换入：extra-x 换新不删（白名单外不删）', () => {
    const round = newRound()
    fabricateCompletion(round)
    // 未记入 knownDirs 的白名单外子目录（轮内真实存在的 pw-results 同类形态）
    const extra = join(round.root.path, 'extra-x')
    mkdirSync(join(extra, 'inner'), { recursive: true, mode: 0o700 })
    writeFileSync(join(extra, 'inner', 'victim.txt'), 'do-not-touch')
    const archiveDir = freshDir('t1-rm-arch-')
    const r = reclaimRound({
      round,
      archiveDir,
      calibration: calFix(round),
      deps: {
        removeTree: (p: string, fd: number, expected: VerifiedIdentity, knownDirs?: Record<string, VerifiedIdentity>) =>
          removeTreeVerified(p, fd, expected, knownDirs, (dir) => {
            if (dir === p) {
              rmSync(extra, { recursive: true })
              mkdirSync(extra, { mode: 0o700 })
              writeFileSync(join(extra, 'victim2.txt'), 'do-not-touch')
            }
          })
      }
    })
    expect(r.status, '白名单外子目录换新=枚举后失配，须中止').toBe('retained')
    if (r.status === 'retained') expect(r.reasons.join('|')).toContain('枚举')
    expect(readFileSync(join(extra, 'victim2.txt'), 'utf-8'), '换入对象本身原样未损').toBe('do-not-touch')
  })

  it('[返工 r4 红/D2] 原语执行中途子目录替换（onLevel 注入缝）：observed/ 换新不删', () => {
    const round = newRound()
    fabricateCompletion(round)
    const outside = join(freshDir('t1-rm-swap2-'), 'victim.txt')
    writeFileSync(outside, 'do-not-touch')
    const archiveDir = freshDir('t1-rm-arch-')
    const r = reclaimRound({
      round,
      archiveDir,
      calibration: calFix(round),
      deps: {
        // [r4] 注入缝=onLevel：根层枚举后换掉创建记录在案的 observed/（同名新目录
        // 塞他人文件）——下降时 knownDirs 创建身份对账必须中止（非委托前换入）。
        removeTree: (p: string, fd: number, expected: VerifiedIdentity, knownDirs?: Record<string, VerifiedIdentity>) =>
          removeTreeVerified(p, fd, expected, knownDirs, (dir) => {
            if (dir === p) {
              rmSync(join(dir, 'observed'), { recursive: true })
              mkdirSync(join(dir, 'observed'), { mode: 0o700 })
              writeFileSync(join(dir, 'observed', 'victim.txt'), 'do-not-touch')
            }
          })
      }
    })
    expect(r.status, '子目录须绑定创建记录身份（下降时对账）').toBe('retained')
    if (r.status === 'retained') expect(r.reasons.join('|')).toContain('枚举后')
    expect(readFileSync(outside, 'utf-8'), '窗口内换入的他人文件原样').toBe('do-not-touch')
  })

  it('[返工②红] 改写回执 budget 为 calibrated 仍被拒：创建内存快照未校准=双源不一致', () => {
    // 未校准创建的轮（创建内存 round.budget.calibrated=false）
    const parent = freshDir('t1-rm-forge-')
    const created = createRoundRoot({ parent, deps: { statfs: statfsOk } })
    if (!created.ok) throw new Error('夹具创建失败')
    rounds.push(created.round)
    const round = created.round
    expect(round.budget.calibrated, '夹具前提：创建快照 calibrated=false').toBe(false)
    fabricateCompletion(round)
    // 伪造盘面回执：budget 改写为 calibrated（其余字段原样保留）
    const disk = JSON.parse(readFileSync(join(round.root.path, RECEIPT_FILE), 'utf-8')) as Record<string, unknown>
    const parentDir = round.root.path.slice(0, round.root.path.length - round.runId.length - 1)
    disk['budget'] = { ...round.budget, calibrated: true, floorSource: 'calibrated', floorBytes: 655_360 }
    rmSync(join(round.root.path, RECEIPT_FILE))
    writeJsonExclusive(join(round.root.path, RECEIPT_FILE), disk)
    const archiveDir = freshDir('t1-rm-arch-')
    const cal = calFix(round, { parent: parentDir, fsType: round.budget.fsType, floorBytes: 655_360 })
    const r = reclaimRound({ round, archiveDir, calibration: cal })
    expect(r.status, '回执可写=不可单源采信；双源不一致必须保留').toBe('retained')
    if (r.status === 'retained') expect(r.reasons.join('|')).toContain('未校准')
    expect(existsSync(join(round.root.path, RECEIPT_FILE)), '根完整').toBe(true)
  })

  it('[返工③红] 晚子目录替换：observed/ 被同名换新（ino 失配）→ 保留且新目录内容不删', () => {
    const round = newRound()
    fabricateCompletion(round)
    // 迟到替换：根不变、子目录整目录换新（证据面原样重写——只破坏创建时目录身份）
    rmSync(join(round.root.path, 'observed'), { recursive: true })
    mkdirSync(join(round.root.path, 'observed'), { mode: 0o700 })
    const [c, w, wr, l] = buildArtifacts(round)
    writeJsonExclusive(join(round.root.path, 'observed', 'cli-observed-children.json'), c)
    writeJsonExclusive(join(round.root.path, 'observed', 'worker-observed-children.json'), w)
    writeJsonExclusive(join(round.root.path, 'observed', 'worker-report.json'), wr)
    writeJsonExclusive(join(round.root.path, 'observed', 'leaf-report.json'), l)
    const archiveDir = freshDir('t1-rm-arch-')
    const r = reclaimRound({ round, archiveDir, calibration: calFix(round) })
    expect(r.status, '子目录身份不在创建记录内=不可删').toBe('retained')
    if (r.status === 'retained') expect(r.reasons.join('|')).toContain('子目录')
    expect(existsSync(join(round.root.path, 'observed', 'worker-report.json')), '换新子目录内容不删').toBe(true)
  })

  it('工件相对路径分段永不进 synapse- 前缀（真实盘面复核）', () => {
    const round = newRound()
    const rel = round.artifacts.leafProof.slice(round.root.path.length + sep.length)
    for (const seg of rel.split(sep)) expect(seg.startsWith('synapse-')).toBe(false)
  })
  // 返工红探针（校准门＋轮内链接拒删）按职责拆至 test-run-root-calibration.test.ts
})