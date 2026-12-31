/**
 * [Task 4-A / V09-A] 真实 bootstrap 文件审计的替身与监测器（测试专用件，不是产品代码）。
 *
 * 与用例分离：本件只提供 Electron 外壳替身、文件系统面的包装登记、受护路径日志、
 * 存活对照和快照取证；用例与监测器对照在 lineage-disk-free-bootstrap.test.ts。不
 * import 旧恢复域与任何产品模块，不导出产品观察口。
 *
 * Electron 外壳替身（shell）：窗口（可 preventDefault 的 close 事件、closed 事件、
 * webContents.send 记帧）、协议注册（同 scheme 重复注册即抛错）、CSP 注入计数、无网络
 * net（调用即计数并拒绝）、ipcMain 记录端（真实 registerIpc 的 handler 落在这里，同
 * 通道重复注册即抛错，等同 Electron）。reset 清空全部记录，供同根再启前使用。
 *
 * 包装登记：node:fs / fs / node:fs/promises / fs/promises 四个模块入口的命名与默认
 * 入口，外加 fs.promises 别名；同步、回调、异步三形都覆盖。登记在本件求值时完成，
 * 消费方须先 import 本件、后 import 产品模块。带/不带 node: 前缀的两种拼写在 Vitest
 * 模块表里归一为同一个键，后登记的覆盖先登记的，同一入口只会有一个工厂被调用；
 * 因此两种拼写共用同一包装对象，调用哪一个工厂不影响结果。
 *
 * 受护路径日志：请求路径按路径段归一（字符串/Buffer/URL、相对路径、`.`/`..` 别名、
 * symlink 目标文本相对链接所在目录；双路径变更 from/to 两端都判）后判定。落在受护根
 * 之下即记账：阶段、序号、操作、命中路径、处置；不记文件正文。处置：
 * - 只读请求（查询、读、枚举、只读 open、读流、链接本体 lstat/readlink）记账后放行；
 * - 修改请求（建、写、截断、改名、复制、链接、解链、删除、改权限/时间、写档 open、
 *   写流）与监视请求（watch/watchFile，长期占用句柄）记账后拒绝，真实调用不发生。
 *   已存在真实目录上的递归 mkdir 不改变对象，记账后放行，使旧实现的后续扫描与
 *   提升请求也能留在账本里；
 * - 基目录之下穿过符号链接的请求记账后拒绝，跟链不会真实发生。末段是否算穿越按
 *   操作语义：lstat/readlink/unlink/lchown/lchmod/lutimes/rename/link/rm 作用于链接本体。
 * 记账与判定在 start/stop 之外同样生效（阶段记为「窗外」）；start/stop 只标注阶段，
 * 并约束快照必须取自监测窗外。
 *
 * 存活对照：落在存活根（userData 及其迁移别名）内的非受护请求记入 traffic，供用例
 * 核对产品码的 fs 调用确实经过包装。
 *
 * 快照取证：原始接口 lstat 逐层，不进入链接。目录记有序项集；各对象记类型、
 * dev/ino（大整数十进制串）、mode、nlink、大小、mtime/ctime（纳秒）；常规文件另记
 * sha256 与小文件原文；链接记自身身份与 readlink 文本；缺席路径记 absent。不取 atime。
 *
 * 判定边界：只在「基目录」（用例私有临时根）之下生效；受护根、存活根须落在基目录内。
 */
import { vi } from 'vitest'
import { createHash } from 'node:crypto'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { BigIntStats } from 'node:fs'
import type * as nodeFs from 'node:fs'
import type * as nodeFsp from 'node:fs/promises'

type Call = (...args: unknown[]) => unknown
type Api = 'sync' | 'callback' | 'promise'
type Kind = 'protected' | 'follow' | 'fault'
type Decision = { kind: Kind; reject: boolean }
type Hit = { stage: string; seq: number; op: string; kind: Kind; reject: boolean; paths: string[] }
/** 受护根：paths 为同一棵树的别名位置（父目录整体改名前后的目录名）。 */
export type Root = { id: string; paths: string[] }
/** 单个路径的取证字段：t=dir/file/link/other/absent；大整数一律记十进制串。 */
export type Evidence = Record<string, string | string[] | undefined>
/** 受护树快照：键为相对受护根的路径（`.` 为根）。 */
export type Tree = Record<string, Evidence>

