import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { TestInfo } from '@playwright/test'
import { lastAttemptRecord } from '../../utils/controlled-attempt'
import { captureLocks } from '../../utils/g0-locks.mjs'
import { readProcessIdentity } from '../../utils/test-run-root.mjs'
import type { LaunchIdentity } from './lineage-disk-fixture'

type Observation =
  | { phase: 'intent'; signal: 'SIGKILL'; locks?: unknown }
  | { phase: 'sent'; sent: boolean }
  | { phase: 'exit'; exit: { code: number | null; signal: string | null } | null }

/** [F-G0RECLAIM-01] 只在业务强退点记录。后续重开会替换本例最近一次启动，
 * 所以在发信号前固定身份，不能在用例结束时按 profile 或 killed 标签推断。 */
export function beginKillEvidence(info: TestInfo, identity: LaunchIdentity | null, pid: number): (event: Observation) => void {
  const record = lastAttemptRecord()
  if (!identity || record?.channel !== 't2' || record.attemptId !== identity.attemptId || record.runId !== identity.runId ||
      !record.launchId || record.launchId !== identity.launchId || !record.ledgerRunId || record.ledgerRunId !== identity.ledgerRunId ||
      record.attempt === undefined || record.attemptDir !== identity.attemptDir || record.userDataDir !== identity.userDataDir) {
    throw new Error('强退实例与当前启动登记不一致')
  }
  const fd = openSync(join(identity.attemptDir, 'armed.json'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const st = fstatSync(fd)
    if (!st.isFile() || st.nlink !== 1 || st.uid !== process.getuid?.() || st.size > 4096) throw new Error('强退实例的启动确认文件异常')
    const armed = JSON.parse(readFileSync(fd, 'utf8')) as { pid: number; attemptId: string; runId: string }
    if (armed.pid !== pid || armed.runId !== record.runId || armed.attemptId !== record.attemptId) {
      throw new Error('强退实例与 main 启动确认不一致')
    }
  } finally {
    closeSync(fd)
  }
  const key = {
    schema: 'g0-expected-kill/1', file: basename(info.file), title: info.title, caseId: info.testId, retry: info.retry,
    ...identity, attempt: record.attempt, pid, processIdentity: readProcessIdentity(pid)
  }
  const append = (event: Observation): void => {
    info.attachments.push({ name: 'g0-expected-kill', contentType: 'application/json', body: Buffer.from(JSON.stringify({ ...key, ...event })) })
  }
  const locks = process.env.SYNAPSE_E2E_CALL_ID ? captureLocks(identity, pid) : undefined
  append({ phase: 'intent', signal: 'SIGKILL', locks })
  return append
}
