/**
 * [F-TESTSYS-01 T3] 受控主进程的资格判定、fatal 出口与固定故障协议（仅 Linux +
 * 未打包 + 显式 G0 请求启用；普通用户/打包/裸启零行为变化——正常启动不新增私有
 * 目录读取、不变更锁否→quit、锁是→scheme→ready 顺序）。
 *
 * 资格状态机（t3-impl-plan.md §4，launcher 与 main 两侧独立防错）：
 * platform-legacy（win32/非 Linux）与 normal（已打包或无显式请求）是终态——绝不
 * 安装/绑定/出版/排程；CI、单个 SYNAPSE_USER_DATA 均不算显式请求。打包收到显式
 * 请求也走原用户出口（本件判 normal）。linux-requested→rejected：G0 字段不全/
 * 凭据校验失败/attempt 登记不符/setPath 核对失败——逐原因记 precondition，不触
 * 默认锁/框/注册/fallback；rejected 出口=仅同步 stderr + 非零退出（可信目录读写
 * 前不落盘）。requested→validated→profile-bound→handler-installed→armed。
 *
 * fatal 协议文件（全部落在已验 attempt 目录内，0600 普通单链、wx 临时+close 后
 * rename 到固定名、先查旧目标禁止覆盖旧授权；坏 JSON/类型/链接不是「暂时没看见」）：
 * armed.json 恰为 {runId,attemptId,pid}（诊断 fatal-handler-armed 只进 stderr，
 * 不参与控制）；terminal.json 首次同步终态（outcome=uncaught|bootstrap-failed、
 * 原始 error、triple）+ fd2 同步标错 + 非零退出；armed 固定目标不可发布=
 * precondition armed-unpublished（调用方 code 2）。terminal/rejected 后任何输入
 * 无二次发布、执行或注册；非法迁移只记 stderr 不回退。
 *
 * 边界：本件不 import tests/**、不读 confirm.json（确认消费属测试夹具）、无
 * fixture 路径、无固定 throw/标记、无动态代码或 IPC；不提供任何放宽校验的运行时
 * 分支（注入缝仅供单测/受控驱动）。
 */
