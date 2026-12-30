/** [F-G0RECLAIM-01] 会话结束检查只读本次记录。槽名可以立即复用，不能据此重做处置。 */
import { join } from 'node:path'
import { isDeepStrictEqual as equal } from 'node:util'
import { digest, dirIdentity, entries, original, readDoc, receiptStamp } from './g0-archive.mjs'
import { G0_GRANT_BYTES_MAX, G0_RETAINED_BYTES_MAX } from './g0-budget.ts'

// 用户点名的人工处置不改写原判定。只核原目录和两份回执，不访问可能已复用的槽位。
function manuallyReleased(root, dir, callId) {
  const env = join(root, 'environment')
  const issued = readDoc(join(dir, 'issued.json'))
  const retained = readDoc(join(dir, 'retained.json'))
  const { dev, ino } = issued.grant.root
  return issued.callId === callId && retained.callId === callId && retained.retained === true &&
    retained.runId === issued.grant.runId && equal(dirIdentity(env), { dev, ino }) &&
    equal(entries(env).map(e => e.name).sort(), ['attempts', 'grant.json', 'retained.json']) &&
    equal(receiptStamp(join(env, 'grant.json'), G0_GRANT_BYTES_MAX), issued.stamp) &&
    equal(receiptStamp(join(env, 'retained.json'), G0_RETAINED_BYTES_MAX), retained.stamp)
}
import { roundLocations } from './g0-locations.mjs'

function inspect(root, callId, project, projectId) {
  const dir = join(root, 'evidence')
  const request = readDoc(join(dir, 'request.json'))
  if (request.callId !== callId || request.project !== project || !equal(request.projectId, projectId) ||
      !equal(request.archiveId, dirIdentity(root)) || !equal(request.evidenceId, dirIdentity(dir))) return {}
  const bytes = original(join(dir, 'decision.json'))
  const decision = JSON.parse(bytes)
  if (decision.callId !== callId) return {}
  const failed = decision.check.passed === false
  try {
    if (decision.recommendation === 'retain') return { failed, released: manuallyReleased(root, dir, callId) }
    const verified = readDoc(join(root, 'verified.json'))
    const result = readDoc(join(root, 'result.json'))
    const released = verified.callId === callId && verified.decision === digest(bytes) &&
      verified.requested === decision.recommendation && result.action === verified.requested &&
      result.slotReleased === true && result.moved === true && result.error === null && !result.recordError
    return { failed, released, isolated: released && result.action === 'quarantine' }
  } catch {
    return { failed } // 清理回执缺失不抹去原判读。
  }
}

export function closeSession() {
  const { archive, project, session } = roundLocations()
  if (!session) {
    console.error('缺少项目会话标识，未查其他会话。')
    return 2
  }
  let rounds
  try {
    rounds = entries(archive)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    rounds = []
  }
  const projectId = dirIdentity(project)
  const pending = []
  let failed = 0, isolated = 0
  for (const { name } of rounds) {
    try {
      const record = inspect(join(archive, name), name, project, projectId)
      if (record.failed) failed++
      if (record.isolated) isolated++
      if (record.released) continue
    } catch {
      // 中断或回执不完整都需本会话处理；不打印未校验的私有记录。
    }
    pending.push(/^[a-f0-9-]{36}$/.test(name) ? name : '未知记录')
  }
  const issue = pending.length ? `（${pending.join('、')}）` : ''
  console.log(`本会话真窗 ${rounds.length} 轮，已释放 ${rounds.length - pending.length}，其中隔离 ${isolated}，测试失败 ${failed}，待处理 ${pending.length}${issue}`)
  return pending.length ? 1 : 0
}