const S = vi.hoisted(() => ({
  raw: null as unknown,
  fs: null as unknown,
  fsp: null as unknown,
  base: '',
  roots: [] as Root[],
  liveness: [] as string[],
  faults: [] as Array<{ op: string; path: string }>,
  stage: '窗外',
  active: false,
  seq: 0,
  hits: [] as Hit[],
  traffic: [] as string[],
  faulted: [] as string[]
}))

vi.mock('node:fs', async (importOriginal) => wrapFs(await importOriginal<typeof nodeFs>()))
vi.mock('fs', async (importOriginal) => wrapFs(await importOriginal<typeof nodeFs>()))
vi.mock('node:fs/promises', async (importOriginal) => wrapFsp(await importOriginal<typeof nodeFsp>()))
vi.mock('fs/promises', async (importOriginal) => wrapFsp(await importOriginal<typeof nodeFsp>()))

// vi.hoisted 的结果不能直接 export（提升变量禁止具名导出）；先绑定、文末再导出。
const shell = vi.hoisted(() => {
  type Listener = (...args: unknown[]) => void
  const emitter = () => {
    const listeners = new Map<string, Listener[]>()
    const off = (event: string, listener: Listener): void => { listeners.set(event, (listeners.get(event) ?? []).filter((entry) => entry !== listener)) }
    const on = (event: string, listener: Listener): void => { listeners.set(event, [...(listeners.get(event) ?? []), listener]) }
    return {
      on,
      removeListener: off,
      once: (event: string, listener: Listener): void => { const once = (...args: unknown[]): void => { off(event, once); listener(...args) }; on(event, once) },
      emit: (event: string, ...args: unknown[]): void => { for (const listener of [...(listeners.get(event) ?? [])]) listener(...args) }
    }
  }
  class Win {
    destroyed = false
    readonly events = emitter()
    readonly webContents = {
      ...emitter(),
      send: (channel: string, payload: unknown): void => { state.frames.push(channel); if (channel === 'system/quit-flush/event') state.counters.quitRequest = (payload as { requestId: unknown }).requestId },
      getURL: (): string => 'file:///renderer/index.html',
      setWindowOpenHandler: (): undefined => undefined,
      session: { setPermissionRequestHandler: (): undefined => undefined },
      isDestroyed: (): boolean => this.destroyed
    }
    on(event: string, listener: Listener): void { this.events.on(event, listener) }
    once(event: string, listener: Listener): void { this.events.once(event, listener) }
    removeListener(event: string, listener: Listener): void { this.events.removeListener(event, listener) }
    isDestroyed(): boolean { return this.destroyed }
    isVisible(): boolean { return false }
    loadFile(file: string): Promise<void> { state.loads.push(file.replaceAll(sep, '/')); return Promise.resolve() }
    /** 同 Electron：close 事件可被 preventDefault；未被阻止才销毁。 */
    close(): void {
      if (this.destroyed) return
      const event = { defaultPrevented: false, preventDefault: (): void => { event.defaultPrevented = true } }
      this.events.emit('close', event)
      if (!event.defaultPrevented) this.destroy()
    }
    destroy(): void {
      if (this.destroyed) return
      this.destroyed = true
      this.events.emit('closed')
    }
    static getAllWindows(): Win[] { return state.windows.filter((win) => !win.destroyed) }
    constructor() { state.windows.push(this) }
  }
  const state = {
    handlers: new Map<string, (event: unknown, req: unknown) => Promise<unknown>>(),
    windows: [] as Win[],
    frames: [] as string[],
    loads: [] as string[],
    handled: [] as string[],
    counters: { csp: 0, net: 0, external: 0, dialogs: 0, quitRequest: '' as unknown },
    reset: (): void => {
      state.handlers.clear()
      for (const list of [state.windows, state.frames, state.loads, state.handled]) list.length = 0
      // 计数器就地复位：外壳对象与闭包共享同一引用，替换对象会让读数失联。
      Object.assign(state.counters, { csp: 0, net: 0, external: 0, dialogs: 0, quitRequest: '' })
    }
  }
  const outlet = {
    showOpenDialog: () => Promise.resolve({ canceled: true, filePaths: [] as string[] }),
    showSaveDialog: () => Promise.resolve({ canceled: true, filePath: undefined }),
    showMessageBox: () => { state.counters.dialogs += 1; return Promise.resolve({ response: 1, checkboxChecked: false }) },
    showErrorBox: () => { state.counters.dialogs += 1 }
  }
  return { ...state, Win, outlet }
})

