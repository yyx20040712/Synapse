/**
 * [F-TESTSYS-01 G0·T3 前置供给] 留置预算与准入门（规格 t3-g0-slice.md §3）。
 *
 * 职责边界：只观察本 UID 已验专用命名空间的有界费用/盘面，并按固定门给出带原因
 * 的拒绝；不提供删除、接管或清理接口。费用硬界=固定 16 槽（排他 mkdir 占槽是
 * owner 的职责，本件只供槽名/上限与观测）；字节界是「按实测拒绝下一次工作的门，
 * 不是内核 quota」——已启动进程可在两次检查之间越界，不把准入门说成物理硬限。
 * 首批建议值统一标 pilot-unmeasured（非 Electron 实跑峰值）；缺旧 T1 校准既不
 * 冒报 calibrated 也不触发回收（本件零 calibration 引用）。盘面读不到、专用盘
 * tmpfs/魔数未知、扫描遇替换/超深/超量即拒（measurement-unknown），不拿半次扫描
 * 当精确值。低盘门：专用 ext4 bavail×bsize ≥12GiB（4GiB 留量＋最多 8GiB 准入额），
 * 实际 /tmp ≥3GiB（不读重定向后的 os.tmpdir() 替代）；等于阈值准入，少 1B 即拒。
 */
import { lstatSync, readdirSync, statfsSync } from 'node:fs'
import { join } from 'node:path'
// @ts-expect-error Node 24 type-strip requires the explicit .ts specifier (TS5097; bundler+noEmit tree, do not amend tsconfig)
import { G0_SLOT_COUNT, g0SlotName, type G0DirSig, type G0Result, type G0VerifiedGrant } from './g0-identity.ts'

/** 每槽准入预留（pilot-unmeasured）：512MiB；累计预留上限 8GiB */
export const G0_PER_SLOT_RESERVED_BYTES = 512 * 1024 * 1024
export const G0_TOTAL_RESERVED_BYTES = 8 * 1024 * 1024 * 1024
/** 低盘门：专用 ext4 ≥12GiB（4GiB 安全留量＋最多 8GiB 准入额）；实际 /tmp ≥3GiB */
export const G0_DEDICATED_FREE_MIN_BYTES = 12 * 1024 * 1024 * 1024
export const G0_SYSTEM_TMP_FREE_MIN_BYTES = 3 * 1024 * 1024 * 1024
/** 单件字节上限：回执 ≤16KiB、收口记录 ≤4KiB（一次出版一份，不复制 profile） */
export const G0_GRANT_BYTES_MAX = 16 * 1024, G0_RETAINED_BYTES_MAX = 4 * 1024
/** Linux uapi 魔数：ext2/3/4 家族=0xef53；tmpfs=0x01021994（未知 fail-closed） */
export const G0_EXT4_MAGIC = 0xef53, G0_TMPFS_MAGIC = 0x01021994
/** 有界扫描上限：深度 32、条目 100,000（超出即拒，不拿半次扫描当精确值） */
export const G0_SCAN_DEPTH_MAX = 32, G0_SCAN_ITEMS_MAX = 100000

/** 准入样本（成功值）：检查时刻、pilot-unmeasured 源标、槽/合计实测字节与两盘余量 */
export interface G0BudgetSample {
  checkedAt: string
  budgetSource: 'pilot-unmeasured'
  slotPath: string
  slotBytes: number
  totalBytes: number
  freeDedicatedBytes: number
  freeTmpBytes: number
  dedicatedFsType: number
}

export interface G0BudgetDeps {
  statfs?: (p: string) => { type: number; bsize: number; bavail: number }
  lstat?: (p: string) => { isDirectory(): boolean; isSymbolicLink(): boolean; dev: number; ino: number; uid: number; mode: number; blocks?: number }
  readdir?: (p: string) => string[]
  now?: () => Date
}

interface ScanState {
  items: number
  maxDepth: number
}

/**
 * Chromium 单实例锁三件套（主控裁决 2026-12-03 T3 停点 a）：受控 Electron 运行时
 * 必然在 userData 内创建固定名 symlink（指向 hostname-pid，受控 main 持真实锁
 * 的必然产物——t3-g0-slice.md §3「不跟链接＝不计目标费用」语义即如此消费）。
 * 仅这三个固定名的 symlink 按**零费用、不跟随**计数；其余任何 symlink 维持
 * fail-closed（异物即拒）；已验签名对象的漂移拒绝路径（g0-identity 域）零改动。
 */
