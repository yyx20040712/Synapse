/**
 * [F-TESTSYS-01 T1 首片] 唯一固定专项用例（收集面=playwright.t1-round.config.ts
 * 的 *.t1-spec.ts）。只在 scripts/run-test-round.mjs 建立的本轮内真实执行：
 *
 * - 模块加载时点（worker 进程内、叶子 spawn 之前）：登记 worker 侧
 *   diagnostics_channel 观察器（spawn/exit/close 全程）＋进程内自设私有 TMP/XDG
 *   （HOME 不动；CLI 进程与本模块加载前均不持私有 TMP——「只让固定 worker 及其
 *   叶子看私有 TMP」）；--list 收集阶段无本轮 env → 全部跳过（零登记零写盘）。
 * - fixture（每 worker 恰执行一次——固定单 worker 单用例，test 级与 worker 级
 *   等价，取舍见下方 fixture 定义处）：spawn 固定 Node 叶子并等待真实
 *   exit/close，随后 'wx' 写一次性 worker 回执（活身份/私有 TMP 归属/HOME/
 *   叶子观察事实）。回执先于断言写盘——用例失败也留证据。
 * - 测试体断言：叶子真实正常退出、身份互异、私有 TMP 归属、HOME 未被改、
 *   worker 观察恰一子。缺本轮 env 的任何执行路径（绕过 runner 直跑）在 fixture
 *   即失败——专项只允许经 runner 运行（无旁路）。
 */
import { test as base, expect } from '@playwright/test'
import { spawn } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import * as os from 'node:os'
import { channel } from 'node:diagnostics_channel'
import type { ChildProcess } from 'node:child_process'
import {
  LEAF_REPORT_SCHEMA,
  WORKER_OBSERVED_SCHEMA,
  WORKER_REPORT_SCHEMA,
  readProcessIdentity,
  writeJsonExclusive
} from '../../utils/test-run-root.mjs'

const SPEC_TITLE = 'T1 轮：真实 PW worker 携单 Node 叶子在私有 TMP 执行'

interface ObservedChild {
  registered: true
  spawn?: { pid?: number; args?: string[] }
  exit?: { code: number | null; signal: string | null }
  close?: { code: number | null; signal: string | null }
  error?: string
}

const roundRoot = process.env.SYNAPSE_T1_ROUND_ROOT
const observed: ObservedChild[] = []

if (roundRoot) {
  // worker 侧观察登记先于叶子 spawn（模块加载时点）；'wx' 一次性写盘
  channel('child_process').subscribe((message) => {
    const child = (message as { process: ChildProcess }).process
    const record: ObservedChild = { registered: true }
    observed.push(record)
    child.once('spawn', () => {
      record.spawn = { pid: child.pid, args: child.spawnargs }
    })
    child.once('exit', (code, signal) => {
      record.exit = { code, signal }
    })
    child.once('close', (code, signal) => {
      record.close = { code, signal }
    })
    child.once('error', (error) => {
      record.error = error.message
    })
  })
  process.once('exit', (code) => {
    writeJsonExclusive(process.env.SYNAPSE_T1_WORKER_OBSERVED ?? '', {
      schema: WORKER_OBSERVED_SCHEMA,
      role: 'worker',
      host: process.pid,
      code,
      children: observed
    })
  })
  // 私有 TMP/XDG 只让固定 worker 及其叶子看见：进程内自设（os.tmpdir() 随读随取），
  // 不改 HOME、不全局重定向（CLI 进程不持本轮 TMP）
  process.env.TMPDIR = process.env.SYNAPSE_T1_TMP_DIR ?? ''
  process.env.TEMP = process.env.SYNAPSE_T1_TMP_DIR ?? ''
  process.env.TMP = process.env.SYNAPSE_T1_TMP_DIR ?? ''
  process.env.XDG_CONFIG_HOME = process.env.SYNAPSE_T1_XDG_DIR ?? ''
}

interface RoundFacts {
  leafPid: number | undefined
  leafExit: { code: number | null; signal: string | null }
  leafClose: { code: number | null; signal: string | null }
  tmpReal: string
  home: string | undefined
  observedCount: number
}

