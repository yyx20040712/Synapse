/**
 * [F-TESTSYS-01 T1 首片] 真实进程链测试：scripts/run-test-round.mjs 一次性轮
 * （真实 PW CLI：node --require host-observer → playwright/cli.js test
 * --config=playwright.t1-round.config.ts → 单 worker → 单 Node 叶子）。
 *
 * launch-free：零 Electron、零 Xvfb、零 DBus（叶子是纯 Node 进程）；不在默认
 * e2e 收集面（默认门 testDir=tests/e2e；本目录只被 playwright.t1-round.config.ts
 * 的 *.t1-spec.ts 收集，vitest 只收集本 *.test.ts）。Windows 跳过（本片
 * Linux-only，runner 对非 linux 显式非零）。
 *
 * 断言退出码与实际执行数（AGENTS 测试纪律）：'1 passed'＋用例标题＋worker/leaf
 * 回执工件齐备＋tmp 归属/HOME 不变三层闭合；归档走测试自有 --archive-dir 夹具，
 * 不触真实 ~/.cache；正常轮当轮清零（/var/tmp 无 t1run- 残留）。
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statfsSync, writeFileSync } from 'node:fs'
import { Buffer } from 'node:buffer'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { CALIBRATION_MARGIN, loadCalibration } from '../../utils/test-run-root-calibration.mjs'
import { ROUND_SCHEMA } from '../../utils/test-run-root.mjs'

const REPO = resolve(process.cwd())
const RUNNER = join(REPO, 'scripts', 'run-test-round.mjs')
const CANDIDATE = '/var/tmp'
const SPEC_TITLE = 'T1 轮：真实 PW worker 携单 Node 叶子在私有 TMP 执行'

const keptDirs: string[] = []
const keptChildren: ChildProcess[] = []

afterAll(() => {
  for (const c of keptChildren.splice(0)) c.kill()
  for (const d of keptDirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function freshArchive(): string {
  const d = mkdtempSync(join(tmpdir(), 't1-chain-arch-'))
  keptDirs.push(d)
  return d
}

interface RunResult {
  code: number | null
  signal: string | null
  stdout: string
  stderr: string
}

function runRunner(args: string[], envOver: NodeJS.ProcessEnv = {}): Promise<RunResult> {
  return new Promise((res, rej) => {
    const c = spawn(process.execPath, [RUNNER, ...args], { cwd: REPO, env: { ...process.env, ...envOver }, stdio: ['ignore', 'pipe', 'pipe'] })
    keptChildren.push(c)
    let out = ''
    let err = ''
    c.stdout?.on('data', (d: Buffer) => {
      out += String(d)
    })
    c.stderr?.on('data', (d: Buffer) => {
      err += String(d)
    })
    c.on('error', rej)
    c.on('exit', (code, signal) => res({ code, signal, stdout: out, stderr: err }))
  })
}

/** runner 约定：stdout 最后一行=机器可读结果 JSON */
function resultOf(r: RunResult): Record<string, unknown> {
  const lines = r.stdout.trim().split('\n')
  const last = lines[lines.length - 1] ?? ''
  return JSON.parse(last) as Record<string, unknown>
}

/** 物理候选区的 t1run- 轮集合（含校准原件轮等合法留置——校准记录在档）。
 * [返工] 「清零」语义=真实运行前后轮集合不变（不新增残留），不再断言全空：
 * 校准原件轮按裁决留置不删（t1-rework-calibration.log 在档）。 */
function residue(): string[] {
  return readdirSync(CANDIDATE).filter((n) => n.startsWith('t1run-')).sort()
}

interface JsonRec {
  [k: string]: unknown
}
function readArchiveJson(archiveDir: string, runId: string, name: string): JsonRec {
  return JSON.parse(readFileSync(join(archiveDir, runId, name), 'utf-8')) as JsonRec
}

