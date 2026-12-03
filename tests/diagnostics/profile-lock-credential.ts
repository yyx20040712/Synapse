/**
 * [F-TESTSYS-01 T1-lock r3 隔离] 锁探针专项凭据单源（纯逻辑＋真实文件对象操作）。
 *
 * 消费方三处：scripts/run-profile-lock-probe.mjs（外层入口，建轮）→
 * tests/diagnostics/profile-lock-runner.mjs（内层受控 runner——独占 Xvfb+DBus 内
 * 签发/失效凭据）→ tests/diagnostics/profile-lock-boundary.probe.ts（launch 前
 * 校验，先于任何 spawn）。定向 Vitest=tests/diagnostics/profile-lock-credential.test.ts
 * （launch-free：零 Xvfb/零 Electron）。
 *
 * 模型：外层入口清外层显示/总线/凭据/临时目录 env、建本轮私有短目录并写静态标记
 * round-marker.json；独占 Xvfb+DBus 内的内层 runner 才签发本轮活凭据
 * run-credential.json（0600 原子写），绑定：实际 DISPLAY、实际 DBus 会话地址、
 * Xauthority/TMP/XDG/私有根的真实文件对象（dev/ino＋realpath）、runner 活身份
 * （PID＋Linux 启动时刻 starttime＋bootId＋「本进程是 runner 或其后代」的 /proc
 * 祖先链）、本轮唯一 nonce。runner 正常或可处理退出→凭据失效（unlink＋spent
 * 审计印记留存）；runner 异常残死→凭据文件虽在，校验读 /proc 拒绝死 runner
 * （PID 复用由 starttime＋bootId 排除）。旧轮现场（旧标记＋自洽旧 env）因凭据
 * 缺失/不绑当前 runner 在 launch 前拒绝——r2 缺口的闭合点（改前反例=仓外
 * t1-lock-isolation-red-stale-marker.log：r2 判定对旧标记自洽 env 放行）。
 *
 * 纪律：只防误配，不针对同 UID 恶意伪造（env 本就可伪造，见专项 spec 头注）；
 * 全部同步实现（spec 的 skip 判定须同步）；仅 posix（/proc——win32 一律拒绝：
 * Windows 无安全凭据入口，不启动，见 docs/DEV-SETUP.md §5 not_run）。本件不属
 * 任何 playwright testDir 收集面（*.probe.ts 才收集）。
 *
 * [T1-lock handoff] 签发前置=一次性交接（run-handoff.json）：外层入口 spawn 包装器
 * 前登记（强随机 nonce＋外层 PID/starttime/bootId＋目录与预期独占 auth 路径），
 * nonce 只随本轮清洗后 env 交给内层；内层签发时证明本进程仍是活着外层的真实后代
 * （/proc 祖先链，不假设直接 PPID）且 env 路径与登记逐一相符后，rename 原子排他
 * 消费再签发——未预登记/旧轮直启/偷 token/外层已灭/重复签发一律拒绝，spent 印记
 * 留存但不得再授权（离线双层真实进程测试=profile-lock-chain.test.ts；交接合约
 * 用例=profile-lock-credential.test.ts）。
 */
import { lstatSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { platform } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { randomBytes } from 'node:crypto'

export const MARKER_SCHEMA = 'lock-probe-round/1'
export const CREDENTIAL_SCHEMA = 'lock-probe-credential/1'
export const SPENT_SCHEMA = 'lock-probe-credential-spent/1'
export const HANDOFF_SCHEMA = 'lock-probe-handoff/1'
export const HANDOFF_SPENT_SCHEMA = 'lock-probe-handoff-spent/1'
export const MARKER_FILE = 'round-marker.json'
export const CREDENTIAL_FILE = 'run-credential.json'
export const SPENT_FILE = 'run-credential.spent.json'
export const HANDOFF_FILE = 'run-handoff.json'
export const HANDOFF_SPENT_FILE = 'run-handoff.spent.json'
/** nonce 形态：凭据=randomBytes(16) 32 hex；交接=randomBytes(24) 48 hex */
const NONCE_RE = /^[0-9a-f]{32}$/
const HANDOFF_NONCE_RE = /^[0-9a-f]{48}$/

/** 文件/目录真实对象身份（lstat 防链接、realpath 防穿越、dev/ino 防替换） */
export interface FileObjectIdentity {
  path: string
  dev: number
  ino: number
  real: string
}
/** runner 活身份：PID 复用由内核启动时刻＋boot id 双锚排除 */
export interface RunnerIdentity {
  pid: number
  ppid: number
  starttime: number
  bootId: string
}
/** 本轮活凭据（run-credential.json 的磁盘形态） */
export interface LockProbeCredential {
  schema: string
  runId: string
  nonce: string
  display: string
  dbusAddress: string
  root: FileObjectIdentity
  tmpDir: FileObjectIdentity
  xdgConfigHome: FileObjectIdentity
  xauthority: FileObjectIdentity
  runner: RunnerIdentity
  issuedAt: string
}
export type LockProbeValidation =
  | { ok: true; root: string; runId: string; tmpDir: string; nonce: string }
  | { ok: false; reason: string }
export type IssueResult =
  | { ok: true; credentialPath: string; nonce: string }
  | { ok: false; reason: string }
export type SpendResult =
  | { ok: true; spentPath: string | null; note: string }
  | { ok: false; reason: string }

type EnvLike = Record<string, string | undefined>

/** /proc/<pid>/stat 解析（comm 可含空格——按最后一个 ')' 切分） */
export interface ProcStat {
  state: string
  ppid: number
  starttime: number
}
export function readProcStat(pid: number): ProcStat | null {
  try {
    const s = readFileSync(`/proc/${pid}/stat`, 'utf-8')
    const close = s.lastIndexOf(')')
    if (close < 0) return null
    const rest = s.slice(close + 2).trim().split(/\s+/)
    if (rest.length < 20) return null
    const state = rest[0]
    const ppid = rest[1]
    const starttime = rest[19]
    if (state === undefined || ppid === undefined || starttime === undefined) return null
    return { state, ppid: Number(ppid), starttime: Number(starttime) }
  } catch {
    return null
  }
}
/** 机器启动 id（PID＋starttime 之外再锚一层：跨重启的陈旧凭据直接拒绝） */
export function readBootId(): string | null {
  try {
    return readFileSync('/proc/sys/kernel/random/boot_id', 'utf-8').trim()
  } catch {
    return null
  }
}
/** 本进程是否在 pid 的子树内（含自身；/proc 链上溯，深度上限防环） */
export function ancestorChainContains(pid: number, startPid: number = process.pid, maxDepth = 64): boolean {
  let cur: number | null = startPid
  for (let depth = 0; cur !== null && depth < maxDepth; depth++) {
    if (cur === pid) return true
    const st = readProcStat(cur)
    cur = st?.ppid ?? null
    if (cur !== null && (!Number.isInteger(cur) || cur <= 1)) return cur === pid
  }
  return false
}
function identityOf(p: string, mustFile: boolean): FileObjectIdentity | null {
  try {
    const st = lstatSync(p)
    if (st.isSymbolicLink()) return null
    if (mustFile ? !st.isFile() : !st.isDirectory()) return null
    return { path: resolve(p), dev: st.dev, ino: st.ino, real: realpathSync(p) }
  } catch {
    return null
  }
}
function identityMatches(cur: FileObjectIdentity, snap: FileObjectIdentity): boolean {
  if (cur.path !== snap.path || cur.real !== snap.real) return false
  if (cur.dev !== snap.dev || cur.ino !== snap.ino) return false
  return true
}
function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}
function parseCredential(raw: unknown): LockProbeCredential | null {
  if (!isRecord(raw)) return null
  const getStr = (k: string): string | null => (typeof raw[k] === 'string' ? (raw[k] as string) : null)
  if (getStr('schema') !== CREDENTIAL_SCHEMA) return null
  const runId = getStr('runId')
  const nonce = getStr('nonce')
  const display = getStr('display')
  const dbusAddress = getStr('dbusAddress')
  const issuedAt = getStr('issuedAt')
  if (!runId || !nonce || !display || !dbusAddress || !issuedAt) return null
  const objKeys = ['root', 'tmpDir', 'xdgConfigHome', 'xauthority'] as const
  const objs: Partial<Record<(typeof objKeys)[number], FileObjectIdentity>> = {}
  for (const k of objKeys) {
    const o = raw[k]
    if (!isRecord(o)) return null
    const path = o.path
    const real = o.real
    if (typeof path !== 'string' || typeof real !== 'string') return null
    if (typeof o.dev !== 'number' || typeof o.ino !== 'number') return null
    objs[k] = { path, real, dev: o.dev, ino: o.ino }
  }
  const r = raw.runner
  if (!isRecord(r)) return null
  if (typeof r.pid !== 'number' || typeof r.ppid !== 'number' || typeof r.starttime !== 'number' || typeof r.bootId !== 'string') return null
  const root = objs.root
  const tmpDir = objs.tmpDir
  const xdgConfigHome = objs.xdgConfigHome
  const xauthority = objs.xauthority
  if (!root || !tmpDir || !xdgConfigHome || !xauthority) return null
  return {
    schema: CREDENTIAL_SCHEMA,
    runId,
    nonce,
    display,
    dbusAddress,
    root,
    tmpDir,
    xdgConfigHome,
    xauthority,
    runner: { pid: r.pid, ppid: r.ppid, starttime: r.starttime, bootId: r.bootId },
    issuedAt
  }
}
/** 签发前会话 env 预检（runner 侧 check 先于任何 spawn 的第一半）。
 *  返回成功形态或 {ok:false, reason}。 */
