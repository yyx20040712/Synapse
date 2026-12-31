/**
 * [Task 4-B / V09-B] 无链接旧根守卫（tests-only；B/C/W 共用，统一出口=lineage-disk-fixture）——
 * 旧脉络图恢复文件退役后，真窗「启动、课题切换、正常退出、同目录再开」不触碰旧件的取证面。
 *
 * 三项职责（本件只做这些）：
 * 1. 已知样本：空根零预置；混放根写入固定的旧样本常量（合法槽、更新的临时件、相邻层临时件、
 *    仅临时件、高版本、新旧时间相反、坏 JSON、坏载荷、错 type、未知文件、嵌套目录、与槽文件
 *    同名的目录），另建一个普通硬链接作实体对照。不含任何 symlink（Linux 受控真窗只准
 *    Chromium 自产的 Singleton* 三固定名链接）。只写已知数据：不解析旧格式，不鉴定、不清理旧件。
 * 2. 清单：受护树逐层 lstat 快照（dev/ino/nlink/mode/size/mtimeNs/ctimeNs/内容摘要；不跟随链接；
 *    不记 atime——读文件取摘要会改 atime）与前后逐项差异。
 * 3. 身份核对：目录事件监测（订阅先于启动；受护根下事件期望恒 0，同一监测面看到的应用
 *    自身文件活动作存活正控）与夹具灵敏度哨兵（独立探针目录，核清单与监测确实能指认变化）。
 *
 * 边界：
 * - 目录事件监测只见创建/变更/改名/删除，见不到纯读取；启动全段的 Node 文件访问由 V09-A
 *   （真实 bootstrap＋fs 包装登记）证明，本件不声称覆盖读取。
 * - 监测不递归：受护树的每个已存在目录各挂一个非递归 watch，新建子目录的创建事件由其父
 *   目录承载；不 watch Chromium 自己的缓存目录树。
 * - 本件唯一的删除=灵敏度哨兵删自己刚建的一个探针文件。Singleton* 文件只由 Chromium 产生，
 *   本件不创建、不删除。
 * - 行数预算靠语句合并达成（短字段同行），头注与各段约束全文保留。
 */
import { createHash } from 'node:crypto'
import { linkSync, lstatSync, readdirSync, readFileSync, readlinkSync, watch, type BigIntStats, type FSWatcher } from 'node:fs'
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve as resolvePath, sep } from 'node:path'
import { API_SURFACE } from '../../../src/shared/ipc/api-surface'
import { newCaseDirectory } from '../../utils/g0-scratch'
import { seedLineageGraph, seedPaperRow } from '../e2e-env'

// ── 常量（测试侧已知数据） ──

/** 旧恢复根目录名、旧槽文件名、首启课题目录名——只用于建样本、列清单和过滤监测事件 */
export const LEGACY_ROOT_DIR = 'recovery'
export const LEGACY_SLOT_FILE = 'lineage-session.json'
export const LEGACY_LIVE_DIR = 'default'
/** 普通硬链接对照的落点目录（profile 内、受护根外） */
const TWIN_DIR = 't4b-hardlink-twin'
const PROFILE_PREFIX = 'synapse-t4b-'
/** 目录事件经事件循环派发的有界等待（读监测面之前） */
const WATCH_SETTLE_MS = 250
/** 事件明细保留条数（诊断用；各计数另给全量） */
const EVENT_CAP = 200
/** 受护事件明细保留条数（诊断用；总数另给全量计数） */
const PROTECTED_EVENT_CAP = 20

/** 业务样本：主图一篇文献（幽灵文献行——不开阅读器）与两枚标签 */
export const BUSINESS_PAPER = { id: 't4b-paper', title: 'T4B 受护启动文献', year: 2021, month: 5 } as const
export const BUSINESS_TAGS: readonly string[] = ['T4B标签甲', 'T4B标签乙']

