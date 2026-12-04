/**
 * 历史 e2e 串行 runner 核心（t4a-replan §B / ③-B；公开入口=
 * scripts/run-history-e2e.mjs，本件不直接面向用户）。
 *
 * 职责四条：
 * 1. 计划（planCells）：组档格单一来源=tests/utils/history-e2e-manifest.ts；
 *    `--group wN` 取该组全部非空格（w5 两格）、`--group all` 按 w2→w8 展开全部
 *    10 格；单选非法组=用法失败。
 * 2. 排他建包与构建：工作树根非递归 mkdir('.e2e-history-builds')——已存在
 *    （即使为空）第一次 build 前即停（code 3），不复用不清空、runner 对建包根
 *    无递归删除权；每档以 process.execPath 调本地 electron-vite CLI
 *    `build --outDir <根>/<runId>/<档>`，成功且 main/preload/renderer 入口存在
 *    后才写 `private:true, main:'main/index.js'` 私有包。只给隔离 build 注入
 *    SYNAPSE_BUILD_HISTORY_ISOLATION=1。
 * 3. 逐格串行执行：每格显式 `--output <仓根>/test-results/run-<runId>-<组档>`
 *    （只接受尚不存在的固定叶目录）；PW 子环境从父环境白名单重组（PATH/HOME＋
 *    Windows Path/SystemRoot），不带波次/rollout/禁账/CI/G0 凭据/显示等外层
 *    变量；CELL＋RUN_ID＋T2 父层轮 env 显式下发。Linux 每个 PW 调用套
 *    scripts/run-e2e-1024.sh 显示包装（内外退出码契约）；Windows 直接执行本地
 *    Node CLI。子码非零保留原值返回，外层失败不盖 0。
 * 4. 判结果（judgeHistoryCell，不写第二本账）：每格 pw.json、子码、T2 执行轮落
 *    test-results/history-e2e/<runId>/<组档>/（不在 PW 会预清目录内）；判据
 *    红即本格失败（code 10），首败保留组/档/标题/子码/证据路径。
 *
 * 注入缝（fs/spawnSync/roundFactory/makeRunId/summarizeRound/scanLedger）仅供
 * tests/unit/tools/history-e2e-runner.test.ts；生产入口不传 deps。类型垫片=
 * 同名 .d.mts。
 */
import { spawnSync as realSpawnSync } from 'node:child_process'
import * as realFs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beginLaunchRound, LAUNCH_LOG_DIR_ENV, LAUNCH_RUN_ID_ENV, scanLedgerLaunches, summarizeRound } from './e2e-launch-log.mjs'
import { judgeHistoryCell } from './history-e2e-judge.mjs'
import { SYNAPSE_HISTORY_E2E_CELL, SYNAPSE_HISTORY_E2E_RUN_ID } from './history-e2e-case.ts'
import { HISTORY_E2E_SPECS } from './history-e2e-manifest.ts'