function sessionPreflight(env: EnvLike, root: string): { tmp: string; xdg: string; auth: string; display: string; dbus: string } | { ok: false; reason: string } {
  const tmp = env.TMPDIR
  if (!tmp || !env.TEMP || !env.TMP || env.TEMP !== tmp || env.TMP !== tmp) return { ok: false, reason: 'TMPDIR/TEMP/TMP 缺失或互不一致' }
  const xdg = env.XDG_CONFIG_HOME
  if (!xdg) return { ok: false, reason: 'XDG_CONFIG_HOME 缺失' }
  const auth = env.XAUTHORITY
  if (!auth) return { ok: false, reason: 'XAUTHORITY 缺失' }
  if (!resolve(auth).startsWith(resolve(root) + sep)) return { ok: false, reason: 'XAUTHORITY 不在本轮私有根内' }
  const display = env.DISPLAY
  if (!display) return { ok: false, reason: '虚拟显示未建立（DISPLAY 缺失）' }
  const dbus = env.DBUS_SESSION_BUS_ADDRESS
  if (!dbus) return { ok: false, reason: '私有 DBus 会话缺失' }
  return { tmp, xdg, auth, display, dbus }
}

/** [签发侧·仅 runner 调用] 在独占 Xvfb+DBus 会话内签发本轮活凭据。任何前置不符
 *  即拒绝且不写凭据（不 spawn pw）。 */
export function issueCredential(input: { root: string; runId: string; env: EnvLike }): IssueResult {
  const root = resolve(input.root)
  const pre = sessionPreflight(input.env, root)
  if ('ok' in pre) return { ok: false, reason: `会话 env 预检失败：${pre.reason}` }
  const snapRoot = identityOf(root, false)
  const snapTmp = identityOf(resolve(pre.tmp), false)
  const snapXdg = identityOf(resolve(pre.xdg), false)
  const snapAuth = identityOf(resolve(pre.auth), true)
  if (!snapRoot || !snapTmp || !snapXdg || !snapAuth) return { ok: false, reason: '私有根/TMP/XDG/Xauthority 真实对象快照失败（缺失/链接/类型不符）' }
  const self = readProcStat(process.pid)
  const bootId = readBootId()
  if (!self || !bootId) return { ok: false, reason: 'runner 活身份快照失败（/proc 不可读——仅 posix）' }
  const nonce = randomBytes(16).toString('hex')
  const credential: LockProbeCredential = {
    schema: CREDENTIAL_SCHEMA,
    runId: input.runId,
    nonce,
    display: pre.display,
    dbusAddress: pre.dbus,
    root: snapRoot,
    tmpDir: snapTmp,
    xdgConfigHome: snapXdg,
    xauthority: snapAuth,
    runner: { pid: process.pid, ppid: self.ppid, starttime: self.starttime, bootId },
    issuedAt: new Date().toISOString()
  }
  const credentialPath = join(root, CREDENTIAL_FILE)
  if (lstatSyncSafe(credentialPath) !== null) return { ok: false, reason: '凭据文件已存在（非空轮）——拒绝重复签发' }
  try {
    const tmp = `${credentialPath}.tmp-${process.pid}`
    writeFileSync(tmp, `${JSON.stringify(credential, null, 2)}\n`, { mode: 0o600 })
    renameSync(tmp, credentialPath)
  } catch (e) {
    return { ok: false, reason: `凭据写入失败：${e instanceof Error ? e.message : String(e)}` }
  }
  return { ok: true, credentialPath, nonce }
}
function lstatSyncSafe(p: string): boolean | null {
  try {
    lstatSync(p)
    return true
  } catch {
    return null
  }
}