/** 退役域：期望运行时零注册、window.api 零暴露 */
export const RETIRED_DOMAIN = 'recovery'
export const RETIRED_CHANNELS: readonly string[] = ['recovery/peek', 'recovery/read', 'recovery/release', 'recovery/save']
/** 保留域（手动快照与密钥面不动）。期望值在这里写死，不从产品接线表推导——表被削时照常红 */
export const RETAINED_SNAPSHOT_CHANNELS: readonly string[] = [
  'snapshot/export-to-file', 'snapshot/get-sync-key', 'snapshot/import-from-file',
  'snapshot/import-peer-key', 'snapshot/list-peer-keys', 'snapshot/remove-peer-key'
]
export const RETAINED_SNAPSHOT_METHODS: readonly string[] = [
  'exportToFile', 'getSyncKey', 'importFromFile', 'importPeerKey', 'listPeerKeys', 'removePeerKey'
]
/** 注册面探针的业务对照通道（证明读到的是真实注册表，不是空表） */
export const PROBE_BUSINESS_CHANNELS: readonly string[] = ['library/list', 'lineage/graph', 'workspaces/list']

export const delay = (ms: number): Promise<void> => new Promise((resolveDelay) => setTimeout(resolveDelay, ms))
const isENOENT = (e: unknown): boolean => typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'ENOENT'
const sha256 = (data: Buffer | string): string => createHash('sha256').update(data).digest('hex')

/** 新建一次性空 profile（Linux 落在本轮受控 tmp 内；0700）。不预建任何目录，不回收 */
export async function newProfile(tag: string): Promise<string> {
  return mkdtemp(join(tmpdir(), `${PROFILE_PREFIX}${tag}-`))
}

// ── 清单：受护树快照与差异 ──

export interface ProtectedEntry {
  /** 相对受护根的路径（根本身为 '.'，分隔符恒 '/'） */
  rel: string
  kind: 'dir' | 'file' | 'other'
  /** 大整数实测值以十进制字符串记录，避免精度损失 */
  dev: string; ino: string
  mode: number; nlink: number
  size: string; mtimeNs: string; ctimeNs: string
  /** 常规文件=内容 sha256；符号链接=link:<readlink 原文>（不跟随）；目录与其他=null */
  digest: string | null
}
export interface ProtectedSnapshot {
  present: boolean
  entryCount: number
  /** 条目序列化后的 sha256——前后比对的单一标量 */
  digest: string
  entries: ProtectedEntry[]
}

const ENTRY_FIELDS = ['kind', 'dev', 'ino', 'mode', 'nlink', 'size', 'mtimeNs', 'ctimeNs', 'digest'] as const

function entryOf(abs: string, rel: string, st: BigIntStats): ProtectedEntry {
  const kind = st.isDirectory() ? 'dir' : st.isFile() ? 'file' : 'other'
  const digest = st.isSymbolicLink() ? `link:${readlinkSync(abs)}` : kind === 'file' ? sha256(readFileSync(abs)) : null
  return {
    rel, kind, digest,
    dev: st.dev.toString(), ino: st.ino.toString(), mode: Number(st.mode & 0o7777n), nlink: Number(st.nlink),
    size: st.size.toString(), mtimeNs: st.mtimeNs.toString(), ctimeNs: st.ctimeNs.toString()
  }
}

function walkInto(abs: string, rel: string, acc: ProtectedEntry[]): void {
  const st = lstatSync(abs, { bigint: true })
  acc.push(entryOf(abs, rel, st))
  if (!st.isDirectory()) return
  for (const name of readdirSync(abs).sort()) walkInto(join(abs, name), rel === '.' ? name : `${rel}/${name}`, acc)
}

/** root 下 sub 子树的快照；sub 不存在=present:false（不以末态缺席单独证明无接触，缺席只是其中一项） */
export function snapshotTree(root: string, sub: string): ProtectedSnapshot {
  const abs = join(root, sub)
  try {
    lstatSync(abs)
  } catch (e) {
    if (isENOENT(e)) return { present: false, entryCount: 0, digest: 'absent', entries: [] }
    throw e
  }
  const entries: ProtectedEntry[] = []
  walkInto(abs, '.', entries)
  return { present: true, entryCount: entries.length, digest: sha256(JSON.stringify(entries)), entries }
}