describe.runIf(process.platform === 'linux')('T1 首片真实进程链（runner→真实 PW CLI→单 worker→单叶子）', () => {
  // [返工④] 校准自备：链测自带隔离 HOME 与校准记录（不依赖本机 ~/.cache 缓存，
  // 干净环境可复现）；负例=无校准记录的隔离 HOME（runner 按设计 exit 4 保留）。
  function buildCalibratedHome(): string {
    const home = mkdtempSync(join(tmpdir(), 't1-chain-home-'))
    const calDir = join(home, '.cache', 'synapse-test-rounds', 'calibration')
    // [返工 r3] 接地记录：fixture 原件真实写入后**实测**字节，rounds[].bytes=实测值、
    // peak=max、floor=peak×CALIBRATION_MARGIN——loader 对 fixture 原件逐项实测对账，
    // 非实测 JSON 填数不再被采信（与本机实测校准原件 22:53 会话同口径）。
    const fixtureDir = join(calDir, 'fixture')
    const fixtureRound = join(fixtureDir, 't1run-chain-fixture-x')
    mkdirSync(fixtureRound, { recursive: true, mode: 0o700 })
    writeFileSync(join(fixtureRound, 'payload.bin'), Buffer.alloc(4400, 7))
    // 结构完整真轮回执（loader r4 拒绝空回执自证——值=夹具标注，结构=ROUND_SCHEMA+三槽+dirs）
    const fixtureReceipt = { schema: ROUND_SCHEMA, runId: 't1run-chain-fixture-x', createdAt: new Date().toISOString(), topology: 'host>cli>worker>leaf', slots: { cli: { role: 'cli' }, worker: { role: 'worker' }, leaf: { role: 'leaf' } }, dirs: { tmp: { dev: 1, ino: 1 }, xdg: { dev: 1, ino: 2 }, observed: { dev: 1, ino: 3 }, proof: { dev: 1, ino: 4 }, logs: { dev: 1, ino: 5 } } }
    writeFileSync(
      join(fixtureRound, 'round-receipt.json'),
      JSON.stringify(fixtureReceipt, null, 2) + '\n',
      { mode: 0o600 }
    )
    let measured = 0
    const walkBytes = (d: string): number => {
      let sum = 0
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const full = join(d, e.name)
        if (e.isDirectory()) sum += walkBytes(full)
        else sum += readFileSync(full).length
      }
      return sum
    }
    measured = walkBytes(fixtureDir)
    const record = {
      schema: 'synapse-t1-calibration/1',
      calibratedAt: new Date().toISOString(),
      parent: CANDIDATE,
      fsType: statfsSync(CANDIDATE).type,
      peakBytes: measured,
      floorBytes: measured * CALIBRATION_MARGIN,
      node: process.version,
      playwright: 'chain-fixture',
      scope: '链测复现夹具：校准锚定自有 fixture 原件实测字节（loader r3 逐项对账）；实测校准原件=本机 t1run-20261202T14532x 三轮＋A/t1-rework-calibration.log',
      fixtureDir,
      rounds: [{ runId: 't1run-chain-fixture-x', createdAt: fixtureReceipt.createdAt, dirs: fixtureReceipt.dirs, bytes: measured }]
    }
    writeFileSync(join(calDir, 'rounds-calibration.json'), JSON.stringify(record, null, 2) + '\n', { mode: 0o600 })
    // 写后自证：loader 必须采信（防夹具自身形状/实测口径漂移呈假绿）
    const check = loadCalibration(join(calDir, 'rounds-calibration.json'))
    if (!check.ok) throw new Error(`链测校准夹具未通过 loader：${check.reason}`)
    return home
  }
  function buildBareHome(): string {
    const home = mkdtempSync(join(tmpdir(), 't1-chain-bare-'))
    mkdirSync(join(home, '.cache'), { recursive: true, mode: 0o700 })
    return home
  }

  it('正控首次可建：实际执行 1 例、三层全真实正常退出、回执闭合、当轮清零、归档齐备', async () => {
    const archiveDir = freshArchive()
    const residueBefore = residue()
    const r = await runRunner(['--archive-dir', archiveDir], { HOME: buildCalibratedHome() })
    expect(r.code, `runner 应退出 0（stderr 尾部：${r.stderr.slice(-400)}）`).toBe(0)
    const result = resultOf(r)
    expect(result['mode']).toBe('run')
    expect(result['exit']).toBe(0)
    expect(result['reclaim']).toBe('reclaimed')
    const runId = result['runId'] as string
    expect(runId).toBeTruthy()
    // 当轮清零：本轮不新增残留（轮集合与跑前一致——校准原件轮合法留置）
    expect(residue()).toEqual(residueBefore)
    // 归档齐备且可解析（回执/两侧观察/两份报告/证明/CLI 输出）
    const receipt = readArchiveJson(archiveDir, runId, 'round-receipt.json')
    expect(receipt['topology']).toBe('host>cli>worker>leaf')
    const slots = receipt['slots'] as JsonRec
    expect((slots['cli'] as JsonRec)['exit']).toEqual({ code: 0, signal: null })
    expect((slots['cli'] as JsonRec)['spawned']).toBe(true)
    expect((receipt['budget'] as JsonRec)['floorSource']).toBe('calibrated') // 校准在场：预算下限取校准记录值且来源如实落盘
    expect(((receipt['budget'] as JsonRec)['calibrated'] as boolean)).toBe(true)
    const cliObserved = readArchiveJson(archiveDir, runId, 'cli-observed-children.json')
    const cliChildren = cliObserved['children'] as JsonRec[]
    expect(cliChildren.length, 'CLI 直接子恰一个（worker）').toBe(1)
    expect(cliChildren[0]!['exit']).toEqual({ code: 0, signal: null })
    expect(cliChildren[0]!['close']).toEqual({ code: 0, signal: null })
    const workerReport = readArchiveJson(archiveDir, runId, 'worker-report.json')
    const workerIdentity = workerReport['identity'] as JsonRec
    expect(workerIdentity['pid'], '身份闭合：CLI 观察的子 pid=自称 worker').toBe((cliChildren[0]!['spawn'] as JsonRec | undefined)?.['pid'])
    const tmp = receipt['tmp'] as JsonRec
    expect((workerReport['tmp'] as JsonRec)['real'], 'worker 私有 TMP 归属').toBe(tmp['real'])
    expect(workerReport['home'], 'worker HOME 未被改').toBe(receipt['home'])
    const workerObserved = readArchiveJson(archiveDir, runId, 'worker-observed-children.json')
    const workerChildren = workerObserved['children'] as JsonRec[]
    expect(workerChildren.length, 'worker 直接子恰一个（叶子）').toBe(1)
    expect(workerChildren[0]!['exit']).toEqual({ code: 0, signal: null })
    expect(workerChildren[0]!['close']).toEqual({ code: 0, signal: null })
    expect(workerObserved['host']).toBe(workerIdentity['pid'])
    const leafReport = readArchiveJson(archiveDir, runId, 'leaf-report.json')
    expect((leafReport['identity'] as JsonRec)['pid'], '身份闭合：worker 观察的子 pid=自称叶子').toBe((workerReport['leaf'] as JsonRec)['pid'])
    expect((leafReport['tmp'] as JsonRec)['real'], '叶子私有 TMP 归属').toBe(tmp['real'])
    expect(leafReport['home']).toBe(receipt['home'])
    expect((leafReport['proofBytes'] as number), '叶子实际写出证明文件').toBeGreaterThan(0)
    // 实际执行数：list reporter 输出恰 1 passed 且标题在场
    const cliStdout = readFileSync(join(archiveDir, runId, 'cli-stdout.log'), 'utf-8')
    expect(cliStdout).toContain('1 passed')
    expect(cliStdout).toContain(SPEC_TITLE)
  }, 120_000)

  it('--list：真实 CLI 收集到专项用例、无轮根/回执/归档副作用、worker 不执行', async () => {
    const archiveDir = freshArchive()
    const before = residue()
    const r = await runRunner(['--list', '--archive-dir', archiveDir], { HOME: buildCalibratedHome() })
    expect(r.code, `--list 应退出 0（stderr 尾部：${r.stderr.slice(-400)}）`).toBe(0)
    expect(r.stdout).toContain(SPEC_TITLE)
    expect(r.stdout).toContain('1 test') // list 模式收集数=1（不是执行数）
    const result = resultOf(r)
    expect(result['mode']).toBe('list')
    expect(result['exit']).toBe(0)
    // 零 T1 副作用：不建轮根、不写归档、不留收集输出目录
    expect(residue()).toEqual(before)
    expect(readdirSync(archiveDir)).toEqual([])
    expect(existsSync(join(REPO, 'test-results', 't1-list-no-output'))).toBe(false)
  }, 60_000)

  it('正常两轮：两轮一次性 runId、各自当轮清零、归档恰两份（增量确有）', async () => {
    const archiveDir = freshArchive()
    const residueBefore3 = residue()
    const calibratedHome = buildCalibratedHome()
    const r1 = await runRunner(['--archive-dir', archiveDir], { HOME: calibratedHome })
    const r2 = await runRunner(['--archive-dir', archiveDir], { HOME: calibratedHome })
    expect(r1.code).toBe(0)
    expect(r2.code).toBe(0)
    const id1 = resultOf(r1)['runId'] as string
    const id2 = resultOf(r2)['runId'] as string
    expect(id1).toBeTruthy()
    expect(id2).toBeTruthy()
    expect(id1, '两轮身份必须互异（一次性轮）').not.toBe(id2)
    expect(residue()).toEqual(residueBefore3)
    expect(readdirSync(archiveDir).sort()).toEqual([id1, id2].sort())
  }, 180_000)

  it('缺校准（隔离 HOME 无记录）→ exit 4、phase=calibration 保留（未核实证据不自动开删除）', async () => {
    const bareHome = buildBareHome()
    const before = residue()
    const r = await runRunner([], { HOME: bareHome })
    expect(r.code, '缺证 runner 应按设计 exit 4').toBe(4)
    const result = resultOf(r)
    expect(result['reclaim']).toBe('retained')
    expect(result['phase']).toBe('calibration')
    expect((result['reasons'] as string[]).join('|')).toContain('未校准')
    // 该轮按设计整轮留置（未校准机器的可见证据）——断言其真实存在与回执在档，不删
    const rootPath = result['root'] as string
    expect(existsSync(join(rootPath, 'round-receipt.json'))).toBe(true)
    expect(residue().length, '恰好新增这一轮留置').toBe(before.length + 1)
  }, 60_000)

  it('并行两轮不互删：两 runner 同时跑均退出 0，互不触碰对方轮根', async () => {
    const archiveDir = freshArchive()
    const residueBefore4 = residue()
    const calibratedHome = buildCalibratedHome()
    const [ra, rb] = await Promise.all([
      runRunner(['--archive-dir', archiveDir], { HOME: calibratedHome }),
      runRunner(['--archive-dir', archiveDir], { HOME: calibratedHome })
    ])
    expect(ra.code, `并行 A 应退出 0：${ra.stderr.slice(-300)}`).toBe(0)
    expect(rb.code, `并行 B 应退出 0：${rb.stderr.slice(-300)}`).toBe(0)
    expect(resultOf(ra)['runId']).not.toBe(resultOf(rb)['runId'])
    expect(readdirSync(archiveDir).length).toBe(2)
    expect(residue()).toEqual(residueBefore4)
  }, 120_000)
})
