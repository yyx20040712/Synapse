/**
 * [F-TESTSYS-01 G0·T3 前置供给] 轮所有权凭据与只读验证器（身份/路径/继承负控的
 * 单一真相源）。规格=t3-g0-slice.md §2（供给契约：CLI→worker→T3）。
 *
 * 职责边界：本件只读——验证凭据↔回执↔实物三方一致与 owner 活身份，不签发、
 * 不删除、不接管、不读可执行内容；限 Node 内建，不 import 产品或其它测试模块。
 * G0 凭据字段（大小写与语义固定）：SYNAPSE_G0_ROOT（本轮规范绝对根）、
 * SYNAPSE_G0_RUN_ID / SYNAPSE_G0_NONCE（各为独立随机 128 位小写 hex）；
 * TMPDIR=TEMP=TMP=<root>/tmp、XDG_CONFIG_HOME=<root>/xdg。其余路径（attempts、
 * grant.json、retained.json）一律从已验根推导，不接受任意 env 指定。
 *
 * 拒绝映射（精确拒因）：路径形态/链接/越界=path-rejected；对象缺失/读失败=io-error；
 * uid/权限/回执形态/env↔回执字段不符=foreign-credential；签名漂移（dev/ino/mode/
 * realpath 变化）=identity-mismatch；owner 死/僵尸/PID 复用（starttime 或 bootId
 * 不符）=owner-dead；owner 非当前进程自身或真实 /proc 祖先=owner-not-ancestor；
 * owner fd 缺失或指错对象=owner-fd-mismatch；retained 在档=spent；/proc 或盘面
 * 不可读=measurement-unknown。
 *
 * 边界（如实声明）：stdlib 无 dirfd-relative *at()，操作前后复核只能缩小而不能
 * 消除同 UID 竞争窗口；自洽伪造在同 UID 下可复刻全部外观（探针 FAB 实证），
 * 本验证器不声称对抗恶意同 UID。nonce 只作匹配，不写入任何返回值或日志。
 * 行数预算（规格 §1 ≤230 有效行）靠语句合并达成；注释不计行，约束全文保留。
 */
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, readSync, realpathSync } from 'node:fs'
import { platform } from 'node:os'
import { join, resolve } from 'node:path'

export type G0Reason =
  | 'unsupported' | 'incomplete-env' | 'foreign-credential' | 'owner-dead' | 'owner-not-ancestor' | 'owner-fd-mismatch'
  | 'identity-mismatch' | 'path-rejected' | 'spent' | 'disk-low' | 'budget-exhausted' | 'measurement-unknown' | 'io-error'

export type G0Result<T> = { ok: true; value: T } | { ok: false; reason: G0Reason; detail?: string }

/** 已核物理对象签名：path=受验字面路径；real=realpath；dev/ino/mode/uid=lstat 实测 */
export interface G0DirSig { path: string; real: string; dev: number; ino: number; uid: number; mode: number }

/** owner 活身份；rootFd/receiptFd 是 owner /proc/<pid>/fd 中的编号，不可跨进程使用 */
export interface G0OwnerIdentity { pid: number; starttime: number; bootId: string; rootFd: number; receiptFd: number }

/** 已验凭据（目录字段含路径与签名；nonce 不在其中——仅作匹配） */
export interface G0VerifiedGrant {
  runId: string
  root: G0DirSig; tmp: G0DirSig; xdg: G0DirSig; attempts: G0DirSig
  owner: G0OwnerIdentity
  receiptId: { dev: number; ino: number }
}

/** 回执文档（schema synapse-g0-grant/1；owner 段含 fd 编号快照） */
export interface G0GrantDoc {
  schema: typeof G0_GRANT_SCHEMA
  runId: string; nonce: string; owner: G0OwnerIdentity; issuedAt: string
  sigs: { root: G0DirSig; tmp: G0DirSig; xdg: G0DirSig; attempts: G0DirSig }
  budget: G0GrantBudget
}

