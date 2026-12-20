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
 *    （只接受尚不存在的固定叶目录）；PW/构建子环境按黑名单剥离外层试验面
 *    （SYNAPSE_*、CI、PW_*、T4_LEGACY_EVIDENCE 四类模式，实现见 cleanEnv），
 *    桌面/显示/locale 等宿主变量全量保留；CELL＋RUN_ID＋T2 父层轮 env 显式
 *    下发。Linux
 *    每个 PW 调用套
 *    scripts/run-e2e-1024.sh 显示包装（内外退出码契约）；Windows 直接执行本地
 *    Node CLI。子码非零保留原值返回，外层失败不盖 0。
 * 4. 判结果（judgeHistoryCell，不写第二本账）：每格 pw.json、子码、T2 执行轮落
 *    test-results/history-e2e/<runId>/<组档>/（不在 PW 会预清目录内）；判据
 *    红即本格失败（code 10），首败保留组/档/标题/子码/证据路径。
 *
 * [F-G0RECLAIM-01 G0.3] 历史每格父层收尾接缝（deps.beginCellRound，由公开入口
 * scripts/run-history-e2e.mjs 在 Linux、非 CI 且未设显式 CI 暂存时装配，实现=
 * scripts/g0-round.mjs；Windows、CI、显式 CI 暂存与不注入的单测不装配，行为与
 * 接入前一致）：每格 spawn 之前建轮，子环境 cleanEnv 后只多
 * SYNAPSE_E2E_CALL_ID=<callId>；最终格结果取得之后（endRound、父摘要、同步 CI
 * 取件、原判读各保持原时机）、返回或启动下一格之前等待同一句柄的 finish。收尾
 * 故障单列 finishReports，不改格结果与原码；唯一原件仍可能被覆盖
 * （unsafeToContinue=true 或收尾无法确认）时，仅本格通过且有下一格才阻止后续
 * 启动——已过格保持通过、组码 1、未启动格记 notRun，末格与失败格原码不变。格
 * 流程异常先以异常说明收尾，再原样上抛。begin 故障=启动前证据目录故障（code 1），
 * 本格不启动。本件不含任何处置权。
 *
 * 注入缝（fs/spawnSync/roundFactory/makeRunId/summarizeRound/scanLedger/
 * onCellEvidence——④C 逐格取件，仅显式 CI 暂存上下文由生产入口装配；
 * beginCellRound——G0.3 每格父层建轮/收尾，Linux 本地运行由公开入口装配）仅供
 * tests/unit/tools/history-e2e-runner.test.ts、tests/unit/tools/g0-runner.test.ts
 * 与 scripts/run-history-e2e.mjs。
 * 类型垫片=同名 .d.mts。同前缀拆件：history-e2e-runner-cell.mjs（逐格启动后的
 * 执行流程：endRound、父摘要收口、CI 取件、原判读）、history-e2e-runner-round.mjs
 * （建轮/收尾接缝的纯函数）。
 */
import { spawnSync as realSpawnSync } from 'node:child_process'
import * as realFs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beginLaunchRound, LAUNCH_LOG_DIR_ENV, LAUNCH_RUN_ID_ENV, scanLedgerLaunches, summarizeRound } from './e2e-launch-log.mjs'
import { writeRoundSummaryFileSync } from './e2e-round-summary.ts'
import { SYNAPSE_HISTORY_E2E_CELL, SYNAPSE_HISTORY_E2E_RUN_ID } from './history-e2e-case.ts'
import { HISTORY_E2E_SPECS } from './history-e2e-manifest.ts'
import { executeCell } from './history-e2e-runner-cell.mjs'
import { describeException, finishJudgeOf, logFinishReport, openCellRound, settleCellRound, SYNAPSE_E2E_CALL_ID_ENV } from './history-e2e-runner-round.mjs'

