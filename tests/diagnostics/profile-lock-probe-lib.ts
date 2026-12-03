/**
 * [F-TESTSYS-01 T1-lock r3 隔离] 锁探针回执轮询件（PW 耦合面）——进程/文件纪律件
 * 已迁 tests/diagnostics/profile-lock-exit-evidence.ts（launch-free 单源，注释随迁）。
 * 消费方=tests/diagnostics/profile-lock-boundary.probe.ts（唯一）。
 * 本件无测试收集面（*.probe.ts/*.test.ts 均不匹配）。
 */
import { expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'

/** 回执帧面（tests/fixtures/electron/profile-lock-probe/entry.cjs 写入侧同形） */
export interface LockObserved {
  called: number
  result: boolean | null
  userDataAtCall: string | null
  matchedExpected: boolean | null
}
export interface ProbeReport {
  schema: string
  runId: string | null
  attemptId: string | null
  pid: number
  appName: string
  userDataSeen: string | null
  expectedUserData: string | null
  tmpDir: string | null
  windowsCreated: number
  secondInstanceCount: number
  secondInstanceArgvLast: string | null
  /** [T1-lock r3] 完整 argv 数组（A′ argv 与本轮实际传参逐一对账的载体） */
  secondInstanceArgv: string[] | null
  productQuitObserved: boolean
  importedMain: boolean
  stage: string
  exitReason: string | null
  lockObserved: LockObserved
}

export async function readReport(p: string): Promise<ProbeReport | null> {
  try {
    return JSON.parse(await readFile(p, 'utf-8')) as ProbeReport
  } catch {
    return null
  }
}

export async function pollReport(p: string, pred: (r: ProbeReport) => boolean, what: string): Promise<ProbeReport> {
  await expect
    .poll(async () => {
      const r = await readReport(p)
      return r !== null && pred(r)
    }, { timeout: 20_000, message: what })
    .toBe(true)
  const r = await readReport(p)
  if (r === null || !pred(r)) throw new Error(`回执终读失败：${what}——终帧=${JSON.stringify(r)}`)
  return r
}