export const snapshotProtected = (profile: string): ProtectedSnapshot => snapshotTree(profile, LEGACY_ROOT_DIR)

/** 两份清单的逐项差异（路径＋变化类别；空数组=完全一致） */
export function diffProtected(before: ProtectedSnapshot, after: ProtectedSnapshot): string[] {
  const prevMap = new Map(before.entries.map((e) => [e.rel, e] as const))
  const nextMap = new Map(after.entries.map((e) => [e.rel, e] as const))
  const out: string[] = []
  if (before.present !== after.present) out.push(`#:present ${String(before.present)}→${String(after.present)}`)
  for (const [rel, next] of nextMap) {
    const prev = prevMap.get(rel)
    if (prev === undefined) out.push(`${rel}:added`)
    else for (const field of ENTRY_FIELDS) {
      if (prev[field] !== next[field]) out.push(`${rel}:${field} ${String(prev[field])}→${String(next[field])}`)
    }
  }
  for (const rel of prevMap.keys()) if (!nextMap.has(rel)) out.push(`${rel}:removed`)
  return out.sort()
}

// ── 硬链接实体对照 ──

export interface TwinState {
  /** 对照目录项仍在 */
  exists: boolean
  /** 对照项与受护槽文件仍共用同一实体（dev/ino 相同） */
  sameEntity: boolean
  /** 受护槽文件当前硬链接数（建对照后应为 2） */
  nlink: number
  /** 两处内容都还是基线内容 */
  contentUnchanged: boolean
}

function existsNoFollow(abs: string): boolean {
  try {
    lstatSync(abs)
    return true
  } catch (e) {
    if (isENOENT(e)) return false
    throw e
  }
}

/** 受护槽被改名替换时，对照项仍指向旧实体——由 dev/ino 失配与内容差异指认 */
export function hardlinkTwinState(profile: string, baseline: ProtectedSnapshot): TwinState | null {
  const slotRel = `${LEGACY_LIVE_DIR}/${LEGACY_SLOT_FILE}`
  const base = baseline.present ? baseline.entries.find((e) => e.rel === slotRel) : undefined
  if (base === undefined) return null
  const twinAbs = join(profile, TWIN_DIR, LEGACY_SLOT_FILE)
  const slotAbs = join(profile, LEGACY_ROOT_DIR, slotRel)
  if (!existsNoFollow(twinAbs) || !existsNoFollow(slotAbs)) return { exists: false, sameEntity: false, nlink: 0, contentUnchanged: false }
  const twin = entryOf(twinAbs, 'twin', lstatSync(twinAbs, { bigint: true }))
  const slot = entryOf(slotAbs, 'slot', lstatSync(slotAbs, { bigint: true }))
  return {
    exists: true,
    sameEntity: twin.dev === slot.dev && twin.ino === slot.ino,
    nlink: slot.nlink,
    contentUnchanged: twin.digest === base.digest && slot.digest === base.digest
  }
}

/** F-WINWATCH-01：首次读根外对照也可能伴随活槽通知。准备样本时就核实两处，
 *  不重取基线；订阅后仍逐次实读、核清单与硬链接，所有通知照常入账。 */
export function assertTwinBaseline(profile: string, baseline: ProtectedSnapshot): void {
  const twin = hardlinkTwinState(profile, baseline)
  if (!twin?.exists || !twin.sameEntity || twin.nlink !== 2 || !twin.contentUnchanged) {
    throw new Error(`T4B：硬链接对照与原始清单不符：${JSON.stringify(twin)}`)
  }
}

// ── 目录事件监测 ──