// 固定拓扑=单 worker 恰 1 用例：test 级 fixture 与 worker 级在此语义等价
// （每 worker 恰执行一次）；worker 元组形在 strict 下与 PW 泛型联合不可判定，
// 采用等价的 test 级——观察器登记仍在模块加载时点（先于叶子 spawn）。
const test = base.extend<{ round: RoundFacts }>({
  round: async ({}, use) => {
    if (!roundRoot || !process.env.SYNAPSE_T1_RUN_ID) {
      throw new Error('本轮 env 缺失——本专项只允许经 scripts/run-test-round.mjs 运行（无旁路）')
    }
    const leafReportPath = process.env.SYNAPSE_T1_LEAF_REPORT ?? ''
    const leafProofPath = process.env.SYNAPSE_T1_LEAF_PROOF ?? ''
    if (!leafReportPath || !leafProofPath) throw new Error('叶子路径 env 缺失——拒绝 spawn')
    const leaf = spawn(process.execPath, [process.env.SYNAPSE_T1_LEAF_PATH ?? '', leafReportPath, leafProofPath], { stdio: 'ignore' })
    // exit 与 close 可能在同一轮事件循环先后触发——两个监听必须先于任何 await
    // 同步挂上（先 await exit 再挂 close=竞态漏接，fixture 挂死实证）
    const leafExit = new Promise<{ code: number | null; signal: string | null }>((res) => {
      leaf.once('exit', (code, signal) => res({ code, signal }))
    })
    const leafClose = new Promise<{ code: number | null; signal: string | null }>((res) => {
      leaf.once('close', (code, signal) => res({ code, signal }))
    })
    const exitFacts = await leafExit
    const closeFacts = await leafClose
    // 回执先于断言写盘：即便后续断言失败，本轮证据已留（回收准入据此保留）
    const reportWrite = writeJsonExclusive(process.env.SYNAPSE_T1_WORKER_REPORT ?? '', {
      schema: WORKER_REPORT_SCHEMA,
      runId: process.env.SYNAPSE_T1_RUN_ID,
      nonce: process.env.SYNAPSE_T1_ROUND_NONCE ?? null,
      role: 'worker',
      identity: readProcessIdentity(),
      tmp: { env: process.env.TMPDIR ?? null, real: realpathSync(os.tmpdir()) },
      home: process.env.HOME ?? null,
      leaf: { pid: leaf.pid ?? null, exit: exitFacts, close: closeFacts, reportPath: leafReportPath },
      observedCount: observed.length
    })
    if (!reportWrite.ok) console.error(`[t1-spec] worker 回执写盘失败（回收将保留）：${reportWrite.reason}`)
    await use({
      leafPid: leaf.pid,
      leafExit: exitFacts,
      leafClose: closeFacts,
      tmpReal: realpathSync(os.tmpdir()),
      home: process.env.HOME,
      observedCount: observed.length
    })
  }
})

test(SPEC_TITLE, async ({ round }) => {
  expect(round.leafExit, '叶子真实正常退出（exit 0/null）').toEqual({ code: 0, signal: null })
  expect(round.leafClose, '叶子真实正常退出（close 0/null）').toEqual({ code: 0, signal: null })
  expect(round.leafPid, '叶子是独立进程（非 worker 本身）').not.toBe(process.pid)
  expect(round.leafPid ?? 0).toBeGreaterThan(0)
  expect(round.tmpReal, 'worker 私有 TMP 归属').toBe(realpathSync(process.env.SYNAPSE_T1_TMP_DIR ?? ''))
  expect(round.home, 'HOME 未被本轮改写').toBeTruthy()
  expect(round.observedCount, 'worker 观察恰一子（叶子）；未知/额外子一律保留不放行').toBe(1)
  // 叶子回执已在（'wx' 一次性；worker 侧对最内层事实的读回核对）
  const parsed = JSON.parse(readFileSync(process.env.SYNAPSE_T1_LEAF_REPORT ?? '', 'utf-8')) as { schema: string; role: string }
  expect(parsed.schema).toBe(LEAF_REPORT_SCHEMA)
  expect(parsed.role).toBe('leaf')
})