import { closeSync, lstatSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs'
import { platform as osPlatform } from 'node:os'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import {
  classifyG0Env,
  verifyG0Child,
  readLiveG0Grant,
  type G0DirSig,
  type G0Result,
  type G0VerifiedGrant
  // @ts-expect-error Node 24 type-strip requires the explicit .ts specifier (TS5097; bundler+noEmit tree, do not amend tsconfig)
} from './controlled-identity.ts'
import type { DialogOutlet } from './native-dialog-policy'

/** bootstrap 受控绑定（index 组装件构造；同一原生出口实例贯穿。type-only 导入——
 * 与 native-dialog-policy 的 publishFixed 值依赖不成运行时环） */
export interface ControlledMainBinding {
  /** 已验证并绑定（index 首次锁前 setPath+核对通过）的 userData 目录 */
  userDataDir: string
  /** 受控对话框策略出口（dialogs 打桩与 quit 确认共用） */
  outlet: DialogOutlet
  /** bootstrap 失败终态出口（terminal 落盘+fd2+非零退出——不弹原生框） */
  writeBootstrapFailed(e: unknown): void
}


/** armed/confirm 三字段身份（attemptId 高熵每次新分配，不复用父轮/launchId/PID） */
export interface FatalTriple { runId: string; attemptId: string; pid: number }

/** attempt 登记文档（owner/驱动侧在 attempt 目录**外**落盘；main 只读核验，不签发） */
export interface T3AttemptDoc {
  schema: 'synapse-t3-attempt/1'
  runId: string; attemptId: string
  attemptDir: G0DirSig; userData: G0DirSig
}
export const T3_ATTEMPT_SCHEMA = 'synapse-t3-attempt/1'
export const T3_ENV_ATTEMPT_ID = 'SYNAPSE_T3_ATTEMPT_ID'
export const T3_ENV_USER_DATA = 'SYNAPSE_T3_USER_DATA'
export const T3_ATTEMPT_DOC_BYTES_MAX = 16384
export const ARMED_FILE = 'armed.json'
export const CONFIRM_FILE = 'confirm.json'
export const TERMINAL_FILE = 'terminal.json'

/** 资格判定结果：normal=普通路径零行为变化；rejected=硬拒（不触锁/框/注册） */
export type ControlledRequest =
  | { kind: 'normal' } | { kind: 'rejected'; reason: string; detail: string }
  | { kind: 'controlled'; grant: G0VerifiedGrant; attemptId: string; attemptDir: string; userDataDir: string; triple: FatalTriple }

/** 资格判定注入缝（默认真实读数；单测注入伪 env/fs/setPath——不放宽校验） */
export interface ControlledProbeDeps {
  platform?: () => string; isPackaged?: boolean; pid?: number
  env?: Readonly<Record<string, string | undefined>>
  readGrant?: (env: Readonly<Record<string, string | undefined>>) => { ok: true; value: G0VerifiedGrant } | { ok: false; reason: string; detail?: string }
  /** Node 只读路径校验单源替换缝（默认=真 verifyG0Child，仍以注入 env 验活；
   * 仅供纯单测合成目录签名——生产调用方不得传入） */
  verifyChild?: (grant: G0VerifiedGrant, kind: 'profile' | 'attempt', path: string, created: G0DirSig) => G0Result<G0DirSig>
  lstat?: (p: string) => { isFile(): boolean; isSymbolicLink(): boolean; uid: number; mode: number; nlink: number; size: number }
  readFile?: (p: string) => string; bindUserData?: (dir: string) => { ok: true; actual: string } | { ok: false; detail: string }
}

const FAIL = (reason: string, detail: string): { kind: 'rejected'; reason: string; detail: string } => ({ kind: 'rejected', reason, detail })
const attemptRejection = (detail: string) => FAIL('attempt-rejected', detail)
const isSig = (v: unknown): v is G0DirSig =>
  typeof v === 'object' && v !== null && typeof (v as G0DirSig).path === 'string' && typeof (v as G0DirSig).dev === 'number' && typeof (v as G0DirSig).ino === 'number' && typeof (v as G0DirSig).uid === 'number' && typeof (v as G0DirSig).mode === 'number'

/**
 * 资格判定（index 组装件调用；先平台/打包判定，再分类 env，最后才访问文件——
 * normal 零盘读）。requested 且有效时完成 userData 绑定并核对实际路径
 * （index 在首次锁前调用；绑定失败=不继续锁，不把前置失败算 uncaught）。
 */
export function prepareControlledMain(deps: ControlledProbeDeps = {}): ControlledRequest {
  if ((deps.platform ?? osPlatform)() !== 'linux' || deps.isPackaged === true) return { kind: 'normal' }
  const env = deps.env ?? process.env
  const cls = classifyG0Env(env)
  if (cls.kind === 'none') return { kind: 'normal' }
  if (cls.kind === 'partial') return FAIL('incomplete-env', `G0 字段不全：${cls.present.join(',')}`)
  const g = deps.readGrant !== undefined ? deps.readGrant(env) : readLiveG0Grant(env)
  if (!g.ok) return FAIL(g.reason, g.detail ?? 'grant 校验失败')
  const attemptId = env[T3_ENV_ATTEMPT_ID] ?? ''
  if (!/^[0-9a-f]{32}$/.test(attemptId)) return attemptRejection('attemptId 缺席或非 32 位小写 hex')
  const doc = readAttemptDoc(g.value, attemptId, deps)
  if (!('value' in doc)) return doc
  const actual = deps.bindUserData !== undefined ? deps.bindUserData(doc.value.userData.path) : { ok: false as const, detail: 'bindUserData 注入缺席' }
  if (!actual.ok) return attemptRejection(`setPath 失败或实际路径不符：${actual.detail}`)
  const pid = deps.pid ?? process.pid
  return { kind: 'controlled', grant: g.value, attemptId, attemptDir: doc.value.attemptDir.path, userDataDir: doc.value.userData.path, triple: { runId: g.value.runId, attemptId, pid } }
}

/** attempt 登记文档核验：常规单链 0600 本 UID≤16KiB→schema/runId/attemptId 对账→G0 双 verify。
 * 失败=直接返回 ControlledRequest 的 rejected 形状（调用以 `'value' in doc` 窄化） */
function readAttemptDoc(grant: G0VerifiedGrant, attemptId: string, deps: ControlledProbeDeps): { value: T3AttemptDoc } | Extract<ControlledRequest, { kind: 'rejected' }> {
  const lstat = deps.lstat ?? ((p: string) => lstatSync(p))
  const readFile = deps.readFile ?? ((p: string) => readFileSync(p, 'utf-8'))
  const verify = deps.verifyChild ?? ((g: G0VerifiedGrant, kind: 'profile' | 'attempt', path: string, created: G0DirSig) => verifyG0Child(g, kind, path, created, { env: deps.env }))
  const docPath = join(grant.attempts.path, `${attemptId}.json`)
  let st: ReturnType<typeof lstat>
  try {
    st = lstat(docPath)
  } catch {
    return attemptRejection(`登记文档缺失：${docPath}`)
  }
  if (st.isSymbolicLink() || !st.isFile() || st.nlink !== 1) return attemptRejection('登记文档是链接或非常规单链对象')
  if (st.uid !== (typeof process.getuid === 'function' ? process.getuid() : -1) || (st.mode & 0o777) !== 0o600) return attemptRejection('登记文档权限/属主不符（0600 本 UID）')
  if (st.size > T3_ATTEMPT_DOC_BYTES_MAX) return attemptRejection(`登记文档超限 ${st.size}>${T3_ATTEMPT_DOC_BYTES_MAX}`)
  let parsed: unknown
  try {
    parsed = JSON.parse(readFile(docPath))
  } catch {
    return attemptRejection('登记文档非严格 JSON')
  }
  const doc = parsed as Partial<T3AttemptDoc> | null
  if (!doc || doc.schema !== T3_ATTEMPT_SCHEMA || doc.runId !== grant.runId || doc.attemptId !== attemptId) return attemptRejection('登记文档 schema/runId/attemptId 不符')
  if (!isSig(doc.attemptDir) || !isSig(doc.userData)) return attemptRejection('登记文档 DirSig 缺失或形态不符')
  if ((deps.env ?? process.env)[T3_ENV_USER_DATA] !== doc.userData.path) return attemptRejection('env userData 与登记文档不符')
  const attemptV = verify(grant, 'attempt', doc.attemptDir.path, doc.attemptDir)
  if (!attemptV.ok) return attemptRejection(`attempt 目录复核失败：${attemptV.reason} ${attemptV.detail ?? ''}`)
  const userV = verify(grant, 'profile', doc.userData.path, doc.userData)
  if (!userV.ok) return attemptRejection(`userData 目录复核失败：${userV.reason} ${userV.detail ?? ''}`)
  return { value: { schema: T3_ATTEMPT_SCHEMA, runId: grant.runId, attemptId, attemptDir: attemptV.value, userData: userV.value } }
}

/** fatal 出口句柄：armed 状态查询 + 首次终态落盘（uncaught/bootstrap-failed 共用） */
export interface ArmedExit {
  triple: FatalTriple
  phase(): 'armed' | 'terminal'
  /** 首次调用同步落 terminal.json + fd2 标错 + 非零退出；此后仅记非法迁移不覆盖 */
  writeTerminal(outcome: 'uncaught' | 'bootstrap-failed', error: unknown): void
}

/** 出口注入缝（单测假钟/异常退出/监听断言用；默认真实 process 与 fd2） */
export interface FatalDeps {
  pid?: number; now?: () => Date; exit?: (code: number) => void
  writeErr?: (text: string) => void
  on?: (event: 'uncaughtException', fn: (e: unknown) => void) => unknown
  listenerCount?: (event: 'uncaughtException') => number
  lstat?: (p: string) => { isSymbolicLink(): boolean }; writeAtomic?: (dir: string, name: string, text: string) => void
}

/** 同步 fd2 标错（writeSync(2)；短写续写；二次故障静默——退出由调用方保证非零） */
function writeErrSync(text: string): void {
  try {
    const buf = Buffer.from(text, 'utf-8')
    let off = 0
    while (off < buf.length) off += writeSync(2, buf, off, buf.length - off)
  } catch { /* fd2 不可写：终局退出仍由调用方保证 */ }
}

/**
 * 受控 fatal 装配：注册 uncaughtException（恰一次、非 once、不清空既有监听）→
 * 发布 armed.json（恰为 triple；固定目标已存在=旧授权或负控占位 → armed-
 * unpublished）。注册先于出版——出版失败时 handler 已在位（前置失败不算
 * uncaught，本件不触发 throw，调用方走显式非零退出）。
 */
export function installControlledFatal(request: Extract<ControlledRequest, { kind: 'controlled' }>, attemptDir: string, deps: FatalDeps = {}): { ok: true; exit: ArmedExit } | { ok: false; reason: 'armed-unpublished'; detail: string } {
  const on = deps.on ?? ((event, fn) => process.on(event, fn as (e: unknown) => void))
  const exit = deps.exit ?? ((code) => process.exit(code))
  const emitErr = deps.writeErr ?? writeErrSync
  const publish = deps.writeAtomic ?? publishFixed
  const triple = request.triple
  let phase: 'armed' | 'terminal' = 'armed'
  const writeTerminal = (outcome: 'uncaught' | 'bootstrap-failed', error: unknown): void => {
    if (phase === 'terminal') { emitErr(JSON.stringify({ stage: 'fatal-illegal-reentry', triple }) + '\n'); return }
    phase = 'terminal'
    const now = (deps.now ?? (() => new Date()))().toISOString()
    const err = error instanceof Error ? { name: error.name, message: error.message, stack: error.stack } : { name: typeof error, message: String(error), stack: undefined }
    const payload = JSON.stringify({ schema: 'synapse-t3-terminal/1', outcome, error: err, triple, at: now })
    try {
      publish(attemptDir, TERMINAL_FILE, payload)
    } catch { /* 终态落盘失败：fd2 标错并硬退出，父因缺证红——不伪造零计数 */ }
    emitErr(JSON.stringify({ stage: 'fatal-terminal', outcome, triple }) + '\n')
    exit(1)
  }
  const handler = (e: unknown): void => {
    if (phase === 'terminal') { emitErr(JSON.stringify({ stage: 'fatal-illegal-reentry', triple }) + '\n'); return }
    writeTerminal('uncaught', e)
  }
  on('uncaughtException', handler)
  try {
    const lstat = deps.lstat ?? ((p: string) => lstatSync(p))
    const armedPath = join(attemptDir, ARMED_FILE)
    let occupied: unknown = null
    try { occupied = lstat(armedPath) } catch { /* 不在档=可发布 */ }
    if (occupied !== null) return { ok: false, reason: 'armed-unpublished', detail: `armed 固定目标已存在（旧授权或负控占位）：${armedPath}` }
    publish(attemptDir, ARMED_FILE, JSON.stringify(triple))
    emitErr(JSON.stringify({ stage: 'fatal-handler-armed', triple, listeners: (deps.listenerCount ?? ((ev) => process.listenerCount(ev)))('uncaughtException') }) + '\n')
  } catch (e) {
    return { ok: false, reason: 'armed-unpublished', detail: `armed 出版失败：${e instanceof Error ? e.message : String(e)}` }
  }
  return { ok: true, exit: { triple, phase: () => phase, writeTerminal } }
}

/** wx 临时+写足+close+rename 固定名（同目录原子出版；0600 常规单链——fatal 协议与对话框策略共用） */
export function publishFixed(dir: string, name: string, text: string): void {
  const tmp = join(dir, `.${name}-${randomBytes(8).toString('hex')}.tmp`)
  const buf = Buffer.from(text, 'utf-8')
  const fd = openSync(tmp, 'wx', 0o600)
  try {
    let off = 0
    while (off < buf.length) {
      const n = writeSync(fd, buf, off, buf.length - off)
      if (n <= 0) throw new Error(`写足失败 offset=${off}`)
      off += n
    }
  } finally {
    try { closeSync(fd) } catch { /* 已关闭 */ }
  }
  renameSync(tmp, join(dir, name))
}

/**
 * 独立前置终态（返工 r1 F3）：armed 固定目标不可发布时，main 不止 stderr——
 * 向 attempt 目录落 outcome=precondition 终态（reason 透传，如 armed-unpublished），
 * 与 uncaught/bootstrap-failed 共用 terminal.json 单一终态名；先查旧目标——
 * 首次事实保留、禁止覆盖既有授权。返回=是否实际落盘（落盘失败仍由调用方显式
 * 非零退出——父按缺证红，不伪造）。
 */
export function publishPreconditionTerminal(attemptDir: string, reason: string, detail: string, deps: { now?: () => Date; lstat?: (p: string) => unknown; writeAtomic?: (dir: string, name: string, text: string) => void } = {}): boolean {
  const lstat = deps.lstat ?? ((p: string) => lstatSync(p))
  const publish = deps.writeAtomic ?? publishFixed
  const terminalPath = join(attemptDir, TERMINAL_FILE)
  try {
    if (lstat(terminalPath) !== undefined) return false
  } catch { /* 不在档=可发布 */ }
  const at = (deps.now ?? (() => new Date()))().toISOString()
  try {
    publish(attemptDir, TERMINAL_FILE, JSON.stringify({ schema: 'synapse-t3-terminal/1', outcome: 'precondition', reason, detail, triple: null, at }))
    return true
  } catch {
    return false
  }
}
