import { join } from 'node:path'
import { inventory, readDoc, store } from './g0-archive.mjs'
import { audit } from './g0-audit.mjs'
import { capture } from './g0-capture.mjs'
import { claimRound } from './g0-evidence.mjs'

/** [F-G0RECLAIM-01] 只给出处置建议；不能用测试结果替代归属和停用证明。 */
export function decide(check) {
  if (check.interrupted !== false || check.persisted !== true || check.bound !== true || check.idle !== true) return 'retain'
  return check.passed === true && check.complete === true ? 'reclaim' : 'quarantine'
}

/** 原判读已结束。复制失败另记，不让处置结果成为测试退出码。 */
export function finishRound(context, outcome) {
  const state = claimRound(context)
  const { dir, request } = state
  const report = { attempts: [], gaps: [], errors: [], unsafeToContinue: false }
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
    // G0.4 的独立归属和停用证明尚未接入。留置不等于释放，不能由签发关联推断。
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
  try {
    store(join(dir, 'checks.json'), report)
    const files = inventory(dir)
    store(join(dir, 'manifest.json'), { callId: request.callId, files })
    check.persisted = report.errors.length === 0
  } catch (error) {
    report.errors.push(`证据清单：${error.message}`)
  }
  const action = decide(check)
  try {
    store(join(dir, 'decision.json'), { check, action, unsafeToContinue: report.unsafeToContinue })
  } catch (error) {
    report.errors.push(`处置记录：${error.message}`)
    check.persisted = false
  }
  return { dir, check, action, gaps: report.gaps, errors: report.errors, unsafeToContinue: report.unsafeToContinue }
}
