/**
 * [F-TESTSYS-01 T1 首片·返工 r2] 一次性测试轮共享设施第一职责（plain ESM，无第三方
 * 依赖）：常量/身份读取/物理候选选择/短路径边界/回执读写/轮根创建/fd 绑定的有界
 * 删除原语。删除准入与校准门=tests/utils/test-run-root-reclaim.mjs；类型垫片=
 * 同名 .d.mts（两件各配一份）。
 *
 * 裁决锚：T1 轻量分阶段用户裁决（handoff-approved-execution.md 第 20 行）＋独审
 * 返工指令 r1/r2（2026-12-02）。[r2] 创建回执额外记录五个槽目录身份（dirs：
 * tmp/xdg/observed/proof/logs 的 dev/ino）——晚子目录替换在回收侧可判定；删除
 * 原语改为 fd 绑定：removeTreeVerified(根路径, 已核根 fd, 期望身份) 逐层
 * open+fstat↔lstat 对账后才发现/删除子项，符号链接/非常规类型/身份漂移即中止。
 *
 * 纪律：只防误配，不针对同 UID 恶意伪造（stdlib 无 *at() 族，逐层 fd↔lstat 绑定
 * 是不扩依赖下的最强对象锚定；残余窗口如实声明）。win32 一律拒绝（Linux-only）。
 */
