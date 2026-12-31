/**
 * 历史 e2e 每格父层建轮与收尾接缝（F-G0RECLAIM-01 G0.3「普通轮和历史每格共用
 * 父层收尾」的历史侧；调用点=history-e2e-runner-core.mjs 的 runCell）。
 *
 * 父层（scripts/run-history-e2e.mjs 在 Linux、非 CI 且未设显式 CI 暂存时装配
 * scripts/g0-round.mjs 的 beginCellRound；Windows、CI 与显式 CI 暂存不装配）经
 * deps.beginCellRound 为每格建轮上下文并返回句柄 { callId, finish }。本件只含
 * 接缝的纯函数，不含任何处置权：
 * 1. openCellRound：调 beginCellRound 并校验返回形状（callId=非空字符串、
 *    finish=函数；同步返回或同值 Promise 均等待）。begin 抛错、拒绝或形状非法
 *    ＝启动前证据目录故障——调用点按 code 1 不启动，也不产生 finish 调用（无句柄
 *    不产生处置权）。未装配 beginCellRound＝返回 handle:null，调用点走原路径。
 * 2. settleCellRound：最终格结果取得后调 handle.finish(input) 并等待。返回
 *    null＝父层确认原件已保全；否则返回单报条目 { unsafeToContinue, fault }。
 *    finish 抛错、拒绝或返回形状非法＝无法确认是否保全，按 unsafeToContinue=true
 *    上报。本函数不抛：调用点的格结果、原码与原异常不被收尾结果覆盖。
 *
 * 是否阻止后续启动由调用点判定（仅本格通过且有下一格；末格与失败格原码不变）。
 * 子环境只多 SYNAPSE_E2E_CALL_ID=<callId>（父层每格一次性调用号——只用于推导
 * 交接位置，不是源槽、移存目标或批准；交接缺失或重放不产生处置权）。
 * 类型垫片=同名 .d.mts。
 */

/** 子环境关联号（父层每格一次性调用号；cleanEnv 之后由调用点显式加回） */
export const SYNAPSE_E2E_CALL_ID_ENV = 'SYNAPSE_E2E_CALL_ID'

function describeThrown(err) {
  return err instanceof Error ? `${err.name}: ${err.message}` : String(err)
}

/**
 * 每格父层建轮。返回 { ok: true, handle }（handle=null 表示未装配）或
 * { ok: false, fault }（fault=故障说明；调用点按启动前证据目录故障 code 1 不启动）。
 */
export async function openCellRound(beginCellRound, begin) {
  if (typeof beginCellRound !== 'function') return { ok: true, handle: null }
  let handle
  try {
    handle = await beginCellRound(begin)
  } catch (err) {
    return { ok: false, fault: `父层建轮异常：${describeThrown(err)}` }
  }
  const missing = []
  if (handle === null || typeof handle !== 'object') {
    missing.push('对象句柄')
  } else {
    if (typeof handle.callId !== 'string' || handle.callId === '') missing.push('callId（非空字符串）')
    if (typeof handle.finish !== 'function') missing.push('finish（函数）')
  }
  if (missing.length > 0) {
    return { ok: false, fault: `父层建轮返回形状非法（缺 ${missing.join('、')}）` }
  }
  return { ok: true, handle }
}

/** 异常说明（格流程抛异常时 finish 入参的 result 形态；纯数据可落盘，不传 Error 实例）。 */
export function describeException(err) {
  const isError = err instanceof Error
  return { threw: true, name: isError ? err.name : typeof err, message: isError ? err.message : String(err) }
}

/** finish 入参的 judge 标签：子码非零=not_run（与格判读行同值）；子码零=原判读结果
 *  （通过 pass／红 red）。 */
export function finishJudgeOf(outcome, childStatus) {
  if (childStatus !== 0) return 'not_run'
  return outcome.ok ? 'pass' : 'red'
}

/**
 * 每格父层收尾。handle=null（未装配）直接返回 null。input={ childStatus, signal,
 * judge, result }（result=原格结果或异常说明）。任何无法确认是否保全的结果都按
 * unsafeToContinue 上报——未知不当作已保全。
 */
export async function settleCellRound(handle, input) {
  if (handle === null) return null
  let report
  try {
    report = await handle.finish(input)
  } catch (err) {
    return { unsafeToContinue: true, fault: `收尾异常（无法确认唯一原件是否保全）：${describeThrown(err)}` }
  }
  if (report === null || typeof report !== 'object' || typeof report.unsafeToContinue !== 'boolean') {
    return { unsafeToContinue: true, fault: '收尾返回形状非法（期望 { unsafeToContinue: boolean }，无法确认唯一原件是否保全）' }
  }
  return report.unsafeToContinue ? { unsafeToContinue: true, fault: null } : null
}

/** 收尾单报（console.error 一行；单列，不改格结果与原码）。report=null 不输出。 */
export function logFinishReport(cell, report) {
  if (report === null) return
  const text = report.fault ?? '父层报告唯一原件仍可能被覆盖（unsafeToContinue=true）'
  console.error(`[history-e2e 收尾单报 ${cell}] ${text}——单列不改格结果与原码`)
}
