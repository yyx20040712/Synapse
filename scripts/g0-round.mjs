/** [F-G0RECLAIM-01] 普通轮经 Bash 私有管道持有上下文；历史轮由 runner 直接持有。
 * 显示包装只报告原值。收尾无扫描、按路径接管或重放接口。 */
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { beginRound, recordWrapper } from '../tests/utils/g0-evidence.mjs'
import { finishRound } from '../tests/utils/g0-finish.mjs'

function finish(context, facts) {
  const report = finishRound(context, facts)
  console.error(`[G0 单轮留证] ${JSON.stringify(report)}`)
  return { unsafeToContinue: report.unsafeToContinue }
}

export function beginCellRound({ command, runId, cell, leafAbs, t2RunId, roundDir, evidenceDir }) {
  const history = { runId, cell, leafAbs, t2RunId, roundDir, evidenceDir }
  const context = beginRound(command, { history, automatic: true })
  return { callId: context.callId, finish: (outcome) => finish(context, outcome) }
}

function displayResult([inner, outer, code, cancelled, signal, cancelSignal]) {
  return {
    inner: inner === '' ? null : Number(inner), outer: Number(outer), code: Number(code),
    cancelled: cancelled === '1', signal: signal || null, cancelSignal: cancelSignal || null
  }
}

export async function reportStatus(args) {
  if (process.platform !== 'linux') {
    console.error('G0 预检仅用于 Linux')
    return 1
  }
  const { checkStatus } = await import('../tests/utils/g0-status.mjs')
  const result = checkStatus(args)
  if (!result) {
    console.error('用法：node scripts/g0-round.mjs status app | status --group <w2…w8|all>')
    return 2
  }
  console.log(JSON.stringify(result.report))
  return result.code
}

export async function reportClose(args) {
  if (args.length) {
    console.error('用法：node scripts/g0-round.mjs close')
    return 2
  }
  if (process.platform !== 'linux') {
    console.log('当前平台不使用 Linux 真窗槽位。')
    return 0
  }
  const { closeSession } = await import('../tests/utils/g0-close.mjs')
  return closeSession()
}

async function main([mode, ...args]) {
  if (mode === 'close') {
    process.exitCode = await reportClose(args)
    return
  }
  if (mode === 'status') {
    process.exitCode = await reportStatus(args)
    return
  }
  if (mode === 'display') {
    recordWrapper(displayResult(args))
    return
  }
  if (mode !== 'app') throw new Error('未知的单轮调用')
  const context = beginRound(args, { parentPid: process.ppid, automatic: true })
  process.stdout.write(`${context.callId}\n`)
  // Bash 等待本轮显示真正退出后才发这一行。管道先断（父层中断）不自行续办。
  const lines = createInterface({ input: process.stdin })
  for await (const line of lines) {
    finish(context, { wrapper: displayResult(line.split('\t')) })
    return
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await main(process.argv.slice(2))
  } catch (error) {
    console.error(`[G0 单轮留证异常] ${error.message}`)
    process.exitCode = 1
  }
}
