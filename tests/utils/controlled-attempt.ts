/**
 * [F-TESTSYS-01 T3] 受控 attempt 登记（worker/驱动侧创建方；Linux 专属）——使用
 * G0 已下发的真实活动轮（SYNAPSE_G0_* env），在其专用子目录按 case/attempt 排他
 * 新建私有空目录与 profile 目录，owner 在 attempt 目录**外**（<root>/attempts/
 * <attemptId>.json）登记 run/attempt/userData/dir 对象签名；固定 env 字段下发
 * main（SYNAPSE_T3_ATTEMPT_ID / SYNAPSE_T3_USER_DATA）。创建时校验＋使用前二次
 * 核验（verifyAttempt——spawn 前由 e2e-launch/fatal driver 调用）；Node 只读路径
 * 校验单源=verifyG0Child（src/main/controlled-identity 经 g0-identity re-export）。
 *
 * T2 retry 创建新 attempt、同 userData（userDataDir 显式传入即复用，不重建）；
 * 用例同库 seed/relaunch 保持原路径。attemptId=随机 128 位 hex，不复用父轮、
 * launchId 或 PID。T2 的 SYNAPSE_LAUNCH_* 账本身份与 G0 runId 分别保留，不合并。
 *
 * 费用采样（pilot 成本门）：sampleG0Cost 对已验 grant 归一 checkG0Admission 实读
 * （st_blocks×512、槽签名核对），SYNAPSE_T3_COST_PROBE=1 时由 controlled-case/
 * e2e-launch/globalSetup 的 owner 收口装配调用；缺 stage 样本即停（计划 §7）。
 * 本件不删除/不接管任何轮目录、不自动回收、不写老 T1 observed。
 */