export interface WatchEvent {
  seq: number
  /** fs.watch 的 eventType：rename=创建/删除/改名，change=内容或属性变更 */
  type: string
  /** 相对 profile 根的路径（分隔符恒 '/'；根之外=outside: 前缀） */
  rel: string
}
export interface BusinessCounts { db: number; files: number; workspaces: number; chromiumLock: number; other: number }
export interface WatchSummary {
  /** 受护根下（含根本身）的事件总数——期望恒 0 */
  protectedCount: number
  protectedEvents: WatchEvent[]
  /** 全部事件明细（有界；灵敏度哨兵按类型计数用） */
  events: WatchEvent[]
  /** 同一监测面看到的非受护事件，按 profile 根下首段归类（应用自身文件活动=订阅存活正控） */
  business: BusinessCounts
  total: number
  /** 监测器 error 事件数（期望 0；非 0 时「零受护事件」不可信） */
  errors: number
}

function toRel(root: string, abs: string): string {
  const rel = relative(root, abs).split(sep).join('/')
  return rel === '..' || rel.startsWith('../') ? `outside:${rel}` : rel
}

export const isProtectedRel = (rel: string): boolean => rel === LEGACY_ROOT_DIR || rel.startsWith(`${LEGACY_ROOT_DIR}/`)

function bucketOf(rel: string): keyof BusinessCounts {
  const head = rel.split('/')[0] ?? rel
  if (head.startsWith('synapse.db')) return 'db'
  if (head === 'files') return 'files'
  if (head === 'workspaces') return 'workspaces'
  return head.startsWith('Singleton') ? 'chromiumLock' : 'other'
}

/** 非递归目录 watch 的集合；事件只入账，不改变被监测目录。实例一律经 armDirWatch 建立 */
export class DirWatch {
  readonly #root: string
  readonly #watchers: FSWatcher[] = []
  readonly #events: WatchEvent[] = []
  #errors = 0
  constructor(root: string) {
    this.#root = root
  }

