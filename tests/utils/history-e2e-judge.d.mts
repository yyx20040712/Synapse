/**
 * 类型垫片（tests/utils/history-e2e-judge.mjs 同目录——e2e-launch-log 同型）。
 * plain ESM 件的 TS 消费面声明；运行时行为以 .mjs 件头注为准。
 */

export interface HistoryE2EJudgeInput {
  activeCell: string
  specFiles: string[]
  report: unknown
  ledgerRaw: string | null
  roundRunId: string
  roundSummary: unknown
  scan: unknown
  expectedLeafAbs: string
  caseAudit: boolean
}

export interface HistoryE2EJudgeVerdict {
  ok: boolean
  reasons: string[]
  failingTitles: string[]
  titles: { run: string[]; skip: string[] }
  ledgerOkCount: number
  ledgerAttemptCount: number
}

export function judgeHistoryCell(input: HistoryE2EJudgeInput): HistoryE2EJudgeVerdict
