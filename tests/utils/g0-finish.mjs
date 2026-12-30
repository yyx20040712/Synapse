import { join } from 'node:path'
import { inventory, readDoc, store } from './g0-archive.mjs'
import { audit } from './g0-audit.mjs'
import { capture } from './g0-capture.mjs'
import { claimRound } from './g0-evidence.mjs'
import { inspectRound } from './g0-inspect.mjs'
import { disposeVerified } from './g0-auto.mjs'

/** [F-G0RECLAIM-01] 判定与执行分开；不能用测试结果替代归属和停用证明。 */
export function decide(check) {
  if (check.interrupted !== false || check.persisted !== true || check.bound !== true || check.idle !== true) return 'retain'
  // 业务失败留首败和原码。临时环境是否可回收只看是否完整收尾，不因失败单独保留。
  return check.complete === true ? 'reclaim' : 'quarantine'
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
  let slot = null, plan
  let storage = { reason: check.interrupted ? '本轮已中断' : report.errors[0] }
  if (check.persisted && !check.interrupted) {
    try {
      const result = inspectRound(state, report, files)
      slot = result.slot
      plan = result.plan
      check.bound = true
      check.idle = result.idle === true
      storage = { tree: result.tree, reason: check.idle ? '已核实本轮归属和停用' : result.reason }
    } catch (error) {
      storage = { reason: error.message }
    }
  }
  // decision.json 是处置前的判定，不预写成功；移存后的实际结果由 result.json 记录（INV-199）。
  const decision = {
    callId: request.callId, slot, check, recommendation: decide(check), action: 'retain', storage,
    unsafeToContinue: report.unsafeToContinue
  }
  try {
    store(join(dir, 'decision.json'), decision)
  } catch (error) {
    report.errors.push(`处置记录：${error.message}`)
    check.persisted = false
    decision.recommendation = decide(check)
  }
  let progress
  if (state.control && plan && decision.recommendation !== 'retain') {
    try {
      progress = disposeVerified(state, plan)
      if (progress.error) report.errors.push(`本轮清理：${progress.error}`)
      if (progress.recordError) report.errors.push(`清理回执：${progress.recordError}`)
    } catch (error) {
      // 管道中断时换名可能已经发生，不能按原槽名重试或声称仍在原地。
      progress = { action: 'unknown' }
      report.errors.push(`清理结果未确认：${error.message}`)
    }
  }
  return { dir, ...decision, action: progress?.action ?? 'retain', progress, gaps: report.gaps, errors: report.errors }
}