vi.mock('electron', () => ({
  BrowserWindow: shell.Win,
  Menu: { setApplicationMenu: () => undefined },
  clipboard: { writeText: () => Promise.resolve() },
  dialog: shell.outlet,
  net: { fetch: () => { shell.counters.net += 1; return Promise.reject(new Error('测试禁止真实网络出口')) } },
  protocol: { handle: (scheme: string): void => { if (shell.handled.includes(scheme)) throw new Error(`协议重复注册：${scheme}`); shell.handled.push(scheme) } },
  screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1024, height: 768 } }) },
  session: { defaultSession: { webRequest: { onHeadersReceived: () => { shell.counters.csp += 1 } } } },
  shell: { openExternal: () => { shell.counters.external += 1; throw new Error('测试禁止打开外链') } },
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, req: unknown) => Promise<unknown>): void => {
      if (shell.handlers.has(channel)) throw new Error(`Attempted to register a second handler for '${channel}'`)
      shell.handlers.set(channel, handler)
    },
    removeHandler: (channel: string): void => { shell.handlers.delete(channel) }
  }
}))

/** 双路径变更：from/to 两端都判定。symlink 的首参是链接目标文本，不是被访问的路径。 */
const TWO_PATHS = new Set(['rename', 'link', 'symlink', 'copyFile', 'cp'])
/** 只收文件描述符的函数（路径已在 open 记账），不包装。其余非类函数一律按首参路径包装。 */
const FD_ONLY = new Set(['close', 'fchmod', 'fchown', 'fdatasync', 'fstat', 'fsync', 'ftruncate', 'futimes', 'read', 'readv', 'write', 'writev'])
/** 修改类请求。open 另看 flags；mkdir 另看是否为已存在目录上的递归请求。 */
const MUTATING = new Set(['chmod', 'chown', 'lchmod', 'lchown', 'writeFile', 'appendFile', 'truncate', 'unlink', 'rm', 'rmdir', 'mkdir', 'mkdtemp', 'utimes', 'lutimes', 'open', 'createWriteStream', ...TWO_PATHS])
/** 监视请求会长期占用句柄：对受护树一律拒绝，不留后台观察者。 */
const HOLDING = new Set(['watch', 'watchFile'])
/** 末段是链接时作用于链接本体的操作。 */
const SELF_FINAL = new Set(['lstat', 'readlink', 'unlink', 'lchown', 'lchmod', 'lutimes', 'rename', 'link', 'rm'])
/** 回调位不是 errback 的函数：拒绝时同步抛错，不调用该回调。 */
const NO_ERRBACK = new Set(['watch', 'watchFile', 'unwatchFile', 'createReadStream', 'createWriteStream'])
const FAULT: Decision = { kind: 'fault', reject: true }

function rawFs(): typeof nodeFs {
  return S.raw as typeof nodeFs
}

function under(root: string, path: string): boolean {
  return path === root || path.startsWith(root + sep)
}

function isClass(value: Call): boolean {
  const prototype = Object.getOwnPropertyDescriptor(value, 'prototype')
  return prototype !== undefined && prototype.writable === false
}

/** 路径实参归一为路径文本：字符串、Buffer、file: URL；其余（如文件描述符）为 null。 */
function rawOf(value: unknown): string | null {
  if (typeof value === 'string') return value
  if (Buffer.isBuffer(value)) return value.toString('utf8')
  if (value instanceof URL) {
    try {
      return fileURLToPath(value)
    } catch {
      return null
    }
  }
  return null
}

