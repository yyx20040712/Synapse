import type { HistoryE2ECellRoundBegin, HistoryE2ECellRoundHandle } from '../tests/utils/history-e2e-runner-round.mjs'

export function beginCellRound(begin: HistoryE2ECellRoundBegin): HistoryE2ECellRoundHandle
export function reportStatus(args: string[]): Promise<number>
export function reportClose(args: string[]): Promise<number>
