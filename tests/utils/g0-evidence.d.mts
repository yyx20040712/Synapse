import type { G0OwnerHandle } from './g0-owner.js'

export interface RoundContext { readonly callId: string }
export interface DisplayResult {
  inner: number | null
  outer: number | null
  code: number
  signal: string | null
  cancelled: boolean
}
export function beginRound(command: string[], options?: { parentPid?: number; automatic?: boolean; history?: {
  runId: string; cell: string; leafAbs: string; t2RunId: string; roundDir: string; evidenceDir: string
} }): RoundContext
export function linkIssued(owner: G0OwnerHandle, t2: { runId: string; dir: string } | null):
  ((retained: boolean, cliExitCode: number | null) => void) | undefined
export function preserveFirstFailure(hash: string): void
export function recordWrapper(wrapper: DisplayResult): void