/** 一次请求涉及的全部路径（绝对路径）。 */
function pathsOf(base: string, args: unknown[]): Array<string | null> {
  const abs = (raw: string | null): string | null => (raw === null || raw === '' ? null : resolve(raw))
  if (FD_ONLY.has(base)) return []
  if (base === 'symlink') {
    const link = abs(rawOf(args[1]))
    const text = rawOf(args[0])
    return [text === null ? null : link === null ? resolve(text) : resolve(dirname(link), text), link]
  }
  return TWO_PATHS.has(base) ? [abs(rawOf(args[0])), abs(rawOf(args[1]))] : [abs(rawOf(args[0]))]
}

/** 基目录之下路径上第一个符号链接；不存在的中途路径段之后不再有链接。 */
function linkOnTheWay(path: string, selfFinal: boolean): string | null {
  const parts = relative(S.base, path).split(sep).filter((part) => part !== '')
  let current = S.base
  for (const [index, part] of parts.entries()) {
    current = join(current, part)
    let stats: BigIntStats
    try {
      stats = rawFs().lstatSync(current, { bigint: true })
    } catch {
      return null
    }
    if (stats.isSymbolicLink()) return selfFinal && index === parts.length - 1 ? null : current
  }
  return null
}

function isRealDir(path: string | null | undefined): boolean {
  if (path === null || path === undefined) return false
  try {
    return rawFs().lstatSync(path, { bigint: true }).isDirectory()
  } catch {
    return false
  }
}

function readOnlyFlags(flags: unknown): boolean {
  if (flags === undefined || flags === null) return true
  if (typeof flags === 'string') return ['r', 'rs', 'sr'].includes(flags)
  if (typeof flags === 'number') {
    const constants = rawFs().constants
    const write = constants.O_WRONLY | constants.O_RDWR | constants.O_CREAT | constants.O_TRUNC | constants.O_APPEND
    return (flags & write) === 0
  }
  return false
}

function decide(op: string, paths: Array<string | null>, args: unknown[]): Decision | null {
  let link: string | null = null
  let hit = false
  for (const path of paths) {
    if (path === null || !under(S.base, path)) continue
    if (S.roots.some((root) => root.paths.some((candidate) => under(candidate, path)))) hit = true
    if (link === null) link = linkOnTheWay(path, SELF_FINAL.has(op))
  }
  if (link !== null) return { kind: 'follow', reject: true }
  if (!hit) return null
  // open 看 flags；mkdir 看是否为已存在目录上的递归请求；其余修改类与占用句柄的监视请求一律拒绝。
  const reject = op === 'open' ? !readOnlyFlags(args[1]) : op === 'mkdir' ? !(typeof args[1] === 'object' && args[1] !== null && (args[1] as { recursive?: unknown }).recursive === true && isRealDir(paths[0])) : MUTATING.has(op) || HOLDING.has(op)
  return { kind: 'protected', reject }
}

function raise(name: string, api: Api, args: unknown[]): unknown {
  const error = Object.assign(new Error(`受护文件访问已拒绝：${name}`), { code: 'EACCES', syscall: name })
  if (api === 'promise') return Promise.reject(error)
  const last = args[args.length - 1]
  const base = name.replace(/Sync$/, '')
  if (api === 'callback' && typeof last === 'function' && !NO_ERRBACK.has(base)) {
    process.nextTick(() => (last as (value?: unknown) => void)(base === 'exists' ? false : error))
    return undefined
  }
  throw error
}

function note(op: string, decision: Decision, paths: Array<string | null>): void {
  if (decision.kind === 'fault') {
    S.faulted.push(op)
    return
  }
  S.hits.push({ stage: S.stage, seq: ++S.seq, op, kind: decision.kind, reject: decision.reject, paths: paths.filter((path): path is string => path !== null) })
}

function traffic(name: string, paths: Array<string | null>): void {
  if (S.traffic.length >= 4000) return
  for (const path of paths) {
    if (path !== null && S.liveness.some((root) => under(root, path))) S.traffic.push(`${name} ${path}`)
  }
}