/** [失效侧·仅 runner 调用] 正常或可处理退出使凭据失效：unlink 活凭据＋写 spent
 *  审计印记（非活标记留存）。活凭据缺失视为已失效（幂等，仍写印记）。 */
export function spendCredential(input: { root: string; runId: string; exitCode: number | null; signal: string | null }): SpendResult {
  const root = resolve(input.root)
  const credentialPath = join(root, CREDENTIAL_FILE)
  const spentPath = join(root, SPENT_FILE)
  const existed = lstatSyncSafe(credentialPath)
  try {
    if (existed !== null) unlinkSync(credentialPath)
    writeFileSync(
      spentPath,
      `${JSON.stringify({ schema: SPENT_SCHEMA, runId: input.runId, spentAt: new Date().toISOString(), exitCode: input.exitCode, signal: input.signal, liveRemoved: existed !== null }, null, 2)}\n`,
      { mode: 0o600 }
    )
  } catch (e) {
    return { ok: false, reason: `凭据失效操作失败：${e instanceof Error ? e.message : String(e)}` }
  }
  return {
    ok: true,
    spentPath,
    note: existed !== null ? '活凭据已移除，spent 审计印记留存' : '活凭据本不存在（视为已失效），spent 印记已写'
  }
}

// ── [T1-lock handoff] 一次性交接（r3.1 补强：签发不再仅信非空 env/轮次落盘——
// 未预登记/旧轮直启内层/偷 token/外层已灭/重复签发一律拒绝）──

/** 交接文件形态（外层登记、inner 排他消费） */
export interface LockProbeHandoff {
  schema: string
  runId: string
  nonce: string
  root: string
  authPath: string
  tmpDir: string
  xdgConfigHome: string
  outer: RunnerIdentity
  createdAt: string
}
export type HandoffRegisterResult =
  | { ok: true; nonce: string; path: string }
  | { ok: false; reason: string }

/** [登记侧·仅外层入口调用] spawn 独占 Xvfb+DBus 包装器**之前**登记一次性交接：
 *  强随机 nonce、本轮 ID、外层真实身份（PID＋/proc starttime＋bootId）、本轮目录与
 *  预期独占 auth 路径。nonce 只随本轮清洗后的 env 交给内层。 */
export function registerHandoff(input: { root: string; runId: string; authPath: string; tmpDir: string; xdgConfigHome: string }): HandoffRegisterResult {
  const self = readProcStat(process.pid)
  const bootId = readBootId()
  if (!self || !bootId) return { ok: false, reason: '外层身份快照失败（/proc 不可读——仅 posix）' }
  const nonce = randomBytes(24).toString('hex')
  const handoff: LockProbeHandoff = {
    schema: HANDOFF_SCHEMA,
    runId: input.runId,
    nonce,
    root: resolve(input.root),
    authPath: resolve(input.authPath),
    tmpDir: resolve(input.tmpDir),
    xdgConfigHome: resolve(input.xdgConfigHome),
    outer: { pid: process.pid, ppid: self.ppid, starttime: self.starttime, bootId },
    createdAt: new Date().toISOString()
  }
  const handoffPath = join(resolve(input.root), HANDOFF_FILE)
  if (lstatSyncSafe(handoffPath) !== null) return { ok: false, reason: '交接文件已存在（非空轮）——拒绝重复登记' }
  try {
    const tmp = `${handoffPath}.tmp-${process.pid}`
    writeFileSync(tmp, `${JSON.stringify(handoff, null, 2)}\n`, { mode: 0o600 })
    renameSync(tmp, handoffPath)
  } catch (e) {
    return { ok: false, reason: `交接登记写盘失败：${e instanceof Error ? e.message : String(e)}` }
  }
  return { ok: true, nonce, path: handoffPath }
}

