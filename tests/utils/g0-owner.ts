/**
 * [F-TESTSYS-01 G0·T3 前置供给] 签发者（规格 t3-g0-slice.md §2①②）。仅在显式
 * 调用时创建/持有/失效：排他占槽（mkdir 排他结果=占用凭据，不凭「先列出空位」
 * 发证）、创建私有 0700 根与 tmp/xdg/attempts（同盘同权限）、持有 root fd 与
 * 回执 fd、经同文件系统 link 发布固定名回执（失败即拒，绝不用 rename 作排他锁）、
 * 返回不可序列化的 owner 句柄。签发者=仍在运行的执行 CLI 本身；非 Linux 显式
 * 拒绝；`--list` 类调用方不得调用（接线属 T3）。已带完整字段的重入者只验证/
 * 复用、不获取 owner 权力（retain 恒拒）；部分/无效字段硬拒。
 *
 * 留置（§3）：retain 仅 owner 可调用，写一次独立 retained.json 使凭据失效并在
 * finally 关自己的 fd；只记录 owner 收口时观察到的事实（含实测费用），不吐 nonce、
 * 不造任何子进程退出证据。SIGKILL 无收口文件也留置——下一次验活拒绝、目录仍占费。
 * G0 不自动回收：退出、时间、空标记、PID 已死都不是删除许可；签发中断留下的空壳
 * 同样照常计 1 槽（只关自有 fd、摘自有未发布临名，不删目录）。
 *
 * 复用（只读）：tests/utils/test-run-root.mjs 的创建侧身份/短路径原语
 * （readProcessIdentity/assertShortRoundPaths，声明见同名 .d.mts）；不调用
 * createRoundRoot/reclaim，不改 ROUND_TOPOLOGY。路径/签名/凭据常量单源=
 * ./g0-identity，预算门单源=./g0-budget。行数预算（规格 §1 ≤200 有效行）靠
 * 语句合并达成；注释不计行，约束全文保留。
 */
import { closeSync, fstatSync, linkSync, lstatSync, mkdirSync, openSync, unlinkSync, writeFileSync } from 'node:fs'
import { platform } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { assertShortRoundPaths, readProcessIdentity } from './test-run-root.mjs'
// @ts-expect-error Node 24 type-strip requires the explicit .ts specifier (TS5097; bundler+noEmit tree, do not amend tsconfig)
import { checkG0DiskGates, measureG0DirBytes, totalG0SlotsCost, G0_GRANT_BYTES_MAX, G0_PER_SLOT_RESERVED_BYTES, G0_RETAINED_BYTES_MAX, G0_TOTAL_RESERVED_BYTES } from './g0-budget.ts'
// @ts-expect-error Node 24 type-strip requires the explicit .ts specifier (TS5097; bundler+noEmit tree, do not amend tsconfig)
import { G0_ENV_NONCE, G0_ENV_ROOT, G0_ENV_RUN_ID, G0_GRANT_FILE, G0_GRANT_SCHEMA, G0_RETAINED_FILE, G0_RETAINED_SCHEMA, classifyG0Env, g0BaseFor, g0DirSig, g0PathsFor, g0SlotName, readLiveG0Grant } from './g0-identity.ts'
import type { G0DirSig, G0GrantBudget, G0GrantDoc, G0Result, G0VerifiedGrant } from './g0-identity.js'

/** 下发字段（CLI 在 worker 创建前仅给本轮应用；HOME/桌面显示/总线/Xauthority 不在内） */
export type G0EnvPatch = Record<string, string>

/** owner 收口时观察到的事实（不吐 nonce、零退出字段） */
export interface G0Retention {
  schema: typeof G0_RETAINED_SCHEMA
  runId: string; rootPath: string; reason: string; retainedAt: string; lastObservedAt: string
  owner: { pid: number; starttime: number; bootId: string }
  sigs: { root: G0DirSig; tmp: G0DirSig; xdg: G0DirSig; attempts: G0DirSig }
  costBytes: number | null
}