const MODULE_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT_FROM_MODULE = join(MODULE_DIR, '..', '..')
const ELECTRON_VITE_CLI = join(REPO_ROOT_FROM_MODULE, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js')
const PW_CLI = join(REPO_ROOT_FROM_MODULE, 'node_modules', 'playwright', 'cli.js')
const DISPLAY_WRAPPER = join(REPO_ROOT_FROM_MODULE, 'scripts', 'run-e2e-1024.sh')
const FIRST_FAILURE_REPORTER = './tests/e2e/first-failure-reporter.ts'
// 构建产物入口（相对档目录；齐备后才写私有包——缺一即停，不启动）。
// preload 条目＝index.cjs：electron.vite.config.ts preload 段 entryFileNames
// 固定 '[name].cjs'（沙箱渲染器不支持 ESM preload）；③真窗验收 B 首跑以真实
// 构建抓到本常量误写 index.js（证据=仓外 20261205-w3-accept-b/01-group-all.log
// 退出码 5 入口缺失），单测 mock 同一事实同步修正（理由随批申报）。
const BUILD_ENTRIES = ['main/index.js', 'preload/index.cjs', 'renderer/index.html']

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

/** PW/构建子环境黑名单剥离（t4a-replan §B.2）：剥外层波次/rollout/开发服务/
 * 禁账开关（SYNAPSE_* 试验面、CI 与验收期注入的 PW_/T4_* 工具变量）；wrapper
 * 会话的通用桌面/显示/locale 变量全量保留。③真窗验收 B 首跑实证：白名单式
 * 削减（仅 PATH/HOME）使 Electron 在 PW 子环境零输出秒退（exitCode=1≈50ms、
 * 无 stderr——证据=仓外 20261205-w3-accept-b/01-group-all.log 与 ddmin/probe
 * 探针族：完整继承活、白名单面稳定死）；修复按规划原文意图只挡试验开关，
 * 不挡 LANG/XDG/GTK 等宿主桌面变量。CELL/RUN_ID/LAUNCH/G0 等协议变量同属
 * SYNAPSE_ 前缀被剥，由调用点 extra 显式注入本入口自组的值。 */
const ENV_STRIP_PATTERN = /^(?:SYNAPSE_[A-Z0-9_]+|CI|PW_[A-Z0-9_]+|T4_LEGACY_EVIDENCE)$/

function cleanEnv(env, platform, extra = {}) {
  const out = {}
  for (const [key, value] of Object.entries(env)) {
    if (typeof value !== 'string') continue
    if (ENV_STRIP_PATTERN.test(key)) continue
    out[key] = value
  }
  return { ...out, ...extra }
}

/**
 * 逐格执行＋判读（子码非零保留原值；判据红 code=10），并承载 [G0.3] 每格父层
 * 建轮/收尾接缝的调用点：
 * - 建轮时机=证据目录、输出叶与执行轮就绪之后、spawn 之前（既有启动前故障 code
 *   1/4 先于建轮、原码不变）；begin 故障=启动前证据目录故障（code 1、notStarted），
 *   本格不启动、无 finish；
 * - 子环境=cleanEnv 后只多 SYNAPSE_E2E_CALL_ID=<callId>，不传其他权限（未装配则
 *   不加——父环境同名或其他 SYNAPSE_* 字段被剥离，不成为本格凭据）；
 * - 收尾时机=最终格结果取得之后（endRound→父摘要→CI 取件→原判读各保持原时机，
 *   见 executeCell）、返回之前；格流程异常先以异常说明收尾，再原样上抛原异常。
 * 是否阻止下一格由 runHistoryE2E 的循环判定（只有它知道是否还有下一格）。
 */
async function runCell(ctx) {
  const { cell, runId, repoRoot, env, platform, fs, roundFactory, beginCellRound, specFiles, buildRoot } = ctx
  const [group, phase] = cell.split(':')
  const evidenceDir = join(repoRoot, 'test-results', 'history-e2e', runId, `${group}-${phase}`)
  const leafAbs = join(repoRoot, 'test-results', `run-${runId}-${group}-${phase}`)
  const pwJsonPath = join(evidenceDir, 'pw.json')
  const failBase = { cell, group, phase, evidenceDir, pwJsonPath, buildRoot, runId }
  try {
    fs.mkdirSync(evidenceDir, { recursive: true })
  } catch (err) {
    return { ok: false, code: 1, reasons: [`证据目录创建失败：${err instanceof Error ? err.message : String(err)}`], ...failBase }
  }
  if (fs.existsSync(leafAbs)) {
    return { ok: false, code: 4, reasons: [`本格 PW 输出叶目录已存在（只接受真实 test-results/ 下尚不存在的固定叶目录）：${leafAbs}`], ...failBase }
  }
  const round = roundFactory({ label: `history-${group}-${phase}`, rootDir: evidenceDir })
  const t2RunId = round.runId()
  const pwArgs = ['test', ...specFiles, '--project=app', '--output', leafAbs, '--reporter', `list,${FIRST_FAILURE_REPORTER},json`]
  const command = platform === 'win32'
    ? { cmd: process.execPath, args: [PW_CLI, ...pwArgs] }
    : { cmd: 'bash', args: [DISPLAY_WRAPPER, process.execPath, PW_CLI, ...pwArgs] }
  // [G0.3] 每格父层建轮：只收本格身份与原命令，不含判读结果。抛错、拒绝或返回
  // 形状非法=启动前证据目录故障——本格不启动，也不产生 finish（无句柄不产生处置权）。
  const opened = await openCellRound(beginCellRound, {
    repoRoot,
    runId,
    cell,
    leafAbs,
    t2RunId,
    roundDir: round.dir,
    evidenceDir,
    command: [command.cmd, ...command.args]
  })
  if (!opened.ok) {
    console.log(`[history-e2e 建轮故障 ${cell}] ${opened.fault}——按启动前证据目录故障（code 1），本格不启动`)
    return { ok: false, code: 1, notStarted: true, reasons: [`启动前证据目录故障（父层建轮失败，本格不启动）：${opened.fault}`], ...failBase }
  }
  const childEnv = cleanEnv(env, platform, {
    [SYNAPSE_HISTORY_E2E_CELL]: cell,
    [SYNAPSE_HISTORY_E2E_RUN_ID]: runId,
    [LAUNCH_LOG_DIR_ENV]: round.dir,
    [LAUNCH_RUN_ID_ENV]: t2RunId,
    // PW_RUN_STAMP 逃生门（playwright.config.ts:50 每进程求值点）预置父层已知
    // 值——reporter 的 pwRunStamp 可与父层对账（--output 叶目录仍由 CLI 覆盖）
    PW_RUN_STAMP: `${runId}-${group}-${phase}`,
    PLAYWRIGHT_JSON_OUTPUT_FILE: pwJsonPath,
    // [G0.3] 父层一次性调用号是 cleanEnv 之后唯一新增的变量：不传源槽、移存
    // 目标、批准或任何 G0 凭据（未装配 beginCellRound 时不加）
    ...(opened.handle === null ? {} : { [SYNAPSE_E2E_CALL_ID_ENV]: opened.handle.callId })
  })
  console.log(`[history-e2e] ${cell} 开始（串行单 worker；证据=${evidenceDir}）`)
  const observed = { childStatus: null, signal: null }
  let outcome
  try {
    outcome = await executeCell({ ...ctx, round, command, childEnv, evidenceDir, leafAbs, pwJsonPath, failBase, observed })
  } catch (err) {
    // [G0.3] 格流程异常：先以异常说明收尾（settle 不抛），再原样上抛原异常——
    // 收尾结果不覆盖异常；收尾自身故障只单报
    const report = await settleCellRound(opened.handle, {
      childStatus: observed.childStatus,
      signal: observed.signal,
      judge: 'not_run',
      result: describeException(err)
    })
    logFinishReport(cell, report)
    throw err
  }
  // [G0.3] 最终格结果已取得（两路：子码非零 not_run／子码零原判读）：返回之前
  // 等待同一句柄的 finish。收尾故障只单列 finishReport，不改 outcome。
  const finishReport = await settleCellRound(opened.handle, {
    childStatus: observed.childStatus,
    signal: observed.signal,
    judge: finishJudgeOf(outcome, observed.childStatus),
    result: outcome
  })
  logFinishReport(cell, finishReport)
  return finishReport === null ? outcome : { ...outcome, finishReport }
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
  const writeSummary = deps.writeRoundSummaryFileSync ?? writeRoundSummaryFileSync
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
  // ④C 逐格取件异常单列聚合（不参与退出码——末尾 CI 完整性检查独立判红）
  const evidenceErrors = []
  // [G0.3] 逐格父层收尾单报聚合（不参与格判读与原码；仅其中 unsafeToContinue
  // 影响「是否再启动下一格」）
  const finishReports = []
  for (let index = 0; index < cells.length; index++) {
    const outcome = await runCell({
      cell: cells[index].cell,
      specFiles: cells[index].specFiles,
      runId,
      repoRoot,
      env,
      platform,
      fs,
      spawn,
      roundFactory,
      summarize,
      scanLedger,
      writeSummary,
      onCellEvidence: deps.onCellEvidence,
      beginCellRound: deps.beginCellRound,
      buildRoot
    })
    const { finishReport, notStarted, ...cellResult } = outcome
    // [G0.3] begin 故障的本格没有格结果：不进 results（不冒充已执行），列入 notRun
    if (!notStarted) results.push({ cell: outcome.cell, ok: outcome.ok, titles: outcome.titles ?? null, evidenceDir: outcome.evidenceDir ?? null })
    evidenceErrors.push(...(outcome.evidenceErrors ?? []))
    if (finishReport !== undefined) finishReports.push({ cell: outcome.cell, ...finishReport })
    if (!outcome.ok) {
      return {
        ...cellResult,
        buildRoot,
        runId,
        results,
        evidenceBase,
        buildDirs,
        evidenceErrors,
        finishReports,
        // [G0.3] begin 故障的本格未启动：本格及其后各计划格记未运行
        ...(notStarted ? { notRun: cells.slice(index).map((c) => c.cell) } : {})
      }
    }
    // [G0.3] 下一格启动门：唯一原件仍可能被覆盖（或无法确认已保全）时禁止再
    // 启动——仅本格通过且有下一格才生效。已过格保持通过（results 原样）、组按
    // 启动前证据目录故障返回 1、未启动格记未运行，不得报全组通过；末格（无后续
    // 可启动）与失败格（上方已首错即停、原码不变）不受影响。
    if (finishReport?.unsafeToContinue === true && index + 1 < cells.length) {
      const rest = cells.slice(index + 1)
      const [next] = rest
      const [nextGroup, nextPhase] = next.cell.split(':')
      return {
        ok: false,
        code: 1,
        cell: next.cell,
        group: nextGroup,
        phase: nextPhase,
        reasons: [
          `启动前证据目录故障：格 ${outcome.cell} 已通过，但其父层收尾未能确认唯一原件已保全（${finishReport.fault ?? 'unsafeToContinue=true'}）——禁止再启动；已过 ${results.length} 格保持通过，未启动格记未运行：${rest.map((c) => c.cell).join('、')}`
        ],
        results,
        notRun: rest.map((c) => c.cell),
        buildRoot,
        runId,
        evidenceBase,
        buildDirs,
        evidenceErrors,
        finishReports
      }
    }
  }
  return { ok: true, code: 0, runId, buildRoot, buildDirs, evidenceBase, results, evidenceErrors, finishReports }
}
