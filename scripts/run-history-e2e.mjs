#!/usr/bin/env node
/**
 * 历史 e2e（W2–W8）单一串行入口（t4a-replan §B / ③-B；同批撤七个旧
 * run-wN-isolation-e2e.mjs，不留兼容壳；常规 npm run test:e2e 不变）。
 *
 * 用法：node scripts/run-history-e2e.mjs --group w2|w3|w4|w5|w6|w7|w8|all
 * （公开用法直接调本入口，不再外包一层；Linux 内部每个 PW 调用经
 * scripts/run-e2e-1024.sh 显示包装，Windows 直接本地 CLI。）
 *
 * 行为要点（replan §B 全文为准）：
 * - 排他建包根 `<仓根>/.e2e-history-builds/`：非递归 mkdir，已存在（即使为
 *   空）第一次 build 前即停（退出码 3）；成功只写 `<根>/<runId>/{isolation,
 *   regular}`。runner 对建包根无递归删除权、不认领上轮；失败/中断保留目录并
 *   报非零。下一次显式运行前，由创建者核对本轮已结束、证据已留后按名释放。
 * - 每格证据（pw.json/子码/T2 执行轮）在 `test-results/history-e2e/<runId>/
 *   <组档>/`；PW 输出叶目录=`test-results/run-<runId>-<组档>`。
 * - 判结果不写第二本账：本档按原业务断言 passed、反档守卫 skipped、T2 账本有
 *   真实 ok 行、Linux 逐题 t3-case-audit 有自有 ok 行且尝试键双向一致；缺
 *   报告/启用题全跳/缺证→非零。首败保留组/档/标题/子码/证据路径。
 * - 子进程环境白名单重组（PATH/HOME＋Windows Path/SystemRoot），不回并父环境；
 *   只给隔离 build 加 SYNAPSE_BUILD_HISTORY_ISOLATION=1。
 * 退出码：0=全格判绿；2=用法（--group 非法/缺失）；3=建包根被占用；4=输出叶
 * 目录已存在；5=构建产物入口缺失；10=判据红；其余=构建/PW 子码原值透传。
 */
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beginLaunchRound, scanLedgerLaunches, summarizeRound } from '../tests/utils/e2e-launch-log.mjs'
import { runHistoryE2E } from '../tests/utils/history-e2e-runner-core.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function usageError() {
  return new Error('用法: node scripts/run-history-e2e.mjs --group w2|w3|w4|w5|w6|w7|w8|all（恰一 --group）')
}

function parseGroupArg(argv) {
  const values = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--group') {
      const value = argv[i + 1]
      if (value === undefined) throw usageError()
      values.push(value)
      i += 1
    } else if (arg.startsWith('--group=')) {
      values.push(arg.slice('--group='.length))
    } else {
      throw usageError()
    }
  }
  if (values.length !== 1) throw usageError()
  return values[0]
}

let groupArg
let usageFailed = false
try {
  groupArg = parseGroupArg(process.argv.slice(2))
} catch (err) {
  usageFailed = true
  console.error(`[history-e2e] ${err instanceof Error ? err.message : String(err)}`)
  process.exitCode = 2
}
if (!usageFailed) {
  const result = await runHistoryE2E({
    groupArg,
    repoRoot,
    env: process.env,
    platform: process.platform,
    deps: {
      fs,
      spawnSync,
      roundFactory: (opts) => beginLaunchRound(opts),
      makeRunId: () => randomUUID(),
      summarizeRound,
      scanLedger: (attemptsPath, expectedRunId) => scanLedgerLaunches(attemptsPath, expectedRunId)
    }
  })
  if (result.ok) {
    console.log(`[history-e2e] 全格判绿：runId=${result.runId} 格数=${result.results.length}`)
    for (const cell of result.results) {
      console.log(`[history-e2e]   ${cell.cell} run=${cell.titles?.run.length ?? 0} skip=${cell.titles?.skip.length ?? 0} 证据=${cell.evidenceDir}`)
    }
    console.log(`[history-e2e] 建包根留置（本轮已结束、证据已留后按名人工释放）：${result.buildRoot}/${result.runId}`)
    console.log(`[history-e2e] 证据基目录：${result.evidenceBase}`)
    process.exitCode = 0
  } else {
    console.error(`[history-e2e] 失败（退出码 ${result.code}）${result.cell ? `组=${result.group} 档=${result.phase} 格=${result.cell}` : ''}${result.childStatus !== undefined && result.childStatus !== null ? ` 子码=${result.childStatus}` : ''}`)
    for (const reason of result.reasons ?? []) console.error(`[history-e2e]   - ${reason}`)
    for (const title of result.failingTitles ?? []) console.error(`[history-e2e]   首败相关标题：${title}`)
    if (result.evidenceDir !== undefined) console.error(`[history-e2e]   证据目录：${result.evidenceDir}`)
    if (result.pwJsonPath !== undefined) console.error(`[history-e2e]   pw.json：${result.pwJsonPath}`)
    if (result.attemptsPath !== undefined) console.error(`[history-e2e]   启动账本：${result.attemptsPath}`)
    console.error(`[history-e2e] 建包根保留（不删除不认领；按名人工核对后处置）：${result.buildRoot}${result.runId ? `/${result.runId}` : ''}`)
    process.exitCode = result.code
  }
}