/** 不可序列化的 owner 句柄：issued=false（重入复用）无 owner 权力，retain 恒拒 */
export interface G0OwnerHandle { issued: boolean; grant: G0VerifiedGrant; envPatch: G0EnvPatch; retain(reason: string): G0Result<G0Retention> }

export interface G0OwnerDeps {
  /** 测试注入缝（默认 process.env / /var/tmp/sg0-<uid>）；运行时不得经环境变量放宽任何校验 */
  env?: Readonly<Record<string, string | undefined>>; baseDir?: string; uid?: () => number
  statfs?: (p: string) => { type: number; bsize: number; bavail: number }; now?: () => Date
  /** 128 位随机源注入（默认 randomBytes(16).toString('hex')） */
  random32?: () => string; platform?: () => string
}

/** 安静关闭（收口/失败路径统一；重复关闭静默） */
function closeQuiet(fd: number): void {
  try {
    closeSync(fd)
  } catch {
    /* 已关闭 */
  }
}

function deriveEnvPatch(root: string, runId: string, nonce: string): G0EnvPatch {
  const paths = g0PathsFor(root)
  return { [G0_ENV_ROOT]: root, [G0_ENV_RUN_ID]: runId, [G0_ENV_NONCE]: nonce, TMPDIR: paths.tmp, TEMP: paths.tmp, TMP: paths.tmp, XDG_CONFIG_HOME: paths.xdg }
}

function verifyBase(baseDir: string, uidSelf: number): G0Result<true> {
  let st: ReturnType<typeof lstatSync>
  try {
    st = lstatSync(baseDir)
  } catch {
    return { ok: false, reason: 'io-error', detail: `base 不可读：${baseDir}` }
  }
  if (st.isSymbolicLink() || !st.isDirectory()) return { ok: false, reason: 'foreign-credential', detail: `base 是链接或非目录（不接管）：${baseDir}` }
  if (st.uid !== uidSelf || (st.mode & 0o7777) !== 0o700) return { ok: false, reason: 'foreign-credential', detail: `base 权限/属主不符（即停不接管）：mode=${(st.mode & 0o7777).toString(8)} uid=${st.uid}` }
  return { ok: true, value: true }
}

interface Issued {
  grant: G0VerifiedGrant
  slotPath: string
  sigs: { root: G0DirSig; tmp: G0DirSig; xdg: G0DirSig; attempts: G0DirSig }
  runId: string
  nonce: string
  rootFd: number
  receiptFd: number
}

