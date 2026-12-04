/**
 * 类型垫片（tests/utils/history-e2e-runner-core.mjs 同目录——e2e-launch-log
 * 同型）。plain ESM 件的 TS 消费面声明；运行时行为以 .mjs 件头注为准。
 */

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
  failingTitles?: string[]
  titles?: { run: string[]; skip: string[] }
  evidenceDir?: string
  pwJsonPath?: string
  attemptsPath?: string
  results?: HistoryE2ECellOutcome[]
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
}

export function planCells(groupArg: string, specs?: unknown[]): HistoryE2ECellPlan[]

export function runHistoryE2E(options: {
  groupArg: string
  repoRoot: string
  env?: Record<string, string | undefined>
  platform?: string
  deps?: HistoryE2ERunnerDeps
}): Promise<HistoryE2ERunResult>
