/**
 * [F-G0RECLAIM-01 G0.2] 当例收尾与审计（自 controlled-case.ts 拆出的纯 Node 部分——
 * auto fixture 的 finally 段；拆出后可不经 `@playwright/test` 直接定向自测）。
 *
 * 当例审计（计划 §7·返工 r1 F2 后口径）：用例级持有身份，按真正 launch 懒登记
 * 目录（controlled-attempt recordAttempt——无活动用例不登记、守卫跳过为 0
 * attempt）；收尾对所有标题封账并 attach `t3-case-audit`（内容内联，非可变
 * 文件引用）。封账依据=**已缓存的真实退出事实**（T2=e2e-launch 退出观察回填、
 * direct=driver 回填；退出未观察到=未封账留置——「暂未看见文件」不得当 0）；
 * 进程退出后 attempt 目录内容不可再追加，先退出事实后读证据=读取的是终局证
 * 据（晚写不可越过退出事实）。证据三态区分：文件缺席（无证）与非法/不可读
 * （证据缺陷）分别处置，违规读取失败不得当「无违规」。
 *
 * 收尾次序（[F-G0RECLAIM-01 G0.2]）：①有界结束本例仍持有的实例（controlled-
 * case-exit.ts）→ ②等真实退出事实 → ③采 after-close（本例仍有效时）→ ④收集并
 * 封账。结束与退出观察共用一个总期限，关闭段不耗尽审计。结束未确认（总预算内
 * 未观察到真实退出）另记为收尾违规 case-exit-unconfirmed 并保持未封账；审计附件
 * 以 cleanup 字段另记收尾经手的实例及其结局。
 *
 * violation（main 侧策略落盘＋封账面合成项：脚本余量未用/证据不可读/收尾未确认
 * 实例退出）非空或未封账 → 当例**真实失败**：业务首败保留（夹具重抛业务错误）；
 * 仅当业务原本未失败（含「吞掉业务异常」）时由夹具抛出新的真实失败——不使用
 * testInfo.fail（其 expectedStatus 语义会把真实失败改成预期失败，首轮全量
 * 4 个 fatal 真失败被记成预期——返工 r1 删除该掩蔽路径）。
 *
 * 守卫跳过=0 attempt＋原 skip reason，空账附件仅表达确有本例；静态 prod 负证
 * 同款 0 attempt。前置拒绝（precondition/armed-unpublished）本就无 policy 装配
 * ——无 native-calls 是规定事实而非缺证（计划 §5 首格口径）。
 */
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  CASE_CLOSE_BOUND_MS,
  CASE_FINISH_BOUND_MS,
  collectCaseAttempts,
  collectedCostSamples,
  sampleG0Cost,
  startCaseFinishBudget,
  waitCaseExitFacts,
  type AttemptRecord
} from './controlled-attempt'
import { type CaseCleanupEntry, endCaseInstances } from './controlled-case-exit'

/** 证据读取三态：absent=证据路径确实未登记（lstat ENOENT——无证，不填 0）；
 * illegal=路径在档但断链/坏对象/不可读/形态不符，或读取失败（证据缺陷——不
 * 是「无违规」也不是「暂时没看见」，不得被 trap 覆盖）；ok=实值。
 * [返工 r3 T2] lstat 先行：断链符号链接 lstat 成功而 read ENOENT——旧代码把
 * 该 ENOENT 当缺席，前置分支曾用合法零 trap 封成合规（复审 r4 阻断 2）。 */
type EvidenceState = { state: 'absent' } | { state: 'illegal' } | { state: 'ok'; value: number }

/** 路径登记态：absent=lstat ENOENT（未登记）；illegal=在档但断链/非普通文件
 * （登记但坏）；ok=普通文件（可安全读取） */
type PathRegState = { state: 'absent' } | { state: 'illegal' } | { state: 'ok' }

function readPathRegistered(dir: string, name: string): PathRegState {
  let st: ReturnType<typeof lstatSync>
  try {
    st = lstatSync(join(dir, name))
  } catch (e) {
    if (typeof e === 'object' && e !== null && (e as { code?: string }).code === 'ENOENT') return { state: 'absent' }
    return { state: 'illegal' }
  }
  if (st.isSymbolicLink() || !st.isFile()) return { state: 'illegal' }
  return { state: 'ok' }
}

