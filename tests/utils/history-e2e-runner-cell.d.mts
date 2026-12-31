/**
 * 类型垫片（tests/utils/history-e2e-runner-cell.mjs 同目录——e2e-launch-log
 * 同型）。plain ESM 件的 TS 消费面声明；运行时行为以 .mjs 件头注为准。
 * 仅供 history-e2e-runner-core.mjs 消费。
 */
import type { HistoryE2ECellRunOutcome } from './history-e2e-runner-round.mjs'

type ReadFs = { readFileSync(path: string, encoding: string): string }

export interface HistoryE2ERoundLike {
  runId(): string
  dir: string
  attemptsPath: string
  endRound(status: string, extra?: unknown): unknown
}

export function readTextSafe(fs: ReadFs, path: string): string | null

export function collectParentRoundSummary(input: {
  fs: ReadFs
  writeSummary: (path: string, summary: unknown) => void
  repoRoot: string
  evidenceDir: string
  round: HistoryE2ERoundLike
  childStatus: number | null
  notes: string[]
}): void

/** executeCell 的入参（core 的 runCell 在建轮成功后组装；收尾入参回读 observed） */
export interface HistoryE2ECellExecContext {
  cell: string
  runId: string
  repoRoot: string
  platform: string
  fs: ReadFs & {
    mkdirSync(path: string, opts?: { recursive?: boolean }): void
    existsSync(path: string): boolean
    writeFileSync(path: string, data: string): void
  }
  spawn(
    cmd: string,
    args: string[],
    opts: { cwd?: string; env?: Record<string, string | undefined>; stdio?: string }
  ): { status: number | null; signal: string | null }
  round: HistoryE2ERoundLike
  command: { cmd: string; args: string[] }
  childEnv: Record<string, string | undefined>
  evidenceDir: string
  leafAbs: string
  pwJsonPath: string
  failBase: {
    cell: string
    group: string
    phase: string
    evidenceDir: string
    pwJsonPath: string
    buildRoot: string
    runId: string
  }
  observed: { childStatus: number | null; signal: string | null }
  summarize: (dir: string, expectedRunId?: string | null) => unknown
  scanLedger: (attemptsPath: string, expectedRunId?: string | null) => unknown
  writeSummary: (path: string, summary: unknown) => void
  onCellEvidence: ((ctx: unknown) => void) | undefined
  specFiles: string[]
}

export function executeCell(ctx: HistoryE2ECellExecContext): Promise<HistoryE2ECellRunOutcome>