function parseHandoff(raw: unknown): LockProbeHandoff | null {
  if (!isRecord(raw)) return null
  const getStr = (k: string): string | null => (typeof raw[k] === 'string' ? (raw[k] as string) : null)
  if (getStr('schema') !== HANDOFF_SCHEMA) return null
  const runId = getStr('runId')
  const nonce = getStr('nonce')
  const root = getStr('root')
  const authPath = getStr('authPath')
  const tmpDir = getStr('tmpDir')
  const xdgConfigHome = getStr('xdgConfigHome')
  const createdAt = getStr('createdAt')
  if (!runId || !nonce || !root || !authPath || !tmpDir || !xdgConfigHome || !createdAt) return null
  const o = raw.outer
  if (!isRecord(o)) return null
  if (typeof o.pid !== 'number' || typeof o.ppid !== 'number' || typeof o.starttime !== 'number' || typeof o.bootId !== 'string') return null
  return { schema: HANDOFF_SCHEMA, runId, nonce, root, authPath, tmpDir, xdgConfigHome, createdAt, outer: { pid: o.pid, ppid: o.ppid, starttime: o.starttime, bootId: o.bootId } }
}

/** [签发侧·仅内层 runner 调用，替代直接 issueCredential] 校验并**原子排他消费**一次性
 *  交接后签发本轮活凭据：nonce 只来自本轮清洗后的 env；当前进程须仍是登记外层的
 *  真实后代（/proc 祖先链，不假设直接 PPID）、外层仍活（PID＋starttime＋bootId）；
 *  env 的 auth/XDG/TMP/根路径须与登记值逐一对得上；未消费才可 rename 排他消费
 *  （并发/重复消费恰一方成功，败者 ENOENT 拒绝）；旧 spent 印记留存但不得再授权。
 *  消费后签发失败=整轮失败（fail-closed，不回补签发资格）。 */
