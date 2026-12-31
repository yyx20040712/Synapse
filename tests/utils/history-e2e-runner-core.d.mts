/**
 * 类型垫片（tests/utils/history-e2e-runner-core.mjs 同目录——e2e-launch-log
 * 同型）。plain ESM 件的 TS 消费面声明；运行时行为以 .mjs 件头注为准。
 * [F-G0RECLAIM-01 G0.3] 每格建轮/收尾的类型定义源=history-e2e-runner-round.d.mts，
 * 本件只再导出，不另写一份。
 */
import type { HistoryE2ECellFinishReportEntry } from './history-e2e-runner-round.mjs'

export type {
  HistoryE2ECellExceptionNote,
  HistoryE2ECellFinishReport,
  HistoryE2ECellFinishReportEntry,
  HistoryE2ECellRoundBegin,
  HistoryE2ECellRoundFinishInput,
  HistoryE2ECellRoundHandle,
  HistoryE2ECellRunOutcome
} from './history-e2e-runner-round.mjs'

export interface HistoryE2ECellPlan {
  cell: string
  group: string
  phase: 'isolation' | 'regular'
  specFiles: string[]
}

export interface HistoryE2ECellOutcome {
  cell: string
  ok: boolean
  titles: { run: string[]; skip: string[] } | null
  evidenceDir: string | null
}

/** [G0.3] 逐格父层收尾单报条目（单列——不参与格判读与原码） */
export interface HistoryE2ECellFinishReportOfCell extends HistoryE2ECellFinishReportEntry {
  cell: string
}

export interface HistoryE2ERunResult {
  ok: boolean
  code: number
  runId?: string
  buildRoot: string
  buildDirs?: Record<string, string>
  evidenceBase?: string
  cell?: string
  group?: string
  phase?: string
  childStatus?: number | null
  reasons?: string[]
  /** [④C §4.4] 逐格取件回调异常（单列——不参与退出码与判据） */
  evidenceErrors?: string[]
  /** [G0.3] 逐格父层收尾单报（有故障或父层报告原件可能丢失才有条目；单列不改
   *  格判读与原码——仅 unsafeToContinue 且本格通过时有下一格才阻止后续启动） */
  finishReports?: HistoryE2ECellFinishReportOfCell[]
  /** [G0.3] 未启动格：begin 故障的本格及其后各格，或因上一格收尾不安全被阻止的
   *  后续格（此时组码 1，已过格保持在 results） */
  notRun?: string[]
  failingTitles?: string[]
  titles?: { run: string[]; skip: string[] }
  evidenceDir?: string
  pwJsonPath?: string
  attemptsPath?: string
  results?: HistoryE2ECellOutcome[]
}

/** [④C §4.4] 逐格取件回调收到的父层已知身份（不含判读结果） */
export interface HistoryE2ECellEvidenceContext {
  cell: string
  runId: string
  group: string
  phase: string
  /** 本格 T2 轮号（lr-…；与父层 UUID runId 不同源） */
  t2RunId: string
  /** 本格 T2 轮目录（beginLaunchRound 的 round.dir） */
  roundDir: string
  /** 格证据目录（test-results/history-e2e/<runId>/<组档>） */
  evidenceDir: string
  /** 本格 PW 输出叶目录 */
  leafAbs: string
  childStatus: number | null
}

export interface HistoryE2ERunnerDeps {
  fs?: {
    mkdirSync(path: string, opts?: { recursive?: boolean }): void
    existsSync(path: string): boolean
    writeFileSync(path: string, data: string): void
    readFileSync(path: string, encoding: string): string
  }
  spawnSync(
    cmd: string,
    args: string[],
    opts: { cwd?: string; env?: Record<string, string | undefined>; stdio?: string }
  ): { status: number | null; signal: string | null }
  roundFactory(opts: { label: string; rootDir: string }): {
    runId(): string
    dir: string
    attemptsPath: string
    endRound(status: string, extra?: unknown): unknown
  }
  makeRunId?(): string
  summarizeRound?(dir: string, expectedRunId?: string | null): unknown
  scanLedger?(attemptsPath: string, expectedRunId?: string | null): unknown
  /** 格摘要落盘缝（默认=node fs 直写；测试注入假面） */
  writeRoundSummaryFileSync?(path: string, summary: unknown): void
  /** [④C §4.4] 逐格取件回调缝（可选；正常本地不传——生产入口仅显式 CI 暂存
   *  上下文装配。调用点=endRound→collectParentRoundSummary 之后、子码早退/
   *  judge 与下一次 spawn 之前；抛错被 runner 捕获进 evidenceErrors 单列） */
  onCellEvidence?(ctx: HistoryE2ECellEvidenceContext): void
  /** [F-G0RECLAIM-01 G0.3] 每格父层建轮缝（可选；由 scripts/run-history-e2e.mjs 在
   *  Linux、非 CI 且未设显式 CI 暂存时装配——清理父环境前先排除 CI 与显式 CI
   *  暂存，实现=scripts/g0-round.mjs）。调用点=证据目录、输出叶与执行轮就绪
   *  之后、spawn 之前；同步返回句柄或同值 Promise。抛错、拒绝或返回形状非法=启动
   *  前证据目录故障（code 1），本格不启动、不调 finish。句柄的 finish 在最终格
   *  结果取得后（endRound、父摘要、同步 CI 取件、原判读各保持原时机）、返回或
   *  启动下一格之前被等待；其抛错、拒绝或形状非法单列 finishReports 且按
   *  unsafeToContinue 处理，不改格结果与原码。子环境只多
   *  SYNAPSE_E2E_CALL_ID=<callId>。 */
  beginCellRound?(begin: HistoryE2ECellRoundBegin): HistoryE2ECellRoundHandle | Promise<HistoryE2ECellRoundHandle>
}

export function planCells(groupArg: string, specs?: unknown[]): HistoryE2ECellPlan[]

export function runHistoryE2E(options: {
  groupArg: string
  repoRoot: string
  env?: Record<string, string | undefined>
  platform?: string
  deps?: HistoryE2ERunnerDeps
}): Promise<HistoryE2ERunResult>
