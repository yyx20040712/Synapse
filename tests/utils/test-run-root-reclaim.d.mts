/**
 * [F-TESTSYS-01 T1 首片·返工] tests/utils/test-run-root-reclaim.mjs 的类型垫片
 * （唯一对应：同名 .mjs 是回收策略实现单源）。基础类型=同目录 test-run-root.d.mts。
 */

import type { RoundRoot, RemoveTreeResult, VerifiedIdentity } from './test-run-root.mjs'

/** 删除准入的盘面证据（全部为已解析对象；null=该工件缺失） */
export interface ReclaimEvidence {
  receipt: Record<string, unknown> | null
  cliObserved: Record<string, unknown> | null
  workerObserved: Record<string, unknown> | null
  workerReport: Record<string, unknown> | null
  leafReport: Record<string, unknown> | null
}

export type EligibilityVerdict = { eligible: true; reasons: string[] } | { eligible: false; reasons: string[] }

export function evaluateReclaimEligibility(evidence: ReclaimEvidence): EligibilityVerdict

export function archiveRoundEvidence(input: {
  round: RoundRoot
  archiveDir: string
  requireComplete?: boolean
}): { ok: true; archivePath: string; files: string[] } | { ok: false; reason: string }

export type ReclaimResult =
  | { status: 'reclaimed'; archivePath: string; warning?: string }
  | {
      status: 'retained'
      phase: 'calibration' | 'receipt' | 'evidence' | 'eligibility' | 'archive' | 'identity' | 'delete'
      reasons: string[]
      partial?: boolean
      remaining?: string[]
    }

export function reclaimRound(input: {
  round: RoundRoot
  archiveDir: string
  /** [返工] 校准门：无有效校准/不覆盖/迟到 → 一律保留（零读取零归档零删除） */
  calibration: Record<string, unknown> | null
  selfUid?: number
  deps?: {
    removeTree?: (
      rootPath: string,
      rootFd: number,
      expected: VerifiedIdentity,
      knownDirs?: Record<string, VerifiedIdentity>,
      onLevel?: (dirPath: string, relPath: string) => void
    ) => RemoveTreeResult
  }
}): ReclaimResult