export function consumeHandoffForIssue(input: { root: string; runId: string; nonce: string | undefined; env: EnvLike }): IssueResult {
  if (platform() === 'win32') return { ok: false, reason: '仅 posix（Windows 无安全凭据入口——见 docs/DEV-SETUP.md §5，not_run）' }
  const root = resolve(input.root)
  if (!input.nonce || !HANDOFF_NONCE_RE.test(input.nonce)) return { ok: false, reason: '交接 nonce 缺失或形态不符（未预登记/非本轮入口 env）' }
  let raw: unknown
  const handoffPath = join(root, HANDOFF_FILE)
  try {
    raw = JSON.parse(readFileSync(handoffPath, 'utf-8'))
  } catch {
    return { ok: false, reason: '交接文件缺失/不可解析（未预登记或已消费）' }
  }
  const handoff = parseHandoff(raw)
  if (handoff === null) return { ok: false, reason: '交接 schema/字段不符' }
  if (handoff.runId !== input.runId) return { ok: false, reason: '交接 runId 不符（旧轮/错轮）' }
  if (handoff.nonce !== input.nonce) return { ok: false, reason: '交接 nonce 不符（偷用他轮 token）' }
  if (handoff.root !== root) return { ok: false, reason: '交接 root 与本轮私有根不一致' }
  const envAuth = input.env.XAUTHORITY
  const envTmp = input.env.TMPDIR
  const envXdg = input.env.XDG_CONFIG_HOME
  if (!envAuth || resolve(envAuth) !== handoff.authPath) return { ok: false, reason: '本轮 XAUTHORITY 与登记的预期独占 auth 路径不一致' }
  if (!envTmp || resolve(envTmp) !== handoff.tmpDir) return { ok: false, reason: '本轮 TMPDIR 与登记值不一致' }
  if (!envXdg || resolve(envXdg) !== handoff.xdgConfigHome) return { ok: false, reason: '本轮 XDG_CONFIG_HOME 与登记值不一致' }
  if (identityOf(root, false) === null) return { ok: false, reason: '本轮私有根不存在或不是真实目录' }
  if (identityOf(resolve(envAuth), true) === null) return { ok: false, reason: '登记的 auth 路径不存在或不是真实文件' }
  const outer = readProcStat(handoff.outer.pid)
  if (outer === null || outer.state === 'Z') return { ok: false, reason: '登记外层已死（/proc 缺失或 zombie）——交接失效' }
  if (outer.starttime !== handoff.outer.starttime) return { ok: false, reason: '登记外层启动时刻不符（PID 复用面）' }
  const bootId = readBootId()
  if (bootId === null || bootId !== handoff.outer.bootId) return { ok: false, reason: 'boot id 不符（非本轮机器启动）' }
  if (!ancestorChainContains(handoff.outer.pid)) return { ok: false, reason: '本进程不是登记外层的真实后代（偷 token/直启内层）' }
  // 原子排他消费：rename 成功者唯一；败者按已消费拒绝（spent 印记留存，不再授权）
  const spentPath = join(root, HANDOFF_SPENT_FILE)
  try {
    renameSync(handoffPath, spentPath)
  } catch {
    return { ok: false, reason: '交接已被消费或不存在（一次性——重复签发/并发消费拒绝）' }
  }
  try {
    writeFileSync(
      spentPath,
      `${JSON.stringify({ schema: HANDOFF_SPENT_SCHEMA, runId: handoff.runId, nonce: handoff.nonce, outer: handoff.outer, root: handoff.root, authPath: handoff.authPath, tmpDir: handoff.tmpDir, xdgConfigHome: handoff.xdgConfigHome, createdAt: handoff.createdAt, consumedAt: new Date().toISOString(), consumedByPid: process.pid }, null, 2)}\n`,
      { mode: 0o600 }
    )
  } catch {
    // 印记改写失败不回滚消费（rename 已排他）——rename 留下的原件即 spent 证据
  }
  return issueCredential({ root, runId: input.runId, env: input.env })
}

/** [校验侧·spec launch 前同步调用，先于任何 spawn] 合法专项条件：本轮标记＋本轮
 *  活凭据＋会话/对象/runner 全量对账。缺项、旧标记、错 DISPLAY、错 DBus、授权
 *  文件缺失或替换、runner 已死、全部 env 自洽但非本轮——一律拒绝。 */