const RUNTIME_SYMLINK_PRODUCTS = /^Singleton(?:Lock|Socket|Cookie)$/

/** 有界费用扫描：Σst_blocks×512，不跟链接、不跨挂载、超深/超量/替换/异物即拒 */
function scanDirCost(dirPath: string, deps: G0BudgetDeps, baseDev: number, state: ScanState, depth: number): G0Result<number> {
  if (depth > G0_SCAN_DEPTH_MAX) return { ok: false, reason: 'measurement-unknown', detail: `扫描深度超 ${G0_SCAN_DEPTH_MAX}：${dirPath}` }
  let entries: string[]
  try {
    entries = (deps.readdir ?? readdirSync)(dirPath)
  } catch {
    return { ok: false, reason: 'measurement-unknown', detail: `目录不可读：${dirPath}` }
  }
  let bytes = 0
  for (const name of entries) {
    state.items++
    if (state.items > G0_SCAN_ITEMS_MAX) return { ok: false, reason: 'measurement-unknown', detail: `扫描条目超 ${G0_SCAN_ITEMS_MAX}` }
    if (state.maxDepth < depth) state.maxDepth = depth
    const p = join(dirPath, name)
    let st: ReturnType<NonNullable<G0BudgetDeps['lstat']>>
    try {
      st = (deps.lstat ?? lstatSync)(p)
    } catch {
      return { ok: false, reason: 'measurement-unknown', detail: `条目不可读：${p}` }
    }
    const runtimeProduct = st.isSymbolicLink() && RUNTIME_SYMLINK_PRODUCTS.test(name)
    if (st.isSymbolicLink() && !runtimeProduct) return { ok: false, reason: 'measurement-unknown', detail: `命名空间出现符号链接（异物）：${p}` }
    if (!runtimeProduct && st.dev !== baseDev) return { ok: false, reason: 'measurement-unknown', detail: `跨挂载条目：${p}` }
    bytes += runtimeProduct ? 0 : (st.blocks ?? 0) * 512
    if (st.isDirectory()) {
      const sub = scanDirCost(p, deps, baseDev, state, depth + 1)
      if (!sub.ok) return sub
      bytes += sub.value
    }
  }
  return { ok: true, value: bytes }
}

/** 低盘门：专用盘须 ext4 且余量达标；实际 /tmp 余量达标；读不到/类型不符即拒 */
export function checkG0DiskGates(deps: G0BudgetDeps = {}): G0Result<{ freeDedicatedBytes: number; freeTmpBytes: number; dedicatedFsType: number }> {
  const statfs = deps.statfs ?? statfsSync
  let ded: ReturnType<typeof statfs>
  try {
    ded = statfs('/var/tmp')
  } catch (e) {
    return { ok: false, reason: 'measurement-unknown', detail: `专用盘 statfs 失败：${e instanceof Error ? e.message : String(e)}` }
  }
  if (ded.type === G0_TMPFS_MAGIC) return { ok: false, reason: 'measurement-unknown', detail: '专用盘是 tmpfs（ext4 才可作专用盘）' }
  if (ded.type !== G0_EXT4_MAGIC) return { ok: false, reason: 'measurement-unknown', detail: `专用盘魔数未知 0x${Number(ded.type).toString(16)}（fail-closed）` }
  let tmp: ReturnType<typeof statfs>
  try {
    tmp = statfs('/tmp')
  } catch (e) {
    return { ok: false, reason: 'measurement-unknown', detail: `系统 /tmp statfs 失败：${e instanceof Error ? e.message : String(e)}` }
  }
  const freeDed = ded.bavail * ded.bsize
  const freeTmp = tmp.bavail * tmp.bsize
  if (freeDed < G0_DEDICATED_FREE_MIN_BYTES) return { ok: false, reason: 'disk-low', detail: `专用盘余量 ${freeDed}<${G0_DEDICATED_FREE_MIN_BYTES}B` }
  if (freeTmp < G0_SYSTEM_TMP_FREE_MIN_BYTES) return { ok: false, reason: 'disk-low', detail: `实际 /tmp 余量 ${freeTmp}<${G0_SYSTEM_TMP_FREE_MIN_BYTES}B` }
  return { ok: true, value: { freeDedicatedBytes: freeDed, freeTmpBytes: freeTmp, dedicatedFsType: Number(ded.type) } }
}