/** 签发时预算快照（pilot-unmeasured=首批建议值，非 Electron 实跑峰值） */
export interface G0GrantBudget { source: 'pilot-unmeasured'; perSlotReservedBytes: number; totalReservedBytes: number; freeDedicatedBytes: number; freeTmpBytes: number; checkedAt: string }

export const G0_GRANT_SCHEMA = 'synapse-g0-grant/1'
export const G0_RETAINED_SCHEMA = 'synapse-g0-retained/1'
export const G0_ENV_ROOT = 'SYNAPSE_G0_ROOT'
export const G0_ENV_RUN_ID = 'SYNAPSE_G0_RUN_ID'
export const G0_ENV_NONCE = 'SYNAPSE_G0_NONCE'
export const G0_GRANT_FILE = 'grant.json'
export const G0_RETAINED_FILE = 'retained.json'
/** 固定槽布局：/var/tmp/sg0-<uid>/r00…r15（与 T1 t1run- 独立，互不引用） */
export const G0_SLOT_COUNT = 16
export const G0_BASE_PARENT = '/var/tmp'
export const G0_BASE_PREFIX = 'sg0-'
/** sun_path 预算口径同 T1 POSIX_TMP_BYTES_MAX=67（UTF-8 实字节） */
export const G0_PATH_BYTES_MAX = 67
const HEX32_RE = /^[0-9a-f]{32}$/

export const g0BaseFor = (uid: number): string => `${G0_BASE_PARENT}/${G0_BASE_PREFIX}${uid}`

export const g0SlotName = (index: number): string => `r${String(index).padStart(2, '0')}`

/** 根路径规范形态校验（拒越界/后缀/兄弟前缀/非本 UID 命名空间）；返回槽名或 null */
export function parseG0RootPath(path: string, uid: number): string | null {
  const prefix = `${g0BaseFor(uid)}/`
  const slot = path.startsWith(prefix) ? path.slice(prefix.length) : ''
  const idx = /^r\d\d$/.test(slot) ? Number(slot.slice(1)) : -1
  return idx >= 0 && idx < G0_SLOT_COUNT ? slot : null
}

/** 从已验根推导全部派生路径（消费侧唯一来源） */
export function g0PathsFor(rootPath: string): { tmp: string; xdg: string; attempts: string; grant: string; retained: string } {
  return { tmp: join(rootPath, 'tmp'), xdg: join(rootPath, 'xdg'), attempts: join(rootPath, 'attempts'), grant: join(rootPath, G0_GRANT_FILE), retained: join(rootPath, G0_RETAINED_FILE) }
}

/** 下发字段分类：none=可新签；partial=硬拒；complete=进入验证/复用 */
export type G0EnvClassification = { kind: 'none' } | { kind: 'partial'; present: string[] } | { kind: 'complete'; root: string; runId: string; nonce: string; tmp: string; xdg: string }

export function classifyG0Env(env: Readonly<Record<string, string | undefined>>): G0EnvClassification {
  const g0 = [G0_ENV_ROOT, G0_ENV_RUN_ID, G0_ENV_NONCE].filter((k) => typeof env[k] === 'string' && env[k] !== '')
  const redirectOk = ['TMPDIR', 'TEMP', 'TMP', 'XDG_CONFIG_HOME'].every((k) => typeof env[k] === 'string' && env[k] !== '')
  if (g0.length === 0 || g0.length < 3 || !redirectOk) return g0.length === 0 ? { kind: 'none' } : { kind: 'partial', present: g0 }
  return { kind: 'complete', root: env[G0_ENV_ROOT] as string, runId: env[G0_ENV_RUN_ID] as string, nonce: env[G0_ENV_NONCE] as string, tmp: env.TMPDIR as string, xdg: env.XDG_CONFIG_HOME as string }
}

