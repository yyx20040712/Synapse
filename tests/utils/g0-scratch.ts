import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestInfo } from '@playwright/test'
// @ts-expect-error Node 24 原生装载启动器需要显式 .ts（TS5097）
import { G0_ENV_RUN_ID, g0DirSig } from './g0-identity.ts'

const prefixes = {
  corpus: 'synapse-aicorpus-out-', lineage: 'synapse-ff02-g4-out-', zcode: 'zcode-home-', sentinel: 'synapse-t4b-sentinel-',
  playwright: 'playwright-artifacts-'
}

/** [F-G0RECLAIM-01] 只记本例刚创建的独立目录，不按前缀认领，不与应用 profile 混用。 */
export async function newCaseDirectory(kind: keyof typeof prefixes, info: Pick<TestInfo, 'testId' | 'retry' | 'attachments'>): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), prefixes[kind]))
  const callId = process.env.SYNAPSE_E2E_CALL_ID
  if (process.platform === 'linux' && callId) {
    const sig = g0DirSig(path)
    const body = { callId, runId: process.env[G0_ENV_RUN_ID], caseId: info.testId, retry: info.retry, kind,
      dir: sig.ok ? sig.value : null, error: sig.ok ? undefined : sig.reason }
    info.attachments.push({ name: 'g0-case-directory', contentType: 'application/json', body: Buffer.from(JSON.stringify(body)) })
  }
  return path
}