const MODULE_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT_FROM_MODULE = join(MODULE_DIR, '..', '..')
const ELECTRON_VITE_CLI = join(REPO_ROOT_FROM_MODULE, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js')
const PW_CLI = join(REPO_ROOT_FROM_MODULE, 'node_modules', 'playwright', 'cli.js')
const DISPLAY_WRAPPER = join(REPO_ROOT_FROM_MODULE, 'scripts', 'run-e2e-1024.sh')
const FIRST_FAILURE_REPORTER = './tests/e2e/first-failure-reporter.ts'
// 构建产物入口（相对档目录；齐备后才写私有包——缺一即停，不启动）
const BUILD_ENTRIES = ['main/index.js', 'preload/index.js', 'renderer/index.html']

/** 组档格计划（清单单一来源；清单为空格的组天然不出现）。 */
export function planCells(groupArg, specs = HISTORY_E2E_SPECS) {
  const groups = [...new Set(specs.map((e) => e.group))]
  if (typeof groupArg !== 'string' || (groupArg !== 'all' && !groups.includes(groupArg))) {
    throw new Error(`--group 非法：${String(groupArg)}（合法=w2|w3|w4|w5|w6|w7|w8|all）`)
  }
  const selectedGroups = groupArg === 'all' ? groups : [groupArg]
  const cells = []
  for (const group of selectedGroups) {
    for (const entry of specs) {
      if (entry.group !== group) continue
      const id = `${entry.group}:${entry.phase}`
      let cell = cells.find((c) => c.cell === id)
      if (cell === undefined) {
        cell = { cell: id, group: entry.group, phase: entry.phase, specFiles: [] }
        cells.push(cell)
      }
      if (!cell.specFiles.includes(entry.spec)) cell.specFiles.push(entry.spec)
    }
  }
  return cells
}

/** PW/构建子环境白名单重组：不回并父环境（t4a-replan §B.2）。 */
function cleanEnv(env, platform, extra = {}) {
  const out = {}
  if (typeof env.PATH === 'string') out.PATH = env.PATH
  if (typeof env.HOME === 'string') out.HOME = env.HOME
  if (platform === 'win32') {
    for (const key of ['Path', 'SystemRoot']) {
      if (typeof env[key] === 'string') out[key] = env[key]
    }
  }
  return { ...out, ...extra }
}

function readTextSafe(fs, path) {
  try {
    return fs.readFileSync(path, 'utf-8')
  } catch {
    return null
  }
}

/** 逐格执行＋判读（子码非零保留原值；判据红 code=10）。 */
async function runCell(ctx) {
  const { cell, runId, repoRoot, env, platform, fs, spawn, roundFactory, summarize, scanLedger, specFiles } = ctx
  const [group, phase] = cell.split(':')
  const evidenceDir = join(repoRoot, 'test-results', 'history-e2e', runId, `${group}-${phase}`)
  const leafAbs = join(repoRoot, 'test-results', `run-${runId}-${group}-${phase}`)
  const pwJsonPath = join(evidenceDir, 'pw.json')
  const failBase = { cell, group, phase, evidenceDir, pwJsonPath, buildRoot: ctx.buildRoot, runId }
  try {
    fs.mkdirSync(evidenceDir, { recursive: true })
  } catch (err) {
    return { ok: false, code: 1, reasons: [`证据目录创建失败：${err instanceof Error ? err.message : String(err)}`], ...failBase }
  }
  if (fs.existsSync(leafAbs)) {
    return { ok: false, code: 4, reasons: [`本格 PW 输出叶目录已存在（只接受真实 test-results/ 下尚不存在的固定叶目录）：${leafAbs}`], ...failBase }
  }
  const round = roundFactory({ label: `history-${group}-${phase}`, rootDir: evidenceDir })
  const childEnv = cleanEnv(env, platform, {
    [SYNAPSE_HISTORY_E2E_CELL]: cell,
    [SYNAPSE_HISTORY_E2E_RUN_ID]: runId,
    [LAUNCH_LOG_DIR_ENV]: round.dir,
    [LAUNCH_RUN_ID_ENV]: round.runId(),
    PLAYWRIGHT_JSON_OUTPUT_FILE: pwJsonPath
  })
  const pwArgs = ['test', ...specFiles, '--project=app', '--output', leafAbs, '--reporter', `list,${FIRST_FAILURE_REPORTER},json`]
  const command = platform === 'win32'
    ? { cmd: process.execPath, args: [PW_CLI, ...pwArgs] }
    : { cmd: 'bash', args: [DISPLAY_WRAPPER, process.execPath, PW_CLI, ...pwArgs] }
  console.log(`[history-e2e] ${cell} 开始（串行单 worker；证据=${evidenceDir}）`)
  const r = spawn(command.cmd, command.args, { cwd: repoRoot, env: childEnv, stdio: 'inherit' })
  const childStatus = typeof r.status === 'number' ? r.status : null
  try {
    round.endRound(childStatus === 0 ? 'ok' : `exit-${childStatus ?? `signal-${String(r.signal)}`}`, {
      launchEvidence: scanLedger(round.attemptsPath, round.runId())
    })
  } catch {
    // end 写失败不改测试结论（end 缺席=记录不完整，由 summarize 如实呈现）
  }
  try {
    console.log(`[history-e2e 轮对账 ${cell}] ${JSON.stringify(summarize(round.dir, round.runId()))}`)
  } catch {
    // 对账摘要输出失败不影响测试结论
  }
  try {
    fs.writeFileSync(join(evidenceDir, 'exit-code.json'), `${JSON.stringify({ cell, childStatus, signal: r.signal ?? null })}\n`)
  } catch {
    // 子码落盘失败不阻塞判读（pw.json 与轮记录仍是判据主面）
  }
  if (childStatus !== 0) {
    return {
      ok: false,
      code: childStatus ?? 1,
      childStatus,
      reasons: [`playwright test（${cell}）子码 ${childStatus ?? `signal-${String(r.signal)}`}——子码保留原值，不盖 0`],
      attemptsPath: round.attemptsPath,
      ...failBase
    }
  }
  let report = null
  const reportRaw = readTextSafe(fs, pwJsonPath)
  if (reportRaw !== null) {
    try {
      report = JSON.parse(reportRaw)
    } catch {
      report = null
    }
  }
  const roundSummary = (() => {
    try {
      return summarize(round.dir, round.runId())
    } catch {
      return null
    }
  })()
  const scan = (() => {
    try {
      return scanLedger(round.attemptsPath, round.runId())
    } catch {
      return null
    }
  })()
  const ledgerRaw = readTextSafe(fs, round.attemptsPath)
  const verdict = judgeHistoryCell({
    cell,
    activeCell: cell,
    specFiles,
    report,
    ledgerRaw,
    roundRunId: round.runId(),
    roundSummary,
    scan,
    expectedLeafAbs: leafAbs,
    caseAudit: platform === 'linux'
  })
  if (!verdict.ok) {
    return {
      ok: false,
      code: 10,
      childStatus: 0,
      reasons: verdict.reasons,
      failingTitles: verdict.failingTitles,
      titles: verdict.titles,
      attemptsPath: round.attemptsPath,
      ...failBase
    }
  }
  return { ok: true, cell, evidenceDir, titles: verdict.titles, ledgerOkCount: verdict.ledgerOkCount, ledgerAttemptCount: verdict.ledgerAttemptCount }
}

/**
 * 主流程：--group 单选或 all → 排他建包 → 按档构建 → 逐格串行 → 全绿 0 /
 * 首败非零（子码或判据码）。任何失败路径都保留建包根与证据（runner 无删除权）。
 */
export async function runHistoryE2E({
  groupArg,
  repoRoot,
  env = process.env,
  platform = process.platform,
  deps = {}
}) {
  const fs = deps.fs ?? realFs
  const spawn = deps.spawnSync ?? realSpawnSync
  const roundFactory = deps.roundFactory ?? ((opts) => beginLaunchRound(opts))
  const makeRunId = deps.makeRunId ?? (() => randomUUID())
  const summarize = deps.summarizeRound ?? summarizeRound
  const scanLedger = deps.scanLedger ?? scanLedgerLaunches
  const buildRoot = join(repoRoot, '.e2e-history-builds')
  let cells
  try {
    cells = planCells(groupArg)
  } catch (err) {
    return { ok: false, code: 2, reasons: [err instanceof Error ? err.message : String(err)], buildRoot }
  }
  // 外层协议变量检查：选择协议 CELL/RUN_ID 由本入口自行生成并干净下发；外层
  // 已带其一（半套）或全套同置都无法被 honoring——零 build 拒绝（不占建包根、
  // 不起窗），让调用方先 unset。旧波次开关属可剥离污染（①负控：只进不了子环境）。
  const outerCell = env[SYNAPSE_HISTORY_E2E_CELL]
  const outerRunId = env[SYNAPSE_HISTORY_E2E_RUN_ID]
  const outerCellSet = typeof outerCell === 'string' && outerCell !== ''
  const outerRunIdSet = typeof outerRunId === 'string' && outerRunId !== ''
  if (outerCellSet || outerRunIdSet) {
    return {
      ok: false,
      code: 2,
      reasons: [
        `外层环境已带历史选择协议变量（${SYNAPSE_HISTORY_E2E_CELL}=${outerCellSet ? '在' : '缺'}、${SYNAPSE_HISTORY_E2E_RUN_ID}=${outerRunIdSet ? '在' : '缺'}——半套/全套均拒绝）：本入口自行生成 CELL/RUN_ID 并以干净子环境下发，请先 unset 再跑`
      ],
      buildRoot
    }
  }
  try {
    fs.mkdirSync(buildRoot, { recursive: false })
  } catch (err) {
    if (err !== null && typeof err === 'object' && err.code === 'EEXIST') {
      return {
        ok: false,
        code: 3,
        reasons: [`排他建包根已存在（即使为空也不复用不清空，首次 build 前即停）——按名核对后人工处置：${buildRoot}`],
        buildRoot
      }
    }
    return { ok: false, code: 1, reasons: [`建包根创建失败：${err instanceof Error ? err.message : String(err)}`], buildRoot }
  }
  const runId = makeRunId()
  const phases = [...new Set(cells.map((c) => c.phase))]
  const buildDirs = {}
  for (const phase of phases) {
    const dir = join(buildRoot, runId, phase)
    const extra = phase === 'isolation' ? { SYNAPSE_BUILD_HISTORY_ISOLATION: '1' } : {}
    const r = spawn(process.execPath, [ELECTRON_VITE_CLI, 'build', '--outDir', dir], {
      cwd: repoRoot,
      env: cleanEnv(env, platform, extra),
      stdio: 'inherit'
    })
    if (r.status !== 0) {
      return {
        ok: false,
        code: typeof r.status === 'number' ? r.status : 1,
        childStatus: r.status,
        phase,
        reasons: [`electron-vite build（${phase} 档）退出码 ${r.status ?? `signal-${String(r.signal)}`}——子码保留原值`],
        buildRoot,
        runId
      }
    }
    for (const entry of BUILD_ENTRIES) {
      if (!fs.existsSync(join(dir, entry))) {
        return {
          ok: false,
          code: 5,
          phase,
          reasons: [`构建产物入口缺失：${join(dir, entry)}（不写私有包、不启动）`],
          buildRoot,
          runId
        }
      }
    }
    fs.writeFileSync(
      join(dir, 'package.json'),
      `${JSON.stringify({ name: `synapse-history-${phase}-${runId.slice(0, 8)}`, private: true, main: 'main/index.js' }, null, 2)}\n`
    )
    buildDirs[phase] = dir
  }
  const evidenceBase = join(repoRoot, 'test-results', 'history-e2e', runId)
  const results = []
  for (const cell of cells) {
    const outcome = await runCell({
      cell: cell.cell,
      specFiles: cell.specFiles,
      runId,
      repoRoot,
      env,
      platform,
      fs,
      spawn,
      roundFactory,
      summarize,
      scanLedger,
      buildRoot
    })
    results.push({ cell: outcome.cell, ok: outcome.ok, titles: outcome.titles ?? null, evidenceDir: outcome.evidenceDir ?? null })
    if (!outcome.ok) {
      return { ...outcome, buildRoot, runId, results, evidenceBase, buildDirs }
    }
  }
  return { ok: true, code: 0, runId, buildRoot, buildDirs, evidenceBase, results }
}
