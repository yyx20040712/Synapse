import { join } from 'node:path'
import { inventory, readDoc, store } from './g0-archive.mjs'
import { audit } from './g0-audit.mjs'
import { capture } from './g0-capture.mjs'
import { claimRound } from './g0-evidence.mjs'
import { inspectRound } from './g0-inspect.mjs'

/** [F-G0RECLAIM-01] 只给出处置建议；不能用测试结果替代归属和停用证明。 */
export function decide(check) {
  if (check.interrupted !== false || check.persisted !== true || check.bound !== true || check.idle !== true) return 'retain'
  return check.passed === true && check.complete === true ? 'reclaim' : 'quarantine'
}

/** 原判读已结束。复制失败另记，不让处置结果成为测试退出码。 */
export function finishRound(context, outcome) {
  const state = claimRound(context)
  const { dir, request } = state
  const report = { attempts: [], locks: [], gaps: [], errors: [], unsafeToContinue: false }
  if (request.history) {
    try {
      outcome = { ...outcome, wrapper: readDoc(join(dir, 'wrapper.json')) }
    } catch (error) {
      report.gaps.push(`无显示包装回执：${error.message}`)
    }
  }
  const wrapper = outcome.wrapper
  const check = {
    passed: request.history ? outcome.judge === 'pass' && outcome.result.ok === true : wrapper?.code === 0,
    interrupted: wrapper?.cancelled !== false || Boolean(wrapper?.signal || outcome.signal),
    complete: false, persisted: false,
    // G0.4 只读核验。没有独立停用证明时，归属明确也不得移存。
    bound: false, idle: false
  }
  try {
    store(join(dir, 'outcome.json'), outcome)
  } catch (error) {
    report.errors.push(`保存原判读：${error.message}`)
  }
  try {
    capture(state, report)
  } catch (error) {
    report.errors.push(`保全原件：${error.message}`)
  }
  try {
    audit(state, report, outcome)
    check.complete = report.gaps.length === 0
  } catch (error) {
    report.gaps.push(`对账：${error.message}`)
  }
  let files
  try {
    store(join(dir, 'checks.json'), report)
    files = inventory(dir)
    store(join(dir, 'manifest.json'), { callId: request.callId, files })
    check.persisted = report.errors.length === 0
  } catch (error) {
    report.errors.push(`证据清单：${error.message}`)
  }
  let storage = { reason: check.interrupted ? '本轮已中断' : report.errors[0] }
  if (check.persisted && !check.interrupted) {
    try {
      const { tree, idle, reason } = inspectRound(state, report, files)
      check.bound = true
      check.idle = idle === true
      storage = { tree, reason: check.idle ? '尚未启用自动处置' : reason }
    } catch (error) {
      storage = { reason: error.message }
    }
  }
  // 启用前只输出建议。无论是否具备移存条件，实际动作仍是留置（INV-199）。
  const decision = { check, recommendation: decide(check), action: 'retain', storage, unsafeToContinue: report.unsafeToContinue }
  try {
    store(join(dir, 'decision.json'), decision)
  } catch (error) {
    report.errors.push(`处置记录：${error.message}`)
    check.persisted = false
    decision.recommendation = decide(check)
  }
  return { dir, ...decision, gaps: report.gaps, errors: report.errors }
}
