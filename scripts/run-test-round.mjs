#!/usr/bin/env node
/**
 * [F-TESTSYS-01 T1 首片] 一次性测试轮入口（Linux-only 本片）：一次性轮根＋初始
 * 回执（先于任何 spawn）→ 真实 PW CLI（--import host observer 预载）→ 单
 * worker → 单 Node 叶子；三层全真实正常退出且回执闭合 → 归档先行 → 当轮回收。
 * 所有权/回执/回收单源=tests/utils/test-run-root.mjs（本件是编排薄壳）。
 *
 * 用法：
 *   node scripts/run-test-round.mjs [--list] [--archive-dir <目录>]
 *   --list          走真实 CLI 收集专项收集面；不建轮根/回执/观察/归档、不 spawn
 *                   worker（AGENTS：收集不算执行）。
 *   --archive-dir   证据归档目录（回收的强制前置）；缺省=~/.cache/synapse-test-
 *                   rounds/archive（保留式，不做跨轮清理）。
 * 其余参数一律拒绝（固定 CLI/版本/配置/spec/单 worker/单叶子；不转发任意参数、
 * 无重试通道——retries:0、workers:1 固定在 tests/diagnostics/t1/
 * playwright.t1-round.config.ts）。
 *
 * 退出码：0=正常（--list 成功或校准在场的正常轮回收完成）；2=用法/平台/前置缺失；
 * 3=轮根创建被拒（候选/预算/短路径/排他创建）；4=运行异常（CLI 非零/信号/回收
 * 保留/未校准保留）。
 * [返工·校准门] 预检查 ~/.cache/synapse-test-rounds/calibration/rounds-calibration.
 * json（显式固定只保留路径）：缺/仿冒/替换/迟到 → 绝不启动回收轮——本轮只建/
 * 只跑/只保留（exit 4，如实上报）；校准在场→预算下限取校准记录值（floorSource=
 * calibrated），三层闭合且回执完整才归档先行后有界删除。校准记录=实测单轮峰值
 * ×留量（真实用量，不以 statfs 空闲值冒充），校准原件保留不删。
 * 结果 JSON 在 stdout 最后一行；人类进度全去 stderr（CLI 输出重定向进本轮 logs/）。
 * HOME 不改、外层 env 不全局重定向——私有 TMP/XDG 只经本轮 env 交给 worker 与
 * 叶子（worker 进程内自设 TMPDIR，CLI 进程不持）。Windows 显式 exit 2（not_run）。
 */
import { spawnSync } from 'node:child_process'
import { closeSync, existsSync, openSync, readFileSync } from 'node:fs'
import { homedir, platform } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_ROUND_PARENTS, RUN_RESULT_SCHEMA, createRoundRoot, selectRoundParent, updateReceiptCliExit } from '../tests/utils/test-run-root.mjs'
import { defaultCalibrationPath, loadCalibration } from '../tests/utils/test-run-root-calibration.mjs'
import { reclaimRound } from '../tests/utils/test-run-root-reclaim.mjs'

const EXIT_OK = 0
const EXIT_USAGE = 2
const EXIT_CREATE_REFUSED = 3
const EXIT_RUN_ANOMALY = 4

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const t1Dir = join(repo, 'tests', 'diagnostics', 't1')
const configPath = join(t1Dir, 'playwright.t1-round.config.ts')
const hostObserver = join(t1Dir, 'host-observer.mjs')
const leafPath = join(t1Dir, 't1-round-leaf.mjs')
const configFile = 'playwright.t1-round.config.ts'

function fail(code, msg) {
  console.error(`[test-round] ${msg}`)
  process.exit(code)
}
function emitResult(payload) {
  console.log(JSON.stringify({ schema: RUN_RESULT_SCHEMA, ...payload }))
}