  /** 目录须已存在且在 root 之内 */
  add(dir: string): void {
    if (toRel(this.#root, dir).startsWith('outside:')) throw new Error(`DirWatch.add 越界：${dir}`)
    const watcher = watch(dir, (eventType, filename) => {
      const name = typeof filename === 'string' ? filename : '<null>'
      this.#events.push({ seq: this.#events.length + 1, type: eventType, rel: toRel(this.#root, resolvePath(dir, name)) })
    })
    // error 只计数：被监测目录都是本例自己建、不该消失的目录；出错时「零受护事件」不可信，由调用方断 0
    watcher.on('error', () => {
      this.#errors += 1
    })
    this.#watchers.push(watcher)
  }

  read(): WatchSummary {
    const business: BusinessCounts = { db: 0, files: 0, workspaces: 0, chromiumLock: 0, other: 0 }
    const protectedEvents = this.#events.filter((event) => isProtectedRel(event.rel))
    for (const event of this.#events) if (!isProtectedRel(event.rel)) business[bucketOf(event.rel)] += 1
    return {
      protectedCount: protectedEvents.length, protectedEvents: protectedEvents.slice(0, PROTECTED_EVENT_CAP),
      events: this.#events.slice(0, EVENT_CAP), business, total: this.#events.length, errors: this.#errors
    }
  }

  close(): void {
    for (const watcher of this.#watchers) watcher.close()
    this.#watchers.length = 0
  }
}

export function armDirWatch(root: string, dirs: readonly string[]): DirWatch {
  const dirWatch = new DirWatch(root)
  for (const dir of dirs) dirWatch.add(dir)
  return dirWatch
}

// ── 灵敏度哨兵 ──

export interface SensitivityFact {
  snapshotDetectsContentChange: boolean
  snapshotDetectsReplace: boolean
  snapshotDetectsRemove: boolean
  /** 探针目录里的 change 事件数（内容改写） */
  watchChangeEvents: number
  /** 探针目录里的 rename 事件数（创建、同名替换、删除合计不少于 3） */
  watchRenameEvents: number
  watchErrors: number
}

/**
 * 夹具灵敏度哨兵：在本例新建的独立探针目录里造「内容改写／同名替换／删除」，核清单差异与
 * 目录事件都能指认。与产品和 profile 无关，证明零差异/零事件不是探针失明。
 */
export async function verifyFixtureSensitivity(info: Parameters<typeof newCaseDirectory>[1]): Promise<SensitivityFact> {
  const scratch = await newCaseDirectory('sentinel', info)
  const probe = join(scratch, 'probe')
  const file = (name: string): string => join(probe, name)
  await mkdir(probe)
  await writeFile(file('a.txt'), 'one', 'utf-8')
  await writeFile(file('b.txt'), 'b-one', 'utf-8')
  const s1 = snapshotTree(scratch, 'probe')
  const dirWatch = armDirWatch(scratch, [probe])
  try {
    await writeFile(file('a.txt'), 'one-two', 'utf-8')
    const s2 = snapshotTree(scratch, 'probe')
    await writeFile(file('b.next'), 'b-two', 'utf-8')
    await rename(file('b.next'), file('b.txt'))
    const s3 = snapshotTree(scratch, 'probe')
    await rm(file('a.txt'))
    const s4 = snapshotTree(scratch, 'probe')
    await delay(WATCH_SETTLE_MS * 2)
    const summary = dirWatch.read()
    return {
      snapshotDetectsContentChange: diffProtected(s1, s2).some((d) => d.startsWith('a.txt:digest')),
      snapshotDetectsReplace: diffProtected(s2, s3).some((d) => d.startsWith('b.txt:ino')),
      snapshotDetectsRemove: diffProtected(s3, s4).includes('a.txt:removed'),
      watchChangeEvents: summary.events.filter((e) => e.type === 'change').length,
      watchRenameEvents: summary.events.filter((e) => e.type === 'rename').length,
      watchErrors: summary.errors
    }
  } finally {
    dirWatch.close()
  }
}

// ── 样本 ──

/**
 * 业务种子：主图一篇文献＋两枚标签。调用时机=该 profile 首次启动并真实退出之后、下一次启动
 * 之前（种子直写 profile 根的库；再启动时应用才把它搬进课题目录——e2e-env 种子链的时序契约）。
 */
export async function seedBusinessFixture(profile: string): Promise<void> {
  const sha = createHash('sha256').update(`t4b-${BUSINESS_PAPER.id}`).digest('hex')
  await seedPaperRow(profile, `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`, sha, BUSINESS_PAPER.title, BUSINESS_PAPER.id, { year: BUSINESS_PAPER.year })
  await seedLineageGraph(profile, {
    nodes: [{ paperId: BUSINESS_PAPER.id, title: BUSINESS_PAPER.title, year: BUSINESS_PAPER.year, month: BUSINESS_PAPER.month, slot: 0, libraryTags: [...BUSINESS_TAGS] }]
  })
}

const SLOT_NOTE = 'T4B 旧副本正文·不应出现在图上'
const TMP_NOTE = 'T4B 临时件正文·不应被提升'
const STAMP_OLD = '2026-01-01T00:00:00.000Z'
const STAMP_NEW = '2026-06-01T00:00:00.000Z'
const SIX_LINE_NAMES = ['待命名', '待命名', '待命名', '待命名', '待命名', '待命名']

/** 旧外覆层的固定样本（与既有 e2e 预置槽同形的已知测试数据，不参与任何判定） */
function envelope(writtenAt: string, session: string, content: string, shape: { schemaVersion?: number; type?: string } = {}): string {
  const note = { id: `fn-${session}`, folderId: '__main__', x: 10, y: 10, content, createdAt: 't', updatedAt: 't' }
  return JSON.stringify({
    type: shape.type ?? 'lineage-session', schemaVersion: shape.schemaVersion ?? 1,
    token: `tok-${session}`, writtenAt, lastWriterSession: session,
    payload: { folderId: '__main__', graph: { nodes: [], edges: [], lineTypeNames: SIX_LINE_NAMES, floatingNotes: [note] }, queue: [], draft: null }
  })
}

interface SampleFile {
  /** 相对受护根的路径 */
  rel: string
  body: string
}

/** 混放根样本：路径相对 <profile>/recovery。互斥形态各占一个已移除课题目录 */
const LEGACY_SAMPLE_FILES: readonly SampleFile[] = [
  // 活课题目录（首启与迁库后的课题 id 同为 default）：合法槽＋写入时间更新的合法临时件
  { rel: 'default/lineage-session.json', body: envelope(STAMP_OLD, 't4b-slot', SLOT_NOTE) },
  { rel: 'default/lineage-session.json.tmp', body: envelope(STAMP_NEW, 't4b-tmp', TMP_NOTE) },
  { rel: 'default/unknown-note.txt', body: 'T4B 未知文件·活课题目录内\n' },
  { rel: 'default/nested/keep.bin', body: 'T4B 嵌套目录内的文件\n' },
  // 相邻层（恢复根直属）：无关文件与临时件
  { rel: 'unrelated.bin', body: 'T4B 无关文件·恢复根直属\n' },
  { rel: 'lineage-session.json.tmp', body: envelope(STAMP_NEW, 't4b-root-tmp', TMP_NOTE) },
  // 已移除课题目录
  { rel: 'ws-gone/lineage-session.json', body: envelope(STAMP_OLD, 't4b-gone', SLOT_NOTE) },
  { rel: 'ws-tmp-only/lineage-session.json.tmp', body: envelope(STAMP_NEW, 't4b-tmp-only', TMP_NOTE) },
  { rel: 'ws-high-version/lineage-session.json', body: envelope(STAMP_OLD, 't4b-high', SLOT_NOTE, { schemaVersion: 999 }) },
  { rel: 'ws-wrong-type/lineage-session.json', body: envelope(STAMP_OLD, 't4b-wrong-type', SLOT_NOTE, { type: 'other-kind' }) },
  // 新旧时间相反：槽比临时件新
  { rel: 'ws-reversed/lineage-session.json', body: envelope(STAMP_NEW, 't4b-rev-slot', SLOT_NOTE) },
  { rel: 'ws-reversed/lineage-session.json.tmp', body: envelope(STAMP_OLD, 't4b-rev-tmp', TMP_NOTE) },
  { rel: 'ws-bad-tmp/lineage-session.json', body: envelope(STAMP_OLD, 't4b-bad-tmp', SLOT_NOTE) },
  { rel: 'ws-bad-tmp/lineage-session.json.tmp', body: '{ 不是 JSON' },
  { rel: 'ws-broken/lineage-session.json', body: '[]' },
  { rel: 'ws-broken/lineage-session.json.tmp', body: JSON.stringify({ type: 'lineage-session', schemaVersion: 1, token: 'tok-bad-payload', writtenAt: STAMP_NEW, lastWriterSession: 't4b-bad-payload', payload: { folderId: 7 } }) },
  // 与槽文件同名的目录
  { rel: 'ws-same-name/lineage-session.json/inner.txt', body: 'T4B 与槽文件同名的目录内的文件\n' }
]

export interface LegacySampleManifest {
  /** 全部样本文件（相对受护根，已排序） */
  files: readonly string[]
  /** 样本落位形成的全部目录（相对受护根，已排序，不含根本身） */
  dirs: readonly string[]
  /** 活课题槽文件（相对受护根）——硬链接对照的源 */
  slotRel: string
  /** 硬链接对照项（相对 profile） */
  twinRel: string
}

/** 向本例新建的空 profile 写入混放样本。profile 已有恢复根即拒绝（样本只进本例新目录） */
export async function seedLegacySamples(profile: string): Promise<LegacySampleManifest> {
  const root = join(profile, LEGACY_ROOT_DIR)
  if (existsNoFollow(root)) throw new Error('T4B：profile 已有恢复根目录——混放样本只写入本例新建的空 profile')
  const dirs = new Set<string>()
  for (const sample of LEGACY_SAMPLE_FILES) {
    const abs = join(root, sample.rel)
    await mkdir(dirname(abs), { recursive: true })
    await writeFile(abs, sample.body, 'utf-8')
    // 样本落位形成的每一层目录都入清单（含只作中间层的目录）
    const parent = dirname(sample.rel).split(sep).join('/')
    const segments = parent === '.' ? [] : parent.split('/')
    for (let depth = 1; depth <= segments.length; depth += 1) dirs.add(segments.slice(0, depth).join('/'))
  }
  const slotRel = `${LEGACY_LIVE_DIR}/${LEGACY_SLOT_FILE}`
  const twinRel = `${TWIN_DIR}/${LEGACY_SLOT_FILE}`
  await mkdir(join(profile, TWIN_DIR))
  await linkSync(join(root, slotRel), join(profile, twinRel))
  return { files: LEGACY_SAMPLE_FILES.map((s) => s.rel).sort(), dirs: [...dirs].sort(), slotRel, twinRel }
}

/** 混放根启动前置：产品接线表仍含退役域即拒绝启动（旧码的启动扫会删改受护样本；旧版红证只走空根例） */
export function assertLegacyDomainRetired(): void {
  if (Object.prototype.hasOwnProperty.call(API_SURFACE, RETIRED_DOMAIN)) {
    throw new Error('T4B 前置拒绝：产品接线表仍含 recovery 域——不得在混放根启动；旧版红证只跑 T4B-empty-root 例')
  }
}

// ── 受护 profile ──

export interface GuardInspection {
  present: boolean
  entryCount: number
  /** 当前清单与基线的逐项差异（空=一致） */
  diff: string[]
  /** 混放根的硬链接对照；空根=null */
  twin: TwinState | null
}
export interface GuardedProfile {
  readonly profile: string
  /** 混放根的样本清单；空根=null */
  readonly manifest: LegacySampleManifest | null
  readonly baseline: ProtectedSnapshot
  /** 有界等待事件派发后读监测面 */
  readWatch(): Promise<WatchSummary>
  inspect(): GuardInspection
  close(): void
}

function guardOf(profile: string, manifest: LegacySampleManifest | null, baseline: ProtectedSnapshot, dirWatch: DirWatch): GuardedProfile {
  return {
    profile, manifest, baseline,
    readWatch: async () => {
      await delay(WATCH_SETTLE_MS)
      return dirWatch.read()
    },
    inspect: () => {
      const now = snapshotProtected(profile)
      return { present: now.present, entryCount: now.entryCount, diff: diffProtected(baseline, now), twin: manifest === null ? null : hardlinkTwinState(profile, baseline) }
    },
    close: () => dirWatch.close()
  }
}

/** 真空根：新建空 profile，恢复根缺席为基线，只监测 profile 根（恢复根若被创建即在此可见） */
export async function openEmptyRootGuard(): Promise<GuardedProfile> {
  const profile = await newProfile('empty')
  return guardOf(profile, null, snapshotProtected(profile), armDirWatch(profile, [profile]))
}

/** 混放根（不含链接）：先过退役前置，再新建 profile 写入旧样本，取基线，然后才允许启动。监测=profile 根＋受护树内每个已存在目录 */
export function openMixedRootGuard(): Promise<GuardedProfile> {
  return prepareMixedRoot(process.platform === 'win32')
}

/** 只供无应用对照，复现未预检硬链接时的原取样顺序。 */
export function openUnprimedInspectionControl(): Promise<GuardedProfile> {
  return prepareMixedRoot(false)
}

async function prepareMixedRoot(checkTwin: boolean): Promise<GuardedProfile> {
  assertLegacyDomainRetired()
  const profile = await newProfile('mixed')
  const manifest = await seedLegacySamples(profile)
  const baseline = snapshotProtected(profile)
  if (checkTwin) assertTwinBaseline(profile, baseline)
  const rootAbs = join(profile, LEGACY_ROOT_DIR)
  const dirs = baseline.entries.filter((e) => e.kind === 'dir').map((e) => (e.rel === '.' ? rootAbs : join(rootAbs, e.rel)))
  return guardOf(profile, manifest, baseline, armDirWatch(profile, [profile, ...dirs]))
}
