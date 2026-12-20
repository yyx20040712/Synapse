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
  dir: string; check: Check; action: 'retain'; recommendation: ReturnType<typeof decide>
  gaps: string[]; errors: string[]; unsafeToContinue: boolean
  storage: { reason: string; tree?: { sha256: string; files: number } }
}