import { mkdirSync, writeFileSync, readFileSync, lstatSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import {
  readLiveG0Grant,
  g0DirSig,
  verifyG0Child,
  type G0DirSig,
  type G0VerifiedGrant
  // @ts-expect-error Node 24 type-strip requires the explicit .ts specifier (TS5097; bundler+noEmit tree, do not amend tsconfig)
} from './g0-identity.ts'
// @ts-expect-error Node 24 type-strip requires the explicit .ts specifier (TS5097; bundler+noEmit tree, do not amend tsconfig)
import { checkG0Admission, type G0BudgetSample } from './g0-budget.ts'
import {
  T3_ATTEMPT_SCHEMA,
  T3_ENV_ATTEMPT_ID,
  T3_ENV_USER_DATA,
  type T3AttemptDoc
  // @ts-expect-error Node 24 type-strip requires the explicit .ts specifier (TS5097; bundler+noEmit tree, do not amend tsconfig)
} from '../../src/main/controlled-fatal.ts'

/** 已登记 attempt（env=spawn 用的完整受控字段集；grant 为签发时验活快照） */
export interface AttemptRegistration {
  attemptId: string
  attemptDir: string
  userDataDir: string
  grant: G0VerifiedGrant
  attemptSig: G0DirSig
  userDataSig: G0DirSig
  env: Record<string, string>
}

export const ATTEMPT_DOC_BYTES_MAX = 16384

/** attempt 登记文档（与 main 侧 T3AttemptDoc 同构；此处为创建方写入面） */
function attemptDoc(runId: string, attemptId: string, attemptDir: G0DirSig, userData: G0DirSig): T3AttemptDoc {
  return { schema: T3_ATTEMPT_SCHEMA, runId, attemptId, attemptDir, userData }
}

/**
 * 排他创建并登记一个受控 attempt。硬性前提：env 已带完整 G0 字段且三方验活通过
 * （缺/错根在创建前拒绝——调用方不得先建目录再补凭据）。userDataDir 传入=复用
 * （T2 retry 同库）；缺省=在本轮 tmp 内新建 profile 目录（0700、短随机名）。
 */
export function createAttemptRegistration(opts: {
  env: Readonly<NodeJS.ProcessEnv>
  /** 用例标识（审计与 violation 归责展示用，不参与身份） */
  caseLabel: string
  /** T2 retry/同库重启复用已存在的 userData；缺省新建 profile 目录 */
  userDataDir?: string
  pid?: number
}): AttemptRegistration {
  const g = readLiveG0Grant(opts.env)
  if (!g.ok) throw new Error(`[T3-attempt] 活动轮验活失败（不降级、不建目录）：${g.reason} ${g.detail ?? ''}（case=${opts.caseLabel}）`)
  const grant = g.value
  const attemptId = randomBytes(16).toString('hex')
  const attemptDir = join(grant.attempts.path, attemptId)
  mkdirSync(attemptDir, { recursive: false, mode: 0o700 })
  const userDataDir = opts.userDataDir ?? join(grant.tmp.path, `p-${randomBytes(6).toString('hex')}`)
  if (opts.userDataDir === undefined) mkdirSync(userDataDir, { recursive: false, mode: 0o700 })
  const attemptSig = captureSig(attemptDir, grant, 'attempt', opts.caseLabel)
  const userDataSig = captureSig(userDataDir, grant, 'profile', opts.caseLabel)
  const doc = attemptDoc(grant.runId, attemptId, attemptSig, userDataSig)
  const docPath = join(grant.attempts.path, `${attemptId}.json`)
  const payload = Buffer.from(JSON.stringify(doc), 'utf-8')
  if (payload.byteLength > ATTEMPT_DOC_BYTES_MAX) throw new Error(`[T3-attempt] 登记文档超限：${payload.byteLength}`)
  writeFileSync(docPath, payload, { flag: 'wx', mode: 0o600 })
  const reg: AttemptRegistration = {
    attemptId, attemptDir, userDataDir, grant, attemptSig, userDataSig,
    env: { ...opts.env, [T3_ENV_ATTEMPT_ID]: attemptId, [T3_ENV_USER_DATA]: userDataDir } as Record<string, string>
  }
  verifyAttempt(reg, opts.env, opts.pid)
  return reg
}

/** 捕获签名并即时复核（创建时校验；签名来自创建方独立登记，不用待验路径自证） */
function captureSig(dir: string, grant: G0VerifiedGrant, kind: 'profile' | 'attempt', caseLabel: string): G0DirSig {
  const sig = g0DirSig(dir)
  if (!sig.ok) throw new Error(`[T3-attempt] 签名捕获失败：${dir} ${sig.detail ?? ''}（case=${caseLabel}）`)
  const v = verifyG0Child(grant, kind, dir, sig.value)
  if (!v.ok) throw new Error(`[T3-attempt] 创建校验失败：${kind} ${dir} ${v.reason} ${v.detail ?? ''}`)
  return v.value
}

/** 使用前二次核验（spawn 前调用；任何漂移=硬停不启动）：重新验活 grant、重读登记文档、双路径复核 */
export function verifyAttempt(reg: AttemptRegistration, env: Readonly<NodeJS.ProcessEnv>, pid?: number): void {
  const g = readLiveG0Grant(env)
  if (!g.ok) throw new Error(`[T3-attempt] spawn 前验活失败：${g.reason} ${g.detail ?? ''}`)
  const live = g.value
  if (live.runId !== reg.grant.runId || live.root.path !== reg.grant.root.path) throw new Error('[T3-attempt] spawn 前验活与登记轮不符（不缓存授权）')
  const docPath = join(live.attempts.path, `${reg.attemptId}.json`)
  const st = lstatSync(docPath)
  if (st.isSymbolicLink() || !st.isFile() || st.nlink !== 1 || (st.mode & 0o777) !== 0o600) throw new Error(`[T3-attempt] 登记文档形态漂移：${docPath}`)
  const doc = JSON.parse(readFileSync(docPath, 'utf-8')) as T3AttemptDoc
  if (doc.schema !== T3_ATTEMPT_SCHEMA || doc.runId !== live.runId || doc.attemptId !== reg.attemptId) throw new Error('[T3-attempt] 登记文档身份不符')
  const a = verifyG0Child(live, 'attempt', reg.attemptDir, doc.attemptDir)
  if (!a.ok) throw new Error(`[T3-attempt] attempt 复核失败：${a.reason} ${a.detail ?? ''}`)
  const u = verifyG0Child(live, 'profile', reg.userDataDir, doc.userData)
  if (!u.ok) throw new Error(`[T3-attempt] userData 复核失败：${u.reason} ${u.detail ?? ''}`)
  if (reg.attemptSig.ino !== a.value.ino || reg.userDataSig.ino !== u.value.ino) throw new Error('[T3-attempt] 创建签名与复核对象漂移')
  void pid
}

/** worker 内当例审计登记表：controlled-case 以 testId 边界收集本例的 attempts */
const caseRegistry = new Map<string, Array<AttemptRecord>>()
let activeCaseId: string | null = null
let activeCaseRetry = 0

export interface AttemptRecord {
  channel: 't2' | 'direct'
  runId: string
  attemptId: string
  attemptDir: string
  userDataDir: string
  /** T2 途径：launch 账本身份（t3 身份之外的账本对账键） */
  ledgerRunId?: string
  launchId?: string
  attempt?: number
  /** direct 途径：真实退出事实（不能伪造 T2 账目） */
  pid?: number
  code?: number | null
  signal?: string | null
  terminal?: 'uncaught' | 'bootstrap-failed' | 'precondition' | 'armed-unpublished' | null
  /** 真实退出观察事实（返工 r1 F2 封账依据：T2=e2e-launch 退出观察回填；
   * direct=driver 收集到真实 code/signal 后回填。undefined=退出未观察到——
   * 封账不得据此判定通过） */
  exit?: { code: number | null; signal: string | null }
  registeredAt: string
}

export function beginCase(caseId: string, retry = 0): void {
  activeCaseId = caseId
  activeCaseRetry = retry
  // [F-G0RECLAIM-01 G0.2] 每次开例新建空账：同题框架重试、或上一次收尾中断未收集的
  // 残留记录不得并入本次审计（迟到补录按 attemptId 只在本次账内查找，查不到即丢弃）
  caseRegistry.set(caseId, [])
}

/** 活动用例定位：用例 ID＋框架重试号 */
export interface CaseRef { caseId: string; retry: number }

/** 当前活动用例；无活动用例=null——实例登记与收尾据此定位本次重试 */
export function activeCase(): CaseRef | null {
  return activeCaseId === null ? null : { caseId: activeCaseId, retry: activeCaseRetry }
}

/** 懒登记：launchSynapse/fatal driver 在真实创建 attempt 后调用（无活动用例=不登记） */
export function recordAttempt(rec: Omit<AttemptRecord, 'registeredAt'>): void {
  const list = activeCaseId !== null ? caseRegistry.get(activeCaseId) : undefined
  if (list === undefined) return
  list.push({ ...rec, registeredAt: new Date().toISOString() })
}

/** 退出事实补录（返工 r1 F2 封账依据）：T2=e2e-launch 退出观察回填、direct=driver
 * 收集到真实 code/signal 后回填；封账读已缓存事实，不再查询失效句柄 */
export function updateAttemptRecord(attemptId: string, patch: Partial<Pick<AttemptRecord, 'pid' | 'code' | 'signal' | 'terminal' | 'exit'>>): void {
  if (activeCaseId === null) return
  const list = caseRegistry.get(activeCaseId)
  if (list === undefined) return
  const rec = list.find((r) => r.attemptId === attemptId)
  if (rec !== undefined) Object.assign(rec, patch)
}

export function collectCaseAttempts(caseId: string): AttemptRecord[] {
  activeCaseId = null
  const list = caseRegistry.get(caseId) ?? []
  caseRegistry.delete(caseId)
  return list
}

/** 收集前有界等待退出事实（返工 r1 F2：封账读取必须在「可观察退出」之后——
 * 晚到退出（销毁→exit 事件毫秒级落差、受控 quit 握手迟到销毁）在此等待窗内
 * 仍可经 updateAttemptRecord 落到在册记录；collectCaseAttempts 会置空
 * activeCaseId 使迟到补录被丢弃，故等待必须在收集**之前**且保持注册表在册）。
 * [F-G0RECLAIM-01 G0.2] 上界由调用方按收尾预算的余量给出（原固定 8s 界及其依据
 * 见 CASE_FINISH_BOUND_MS；与结束在册实例共用总期限），本函数只等不收——采样须
 * 在收集之前、本例仍有效时进行。到界仍缺（如 worker teardown 关闭在封账之后）=
 * 如实留置缺证，不伪造。 */
export async function waitCaseExitFacts(caseId: string, boundMs: number): Promise<void> {
  const deadline = Date.now() + boundMs
  const list = caseRegistry.get(caseId) ?? []
  while (Date.now() < deadline && activeCaseId === caseId && list.some((r) => r.exit === undefined)) {
    await new Promise((resolve) => setTimeout(resolve, CASE_EXIT_POLL_MS))
  }
}

/** [F-G0RECLAIM-01 G0.2] 当例收尾总预算（毫秒）：结束在册实例与退出观察共用一个
 *  总期限。8s 沿用收集前退出等待的原界（返工 r1 F2 实测最坏迟到退出≈断言超时后
 *  5.2s——F-QUITHAND-01 双窗销毁，账本 lr-20261203T164304-baf460 L2 sinceOkMs=12494，
 *  8s 覆盖并留余量）。 */
export const CASE_FINISH_BOUND_MS = 8000

/** [F-G0RECLAIM-01 G0.2] 其中结束在册实例（关闭段）至多占用的时间：余下至少 5s 归
 *  退出观察、采样、封账与附件——关闭不返回也不耗尽审计。 */
export const CASE_CLOSE_BOUND_MS = 3000

/** 退出事实等待的轮询间隔（毫秒） */
const CASE_EXIT_POLL_MS = 25

export interface CaseFinishBudget {
  /** 距总期限的剩余毫秒（不为负） */
  remainingMs(): number
}

export function startCaseFinishBudget(totalMs: number = CASE_FINISH_BOUND_MS, now: () => number = Date.now): CaseFinishBudget {
  const deadline = now() + totalMs
  return { remainingMs: () => Math.max(0, deadline - now()) }
}

/** 最近一次登记（六格之五的常规入口正例需要受控身份写合法 confirm） */
export function lastAttemptRecord(): AttemptRecord | null {
  if (activeCaseId === null) return null
  const list = caseRegistry.get(activeCaseId)
  return list !== undefined && list.length > 0 ? (list[list.length - 1] ?? null) : null
}

/** 当前用例最近一次登记的受控 attempt 目录（受控对话框安排/计数读面的路径源；
 * 非受控通道（无登记/直接通道）即抛——调用方不得对非 T2 launch 安排脚本） */
export function currentAttemptDir(): string {
  const rec = lastAttemptRecord()
  if (rec === null || rec.channel !== 't2') throw new Error('[T3-attempt] 当前用例无已登记的 t2 attempt（不能安排受控对话框）')
  return rec.attemptDir
}

/** 平台分流读面（返工 r2 R1）：仅 Linux 解析登记（未登记即抛）；win32/其他
 * 平台返回 null——Windows legacy worker 无 auto fixture 登记，无条件解析曾使
 * 各 spec 调用点在进入 arrangeDialogs 的 win32 分支前即抛（复审 r2 阻断 1）。 */
export function currentAttemptDirIfLinux(): string | null {
  if (process.platform !== 'linux') return null
  return currentAttemptDir()
}

/** pilot 费用采样（SYNAPSE_T3_COST_PROBE=1 时由受控装配点调用；实读、不猜测）。
 * 每阶段每 worker 至多一次（真实费用扫描有 IO 成本——215 用例全量降频到此）；
 * 样本带 activeCaseId 归属，caseAudit seal 时按用例过滤 attach。
 *
 * 采样口径与 G0 默认实现单一真相源（主控裁决 2026-12-03 停点 a）：Chromium
 * Singleton{Lock,Socket,Cookie} 固定名 symlink 的零费用不跟随豁免已修入
 * g0-budget.ts scanDirCost 默认实现（签发/采样/收口同规则），此处不再注入
 * 特化读数。 */
const costSamples: Array<{ caseId: string | null; stage: string; slotBytes: number; totalBytes: number; diskFree: number; tmpFree: number }> = []
const sampledStages = new Set<string>()

export function collectedCostSamples(caseId: string): Array<{ stage: string; slotBytes: number; totalBytes: number; diskFree: number; tmpFree: number }> {
  return costSamples.filter((s) => s.caseId === caseId).map(({ stage, slotBytes, totalBytes, diskFree, tmpFree }) => ({ stage, slotBytes, totalBytes, diskFree, tmpFree }))
}

export function sampleG0Cost(env: Readonly<NodeJS.ProcessEnv>, stage: string, opts: { once?: boolean } = {}): G0BudgetSample | null {
  if (opts.once === true && sampledStages.has(stage)) return null
  const enabled = env.SYNAPSE_T3_COST_PROBE === '1'
  const g = readLiveG0Grant(env)
  if (!g.ok) throw new Error(`[T3-cost] ${stage} 采样失败（凭据验活）：${g.reason}`)
  const s = checkG0Admission(g.value)
  if (!s.ok) throw new Error(`[T3-cost] ${stage} 准入复核失败（停止继续写入/启动）：${s.reason}`)
  if (opts.once === true) sampledStages.add(stage)
  costSamples.push({ caseId: activeCaseId, stage, slotBytes: s.value.slotBytes, totalBytes: s.value.totalBytes, diskFree: s.value.freeDedicatedBytes, tmpFree: s.value.freeTmpBytes })
  if (enabled) console.log(`T3_COST_SAMPLE ${JSON.stringify({ stage, caseId: activeCaseId, slotBytes: s.value.slotBytes, totalBytes: s.value.totalBytes, diskFree: s.value.freeDedicatedBytes, tmpFree: s.value.freeTmpBytes })}`)
  return s.value
}
