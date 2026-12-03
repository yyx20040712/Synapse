/**
 * [F-TESTSYS-01 T1 首片] 固定 Node 叶子——本轮拓扑最内层，结构上不 spawn 任何
 * 子进程（本件无 child_process 依赖）。职责：在本轮私有 TMP 语义下实际写出
 * 非 synapse- 前缀证明文件，写一次性叶子回执（活身份/tmp 归属/HOME），自然
 * 退出 0。由 worker 侧 spec 的 worker fixture spawn；两个路径全部来自本轮 env
 * （runner 预决，叶子不自创路径）。回执里的 realpath(os.tmpdir()) 由 worker
 * 传入的 TMPDIR env 决定（worker 进程内自设后 spawn 继承）。
 */
import { statSync, writeFileSync } from 'node:fs'
import { realpathSync } from 'node:fs'
import os from 'node:os'
import { LEAF_REPORT_SCHEMA, readProcessIdentity, writeJsonExclusive } from '../../utils/test-run-root.mjs'

const [reportPath, proofPath] = process.argv.slice(2)
if (!reportPath || !proofPath) {
  console.error('[t1-leaf] 缺回执/证明路径参数——拒绝（路径只来自本轮 env 预决值）')
  process.exit(2)
}

writeFileSync(proofPath, `t1 leaf proof pid=${process.pid} time=${new Date().toISOString()}\n`, { flag: 'wx', mode: 0o600 })
const proofBytes = statSync(proofPath).size

const written = writeJsonExclusive(reportPath, {
  schema: LEAF_REPORT_SCHEMA,
  runId: process.env.SYNAPSE_T1_RUN_ID ?? null,
  nonce: process.env.SYNAPSE_T1_ROUND_NONCE ?? null,
  role: 'leaf',
  identity: readProcessIdentity(),
  tmp: { env: process.env.TMPDIR ?? null, real: realpathSync(os.tmpdir()) },
  home: process.env.HOME ?? null,
  proofPath,
  proofBytes
})
if (!written.ok) {
  console.error(`[t1-leaf] 回执写盘失败：${written.reason}`)
  process.exit(3)
}
// 自然退出 0——退出事实由 worker 侧观察器（spawn/exit/close）闭合，不由本件自证