function parseArgs(argv) {
  const parsed = { list: false, archiveDir: null }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--list') parsed.list = true
    else if (a === '--archive-dir') {
      const v = argv[i + 1]
      if (!v || v.startsWith('--')) fail(EXIT_USAGE, '--archive-dir 需要一个目录参数')
      parsed.archiveDir = resolve(v)
      i++
    } else fail(EXIT_USAGE, `不认识的参数「${a}」——本入口不转发任意参数（固定 CLI/配置/spec）`)
  }
  return parsed
}

function pwVersion() {
  const pkg = join(repo, 'node_modules', 'playwright', 'package.json')
  try {
    const v = JSON.parse(readFileSync(pkg, 'utf-8'))
    return typeof v.version === 'string' ? v.version : ''
  } catch {
    return ''
  }
}

function requirePrerequisites() {
  if (platform() !== 'linux') fail(EXIT_USAGE, '本入口仅 Linux（本片未接 Windows/包形态，not_run）——拒绝')
  if (!existsSync(join(repo, 'node_modules', 'playwright', 'cli.js'))) fail(EXIT_USAGE, '本地 playwright CLI 缺失——请先 npm install，不经 npx 网络')
  if (!existsSync(configPath)) fail(EXIT_USAGE, `专项配置缺失（${configPath}）`)
  if (!existsSync(hostObserver)) fail(EXIT_USAGE, `host 观察器缺失（${hostObserver}）——--import 预载件不齐，拒绝`)
  if (!existsSync(leafPath)) fail(EXIT_USAGE, `叶子缺失（${leafPath}）`)
}

const args = parseArgs(process.argv.slice(2))
requirePrerequisites()
const version = pwVersion()
if (!version) fail(EXIT_USAGE, 'playwright 版本不可读——固定版本前提不成立')

// ── --list：真实 CLI 收集；零 T1 设施副作用（不建根/回执/观察/归档，无本轮 env）──
if (args.list) {
  const cli = spawnSync(process.execPath, [join(repo, 'node_modules', 'playwright', 'cli.js'), 'test', '--list', `--config=${configPath}`], {
    cwd: repo,
    stdio: 'inherit'
  })
  emitResult({ mode: 'list', exit: cli.status ?? 1, playwright: version, collectedConfig: configFile })
  process.exit(cli.status ?? 1)
}

// ── 预检校准（返工：缺校准绝不启动回收轮——正常轮只建/只跑/只保留）──
const cal = loadCalibration(defaultCalibrationPath())
if (!cal.ok) console.error(`[test-round] 校准门：${cal.reason}——本轮将只建/只跑/只保留，不进入回收流程`)

// ── 正常轮：建根→初始回执→spawn（外层持有 CLI child）→回写终态→校准门→归档→回收──
const archiveDir = args.archiveDir ?? join(homedir(), '.cache', 'synapse-test-rounds', 'archive')
const sel = selectRoundParent(DEFAULT_ROUND_PARENTS, {
  floorBytes: cal.ok ? cal.calibration.floorBytes : undefined,
  floorSource: cal.ok ? 'calibrated' : 'uncalibrated'
})
if (!sel.ok) fail(EXIT_CREATE_REFUSED, `候选区选择被拒：${sel.reason}`)
const created = createRoundRoot({ parent: sel.parent, floorBytes: sel.budget.floorBytes, floorSource: sel.budget.floorSource, toolchain: { node: process.version, playwright: version } })
if (!created.ok) {
  console.error(`[test-round] 轮根创建被拒（${created.phase}）：${created.reason}${created.retainedPath ? `；保留路径=${created.retainedPath}` : ''}`)
  process.exit(EXIT_CREATE_REFUSED)
}
const round = created.round
const roundEnv = {
  SYNAPSE_T1_PW_CLI: join(repo, 'node_modules', 'playwright', 'cli.js'),
  SYNAPSE_T1_ROUND_ROOT: round.root.path,
  SYNAPSE_T1_RUN_ID: round.runId,
  SYNAPSE_T1_ROUND_NONCE: round.nonce,
  SYNAPSE_T1_TMP_DIR: round.tmp.path,
  SYNAPSE_T1_XDG_DIR: round.xdg.path,
  SYNAPSE_T1_LEAF_PATH: leafPath,
  SYNAPSE_T1_LEAF_REPORT: round.artifacts.leafReport,
  SYNAPSE_T1_LEAF_PROOF: round.artifacts.leafProof,
  SYNAPSE_T1_WORKER_REPORT: round.artifacts.workerReport,
  SYNAPSE_T1_WORKER_OBSERVED: round.artifacts.workerObserved,
  SYNAPSE_T1_CLI_OBSERVED: round.artifacts.cliObserved
}
console.error(`[test-round] 轮根已建（回执先于 spawn）：${round.root.path}；归档=${archiveDir}`)