/** 16 槽合计实测：缺槽跳过；槽位被非常规对象占用即拒（不接管、不扫描共享区） */
export function totalG0SlotsCost(baseDir: string, deps: G0BudgetDeps = {}): G0Result<{ totalBytes: number; perSlotBytes: Array<number | null>; present: string[] }> {
  const lstat = deps.lstat ?? lstatSync
  const perSlot: Array<number | null> = []
  const present: string[] = []
  let baseDev = -1
  let baseSt: ReturnType<NonNullable<G0BudgetDeps['lstat']>> | null = null
  try {
    baseSt = lstat(baseDir)
  } catch {
    baseSt = null
  }
  if (baseSt !== null) {
    if (baseSt.isSymbolicLink() || !baseSt.isDirectory()) return { ok: false, reason: 'foreign-credential', detail: `base 非常规目录：${baseDir}` }
    baseDev = baseSt.dev
  }
  for (let i = 0; i < G0_SLOT_COUNT; i++) {
    const slot = join(baseDir, g0SlotName(i))
    let st: ReturnType<NonNullable<G0BudgetDeps['lstat']>> | null = null
    try {
      st = lstat(slot)
    } catch {
      st = null
    }
    if (st === null) {
      perSlot.push(null)
      continue
    }
    if (st.isSymbolicLink() || !st.isDirectory()) return { ok: false, reason: 'foreign-credential', detail: `槽位非常规对象：${slot}` }
    const state: ScanState = { items: 0, maxDepth: 0 }
    const cost = scanDirCost(slot, deps, baseDev === -1 ? st.dev : baseDev, state, 1)
    if (!cost.ok) return cost
    perSlot.push(cost.value)
    present.push(g0SlotName(i))
  }
  return { ok: true, value: { totalBytes: perSlot.reduce<number>((a, b) => a + (b ?? 0), 0), perSlotBytes: perSlot, present } }
}

/**
 * 准入复检（签发与每次新增 profile/attempt、真正 spawn 前用同一策略）：先低盘门，
 * 再 16 槽合计与自槽实测；单槽≥512MiB 或合计≥8GiB 即停新工作（不发 kill、不删除）。
 */
export function checkG0Admission(grant: G0VerifiedGrant, deps: G0BudgetDeps = {}): G0Result<G0BudgetSample> {
  const gates = checkG0DiskGates(deps)
  if (!gates.ok) return gates
  const baseDir = grant.root.path.slice(0, grant.root.path.lastIndexOf('/'))
  const totals = totalG0SlotsCost(baseDir, deps)
  if (!totals.ok) return totals
  const ownIndex = Number(grant.root.path.slice(-2))
  const slotBytes = totals.value.perSlotBytes[ownIndex] ?? 0
  if (slotBytes >= G0_PER_SLOT_RESERVED_BYTES) {
    return { ok: false, reason: 'budget-exhausted', detail: `自槽实测 ${slotBytes}B≥${G0_PER_SLOT_RESERVED_BYTES}B：${grant.root.path}` }
  }
  if (totals.value.totalBytes >= G0_TOTAL_RESERVED_BYTES) {
    return { ok: false, reason: 'budget-exhausted', detail: `合计实测 ${totals.value.totalBytes}B≥${G0_TOTAL_RESERVED_BYTES}B（16 槽）` }
  }
  return {
    ok: true,
    value: {
      checkedAt: (deps.now ?? (() => new Date()))().toISOString(),
      budgetSource: 'pilot-unmeasured',
      slotPath: grant.root.path,
      slotBytes,
      totalBytes: totals.value.totalBytes,
      freeDedicatedBytes: gates.value.freeDedicatedBytes,
      freeTmpBytes: gates.value.freeTmpBytes,
      dedicatedFsType: gates.value.dedicatedFsType
    }
  }
}

/** 槽内单目录实测（owner 收口记录「物理费用」用；只观察，不清理） */
export function measureG0DirBytes(dirPath: G0DirSig['path'], deps: G0BudgetDeps = {}): G0Result<{ bytes: number; items: number; depthMax: number }> {
  let st: ReturnType<NonNullable<G0BudgetDeps['lstat']>> | null = null
  try {
    st = (deps.lstat ?? lstatSync)(dirPath)
  } catch {
    st = null
  }
  if (st === null) return { ok: false, reason: 'measurement-unknown', detail: `目录缺失：${dirPath}` }
  const state: ScanState = { items: 0, maxDepth: 0 }
  const r = scanDirCost(dirPath, deps, st.dev, state, 1)
  if (!r.ok) return r
  return { ok: true, value: { bytes: r.value, items: state.items, depthMax: state.maxDepth } }
}
