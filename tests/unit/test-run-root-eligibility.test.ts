/**
 * [F-TESTSYS-01 T1 首片·返工 r4 拆件] tests/utils/test-run-root-reclaim.mjs 单测
 * 第一职责：删除准入 eligibility 纯逻辑（不能证明全部受控退出即保留的逐项负控）。
 * 自 test-run-root-reclaim.test.ts 按职责拆出（归档/回收真实 fs 行为留在原件）。
 *
 * 裁决锚（handoff-approved-execution.md 第 20 行）：回执缺/槽缺、空观察、未知/
 * 额外子、活进程（无 exit 终态）、只发 kill 无终态、信号退出、HOME/TMP 归属
 * 不符、身份闭合断裂——逐项钉死为保留。夹具=纯对象（HAPPY 全合格基准，负控在
 * 克隆上逐字段变异）；期望值逐字面内联。
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CLI_OBSERVED_SCHEMA,
  LEAF_REPORT_SCHEMA,
  ROUND_SCHEMA,
  WORKER_OBSERVED_SCHEMA,
  WORKER_REPORT_SCHEMA
} from '../utils/test-run-root.mjs'
import { evaluateReclaimEligibility } from '../utils/test-run-root-reclaim.mjs'

const childProcs: ChildProcess[] = []
afterEach(() => {
  for (const c of childProcs.splice(0)) c.kill()
})

// ── 合格回执工件全套（唯一基准；负控在克隆上逐字段变异）──
// [20261203 Windows CI 修复] 路径一律用运行时 join 构造：实现以 path.sep 判定
// 证明路径归属（startsWith(root+sep)、split(sep)），POSIX 字面 / 路径在 win32
// 与 sep 失配会整轮误判保留——夹具仍是纯对象，两平台喂同一逻辑。
const ROUND_ROOT = join('/rounds', 't1run-20261202T120000-aaaaaa')
const RECEIPT = {
  schema: ROUND_SCHEMA,
  runId: 't1run-20261202T120000-aaaaaa',
  nonce: 'c'.repeat(32),
  topology: 'host>cli>worker>leaf',
  createdAt: '2026-12-02T12:00:00.000Z',
  home: '/home/ut',
  host: { pid: 100, starttime: 111, bootId: 'boot' },
  root: { path: ROUND_ROOT, dev: 1, ino: 2, real: ROUND_ROOT },
  tmp: { path: join(ROUND_ROOT, 'tmp'), dev: 1, ino: 3, real: join(ROUND_ROOT, 'tmp') },
  xdg: { path: join(ROUND_ROOT, 'xdg'), dev: 1, ino: 4, real: join(ROUND_ROOT, 'xdg') },
  budget: { freeBytes: 8_000_000_000, floorBytes: 1024 * 1024 * 1024, fsType: 0xef53, calibrated: false, checkedAt: '2026-12-02T12:00:00.000Z', parent: '/rounds' },
  toolchain: { node: 'v24.20.0', playwright: '1.62.1' },
  slots: {
    cli: { role: 'cli', required: true, spawned: true, pid: 200, argv: ['pw', 'test'], exit: { code: 0, signal: null } },
    worker: { role: 'worker', required: true, spawned: true, exit: { code: 0, signal: null } },
    leaf: { role: 'leaf', required: true, spawned: true, exit: { code: 0, signal: null } }
  }
}
const CLI_OBSERVED = {
  schema: CLI_OBSERVED_SCHEMA,
  role: 'cli',
  host: 200,
  code: 0,
  children: [{ registered: true, spawn: { pid: 300, args: ['node', 'workerProcessEntry.js'] }, exit: { code: 0, signal: null }, close: { code: 0, signal: null } }]
}
const WORKER_OBSERVED = {
  schema: WORKER_OBSERVED_SCHEMA,
  role: 'worker',
  host: 300,
  code: 0,
  children: [{ registered: true, spawn: { pid: 400, args: ['node', 'leaf.mjs'] }, exit: { code: 0, signal: null }, close: { code: 0, signal: null } }]
}
const WORKER_REPORT = {
  schema: WORKER_REPORT_SCHEMA,
  runId: RECEIPT.runId,
  nonce: RECEIPT.nonce,
  role: 'worker',
  identity: { pid: 300, starttime: 311, bootId: 'boot' },
  tmp: { env: RECEIPT.tmp.path, real: RECEIPT.tmp.real },
  home: '/home/ut',
  leaf: { pid: 400, exit: { code: 0, signal: null }, close: { code: 0, signal: null }, reportPath: join(ROUND_ROOT, 'observed', 'leaf-report.json') },
  observedCount: 1
}
const LEAF_REPORT = {
  schema: LEAF_REPORT_SCHEMA,
  runId: RECEIPT.runId,
  nonce: RECEIPT.nonce,
  role: 'leaf',
  identity: { pid: 400, starttime: 411, bootId: 'boot' },
  tmp: { env: RECEIPT.tmp.path, real: RECEIPT.tmp.real },
  home: '/home/ut',
  proofPath: join(ROUND_ROOT, 'proof', 'leaf-proof.txt'),
  proofBytes: 64
}
const HAPPY = { receipt: RECEIPT, cliObserved: CLI_OBSERVED, workerObserved: WORKER_OBSERVED, workerReport: WORKER_REPORT, leafReport: LEAF_REPORT }

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T
}

describe('删除准入（evaluateReclaimEligibility——不能证明全部受控退出即保留）', () => {
  it('全量合格工件 → 放行且无保留理由', () => {
    const r = evaluateReclaimEligibility(HAPPY)
    expect(r.eligible).toBe(true)
    if (r.eligible) expect(r.reasons).toEqual([])
  })

  it('回执本体缺陷：schema 错/槽未 spawn/非零退出/信号退出/无终态/只发 kill/拓扑不符', () => {
    const cases: Array<[string, (h: typeof HAPPY) => void, string]> = [
      ['schema', (h) => { (h.receipt as { schema: unknown }).schema = 'other/1' }, 'schema'],
      ['cli 未 spawn', (h) => { h.receipt.slots.cli.spawned = false }, 'cli'],
      ['cli 非零退出', (h) => { h.receipt.slots.cli.exit = { code: 1, signal: null } }, 'cli.exit'],
      ['cli 信号退出', (h) => { (h.receipt.slots.cli as { exit: unknown }).exit = { code: null, signal: 'SIGKILL' } }, 'cli.exit'],
      ['cli 活着（无终态）', (h) => { (h.receipt.slots.cli as { exit: unknown }).exit = null }, 'cli.exit'],
      ['只发 kill 无终态不算退出', (h) => { (h.receipt.slots.cli as { exit: unknown }).exit = { killSent: true } }, 'cli.exit'],
      ['拓扑串不符', (h) => { h.receipt.topology = 'host>cli' }, '拓扑']
    ]
    for (const [name, mutate, keyword] of cases) {
      const h = clone(HAPPY)
      mutate(h)
      const r = evaluateReclaimEligibility(h)
      expect(r.eligible, `负控「${name}」不应放行`).toBe(false)
      if (!r.eligible) expect(r.reasons.join('|'), `负控「${name}」理由应点名`).toContain(keyword)
    }
  })

  it('CLI 观察缺陷：文件缺/空观察/额外未知子/退出非零/close 缺/host 失配/code 非零', () => {
    const cases: Array<[string, (h: typeof HAPPY) => void, string]> = [
      ['cli 观察缺失', (h) => { (h as { cliObserved: unknown }).cliObserved = null }, 'CLI'],
      ['cli 空观察', (h) => { h.cliObserved.children = [] }, '空'],
      ['cli 额外未知子', (h) => { h.cliObserved.children.push({ registered: true, spawn: { pid: 999, args: ['?'] }, exit: { code: 0, signal: null }, close: { code: 0, signal: null } }) }, '额外'],
      ['cli 观察到 worker 非零退出', (h) => { h.cliObserved.children[0]!.exit = { code: 3, signal: null } }, 'exit'],
      ['cli 观察到 worker close 缺失', (h) => { delete (h.cliObserved.children[0] as { close?: unknown }).close }, 'close'],
      ['cli 观察者 host 与回执 CLI pid 失配', (h) => { h.cliObserved.host = 1 }, 'host'],
      ['cli 观察者自身退出码非零', (h) => { h.cliObserved.code = 1 }, '退出码']
    ]
    for (const [name, mutate, keyword] of cases) {
      const h = clone(HAPPY)
      mutate(h)
      const r = evaluateReclaimEligibility(h)
      expect(r.eligible, `负控「${name}」不应放行`).toBe(false)
      if (!r.eligible) expect(r.reasons.join('|')).toContain(keyword)
    }
  })

  it('worker/leaf 缺陷：报告缺失/身份闭合断裂/nonce/tmp 归属/HOME 不变/退出与 close/额外子', () => {
    const cases: Array<[string, (h: typeof HAPPY) => void, string]> = [
      ['worker 报告缺失', (h) => { (h as { workerReport: unknown }).workerReport = null }, 'worker'],
      ['worker 身份与 CLI 观察不符', (h) => { h.workerReport.identity.pid = 301 }, '身份'],
      ['worker nonce 失配', (h) => { h.workerReport.nonce = 'd'.repeat(32) }, 'nonce'],
      ['worker tmp 归属不符', (h) => { h.workerReport.tmp.real = '/elsewhere' }, 'TMP'],
      ['worker HOME 被改', (h) => { h.workerReport.home = '/other-home' }, 'HOME'],
      ['worker 观察 leaf 非零退出', (h) => { h.workerReport.leaf.exit = { code: 1, signal: null } }, 'leaf'],
      ['worker 观察 leaf 信号退出', (h) => { (h.workerReport.leaf as { exit: unknown }).exit = { code: null, signal: 'SIGTERM' } }, 'leaf'],
      ['worker 观察文件缺失', (h) => { (h as { workerObserved: unknown }).workerObserved = null }, 'worker'],
      ['worker 观察者 host 与 worker 身份不符', (h) => { h.workerObserved.host = 1 }, 'host'],
      ['worker 观察到额外子（未知不删）', (h) => { h.workerObserved.children.push({ registered: true, spawn: { pid: 500, args: ['?'] }, exit: { code: 0, signal: null }, close: { code: 0, signal: null } }) }, '额外'],
      ['worker 观察缺 close', (h) => { delete (h.workerObserved.children[0] as { close?: unknown }).close }, 'close'],
      ['leaf 报告缺失', (h) => { (h as { leafReport: unknown }).leafReport = null }, '叶子'],
      ['leaf 身份与 worker 观察不符', (h) => { h.leafReport.identity.pid = 401 }, '身份'],
      ['leaf tmp 归属不符', (h) => { h.leafReport.tmp.real = '/elsewhere' }, 'TMP'],
      ['leaf HOME 被改', (h) => { h.leafReport.home = '/other-home' }, 'HOME'],
      ['leaf 证明文件空', (h) => { h.leafReport.proofBytes = 0 }, '证明'],
      ['leaf 证明路径越出轮根', (h) => { h.leafReport.proofPath = join('/elsewhere', 'proof.txt') }, '证明'],
      ['leaf 证明路径进 synapse- 前缀命名空间', (h) => { h.leafReport.proofPath = join(RECEIPT.root.path, 'proof', 'synapse-x.txt') }, 'synapse-']
    ]
    for (const [name, mutate, keyword] of cases) {
      const h = clone(HAPPY)
      mutate(h)
      const r = evaluateReclaimEligibility(h)
      expect(r.eligible, `负控「${name}」不应放行`).toBe(false)
      if (!r.eligible) expect(r.reasons.join('|')).toContain(keyword)
    }
  })

  it('真实存活子进程无终态 → 不放行（活=保留；防恒真）', async () => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
    childProcs.push(child)
    const h = clone(HAPPY)
    ;(h.cliObserved.children[0]!['spawn'] as { pid: number }).pid = child.pid ?? 1
    ;(h.cliObserved.children[0] as { exit: unknown }).exit = null
    ;(h.cliObserved.children[0] as { close: unknown }).close = null
    const r = evaluateReclaimEligibility(h)
    expect(r.eligible, '有活 pid 无退出事实=不闭合').toBe(false)
    expect(child.pid).not.toBeUndefined()
  })
})
