import type { DisplayResult, RoundContext } from './g0-evidence.mjs'

export interface Check {
  passed: boolean
  complete: boolean
  persisted: boolean
  bound: boolean
  idle: boolean
  interrupted: boolean
}

export function decide(check: Check): 'retain' | 'quarantine' | 'reclaim'
export function finishRound(context: RoundContext, outcome: { wrapper: DisplayResult } | {
  childStatus: number | null; signal: string | null; judge: 'not_run' | 'pass' | 'red'; result: { ok: boolean }
}): {
  dir: string; callId: string; slot: string | null
  check: Check; action: ReturnType<typeof decide> | 'moved' | 'partial' | 'unknown'; recommendation: ReturnType<typeof decide>
  progress?: { action: string; slotReleased?: boolean; error?: string | null; recordError?: string }
  gaps: string[]; errors: string[]; unsafeToContinue: boolean
  storage: { reason: string; tree?: { sha256: string; files: number } }
}