import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statfsSync, writeFileSync, realpathSync, unlinkSync, rmdirSync } from 'node:fs'
import { platform } from 'node:os'
import { join, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'

export const ROUND_SCHEMA = 'synapse-t1-round/1'
export const WORKER_REPORT_SCHEMA = 'synapse-t1-worker-report/1'
export const LEAF_REPORT_SCHEMA = 'synapse-t1-leaf-report/1'
export const CLI_OBSERVED_SCHEMA = 'synapse-t1-cli-observed/1'
export const WORKER_OBSERVED_SCHEMA = 'synapse-t1-worker-observed/1'
export const RECLAIM_RECORD_SCHEMA = 'synapse-t1-reclaim-record/1'
export const RUN_RESULT_SCHEMA = 'synapse-t1-run-result/1'
export const RECEIPT_FILE = 'round-receipt.json'
/** 拓扑固定：外层入口→PW CLI→单 worker→单 Node 叶子 */
export const ROUND_TOPOLOGY = 'host>cli>worker>leaf'
export const ROOT_PREFIX = 't1run-'
/** posix 短路径预算：TMPDIR 字节+scoped 套接字结构+NUL ≤ sun_path 108（口径同
 *  scripts/run-profile-lock-probe.mjs 的 POSIX_TMPDIR_BYTES_MAX=67） */
export const POSIX_TMP_BYTES_MAX = 67
/** tmpfs 魔数（Linux uapi tmp_file_system 类型）；候选区见到即拒绝 */
export const TMPFS_MAGIC = 0x01021994
/** 已知物理盘魔数白名单（ext2/3/4 家族 SUPER_MAGIC）；未知魔数 fail-closed */
export const KNOWN_PHYSICAL_MAGICS = [0xef53]
/** 未校准专用盘的保守可用量下限（校准前用；校准后以校准记录 floorBytes 为准） */
export const UNCALIBRATED_FLOOR_BYTES = 1024 * 1024 * 1024
/** 默认物理候选区（本机 /var/tmp=ext4 1777；系统 /tmp=tmpfs，选择即拒） */
export const DEFAULT_ROUND_PARENTS = ['/var/tmp']

// ── 身份读取 ──

/** /proc/<pid>/stat 活身份（PID 复用由内核启动时刻＋boot id 排除）；win32=null */
export function readProcessIdentity(pid = process.pid) {
  if (platform() === 'win32') return null
  try {
    const s = readFileSync(`/proc/${pid}/stat`, 'utf-8')
    const close = s.lastIndexOf(')')
    if (close < 0) return null
    const rest = s.slice(close + 2).trim().split(/\s+/)
    const starttime = rest[19]
    const bootId = readFileSync('/proc/sys/kernel/random/boot_id', 'utf-8').trim()
    if (!starttime || !bootId) return null
    return { pid, starttime: Number(starttime), bootId }
  } catch {
    return null
  }
}

/** 文件/目录真实对象身份（lstat 防链接；realpath 防穿越；dev/ino 防替换） */
export function fileIdentity(p) {
  try {
    const st = lstatSync(p)
    if (st.isSymbolicLink() || !st.isDirectory()) return null
    return { path: resolve(p), real: realpathSync(p), dev: st.dev, ino: st.ino, mode: st.mode, uid: platform() === 'win32' ? null : st.uid }
  } catch {
    return null
  }
}

// ── 候选选择（仅物理磁盘；受信父目录=真实目录+真名） ──

function statfsOf(p, deps) {
  if (deps && typeof deps.statfs === 'function') return deps.statfs(p)
  return statfsSync(p)
}

/**
 * 按序选取首个通过校验的候选父目录：真实目录、非符号链接、realpath 等于自身
 * （父路径无穿越）、物理盘白名单（tmpfs/未知魔数拒绝）、可用量 ≥ 下限。
 * floorBytes/floorSource 由调用方给定并如实记录（回收侧校准门把关校准覆盖）。
 */
export function selectRoundParent(candidates, deps = {}) {
  const floor = typeof deps.floorBytes === 'number' ? deps.floorBytes : UNCALIBRATED_FLOOR_BYTES
  const floorSource = deps.floorSource === 'calibrated' ? 'calibrated' : 'uncalibrated'
  const reasons = []
  for (const candidate of candidates) {
    const id = fileIdentity(candidate)
    if (id === null) {
      reasons.push(`${candidate}: 缺失/非目录/符号链接`)
      continue
    }
    if (id.real !== resolve(candidate)) {
      reasons.push(`${candidate}: 父路径含穿越（realpath≠自身）`)
      continue
    }
    let fs
    try {
      fs = statfsOf(candidate, deps)
    } catch (e) {
      reasons.push(`${candidate}: statfs 失败（${e instanceof Error ? e.message : String(e)}）`)
      continue
    }
    if (fs.type === TMPFS_MAGIC) {
      reasons.push(`${candidate}: tmpfs 拒绝（T1 只用物理磁盘候选）`)
      continue
    }
    if (!KNOWN_PHYSICAL_MAGICS.includes(fs.type)) {
      reasons.push(`${candidate}: 未知文件系统魔数 0x${Number(fs.type).toString(16)}（白名单外 fail-closed）`)
      continue
    }
    const freeBytes = fs.bavail * fs.bsize
    if (freeBytes < floor) {
      reasons.push(`${candidate}: 可用量 ${freeBytes} bytes < 下限 ${floor} bytes（低盘不建轮）`)
      continue
    }
    return {
      ok: true,
      parent: id.path,
      budget: { freeBytes, floorBytes: floor, floorSource, fsType: fs.type, calibrated: floorSource === 'calibrated', checkedAt: new Date().toISOString(), parent: id.path }
    }
  }
  return { ok: false, reason: reasons.join('；') }
}

// ── 短路径边界（UTF-8 实字节） ──

export function byteLengthUtf8(s) {
  return Buffer.byteLength(s, 'utf8')
}

/** 根/tmp/xdg 三个实际路径逐槽 UTF-8 字节 ≤67（sun_path 预算；不放宽） */
export function assertShortRoundPaths(paths) {
  for (const [slot, p] of [['root', paths.root], ['tmp', paths.tmp], ['xdg', paths.xdg]]) {
    const bytes = byteLengthUtf8(p)
    if (bytes > POSIX_TMP_BYTES_MAX) {
      return { ok: false, reason: `${slot} 路径 ${bytes} bytes > ${POSIX_TMP_BYTES_MAX}（sun_path 预算；中文按 3bytes 计）` }
    }
  }
  return { ok: true }
}

// ── 回执读写（一次性；0600；写者唯一） ──

/** 排他写（已存在即拒绝）：唯一 tmp 名＋rename；对固定最终名先查存在 */
export function writeJsonExclusive(p, data) {
  try {
    lstatSync(p)
    return { ok: false, reason: `已存在（一次性文件不覆写）：${p}` }
  } catch {
    // 不存在才继续
  }
  const tmp = `${p}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`
  try {
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
    renameSync(tmp, p)
    return { ok: true }
  } catch (e) {
    try {
      rmSync(tmp, { force: true })
    } catch {
      // tmp 未落地即免
    }
    return { ok: false, reason: `写盘失败：${e instanceof Error ? e.message : String(e)}` }
  }
}

function replaceJson(p, data) {
  const tmp = `${p}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`
  try {
    writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
    renameSync(tmp, p)
    return { ok: true }
  } catch (e) {
    try {
      rmSync(tmp, { force: true })
    } catch {
      // tmp 未落地即免
    }
    return { ok: false, reason: `写盘失败：${e instanceof Error ? e.message : String(e)}` }
  }
}

export function readJsonStrict(p) {
  let raw
  try {
    raw = readFileSync(p, 'utf-8')
  } catch (e) {
    return { ok: false, reason: `读取失败：${e instanceof Error ? e.message : String(e)}` }
  }
  try {
    return { ok: true, data: JSON.parse(raw) }
  } catch {
    return { ok: false, reason: `JSON 不可解析：${p}` }
  }
}

const NONCE_RE = /^[0-9a-f]{32}$/

function stampId(now) {
  return now.toISOString().replace(/[-:]/g, '').slice(0, 15)
}

// ── fd 绑定的有界删除原语（[返工 r2] 逐层 open+fstat↔lstat 对账） ──

const WALK_DEPTH_MAX = 16

/**
 * 只删「已核 fd/身份对应」的树。[返工 r3/r4/r5] 三重收窄：
 * 1. 每层进入时路径↔句柄↔期望三方绑定；knownDirs（回执 dirs 创建身份）下降
 *    时对账（晚子目录替换判定）；
 * 2. [r5] 枚举结果先做**身份快照**（逐子项 lstat dev/ino＋类型），随后每个子项
 *    操作（unlink/递归）前重新 lstat 与快照对账——枚举后同名换入/换新即判定
 *    失配中止；**枚举后新增的子项（快照白名单外）一律不删**，发现即在层尾中止
 *    整树保留；
 * 3. 本层 rmdir 前与每子项操作前再做父绑定再核；符号链接/非常规类型立即中止。
 * 目录自底向上单次 rmdir；不做泛 rm -r。
 *
 * 残余窗口如实声明：stdlib 无 *at() 族，对账与操作之间存在不依赖新内核接口即
 * 无法归零的检查-使用缝隙；本原语做到的是「每一步操作前都重新绑定已核对象、
 * 任何一步发现漂移立即整树中止」，不声称窗口已消除。onLevel 仅测试注入缝
 * （每层枚举后回调，生产调用方不传）。中止即整树停止，部分删除由调用方如实上报。
 */
export function removeTreeVerified(rootPath, rootFd, expected, knownDirs = {}, onLevel = null) {
  removeDirVerified(rootPath, rootFd, expected, '', knownDirs, 0, onLevel)
  return { ok: true }
}
/** 路径↔句柄↔期望三方绑定再核（每操作前调用；任一漂移即抛中止） */
function assertBound(dirPath, dirFd, dirSt) {
  const cur = fstatSync(dirFd)
  if (cur.dev !== dirSt.dev || cur.ino !== dirSt.ino) throw new Error(`目录句柄身份漂移（fd≠期望）：${dirPath}`)
  const pst = lstatSync(dirPath)
  if (pst.isSymbolicLink() || !pst.isDirectory() || pst.dev !== dirSt.dev || pst.ino !== dirSt.ino) {
    throw new Error(`路径未绑定已核身份（路径↔fd 漂移，疑同名换新）：${dirPath}`)
  }
}
function removeDirVerified(dirPath, dirFd, dirSt, relPath, knownDirs, depth, onLevel) {
  if (depth > WALK_DEPTH_MAX) throw new Error(`目录层级超限（>${WALK_DEPTH_MAX}），中止：${dirPath}`)
  assertBound(dirPath, dirFd, dirSt)
  if (relPath !== '' && isObj2(knownDirs[relPath])) {
    const pst = lstatSync(dirPath)
    if (pst.dev !== knownDirs[relPath].dev || pst.ino !== knownDirs[relPath].ino) {
      throw new Error(`子目录身份与创建记录失配（晚替换）：${dirPath}`)
    }
  }
  const entries = readdirSync(dirPath, { withFileTypes: true })
  // [返工 r5] 枚举结果身份快照：链接/非常规类型在枚举时即中止；每个子项锚定
  // 枚举时刻的 dev/ino 与类型——后续操作以快照为准对账。
  const snapshot = []
  for (const d of entries) {
    const p = join(dirPath, d.name)
    if (d.isSymbolicLink()) throw new Error(`符号链接拒删（枚举时即中止，不跟随）：${p}`)
    if (!d.isDirectory() && !d.isFile()) throw new Error(`非常规类型拒删（枚举时即中止，fail-closed）：${p}`)
    const st = lstatSync(p)
    if (st.isSymbolicLink() || (d.isDirectory() ? !st.isDirectory() : !st.isFile())) throw new Error(`子项类型核验失败（枚举时）：${p}`)
    snapshot.push({ name: d.name, isDir: d.isDirectory(), dev: st.dev, ino: st.ino })
  }
  if (typeof onLevel === 'function') onLevel(dirPath, relPath) // 仅测试注入缝（快照后=真·执行中途，换入必被对账）
  for (const item of snapshot) {
    assertBound(dirPath, dirFd, dirSt) // 每子项操作前父绑定再核
    const childRel = relPath === '' ? item.name : `${relPath}/${item.name}`
    const p = join(dirPath, item.name)
    let cur = null
    try {
      cur = lstatSync(p)
    } catch {
      throw new Error(`子项在操作前消失（枚举后失配，路径↔fd 漂移）：${p}`)
    }
    if (cur.isSymbolicLink() || (item.isDir ? !cur.isDirectory() : !cur.isFile())) throw new Error(`子项类型在操作前改变（枚举后失配）：${p}`)
    if (cur.dev !== item.dev || cur.ino !== item.ino) throw new Error(`子项枚举后同名换入/换新（身份漂移，dev/ino 失配）：${p}`)
    if (item.isDir) {
      const childFd = openSync(p, 'r')
      try {
        const fst = fstatSync(childFd)
        if (fst.dev !== cur.dev || fst.ino !== cur.ino) throw new Error(`子目录句柄身份失配（open≠lstat）：${p}`)
        removeDirVerified(p, childFd, { dev: cur.dev, ino: cur.ino }, childRel, knownDirs, depth + 1, onLevel)
      } finally {
        closeSync(childFd)
      }
    } else {
      unlinkSync(p)
    }
  }
  // [返工 r5] 枚举后新增的子项（快照白名单外）一律不删：发现即在层尾中止整树保留
  const after = readdirSync(dirPath, { withFileTypes: true }).map((d) => d.name)
  const snapNames = new Set(snapshot.map((x) => x.name))
  for (const n of after) {
    if (!snapNames.has(n)) throw new Error(`枚举后新增子项（白名单外不删）：${join(dirPath, n)}`)
  }
  assertBound(dirPath, dirFd, dirSt) // 本层 rmdir 前再核
  rmdirSync(dirPath)
}
function isObj2(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/**
 * 创建失败支路的自清：fd 在手才可自清，且先核对目录身份（创建时 fd dev/ino ↔
 * 盘面 lstat ↔ 创建快照三方一致、非链接）；核对失败返回 false——调用方如实上报
 * 保留路径，绝不按路径盲删。删除走 removeTreeVerified（deps.removeTree 可注入）。
 */
function verifiedSelfClean(fd, rootPath, snap, deps) {
  let verified = false
  try {
    const fdSt = fstatSync(fd)
    const st = lstatSync(rootPath)
    verified = !st.isSymbolicLink() && st.isDirectory() && st.dev === fdSt.dev && st.ino === fdSt.ino && snap.dev === fdSt.dev && snap.ino === fdSt.ino
  } catch {
    verified = false
  }
  if (!verified) return false
  const removeTree = deps.removeTree ?? removeTreeVerified
  try {
    return removeTree(rootPath, fd, { dev: snap.dev, ino: snap.ino }, {}).ok === true
  } catch {
    return false
  }
}

// ── 轮根创建（排他；初始回执先于任何 spawn；槽目录身份入回执） ──

/**
 * 在已选父目录下排他创建一次性轮根：t1run-<UTC时间戳>-<6hex>，0700；tmp/xdg/
 * observed/proof/logs 槽目录 0700 且身份（dev/ino）写入初始回执 dirs（[返工 r2]
 * ——晚子目录替换可判定）；写初始回执（三 required 槽 spawned:false、exit:null、
 * 预算 floorSource 如实落盘）；保持创建时目录 fd。失败支路纪律：fd 打开失败=
 * 身份不明=禁止 rm 自清（如实上报保留路径）；fd 在手的失败支路先 verifiedSelfClean
 * （身份核过才删），自清失败同样如实上报保留路径。win32 拒绝（Linux-only）。
 */
export function createRoundRoot({ parent, floorBytes, floorSource, toolchain, deps = {} }) {
  if (platform() === 'win32') return { ok: false, phase: 'guard', reason: 'Windows 未接（T1 首片 Linux-only；not_run）' }
  const sel = selectRoundParent([parent], { statfs: deps.statfs, floorBytes, floorSource })
  if (!sel.ok) return { ok: false, phase: 'select', reason: sel.reason }
  const now = new Date()
  const writeReceipt = deps.writeReceiptFile ?? writeJsonExclusive
  // 排他创建（撞名即重掷一次性名字——绝不认领已有目录）
  let runId = null
  let rootPath = null
  for (let attempt = 0; attempt < 5 && rootPath === null; attempt++) {
    const candidateId = `${ROOT_PREFIX}${stampId(now)}-${randomBytes(3).toString('hex')}`
    const candidatePath = join(sel.parent, candidateId)
    try {
      mkdirSync(candidatePath, { mode: 0o700 })
      runId = candidateId
      rootPath = candidatePath
    } catch {
      // 名字撞上既有对象：换一次性名字重掷
    }
  }
  if (runId === null || rootPath === null) return { ok: false, phase: 'create', reason: `排他创建失败（5 次撞名）：${sel.parent}` }
  const short = assertShortRoundPaths({ root: rootPath, tmp: join(rootPath, 'tmp'), xdg: join(rootPath, 'xdg') })
  if (!short.ok) {
    // fd 未开=身份不明：禁止 rm 自清（新建空目录，保留路径上报）
    return { ok: false, phase: 'plan', reason: `短路径越界（仅创建，身份未锚定不自清，整轮保留）：${short.reason}`, retainedPath: rootPath }
  }
  const snap = fileIdentity(rootPath)
  const host = readProcessIdentity()
  if (snap === null || host === null) {
    // 身份快照失败=身份不明：禁止 rm 自清
    return { ok: false, phase: 'create', reason: '新建根身份快照失败（lstat//proc；仅创建，不自清，整轮保留）', retainedPath: rootPath }
  }
  let fd
  try {
    fd = (deps.openRoot ?? ((p) => openSync(p, 'r')))(rootPath)
  } catch (e) {
    // fd 打开失败=身份不明：禁止 rm 自清（返工红探针钉死）
    return { ok: false, phase: 'create', reason: `创建时 fd 打开失败（身份不明，不自清，整轮保留）：${e instanceof Error ? e.message : String(e)}`, retainedPath: rootPath }
  }
  const failAfterFd = (phase, reason) => {
    const cleaned = verifiedSelfClean(fd, rootPath, snap, deps)
    try {
      closeSync(fd)
    } catch {
      // 已关闭即免
    }
    if (cleaned) return { ok: false, phase, reason: `${reason}（身份核过后已自清）` }
    return { ok: false, phase, reason: `${reason}（自清失败/身份不可核对——整轮保留，不碰可疑对象）`, retainedPath: rootPath }
  }
  const slotPaths = [join(rootPath, 'tmp'), join(rootPath, 'xdg'), join(rootPath, 'observed'), join(rootPath, 'proof'), join(rootPath, 'logs')]
  for (const slot of slotPaths) {
    try {
      mkdirSync(slot, { mode: 0o700 })
    } catch (e) {
      return failAfterFd('slots', `槽目录创建失败：${slot}（${e instanceof Error ? e.message : String(e)}）`)
    }
  }
  // 槽身份快照在真实创建之后（先快照=恒空的顺序缺陷）
  const tmpId = fileIdentity(join(rootPath, 'tmp'))
  const xdgId = fileIdentity(join(rootPath, 'xdg'))
  const observedId = fileIdentity(join(rootPath, 'observed'))
  const proofId = fileIdentity(join(rootPath, 'proof'))
  const logsId = fileIdentity(join(rootPath, 'logs'))
  if (tmpId === null || xdgId === null || observedId === null || proofId === null || logsId === null) {
    return failAfterFd('slots', '槽目录身份快照失败')
  }
  const round = {
    runId,
    nonce: randomBytes(16).toString('hex'),
    topology: ROUND_TOPOLOGY,
    createdAt: now.toISOString(),
    home: process.env.HOME ?? '',
    host,
    root: snap,
    tmp: tmpId,
    xdg: xdgId,
    fd,
    receiptPath: join(rootPath, RECEIPT_FILE),
    budget: sel.budget,
    toolchain: toolchain ?? { node: process.version, playwright: '' },
    artifacts: {
      cliObserved: join(rootPath, 'observed', 'cli-observed-children.json'),
      workerObserved: join(rootPath, 'observed', 'worker-observed-children.json'),
      workerReport: join(rootPath, 'observed', 'worker-report.json'),
      leafReport: join(rootPath, 'observed', 'leaf-report.json'),
      leafProof: join(rootPath, 'proof', 'leaf-proof.txt'),
      cliStdoutLog: join(rootPath, 'logs', 'cli-stdout.log'),
      cliStderrLog: join(rootPath, 'logs', 'cli-stderr.log')
    }
  }
  const dirsIdentity = (id) => ({ dev: id.dev, ino: id.ino })
  const receipt = {
    schema: ROUND_SCHEMA,
    runId,
    nonce: round.nonce,
    topology: ROUND_TOPOLOGY,
    createdAt: round.createdAt,
    home: round.home,
    host: round.host,
    root: { path: snap.path, dev: snap.dev, ino: snap.ino, real: snap.real, mode: snap.mode },
    tmp: { path: tmpId.path, dev: tmpId.dev, ino: tmpId.ino, real: tmpId.real },
    xdg: { path: xdgId.path, dev: xdgId.dev, ino: xdgId.ino, real: xdgId.real },
    // [返工 r2] 槽目录创建身份（晚子目录替换的判定事实）
    dirs: {
      tmp: dirsIdentity(tmpId),
      xdg: dirsIdentity(xdgId),
      observed: dirsIdentity(observedId),
      proof: dirsIdentity(proofId),
      logs: dirsIdentity(logsId)
    },
    budget: sel.budget,
    toolchain: round.toolchain,
    slots: {
      cli: { role: 'cli', required: true, spawned: false, pid: null, argv: null, exit: null },
      worker: { role: 'worker', required: true, spawned: false, exit: null },
      leaf: { role: 'leaf', required: true, spawned: false, exit: null }
    }
  }
  const written = writeReceipt(round.receiptPath, receipt)
  if (!written.ok) {
    // 初始回执先于任何 spawn——回执失败=本轮不可信：身份核过后自清，否则保留
    return failAfterFd('receipt', `初始回执写盘失败：${written.reason}`)
  }
  return { ok: true, round }
}

/** CLI 槽终态回写（外层唯一写者；读-改-原子替换；worker/leaf 槽事实在各工件内） */
export function updateReceiptCliExit(round, { pid, code, signal, argv }) {
  const cur = readJsonStrict(round.receiptPath)
  if (!cur.ok) return { ok: false, reason: cur.reason }
  const receipt = cur.data
  if (!receipt || typeof receipt !== 'object' || receipt.schema !== ROUND_SCHEMA || receipt.runId !== round.runId) {
    return { ok: false, reason: '回执本体失配（schema/runId）——拒绝改写' }
  }
  receipt.slots = receipt.slots ?? {}
  receipt.slots.cli = { role: 'cli', required: true, spawned: true, pid, argv, exit: { code, signal } }
  return replaceJson(round.receiptPath, receipt)
}

export { NONCE_RE }