export function validateLiveCredential(env: EnvLike): LockProbeValidation {
  if (platform() === 'win32') return { ok: false, reason: '仅 posix（Windows 无安全凭据入口——见 docs/DEV-SETUP.md §5，not_run）' }
  const rootEnv = env.SYNAPSE_LOCK_PROBE_PRIVATE_ROOT
  const runId = env.SYNAPSE_LOCK_PROBE_RUN_ID
  if (!rootEnv || !runId) return { ok: false, reason: '须 scripts/run-profile-lock-probe.mjs 专项入口（PRIVATE_ROOT/RUN_ID 缺失）' }
  const root = resolve(rootEnv)
  if (identityOf(root, false) === null) return { ok: false, reason: '本轮私有根不存在或不是真实目录' }
  let m: Record<string, unknown>
  try {
    m = JSON.parse(readFileSync(join(root, MARKER_FILE), 'utf-8')) as Record<string, unknown>
  } catch {
    return { ok: false, reason: '本轮标记缺失/不可解析' }
  }
  if (m.runId !== runId) return { ok: false, reason: '标记 runId 不符（旧标记/错轮）' }
  if (typeof m.tmpDir !== 'string' || typeof m.xdgConfigHome !== 'string' || typeof m.xauthority !== 'string') {
    return { ok: false, reason: '本轮标记字段缺失' }
  }
  const pre = sessionPreflight(env, root)
  if ('ok' in pre) return { ok: false, reason: pre.reason }
  if (resolve(pre.tmp) !== resolve(m.tmpDir)) return { ok: false, reason: 'TMPDIR/TEMP/TMP 与本轮标记不一致' }
  if (resolve(pre.xdg) !== resolve(m.xdgConfigHome)) return { ok: false, reason: 'XDG_CONFIG_HOME 与本轮标记不一致' }
  if (resolve(pre.auth) !== resolve(m.xauthority)) return { ok: false, reason: 'XAUTHORITY 与本轮标记不一致' }
  // ── 以下为本轮活凭据段（r2 缺口闭合点）──
  return validateAgainstCredential(root, runId, pre.tmp, pre.xdg, pre.auth, pre.display, pre.dbus)
}
function validateAgainstCredential(
  root: string,
  runId: string,
  tmp: string,
  xdg: string,
  auth: string,
  display: string,
  dbus: string
): LockProbeValidation {
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(join(root, CREDENTIAL_FILE), 'utf-8'))
  } catch {
    return { ok: false, reason: '本轮活凭据缺失或不可解析（非本轮/已失效/runner 未签发）' }
  }
  const cred = parseCredential(raw)
  if (cred === null) return { ok: false, reason: '凭据 schema/字段不符（非本轮凭据形态）' }
  if (cred.runId !== runId) return { ok: false, reason: '凭据 runId 不符（错轮）' }
  if (cred.display !== display) return { ok: false, reason: '凭据 DISPLAY 与当前会话不一致（错显示）' }
  if (cred.dbusAddress !== dbus) return { ok: false, reason: '凭据 DBus 地址与当前会话不一致（错总线）' }
  const curTmp = identityOf(resolve(tmp), false)
  const curXdg = identityOf(resolve(xdg), false)
  const curAuth = identityOf(resolve(auth), true)
  const curRoot = identityOf(root, false)
  if (!curRoot || !identityMatches(curRoot, cred.root)) return { ok: false, reason: '凭据对象失配：本轮私有根' }
  if (!curTmp || !identityMatches(curTmp, cred.tmpDir)) return { ok: false, reason: '凭据对象失配：TMPDIR（目录被换/替换）' }
  if (!curXdg || !identityMatches(curXdg, cred.xdgConfigHome)) return { ok: false, reason: '凭据对象失配：XDG_CONFIG_HOME（目录被换/替换）' }
  if (!curAuth || !identityMatches(curAuth, cred.xauthority)) return { ok: false, reason: '凭据对象失配：XAUTHORITY 缺失或已被替换' }
  const st = readProcStat(cred.runner.pid)
  if (st === null || st.state === 'Z') return { ok: false, reason: '签发 runner 已死（/proc 缺失或 zombie）——凭据非活' }
  if (st.starttime !== cred.runner.starttime) return { ok: false, reason: '签发 runner 启动时刻不符（PID 复用面）' }
  const bootId = readBootId()
  if (bootId === null || bootId !== cred.runner.bootId) return { ok: false, reason: 'boot id 不符（非本轮机器启动）' }
  if (!ancestorChainContains(cred.runner.pid)) return { ok: false, reason: '本进程不在签发 runner 子树内（非本轮 runner 派生）' }
  if (!NONCE_RE.test(cred.nonce)) return { ok: false, reason: '凭据 nonce 形态不符' }
  return { ok: true, root, runId, tmpDir: resolve(tmp), nonce: cred.nonce }
}
/** 轮次静态标记写盘（外层入口专用；一次性文件） */
export function writeRoundMarker(input: { root: string; runId: string; tmpDir: string; xdgConfigHome: string; xauthority: string }): string {
  const marker = {
    schema: MARKER_SCHEMA,
    runId: input.runId,
    runDir: resolve(input.root),
    tmpDir: resolve(input.tmpDir),
    xdgConfigHome: resolve(input.xdgConfigHome),
    xauthority: resolve(input.xauthority),
    createdAt: new Date().toISOString()
  }
  const markerPath = join(resolve(input.root), MARKER_FILE)
  writeFileSync(markerPath, `${JSON.stringify(marker, null, 2)}\n`, { mode: 0o600 })
  return markerPath
}
/** 缺省平台拒绝口径的文档锚（win32 下 entry/runner 均不落地） */
export const POSIX_ONLY_NOTE = '锁探针凭据仅 posix（/proc）；Windows not_run（docs/DEV-SETUP.md §5）'