function readNumberFile(dir: string, name: string, schema: string): EvidenceState {
  const reg = readPathRegistered(dir, name)
  if (reg.state !== 'ok') return { state: reg.state }
  let text: string
  try {
    text = readFileSync(join(dir, name), 'utf-8')
  } catch {
    return { state: 'illegal' }
  }
  try {
    const doc = JSON.parse(text) as Record<string, unknown>
    // 返工 r3 S2：schema＋全部原生计数字段逐一核验（类型＋非负整数——任一非法
    // =不合约文档，不当「合法零」）
    if (doc.schema !== schema) return { state: 'illegal' }
    for (const f of ['open', 'save', 'message', 'errorBox', 'nativeDelegated']) {
      const v = doc[f]
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) return { state: 'illegal' }
    }
    return { state: 'ok', value: doc.nativeDelegated as number }
  } catch {
    return { state: 'illegal' }
  }
}

/** violation 文档读面：absent=无违规文件（规定事实）；illegal=证据缺陷（不当作
 * 无违规）；ok=逐条违规 */
function readViolationsEvidence(dir: string): { state: 'absent' | 'illegal' | 'ok'; value: Array<{ at: string; what: string; detail: string }> } {
  const reg = readPathRegistered(dir, 'violation.json')
  if (reg.state !== 'ok') return { state: reg.state, value: [] }
  let text: string
  try {
    text = readFileSync(join(dir, 'violation.json'), 'utf-8')
  } catch {
    return { state: 'illegal', value: [] }
  }
  try {
    const doc = JSON.parse(text) as { schema?: unknown; violations?: unknown }
    // 返工 r2 R3③：schema＋逐条字段核验（不合约文档=证据缺陷，不当「无违规」）
    if (doc.schema !== 'synapse-t3-violation/1' || !Array.isArray(doc.violations)) return { state: 'illegal', value: [] }
    for (const v of doc.violations) {
      const item = v as Record<string, unknown>
      if (typeof item.at !== 'string' || typeof item.what !== 'string' || typeof item.detail !== 'string') {
        return { state: 'illegal', value: [] }
      }
    }
    return { state: 'ok', value: doc.violations as Array<{ at: string; what: string; detail: string }> }
  } catch {
    return { state: 'illegal', value: [] }
  }
}

/** 前置拒绝 attempt 的原生观察面（fatal 夹具 trap-calls.json——夹具在产品 main
 * 加载前安装、先落盘、绝不真开框）：四类计数之和=「任何原生框调用被观测」的
 * 真实证据（计划 §5 第三格 native=0 的承载面）。absent/illegal=无证不填 0。 */
function readTrapTotal(dir: string): EvidenceState {
  const reg = readPathRegistered(dir, 'trap-calls.json')
  if (reg.state !== 'ok') return { state: reg.state }
  let text: string
  try {
    text = readFileSync(join(dir, 'trap-calls.json'), 'utf-8')
  } catch {
    return { state: 'illegal' }
  }
  try {
    const doc = JSON.parse(text) as Record<string, unknown>
    let total = 0
    for (const k of ['open', 'save', 'message', 'errorBox']) {
      const v = doc[k]
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) return { state: 'illegal' }
      total += v
    }
    return { state: 'ok', value: total }
  } catch {
    return { state: 'illegal' }
  }
}

/** 「脚本余量未用」检查（计划 §4 对话框机 violation 之一）：封账时 FIFO 仍在档
 * 且有未消费行=违规。缺席=净尽或从未安排（两者均合规）；读失败=证据缺陷。 */
function readRemainingScript(dir: string): { state: 'absent' | 'illegal' | 'ok'; value: number } {
  const reg = readPathRegistered(dir, 'dialog-script.jsonl')
  if (reg.state !== 'ok') return { state: reg.state, value: 0 }
  let text: string
  try {
    text = readFileSync(join(dir, 'dialog-script.jsonl'), 'utf-8')
  } catch {
    return { state: 'illegal', value: 0 }
  }
  const lines = text.split('\n').filter((l) => l.trim() !== '')
  return { state: 'ok', value: lines.length }
}

interface AuditViolation { attemptId: string; at: string; what: string; detail: string }

function toAuditAttempt(rec: AttemptRecord, evidence: { nativeCalls: EvidenceState; violations: unknown[] }): Record<string, unknown> {
  const base: Record<string, unknown> = {
    channel: rec.channel,
    runId: rec.runId,
    attemptId: rec.attemptId,
    exit: rec.exit ?? null,
    // 封账=真实退出事实在案＋原生调用证据在档可读（装配面=policy 计数、
    // 前置拒绝面=trap 计数——见 finishCase 的证据三态归一）
    sealed: rec.exit !== undefined && evidence.nativeCalls.state === 'ok',
    nativeCalls: evidence.nativeCalls.state === 'ok' ? evidence.nativeCalls.value : null
  }
  if (rec.channel === 't2') {
    base.ledgerRunId = rec.ledgerRunId ?? null
    base.launchId = rec.launchId ?? null
    base.attempt = rec.attempt ?? null
  } else {
    base.pid = rec.pid ?? null
    base.code = rec.code ?? null
    base.signal = rec.signal ?? null
    base.terminal = rec.terminal ?? null
  }
  return base
}