function wrapFn(fn: Call, name: string, api: Api): Call {
  const base = name.replace(/Sync$/, '')
  const wrapped: Call = function (this: unknown, ...args: unknown[]) {
    const paths = pathsOf(base, args)
    const fault = S.base === '' ? undefined : S.faults.find((entry) => entry.op === name && paths.includes(entry.path))
    const decision = fault === undefined ? (S.base === '' ? null : decide(base, paths, args)) : FAULT
    if (decision !== null) {
      note(`${api}:${name}`, decision, paths)
      if (decision.reject) return raise(name, api, args)
    }
    if (S.base !== '' && decision === null) traffic(name, paths)
    return fn.apply(this, args)
  }
  for (const key of Object.keys(fn)) {
    const value = Reflect.get(fn, key) as unknown
    Reflect.set(wrapped, key, typeof value === 'function' ? wrapFn(value as Call, name, api) : value)
  }
  return wrapped
}

/** 复制模块全部导出；路径类函数换成包装，类与其余值原样。default 指向包装后的对象本身。 */
function buildModule(actual: unknown, apiOf: (name: string) => Api): Record<string, unknown> {
  const namespace = actual as Record<string, unknown>
  const source: Record<string, unknown> = { ...((namespace.default ?? namespace) as Record<string, unknown>) }
  for (const key of Object.keys(namespace)) if (!(key in source)) source[key] = namespace[key]
  const out: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(source)) {
    out[name] = typeof value === 'function' && !isClass(value as Call) ? wrapFn(value as Call, name, apiOf(name)) : value
  }
  out.default = out
  return out
}

/** 包装工厂的返回类型须是具体对象（vi.mock 工厂的返回值不能是 unknown）。 */
function wrapFsp(actual: unknown): Record<string, unknown> {
  if (S.fsp === null) S.fsp = buildModule(actual, () => 'promise')
  return S.fsp as Record<string, unknown>
}

function wrapFs(actual: unknown): Record<string, unknown> {
  if (S.raw === null) S.raw = actual
  if (S.fs === null) {
    const wrapped = buildModule(actual, (name) => (name.endsWith('Sync') ? 'sync' : 'callback'))
    // 原始模块的 default 是 CommonJS 导出对象；fs.promises 别名与 fs/promises 入口同一对象。
    const real = ((actual as Record<string, unknown>).default ?? actual) as Record<string, unknown>
    wrapped.promises = wrapFsp(real.promises)
    S.fs = wrapped
  }
  return S.fs as Record<string, unknown>
}

function take(abs: string, rel: string, tree: Tree, depth: number): void {
  const raw = rawFs()
  let stats: BigIntStats
  try {
    stats = raw.lstatSync(abs, { bigint: true })
  } catch (error) {
    const code = (error as { code?: unknown }).code
    if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error
    tree[rel] = { t: 'absent' }
    return
  }
  const id = `${stats.dev}:${stats.ino}`
  const mode = Number(stats.mode & 0o7777n).toString(8)
  const times = { mtime: String(stats.mtimeNs), ctime: String(stats.ctimeNs) }
  if (stats.isSymbolicLink()) {
    tree[rel] = { t: 'link', id, mode, ...times, target: raw.readlinkSync(abs) }
    return
  }
  if (stats.isDirectory()) {
    const entries = raw.readdirSync(abs).sort()
    tree[rel] = { t: 'dir', id, mode, nlink: String(stats.nlink), ...times, entries }
    if (depth >= 16) throw new Error(`受护树层级超过取证上限：${rel}`)
    for (const name of entries) take(join(abs, name), rel === '.' ? name : `${rel}/${name}`, tree, depth + 1)
    return
  }
  if (stats.isFile()) {
    const bytes = raw.readFileSync(abs)
    tree[rel] = { t: 'file', id, mode, nlink: String(stats.nlink), size: String(stats.size), ...times, digest: createHash('sha256').update(bytes).digest('hex'), text: bytes.length <= 4096 ? bytes.toString('utf8') : undefined }
    return
  }
  tree[rel] = { t: 'other', id, mode }
}

/** 两份快照的差异：路径与变化的字段名（标量），不展开快照本体。 */
function diff(before: Tree, after: Tree): string[] {
  const out: string[] = []
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const left = before[key]
    const right = after[key]
    const label = key === '.' ? '(根)' : key
    if (left === undefined || right === undefined) {
      out.push(`${label}：${left === undefined ? '新增' : '消失'}`)
      continue
    }
    const changed = [...new Set([...Object.keys(left), ...Object.keys(right)])].filter((field) => JSON.stringify(left[field]) !== JSON.stringify(right[field]))
    if (changed.length > 0) out.push(`${label}：${changed.join(',')}`)
  }
  return out
}

