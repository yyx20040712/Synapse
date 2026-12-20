/**
 * 类型垫片（tests/utils/history-e2e-runner-round.mjs 同目录——e2e-launch-log
 * 同型）。plain ESM 件的 TS 消费面声明；运行时行为以 .mjs 件头注为准。
 * 本件是「每格」类型的定义源；history-e2e-runner-core.d.mts 只再导出，不另写一份。
 */

/** [G0.3] 每格父层建轮入参（父层已知身份＋原命令；不含判读结果） */
export interface HistoryE2ECellRoundBegin {
  repoRoot: string
  /** 父层历史组 UUID */
  runId: string
  /** 清单组档（组:档） */
  cell: string
  /** 本格 PW 输出叶目录 */
  leafAbs: string
  /** 本格 T2 轮号（lr-…；与父层 UUID 不同源） */
  t2RunId: string
  /** 本格 T2 轮目录 */
  roundDir: string
  /** 格证据目录 */
  evidenceDir: string
  /** 原命令 [cmd, ...args]（runner 实际 spawn 的同一命令） */
  command: string[]
}

/** 单格执行结果（runCell 的返回对象；finish 入参 result 的原格结果形态） */
export interface HistoryE2ECellRunOutcome {
  ok: boolean
  code: number
  cell: string
  group: string
  phase: string
  evidenceDir: string
  pwJsonPath: string
  buildRoot: string
  runId: string
  reasons?: string[]
  childStatus?: number | null
  titles?: { run: string[]; skip: string[] }
  failingTitles?: string[]
  evidenceErrors?: string[]
  attemptsPath?: string
  ledgerOkCount?: number
  ledgerAttemptCount?: number
}

/** 格流程抛异常时的异常说明（finish 入参 result 的另一形态；原异常仍上抛） */
export interface HistoryE2ECellExceptionNote {
  threw: true
  name: string
  message: string
}

/** finish 入参 */
export interface HistoryE2ECellRoundFinishInput {
  childStatus: number | null
  signal: string | null
  /** 子码非零=not_run（未调判读）；子码零=原判读结果 */
  judge: 'not_run' | 'pass' | 'red'
  /** 原格结果（runCell 返回对象原样）；格流程抛异常时为异常说明 */
  result: HistoryE2ECellRunOutcome | HistoryE2ECellExceptionNote
}

/** finish 的返回值：唯一原件仍可能被覆盖（或无法确认已保全）时 true */
export interface HistoryE2ECellFinishReport {
  unsafeToContinue: boolean
}

/** 收尾单报条目（runner 侧）：fault=收尾故障说明；父层正常返回 true 时为 null */
export interface HistoryE2ECellFinishReportEntry {
  unsafeToContinue: boolean
  fault: string | null
}

/** beginCellRound 的返回句柄（同步返回或同值 Promise） */
export interface HistoryE2ECellRoundHandle {
  /** 父层每格一次性调用号——子环境只得到 SYNAPSE_E2E_CALL_ID=<callId> */
  callId: string
  finish(input: HistoryE2ECellRoundFinishInput): HistoryE2ECellFinishReport | Promise<HistoryE2ECellFinishReport>
}

export const SYNAPSE_E2E_CALL_ID_ENV: 'SYNAPSE_E2E_CALL_ID'

export function openCellRound(
  beginCellRound: ((begin: HistoryE2ECellRoundBegin) => HistoryE2ECellRoundHandle | Promise<HistoryE2ECellRoundHandle>) | undefined,
  begin: HistoryE2ECellRoundBegin
): Promise<{ ok: true; handle: HistoryE2ECellRoundHandle | null } | { ok: false; fault: string }>

export function describeException(err: unknown): HistoryE2ECellExceptionNote

export function finishJudgeOf(outcome: { ok: boolean }, childStatus: number | null): 'not_run' | 'pass' | 'red'

export function settleCellRound(
  handle: HistoryE2ECellRoundHandle | null,
  input: HistoryE2ECellRoundFinishInput
): Promise<HistoryE2ECellFinishReportEntry | null>

export function logFinishReport(cell: string, report: HistoryE2ECellFinishReportEntry | null): void