export interface CaseFinishInput {
  testId: string
  /** 框架重试号（testInfo.retry）：只结束与封账本次重试登记的实例与尝试 */
  retry: number
  /** 用例体未失败（testInfo.status === 'passed'）：仅此时审计不合格才另抛新的真实失败 */
  bodyPassed: boolean
  /** 用例体抛出的业务错误（未失败=undefined）——首败，收尾与封账抛错不得覆盖 */
  bodyError: unknown
  attach(name: string, attachment: { body: Buffer; contentType: string }): Promise<void>
}

/** 收尾预算注入缝（仅单测传；生产用缺省常量） */
export interface CaseFinishBounds { totalMs: number; closeMs: number }

const DEFAULT_BOUNDS: CaseFinishBounds = { totalMs: CASE_FINISH_BOUND_MS, closeMs: CASE_CLOSE_BOUND_MS }

/** auto fixture 的 finally 段：返回夹具应抛出的错误（业务首败原对象，或业务未失败时
 *  审计不合格的新错；无=undefined） */
export async function finishCase(input: CaseFinishInput, bounds: CaseFinishBounds = DEFAULT_BOUNDS): Promise<unknown> {
  const budget = startCaseFinishBudget(bounds.totalMs)
  // ① 有界结束本例仍持有的实例（[F-G0RECLAIM-01 G0.2]：已退出不再调用；在途关闭
  //    只等原操作；关闭返回不等于进程退出。本段不抛——结束未确认经收尾记录与封账
  //    违规另记，不覆盖业务首败）。关闭段至多占 closeMs，到界只是「继续等实际退出」
  const cleanup = await endCaseInstances(input.testId, input.retry, Math.min(bounds.closeMs, budget.remainingMs()))
  // ② 退出事实先行（返工 r1 F2：晚写不可越过退出事实——收集前有界等待，等待窗内
  //    迟到退出仍可经 updateAttemptRecord 落到在册记录）。与①共用总期限：关闭段
  //    已按界让出，余量全部归本段——关闭不返回也不耗尽审计与附件
  await waitCaseExitFacts(input.testId, budget.remainingMs())
  // pilot 费用门第 4 阶段（after-close——进程实际退出后采样；离散采样，
  // 非物理峰值硬界；采样失败不掩盖业务首败）。次序：先观察退出再采样——应用
  // 仍在时的读数不是 after-close；采样先于 collectCaseAttempts（收集会把
  // activeCaseId 置空——置空后采样会丢失 caseId 归属，pilot6 实证 after-close
  // 样本被过滤）
  try {
    sampleG0Cost(process.env, 'after-close', { once: true })
  } catch { /* 留置缺证如实 */ }
  const records = collectCaseAttempts(input.testId)
  const cleanupEntries: CaseCleanupEntry[] = cleanup.entries()
  const auditAttempts: Array<Record<string, unknown>> = []
  const allViolations: AuditViolation[] = []
  let allSealed = true
  for (const rec of records) {
    let nativeCalls = readNumberFile(rec.attemptDir, 'native-calls.json', 'synapse-t3-native-calls/1')
    const violations = readViolationsEvidence(rec.attemptDir)
    const remaining = readRemainingScript(rec.attemptDir)
    // 前置拒绝（armed-unpublished/precondition）本就无 policy 装配——无
    // native-calls 是规定事实而非缺证（计划 §5 首格口径）；其原生观察面=
    // 夹具 trap（先于产品 main 安装、先落盘）。返工 r2 R3②：trap 仅在
    // 规定应缺席且确实缺席时采用——非法证据不得被有效 trap 覆盖
    const preconditioned = rec.terminal === 'precondition' || rec.terminal === 'armed-unpublished'
    if (preconditioned && nativeCalls.state === 'absent') {
      const trap = readTrapTotal(rec.attemptDir)
      nativeCalls = trap
    }
    // 返工 r2 R3①：各通道非零原生调用一律违规（正常 attempt 非零曾可被
    // 封 ok/sealed=true 且无违规——复审阻断）
    if (nativeCalls.state === 'ok' && nativeCalls.value !== 0) {
      allViolations.push({ attemptId: rec.attemptId, at: '', what: 'native-call-observed', detail: `attempt 观测到 ${nativeCalls.value} 次原生框出口调用（受控链恒 0）` })
    }
    // 封账三要素（返工 r1 F2）：①已缓存的真实退出事实；②原生调用证据在档
    // 可读（装配面=policy 计数；前置拒绝面=trap 计数）；③证据非缺陷（违规/
    // 余量文件不可读=证据缺陷）
    const exitKnown = rec.exit !== undefined
    const evidenceDefect = nativeCalls.state === 'illegal' || violations.state === 'illegal' || remaining.state === 'illegal'
    if (!exitKnown || evidenceDefect || nativeCalls.state !== 'ok') allSealed = false
    for (const v of violations.value) allViolations.push({ attemptId: rec.attemptId, ...v })
    if (evidenceDefect) {
      allViolations.push({ attemptId: rec.attemptId, at: '', what: 'audit-evidence-illegal', detail: `attempt 证据不可读（native-calls=${nativeCalls.state} violation=${violations.state} script=${remaining.state}）——不当作无违规/不当作缺证` })
    }
    // 「脚本余量未用」（main 侧无法自证用例结束；封账面在退出事实后检查）
    if (remaining.state === 'ok' && remaining.value > 0) {
      allViolations.push({ attemptId: rec.attemptId, at: '', what: 'script-remaining-unused', detail: `FIFO 封账时仍有 ${remaining.value} 行未消费（安排有余而消费不足）` })
    }
    auditAttempts.push(toAuditAttempt(rec, { nativeCalls, violations: violations.value }))
  }
  // 收尾未确认实例退出（G0.2 另记）：只有「总预算内未观察到真实退出」才是失败——
  // 关闭被拒、关闭到界仍在途本身不判违规（退出随后被观察到即照常封账）
  for (const entry of cleanupEntries) {
    if (entry.exitObserved) continue
    const reason = entry.detail === undefined ? '' : `：${entry.detail}`
    allViolations.push({ attemptId: entry.attemptId, at: '', what: 'case-exit-unconfirmed', detail: `收尾未观察到实例退出（关闭=${entry.close}，发起=${entry.by}${reason}）——保持未封账，不补封` })
  }
  // 整例封账结论=全部尝试封账且无违规。失败文案报整例结论，逐尝试封账另列为
  // attemptsSealed——旧文案把 allSealed 写作 sealed，违规非空时与附件的 sealed:false
  // 自相矛盾（真窗实测：未用应答题报「violations=[…] sealed=true」）
  const caseSealed = allSealed && allViolations.length === 0
  const audit = {
    schema: 't3-case-audit/1',
    // 本机父层要核实工作进程也已退出；直接启动没有 T2 的逻辑启动号。
    workerPid: process.platform === 'linux' && process.env.SYNAPSE_E2E_CALL_ID ? process.pid : undefined,
    caseId: input.testId,
    retry: input.retry,
    sealed: caseSealed,
    violations: allViolations,
    attempts: auditAttempts,
    // 收尾经手的实例及其结局（另记；为空=本例实例在收尾前均已退出）
    cleanup: cleanupEntries
  }
  await input.attach('t3-case-audit', { body: Buffer.from(JSON.stringify(audit), 'utf-8'), contentType: 'application/json' })
  const samples = collectedCostSamples(input.testId)
  if (samples.length > 0) {
    const runId = records[0]?.runId ?? process.env.SYNAPSE_G0_RUN_ID ?? ''
    await input.attach('t3-slot-samples', { body: Buffer.from(JSON.stringify({ caseId: input.testId, runId, samples }), 'utf-8'), contentType: 'application/json' })
  }
  const auditBad = allViolations.length > 0 || !allSealed
  // 当例真实失败（返工 r1 F2 去掩蔽）：业务已失败=保留首败（不抛新错——
  // 首败即当例红，附件已在案）；业务未失败（含吞掉异常）=fixture 抛出新
  // 的真实失败。testInfo.fail 的 expectedStatus 语义（把真实失败改成预期
  // 失败）已删除——「哪怕调用者 catch 也须使当例 failed」由此承载。
  if (auditBad && input.bodyError === undefined && input.bodyPassed) {
    return new Error(`T3_CASE_AUDIT: sealed=${caseSealed} attemptsSealed=${allSealed} violations=${JSON.stringify(allViolations)}`)
  }
  return input.bodyError
}