// 模块求值末尾逐个导入入口：包装工厂此时才执行（模块级函数已就位），原始接口随之落位，
// 用例不依赖测试先后即可取得包装对象。逐个导入使每个工厂只执行一次。
for (const id of ['node:fs', 'fs', 'node:fs/promises', 'fs/promises'] as const) await import(id)

export { shell }

/** 四个模块入口的 id。 */
export type FsId = 'node:fs' | 'fs' | 'node:fs/promises' | 'fs/promises'

export const monitor = {
  /** 未包装的 node:fs（仅供用例造样本、清场）。 */
  rawFs,
  /** 指定入口的包装对象（与产品模块经模块运行器取得的同一对象；两种拼写同一对象）。 */
  wrapped: (id: FsId): Record<string, unknown> => (id === 'node:fs/promises' || id === 'fs/promises' ? S.fsp : S.fs) as Record<string, unknown>,
  /** 两个包装工厂均已执行；入口身份由用例的监测器对照经模块运行器核对。 */
  installed: (): boolean => S.fs !== null && S.fsp !== null,
  configure(config: { base: string; roots: Root[]; liveness: string[] }): void {
    S.base = resolve(config.base)
    S.roots = config.roots
    S.liveness = config.liveness.map((path) => resolve(path))
    for (const path of [...S.roots.flatMap((root) => root.paths), ...S.liveness]) {
      if (!under(S.base, resolve(path))) throw new Error(`受护根/存活根须落在基目录内：${path}`)
    }
  },
  reset(): void {
    S.base = ''
    S.roots = []
    S.liveness = []
    S.faults = []
    S.stage = '窗外'
    S.active = false
    S.seq = 0
    S.hits = []
    S.traffic = []
    S.faulted = []
  },
  start(stage: string): void {
    S.stage = stage
    S.active = true
  },
  stop(): void {
    S.stage = '窗外'
    S.active = false
  },
  /** 定点故障：匹配的请求记账后抛错，真实调用不发生（驱动迁移失败回落分支）。 */
  fault(list: Array<{ op: string; path: string }>): void {
    S.faults = list
  },
  hits: (): string[] => S.hits.map((hit) => `${hit.stage}#${hit.seq} ${hit.kind}${hit.reject ? '拒绝' : '放行'} ${hit.op} ${hit.paths.join(' → ')}`),
  lastHit: (): Omit<Hit, 'stage' | 'seq'> | null => {
    const hit = S.hits[S.hits.length - 1]
    return hit === undefined ? null : { op: hit.op, kind: hit.kind, reject: hit.reject, paths: [...hit.paths] }
  },
  traffic: (): string[] => [...S.traffic],
  faulted: (): string[] => [...S.faulted],
  /** 受护根快照：别名中在场的那一个位置；按相对位置记录，父目录整体改名前后可比对。 */
  snapshot(rootId: string): { at: string; tree: Tree } {
    if (S.active) throw new Error('快照须在监测窗外取得（先 stop）')
    const root = S.roots.find((entry) => entry.id === rootId)
    if (root === undefined) throw new Error(`未登记的受护根：${rootId}`)
    const present = root.paths.filter((path) => {
      try {
        rawFs().lstatSync(path)
        return true
      } catch {
        return false
      }
    })
    if (present.length > 1) throw new Error(`受护根 ${rootId} 的别名同时在场，无法按相对位置取证`)
    const at = present[0] ?? root.paths[0] ?? ''
    const tree: Tree = {}
    take(at, '.', tree, 0)
    return { at, tree }
  },
  diff,
  /** 两个路径是否为同一实体（硬链接核对）。 */
  sameEntity(left: string, right: string): boolean {
    const a = rawFs().lstatSync(left, { bigint: true })
    const b = rawFs().lstatSync(right, { bigint: true })
    return a.dev === b.dev && a.ino === b.ino
  }
}
