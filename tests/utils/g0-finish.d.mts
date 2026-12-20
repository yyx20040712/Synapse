export interface Check {
  passed: boolean
  complete: boolean
  persisted: boolean
  bound: boolean
  idle: boolean
  interrupted: boolean
}

export function decide(check: Check): 'retain' | 'quarantine' | 'reclaim'