/** 在已过门的 base 里排他占槽→建三目录→发布回执（签发主体；中断只留壳不删目录） */
function issueInto(baseDir: string, deps: G0OwnerDeps, budget: G0GrantBudget): G0Result<Issued> {
  let slotPath: string | null = null
  for (let i = 0; i < 16; i++) {
    const candidate = join(baseDir, g0SlotName(i))
    try {
      mkdirSync(candidate, { recursive: false, mode: 0o700 })
      slotPath = candidate
      break
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') return { ok: false, reason: 'io-error', detail: `占槽失败：${(e as Error).message}` }
    }
  }
  if (slotPath === null) return { ok: false, reason: 'budget-exhausted', detail: `16 槽全满：${baseDir}` }
  const paths = g0PathsFor(slotPath)
  for (const dir of [paths.tmp, paths.xdg, paths.attempts]) {
    try {
      mkdirSync(dir, { recursive: false, mode: 0o700 })
    } catch (e) {
      return { ok: false, reason: 'io-error', detail: `槽内目录创建失败：${dir} ${(e as Error).message}` }
    }
  }
  const sigRoot = g0DirSig(slotPath)
  if (!sigRoot.ok) return { ok: false, reason: 'io-error', detail: `根签名捕获失败：${sigRoot.detail ?? ''}` }
  const captured = [g0DirSig(paths.tmp), g0DirSig(paths.xdg), g0DirSig(paths.attempts)]
  const names = ['tmp', 'xdg', 'attempts'] as const
  const sigs = { root: sigRoot.value, tmp: sigRoot.value, xdg: sigRoot.value, attempts: sigRoot.value }
  for (let i = 0; i < 3; i++) {
    const c = captured[i]
    const name = names[i]
    if (!c || !c.ok || !name) return { ok: false, reason: 'io-error', detail: '槽内目录签名捕获失败' }
    sigs[name] = c.value
  }
  const short = assertShortRoundPaths({ root: slotPath, tmp: paths.tmp, xdg: paths.xdg })
  if (!short.ok) return { ok: false, reason: 'path-rejected', detail: short.reason }
  const self = readProcessIdentity(process.pid)
  if (self === null) return { ok: false, reason: 'io-error', detail: 'owner 自身 /proc 身份不可读' }
  const runId = deps.random32?.() ?? randomBytes(16).toString('hex')
  const nonce = deps.random32?.() ?? randomBytes(16).toString('hex')
  if (!/^[0-9a-f]{32}$/.test(runId) || !/^[0-9a-f]{32}$/.test(nonce)) return { ok: false, reason: 'io-error', detail: '随机源产出非 32 位小写 hex' }
  const rootFd = openSync(slotPath, 'r')
  const tmpName = join(slotPath, `.grant-${runId}.tmp`)
  let receiptFd = -1
  // 中途失败：只关自有 fd、摘自有未发布临名；已建根/子目录照规格留置（计 1 槽）
  const fail = (reason: 'io-error' | 'foreign-credential', detail: string): G0Result<Issued> => {
    for (const fd of [receiptFd, rootFd]) closeQuiet(fd)
    try {
      unlinkSync(tmpName)
    } catch {
      /* 临名不在（发布前失败属常态） */
    }
    return { ok: false, reason, detail }
  }
  try {
    receiptFd = openSync(tmpName, 'wx', 0o600)
  } catch (e) {
    return fail('io-error', `私有临件创建失败（wx 排他）：${(e as Error).message}`)
  }
  const doc: G0GrantDoc = {
    schema: G0_GRANT_SCHEMA,
    runId, nonce, issuedAt: (deps.now ?? (() => new Date()))().toISOString(),
    owner: { pid: self.pid, starttime: self.starttime, bootId: self.bootId, rootFd, receiptFd },
    sigs,
    budget
  }
  const payload = Buffer.from(JSON.stringify(doc), 'utf-8')
  if (payload.byteLength > G0_GRANT_BYTES_MAX) return fail('io-error', `回执超限 ${payload.byteLength}>${G0_GRANT_BYTES_MAX}`)
  writeFileSync(receiptFd, payload)
  const finalPath = join(slotPath, G0_GRANT_FILE)
  try {
    linkSync(tmpName, finalPath)
  } catch (e) {
    return fail('foreign-credential', `发布名已被占用（拒绝覆盖，不用 rename）：${(e as Error).message}`)
  }
  unlinkSync(tmpName)
  const st = lstatSync(finalPath)
  const fst = fstatSync(receiptFd)
  if (!st.isFile() || st.nlink !== 1 || (st.mode & 0o777) !== 0o600 || st.ino !== fst.ino) return fail('io-error', '发布后实物形态/身份复核失败')
  const grant: G0VerifiedGrant = {
    runId,
    root: sigs.root, tmp: sigs.tmp, xdg: sigs.xdg, attempts: sigs.attempts,
    owner: { pid: self.pid, starttime: self.starttime, bootId: self.bootId, rootFd, receiptFd },
    receiptId: { dev: fst.dev, ino: fst.ino }
  }
  return { ok: true, value: { grant, slotPath, sigs, runId, nonce, rootFd, receiptFd } }
}