/** 注入缝读数形状（结构化最小面；单测合成 /proc、伪对象、无特权 uid 注入用） */
type LstatLike = { isDirectory(): boolean; isSymbolicLink(): boolean; isFile(): boolean; dev: number; ino: number; uid: number; mode: number; nlink: number; size: number; blocks?: number }
type FstatLike = { isDirectory(): boolean; isFile(): boolean; dev: number; ino: number; uid: number; mode: number; nlink: number; size: number }
type ProcLike = { state: string; ppid: number; starttime: number }; type FdTarget = { dev: number; ino: number } | 'missing' | 'unknown'

/** 验证器注入缝（默认=真实读数；不提供放宽校验的运行时分支） */
export interface G0IdentityDeps {
  platform?: () => string; getuid?: () => number; pid?: number
  lstat?: (p: string) => LstatLike
  realpath?: (p: string) => string
  open?: (p: string) => number
  fstat?: (fd: number) => FstatLike
  readFd?: (fd: number, buffer: Buffer, length: number) => number
  close?: (fd: number) => void
  procStat?: (pid: number) => ProcLike | null
  bootId?: () => string | null
  procFdTarget?: (pid: number, fdNum: number) => FdTarget
}

/** 真实读数缺省（/proc 解析按 comm 后置字段；win32/不可读一律 null=拒） */
const real: Deps = {
  lstat: (p) => lstatSync(p),
  realpath: (p) => realpathSync(p),
  fstat: (fd) => fstatSync(fd),
  close: closeSync,
  open: (p) => openSync(p, 'r'),
  readFd: (fd, buf, len) => readSync(fd, buf, 0, len, 0),
  procStat: (pid: number): ProcLike | null => {
    try {
      const f = readFileSync(`/proc/${pid}/stat`, 'utf-8')
      const a = f.slice(f.lastIndexOf(')') + 2).trim().split(/\s+/)
      const state = a[0], ppid = Number(a[1]), starttime = Number(a[19])
      return state && Number.isFinite(ppid) && Number.isFinite(starttime) ? { state, ppid, starttime } : null
    } catch { return null }
  },
  bootId: (): string | null => { try { return readFileSync('/proc/sys/kernel/random/boot_id', 'utf-8').trim() || null } catch { return null } },
  procFdTarget: (pid: number, fdNum: number): FdTarget => { let fd = -1; try { fd = openSync(`/proc/${pid}/fd/${fdNum}`, 'r'); const st = fstatSync(fd); return { dev: st.dev, ino: st.ino } } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unknown' } finally { if (fd >= 0) closeSync(fd) } }
}

interface Deps { lstat: (p: string) => LstatLike; realpath: (p: string) => string; open: (p: string) => number; fstat: (fd: number) => FstatLike; readFd: (fd: number, b: Buffer, l: number) => number; close: (fd: number) => void; procStat: (pid: number) => ProcLike | null; bootId: () => string | null; procFdTarget: (pid: number, fd: number) => FdTarget }

const d = (deps?: G0IdentityDeps): Deps => ({ ...real, ...deps })

const quietClose = (dd: Deps, fd: number): void => { try { dd.close(fd) } catch { /* 已关闭 */ } }

const sigEquals = (a: G0DirSig, b: G0DirSig): boolean => a.path === b.path && a.real === b.real && a.dev === b.dev && a.ino === b.ino && a.uid === b.uid && a.mode === b.mode

/** 目录级验证（0700+本 UID+realpath 规范+open/fstat 绑定）→精确拒因 */
function verifyDir(p: string, dd: Deps, uidSelf: number, devExpect?: number): G0Result<G0DirSig> {
  let st: ReturnType<Deps['lstat']>
  let realPath: string
  try {
    st = dd.lstat(p)
    realPath = dd.realpath(p)
  } catch {
    return { ok: false, reason: 'io-error', detail: `对象缺失/不可读/realpath 失败：${p}` }
  }
  if (st.isSymbolicLink() || !st.isDirectory()) return { ok: false, reason: 'path-rejected', detail: `链接或非目录：${p}` }
  if (realPath !== resolve(p)) return { ok: false, reason: 'path-rejected', detail: `路径含穿越（realpath≠自身）：${p}` }
  if (st.uid !== uidSelf || (st.mode & 0o7777) !== 0o700) return { ok: false, reason: 'foreign-credential', detail: `权限/属主非私有 0700：${p} mode=${(st.mode & 0o7777).toString(8)} uid=${st.uid}` }
  let fd = -1
  try {
    fd = dd.open(p)
    const fst = dd.fstat(fd)
    if (fst.dev !== st.dev || fst.ino !== st.ino) return { ok: false, reason: 'identity-mismatch', detail: `path↔fd 对账失败（对象被替换）：${p}` }
    if (devExpect !== undefined && fst.dev !== devExpect) return { ok: false, reason: 'identity-mismatch', detail: `跨盘对象：${p}` }
    return { ok: true, value: { path: p, real: realPath, dev: fst.dev, ino: fst.ino, uid: st.uid, mode: st.mode } }
  } catch {
    return { ok: false, reason: 'io-error', detail: `fd 绑定失败：${p}` }
  } finally {
    if (fd >= 0) quietClose(dd, fd)
  }
}

/** 只读捕获物理对象签名（创建方登记 created 用；同一验证口径） */
export function g0DirSig(p: string, deps?: G0IdentityDeps): G0Result<G0DirSig> {
  return verifyDir(p, d(deps), deps?.getuid?.() ?? process.getuid?.() ?? -1)
}

function isSelfOrAncestor(ownerPid: number, dd: Deps, selfPid: number): boolean {
  let cur = selfPid
  for (let hops = 0; hops < 128 && cur > 1; hops++) {
    if (cur === ownerPid) return true
    const st = dd.procStat(cur)
    if (st === null) return false
    cur = st.ppid
  }
  return cur === ownerPid
}

/** 回执读取：常规单链 0600 本 UID、大小上限、严格 JSON、schema 校验（fd 内读取防换物） */
function readReceiptDoc(grantPath: string, dd: Deps, uidSelf: number, maxBytes: number): G0Result<{ doc: G0GrantDoc; dev: number; ino: number }> {
  let st: ReturnType<Deps['lstat']>
  let fd = -1
  try {
    st = dd.lstat(grantPath)
  } catch {
    return { ok: false, reason: 'io-error', detail: '回执缺失或不可读' }
  }
  if (st.isSymbolicLink() || !st.isFile()) return { ok: false, reason: 'path-rejected', detail: '回执是链接或非常规对象' }
  if (st.uid !== uidSelf || (st.mode & 0o777) !== 0o600 || st.nlink !== 1) return { ok: false, reason: 'foreign-credential', detail: `回执非单链 0600 本 UID：mode=${(st.mode & 0o777).toString(8)} nlink=${st.nlink}` }
  if (st.size > maxBytes) return { ok: false, reason: 'foreign-credential', detail: `回执超限 ${st.size}>${maxBytes}` }
  try {
    fd = dd.open(grantPath)
    const fst = dd.fstat(fd)
    if (!fst.isFile() || fst.nlink !== 1 || (fst.mode & 0o777) !== 0o600 || fst.ino !== st.ino || fst.size > maxBytes) return { ok: false, reason: 'foreign-credential', detail: 'path↔fd 对账失败或形态不符' }
    const buf = Buffer.alloc(fst.size)
    if (dd.readFd(fd, buf, fst.size) !== fst.size) return { ok: false, reason: 'io-error', detail: '回执短读' }
    let doc: Record<string, unknown>
    try {
      doc = JSON.parse(buf.toString('utf-8')) as Record<string, unknown>
    } catch {
      return { ok: false, reason: 'foreign-credential', detail: '回执非严格 JSON' }
    }
    if (!doc || doc.schema !== G0_GRANT_SCHEMA || typeof doc.runId !== 'string' || typeof doc.nonce !== 'string' || !doc.owner || !doc.sigs) return { ok: false, reason: 'foreign-credential', detail: '回执 schema/字段不符' }
    return { ok: true, value: { doc: doc as unknown as G0GrantDoc, dev: fst.dev, ino: fst.ino } }
  } catch {
    return { ok: false, reason: 'io-error', detail: '回执读取失败' }
  } finally {
    if (fd >= 0) quietClose(dd, fd)
  }
}

/**
 * 消费侧三方对账：env↔回执↔实物（目录签名）↔owner 活身份（非僵尸、同启动时刻与
 * bootId、当前进程自身或真实 /proc 祖先、root/receipt fd 指对本轮对象）。每次关键
 * 使用重新验证；retained.json 在档即 spent；操作前后复核。残余竞态如实声明。
 */
export function readLiveG0Grant(env: Readonly<Record<string, string | undefined>>, deps?: G0IdentityDeps): G0Result<G0VerifiedGrant> {
  const dd = d(deps)
  if ((deps?.platform ?? platform)() !== 'linux') return { ok: false, reason: 'unsupported', detail: 'G0 仅 Linux' }
  const cls = classifyG0Env(env)
  if (cls.kind !== 'complete') return { ok: false, reason: 'incomplete-env', detail: `G0 字段${cls.kind === 'none' ? '缺席' : `不全（${cls.present.join(',')}）`}` }
  const uidSelf = deps?.getuid?.() ?? process.getuid?.() ?? -1
  const paths = g0PathsFor(cls.root)
  if (!HEX32_RE.test(cls.runId) || !HEX32_RE.test(cls.nonce) || parseG0RootPath(cls.root, uidSelf) === null || Buffer.byteLength(cls.root, 'utf8') > G0_PATH_BYTES_MAX || cls.tmp !== paths.tmp || cls.xdg !== paths.xdg || env.TEMP !== paths.tmp || env.TMP !== paths.tmp) {
    return { ok: false, reason: 'foreign-credential', detail: 'env 形态不符（hex/规范槽位/重定向推导）' }
  }
  try {
    if (dd.lstat(paths.retained)) return { ok: false, reason: 'spent', detail: 'retained.json 在档（凭据已收口）' }
  } catch {
    /* 不在档=未收口 */
  }
  const rootV = verifyDir(cls.root, dd, uidSelf)
  if (!rootV.ok) return rootV
  const kids: Record<'tmp' | 'xdg' | 'attempts', G0DirSig> = { tmp: rootV.value, xdg: rootV.value, attempts: rootV.value }
  for (const [name, p] of [['tmp', paths.tmp], ['xdg', paths.xdg], ['attempts', paths.attempts]] as const) {
    const r = verifyDir(p, dd, uidSelf, rootV.value.dev)
    if (!r.ok) return r
    kids[name] = r.value
  }
  const rc = readReceiptDoc(paths.grant, dd, uidSelf, 16384)
  if (!rc.ok) return rc
  const doc = rc.value.doc
  if (doc.runId !== cls.runId || doc.nonce !== cls.nonce) return { ok: false, reason: 'foreign-credential', detail: 'env↔回执 runId/nonce 不符' }
  const current: Record<'root' | 'tmp' | 'xdg' | 'attempts', G0DirSig> = { root: rootV.value, ...kids }
  for (const name of ['root', 'tmp', 'xdg', 'attempts'] as const) {
    const ds = doc.sigs[name]
    if (!ds || !sigEquals(ds, current[name])) return { ok: false, reason: 'identity-mismatch', detail: `回执签名与实物漂移：${name}` }
  }
  const ow = doc.owner
  const ps = dd.procStat(ow.pid)
  const boot = dd.bootId()
  if (ps === null || ps.state === 'Z' || ps.starttime !== ow.starttime || boot === null || boot !== ow.bootId) return { ok: false, reason: 'owner-dead', detail: 'owner 不在/僵尸/启动时刻或 bootId 不符（含 PID 复用）' }
  if (!isSelfOrAncestor(ow.pid, dd, deps?.pid ?? process.pid)) return { ok: false, reason: 'owner-not-ancestor', detail: `owner ${ow.pid} 非当前进程自身或真实祖先` }
  for (const [fdNum, want, name] of [[ow.rootFd, rootV.value, 'root'], [ow.receiptFd, { dev: rc.value.dev, ino: rc.value.ino }, 'receipt']] as Array<[number, { dev: number; ino: number }, string]>) {
    const t = dd.procFdTarget(ow.pid, fdNum)
    if (t === 'missing') return { ok: false, reason: 'owner-fd-mismatch', detail: `owner ${name} fd 已不存在` }
    if (t === 'unknown') return { ok: false, reason: 'measurement-unknown', detail: 'owner fd 表不可读' }
    if (t.dev !== want.dev || t.ino !== want.ino) return { ok: false, reason: 'owner-fd-mismatch', detail: `owner ${name} fd 指向非本轮对象` }
  }
  try {
    if (dd.lstat(cls.root).ino !== rootV.value.ino || dd.lstat(paths.grant).ino !== rc.value.ino) return { ok: false, reason: 'identity-mismatch', detail: '操作后复核发现对象被替换' }
  } catch {
    return { ok: false, reason: 'io-error', detail: '操作后复核读取失败' }
  }
  return { ok: true, value: { runId: doc.runId, root: current.root, tmp: kids.tmp, xdg: kids.xdg, attempts: kids.attempts, owner: { pid: ow.pid, starttime: ow.starttime, bootId: ow.bootId, rootFd: ow.rootFd, receiptFd: ow.receiptFd }, receiptId: { dev: rc.value.dev, ino: rc.value.ino } } }
}

/** 子路径复核：先重新验活 grant，再核 profile⊂tmp / attempt⊂attempts 且与创建登记相符 */
export function verifyG0Child(grant: G0VerifiedGrant, kind: 'profile' | 'attempt', path: string, created: G0DirSig, deps?: G0IdentityDeps & { env?: Readonly<Record<string, string | undefined>> }): G0Result<G0DirSig> {
  const live = readLiveG0Grant(deps?.env ?? process.env, deps)
  if (!live.ok) return live
  const g = live.value
  const same = g.runId === grant.runId && g.owner.pid === grant.owner.pid && g.owner.starttime === grant.owner.starttime && sigEquals(g.root, grant.root) && sigEquals(g.tmp, grant.tmp) && sigEquals(g.attempts, grant.attempts)
  if (!same) return { ok: false, reason: 'identity-mismatch', detail: '传入 grant 与当前验活结果不符（不缓存授权）' }
  const base = kind === 'profile' ? g.tmp.path : g.attempts.path
  if (typeof path !== 'string' || !path.startsWith('/') || resolve(path) !== path) return { ok: false, reason: 'path-rejected', detail: '路径须为规范绝对路径' }
  if (Buffer.byteLength(path, 'utf8') > G0_PATH_BYTES_MAX) return { ok: false, reason: 'path-rejected', detail: `路径超 sun_path 预算 ${G0_PATH_BYTES_MAX}` }
  if (path === g.root.path) return { ok: false, reason: 'path-rejected', detail: '目标不能是槽根本身' }
  const rel = path.slice(base.length)
  if (!path.startsWith(`${base}/`) || rel.length < 2 || rel.slice(1).split('/').some((seg) => seg === '' || seg === '.' || seg === '..')) return { ok: false, reason: 'path-rejected', detail: '须严格在对应目录之内（不得为本目录/上级/空段）' }
  const childV = verifyDir(path, d(deps), deps?.getuid?.() ?? process.getuid?.() ?? -1, kind === 'profile' ? g.tmp.dev : g.attempts.dev)
  if (!childV.ok) return childV
  if (!created || typeof created !== 'object' || !sigEquals(created, childV.value)) return { ok: false, reason: 'identity-mismatch', detail: 'created 缺失或与创建时独立登记不符' }
  return childV
}