const stdoutFd = openSync(round.artifacts.cliStdoutLog, 'w')
const stderrFd = openSync(round.artifacts.cliStderrLog, 'w')
// 固定 argv：node --import <host 观察器> <本地 playwright cli.js> test --config=<专项配置>
const cli = spawnSync(
  process.execPath,
  ['--import', hostObserver, join(repo, 'node_modules', 'playwright', 'cli.js'), 'test', `--config=${configPath}`],
  { cwd: repo, env: { ...process.env, ...roundEnv }, stdio: ['ignore', stdoutFd, stderrFd] }
)
const cliExit = { pid: cli.pid ?? null, code: cli.status, signal: cli.signal, argv: ['node', '--import', 'host-observer.mjs', 'playwright/cli.js', 'test'] }
const receiptUpd = updateReceiptCliExit(round, cliExit)
if (!receiptUpd.ok) console.error(`[test-round] CLI 槽终态回写失败（回收将保留）：${receiptUpd.reason}`)
console.error(`[test-round] CLI 退出：code=${cli.status ?? 'null'} signal=${cli.signal ?? 'null'}`)

// [返工] 校准门（预检不通过=不启动回收轮）：只建/只跑/只保留，如实上报保留路径
if (!cal.ok) {
  closeSync(round.fd)
  emitResult({
    mode: 'run',
    exit: cli.status ?? 1,
    runId: round.runId,
    root: round.root.path,
    archiveDir,
    reclaim: 'retained',
    phase: 'calibration',
    reasons: [cal.reason, '未校准——本轮不进入回收流程（未核实证据不自动开删除）'],
    partial: false,
    remaining: [],
    cliExit: { code: cli.status, signal: cli.signal },
    playwright: version
  })
  process.exit(EXIT_RUN_ANOMALY)
}

const reclaim = reclaimRound({ round, archiveDir, calibration: cal.calibration })
if (reclaim.status === 'reclaimed') {
  console.error(`[test-round] 正常轮当轮回收完成；证据归档=${reclaim.archivePath}${reclaim.warning ? `；警告：${reclaim.warning}` : ''}`)
  emitResult({
    mode: 'run',
    exit: cli.status ?? 1,
    runId: round.runId,
    root: round.root.path,
    archiveDir: reclaim.archivePath,
    reclaim: 'reclaimed',
    cliExit: { code: cli.status, signal: cli.signal },
    playwright: version
  })
  process.exit(cli.status === 0 ? EXIT_OK : EXIT_RUN_ANOMALY)
}
console.error(`[test-round] 轮保留（${reclaim.phase}）：${reclaim.reasons.join('；')}${reclaim.partial ? `；部分删除，残留=${JSON.stringify(reclaim.remaining ?? [])}` : ''}；轮根=${round.root.path}`)
emitResult({
  mode: 'run',
  exit: cli.status ?? 1,
  runId: round.runId,
  root: round.root.path,
  archiveDir,
  reclaim: 'retained',
  phase: reclaim.phase,
  reasons: reclaim.reasons,
  partial: reclaim.partial === true,
  remaining: reclaim.remaining ?? [],
  cliExit: { code: cli.status, signal: cli.signal },
  playwright: version
})
process.exit(EXIT_RUN_ANOMALY)