/** retain 工厂：仅 issued 句柄持有；一次收口（写 retained.json→finally 关自有 fd） */
function makeRetain(issued: Issued, deps: G0OwnerDeps): (reason: string) => G0Result<G0Retention> {
  let retained = false
  const self = issued.grant.owner
  return (reason: string) => {
    if (retained) return { ok: false, reason: 'spent', detail: '凭据已收口' }
    retained = true
    const at = (deps.now ?? (() => new Date()))().toISOString()
    const cost = measureG0DirBytes(issued.slotPath, { statfs: deps.statfs })
    const record: G0Retention = {
      schema: G0_RETAINED_SCHEMA,
      runId: issued.grant.runId, rootPath: issued.slotPath, reason, retainedAt: at, lastObservedAt: at,
      owner: { pid: self.pid, starttime: self.starttime, bootId: self.bootId },
      sigs: issued.sigs,
      costBytes: cost.ok ? cost.value.bytes : null
    }
    try {
      const payload = Buffer.from(JSON.stringify(record), 'utf-8')
      if (payload.byteLength > G0_RETAINED_BYTES_MAX) return { ok: false, reason: 'io-error', detail: `收口记录超限 ${payload.byteLength}>${G0_RETAINED_BYTES_MAX}` }
      const fd = openSync(join(issued.slotPath, G0_RETAINED_FILE), 'wx', 0o600)
      writeFileSync(fd, payload)
      closeSync(fd)
      return { ok: true, value: record }
    } catch (e) {
      return { ok: false, reason: 'io-error', detail: `收口记录写入失败：${(e as Error).message}` }
    } finally {
      for (const fd of [issued.rootFd, issued.receiptFd]) closeQuiet(fd)
    }
  }
}

/**
 * 显式签发。仅可在无 G0 字段时新签；完整字段重入=验证/复用（无 owner 权力）；
 * 部分/无效字段硬拒（不走正常配置、不另签一轮掩盖坏输入）。import 不访问盘、
 * 不改 env；磁盘门（12GiB/3GiB）通过后才开始占槽创建。
 */
export function issueG0Owner(deps: G0OwnerDeps = {}): G0Result<G0OwnerHandle> {
  if ((deps.platform ?? platform)() !== 'linux') return { ok: false, reason: 'unsupported', detail: 'G0 仅 Linux 执行 CLI 显式调用' }
  const env = deps.env ?? process.env
  const uidSelf = deps.uid?.() ?? process.getuid?.() ?? -1
  const cls = classifyG0Env(env)
  if (cls.kind === 'partial') return { ok: false, reason: 'incomplete-env', detail: `G0 字段不全，硬拒：${cls.present.join(',')}` }
  if (cls.kind === 'complete') {
    const v = readLiveG0Grant(env)
    if (v.ok) {
      const grant = v.value
      return { ok: true, value: { issued: false, grant, envPatch: deriveEnvPatch(grant.root.path, grant.runId, cls.nonce), retain: () => ({ ok: false, reason: 'foreign-credential', detail: '重入句柄无 owner 权力（仅验证/复用）' }) } }
    }
    return { ok: false, reason: v.reason, detail: `重入字段无效，硬拒：${v.detail ?? ''}` }
  }
  const gates = checkG0DiskGates({ statfs: deps.statfs })
  if (!gates.ok) return gates
  const baseDir = deps.baseDir ?? g0BaseFor(uidSelf)
  try {
    mkdirSync(baseDir, { recursive: false, mode: 0o700 })
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') return { ok: false, reason: 'io-error', detail: `base 首建失败：${(e as Error).message}` }
  }
  const baseOk = verifyBase(baseDir, uidSelf)
  if (!baseOk.ok) return baseOk
  const totals = totalG0SlotsCost(baseDir, { statfs: deps.statfs })
  if (!totals.ok) return totals
  if (totals.value.totalBytes >= G0_TOTAL_RESERVED_BYTES) return { ok: false, reason: 'budget-exhausted', detail: `16 槽合计实测 ${totals.value.totalBytes}B≥${G0_TOTAL_RESERVED_BYTES}B` }
  const budget: G0GrantBudget = { source: 'pilot-unmeasured', perSlotReservedBytes: G0_PER_SLOT_RESERVED_BYTES, totalReservedBytes: G0_TOTAL_RESERVED_BYTES, freeDedicatedBytes: gates.value.freeDedicatedBytes, freeTmpBytes: gates.value.freeTmpBytes, checkedAt: (deps.now ?? (() => new Date()))().toISOString() }
  const issued = issueInto(baseDir, deps, budget)
  if (!issued.ok) return issued
  return { ok: true, value: { issued: true, grant: issued.value.grant, envPatch: deriveEnvPatch(issued.value.slotPath, issued.value.runId, issued.value.nonce), retain: makeRetain(issued.value, deps) } }
}
