/**
 * [F-TESTSYS-01 T1 首片·返工 r2/r4] 一次性测试轮回收策略（plain ESM）：删除准入
 * ＋归档＋fd 绑定回收（校准判定单源=test-run-root-calibration.mjs；基础原语/常量
 * /轮根创建/有界删除原语=test-run-root.mjs；类型垫片=同名 .d.mts）。
 *
 * 裁决锚：T1 轻量分阶段用户裁决＋独审返工指令 r1/r2（2026-12-02）。
 * [r2 回收顺序——身份严格前置，读/删全程绑定已核对象]
 * ①创建时 fd 锚（fstat） ②三方身份复核（fd↔盘面 lstat↔创建快照 root 三方
 * dev/ino；真实目录非链接、0700、属主、realpath）——严格先于回执读取、证据读、
 * 归档 ③盘面回执本体核对（schema/runId/nonce/root 路径与 dev/ino 交叉）＋槽目录
 * 身份核对（receipt.dirs 五槽 dev/ino——晚子目录替换在此判定） ④校准门：校准
 * 记录必须覆盖本轮回执的创建事实（budget.calibrated=true 且 floorSource=
 * 'calibrated'——任何 calibrated:false 不删；parent/fsType/floorBytes 逐一等同；
 * 非迟到） ⑤证据读取＋删除准入 ⑥归档（源逐个 lstat＋open+fstat 对账后经 fd 读
 * 内容复制——不跟随副本） ⑦删除前三方再复核＋removeTreeVerified（fd 绑定逐层
 * 对账；符号链接/非常规类型/身份漂移即中止，部分删除如实上报；不用 fs.rm、
 * 不按裸路径删未核对象） ⑧归档 reclaim 记录。fd 在 finally 关闭。
 */
import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import {
  ROUND_SCHEMA,
  RECEIPT_FILE,
  ROUND_TOPOLOGY,
  RECLAIM_RECORD_SCHEMA,
  CLI_OBSERVED_SCHEMA,
  WORKER_REPORT_SCHEMA,
  WORKER_OBSERVED_SCHEMA,
  LEAF_REPORT_SCHEMA,
  NONCE_RE,
  readJsonStrict,
  writeJsonExclusive,
  removeTreeVerified
} from './test-run-root.mjs'
import { calibrationCovers } from './test-run-root-calibration.mjs'

function isObj(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}
function exitClean(exit) {
  return isObj(exit) && exit.code === 0 && exit.signal === null
}

// ── 删除准入（纯逻辑：只看盘面事实的已解析对象） ──

/**
 * 删除准入：三层（CLI→worker→叶子）全部有真实 spawn＋真实正常退出（code=0、
 * signal=null、close 闭合）＋身份闭合（CLI 观察的子 pid=自称 worker；worker
 * 观察的子 pid=自称叶子）＋一次性轮身份（runId/nonce 全工件一致）＋私有 TMP
 * 归属（worker/leaf realpath(os.tmpdir())=回执 tmp real）＋HOME 未被改＋叶子
 * 证明路径在本轮根内且不入 synapse- 命名空间＋未知/额外子一律不放行。
 * 返回全部失败理由（不只首条），供保留报告。
 */
export function evaluateReclaimEligibility({ receipt, cliObserved, workerObserved, workerReport, leafReport }) {
  const reasons = []
  const has = (cond, msg) => {
    if (!cond) reasons.push(msg)
  }
  has(isObj(receipt) && receipt.schema === ROUND_SCHEMA, '回执 schema 不符')
  if (isObj(receipt) && receipt.schema === ROUND_SCHEMA) {
    has(typeof receipt.runId === 'string' && receipt.runId.length > 0, '回执 runId 缺失')
    has(typeof receipt.nonce === 'string' && NONCE_RE.test(receipt.nonce), '回执 nonce 形态不符')
    has(receipt.topology === ROUND_TOPOLOGY, '拓扑串不符')
    has(typeof receipt.home === 'string' && receipt.home.length > 0, '回执 home 缺失')
    has(isObj(receipt.tmp) && typeof receipt.tmp.real === 'string', '回执 tmp 身份缺失')
    has(isObj(receipt.root) && typeof receipt.root.path === 'string', '回执 root 身份缺失')
    const cli = isObj(receipt.slots) ? receipt.slots.cli : null
    has(isObj(cli) && cli.spawned === true, 'cli 槽未 spawn')
    has(isObj(cli) && typeof cli.pid === 'number' && cli.pid > 0, 'cli 槽 pid 缺失')
    has(isObj(cli) && exitClean(cli.exit), 'cli.exit 非真实正常退出（非零/信号/无终态/只发 kill 均不算）')
  }
  const okReceipt = isObj(receipt) && receipt.schema === ROUND_SCHEMA
  // CLI 侧观察（CLI→worker 一层）
  has(isObj(cliObserved) && cliObserved.schema === CLI_OBSERVED_SCHEMA, 'CLI 观察工件缺失或 schema 不符')
  if (isObj(cliObserved) && okReceipt) {
    has(cliObserved.host === receipt.slots.cli.pid, 'CLI 观察者 host≠回执 cli pid（观察不在本 CLI 进程内）')
    has(cliObserved.code === 0, 'CLI 观察者记录的退出码非 0')
    const children = Array.isArray(cliObserved.children) ? cliObserved.children : null
    has(children !== null && children.length === 1, children !== null && children.length === 0 ? 'CLI 空观察（worker 未被登记）' : 'CLI 出现未知/额外子——一律保留')
    if (children !== null && children.length === 1) {
      const c = children[0]
      has(isObj(c) && isObj(c.spawn) && typeof c.spawn.pid === 'number' && c.spawn.pid > 0, 'CLI 观察缺 worker spawn 事实')
      has(isObj(c) && exitClean(c.exit), 'CLI 观察的 worker exit 非真实正常退出')
      has(isObj(c) && exitClean(c.close), 'CLI 观察的 worker close 缺失或非正常')
    }
  }
  // worker 侧报告与观察（worker→叶子一层）
  const runIdOk = isObj(workerReport) && okReceipt && workerReport.runId === receipt.runId && workerReport.nonce === receipt.nonce
  has(isObj(workerReport) && workerReport.schema === WORKER_REPORT_SCHEMA, 'worker 回执报告缺失或 schema 不符')
  has(runIdOk, 'worker 报告 runId/nonce 与本轮失配')
  has(isObj(workerReport) && workerReport.role === 'worker', 'worker 报告 role 不符')
  const cliChildren = isObj(cliObserved) && Array.isArray(cliObserved.children) ? cliObserved.children : []
  const cliWorkerPid = cliChildren.length === 1 && isObj(cliChildren[0]) && isObj(cliChildren[0].spawn) ? cliChildren[0].spawn.pid : null
  has(typeof cliWorkerPid === 'number' && isObj(workerReport) && isObj(workerReport.identity) && workerReport.identity.pid === cliWorkerPid, '身份闭合断裂：CLI 观察的子 pid≠自称 worker')
  has(isObj(workerReport) && isObj(workerReport.identity) && workerReport.identity.starttime > 0 && typeof workerReport.identity.bootId === 'string', 'worker 活身份（starttime/bootId）缺失')
  has(isObj(workerReport) && isObj(workerReport.tmp) && okReceipt && workerReport.tmp.real === receipt.tmp.real, 'worker 私有 TMP 归属不符')
  has(isObj(workerReport) && isObj(workerReport.tmp) && okReceipt && workerReport.tmp.env === receipt.tmp.path, 'worker TMPDIR env 与回执 tmp 路径不符')
  has(isObj(workerReport) && okReceipt && workerReport.home === receipt.home, 'worker HOME 与创建时不一致（HOME 被改）')
  const workerLeaf = isObj(workerReport) ? workerReport.leaf : null
  has(isObj(workerLeaf) && typeof workerLeaf.pid === 'number' && workerLeaf.pid > 0, 'worker 报告缺叶子 pid')
  has(isObj(workerLeaf) && exitClean(workerLeaf.exit), 'worker 报告的 leaf exit 非真实正常退出')
  has(isObj(workerLeaf) && exitClean(workerLeaf.close), 'worker 报告的 leaf close 缺失或非正常')
  has(isObj(workerObserved) && workerObserved.schema === WORKER_OBSERVED_SCHEMA, 'worker 观察工件缺失或 schema 不符')
  if (isObj(workerObserved) && isObj(workerReport) && isObj(workerReport.identity)) {
    has(workerObserved.host === workerReport.identity.pid, 'worker 观察者 host≠worker 身份（观察不在本 worker 进程内）')
    const children = Array.isArray(workerObserved.children) ? workerObserved.children : null
    has(children !== null && children.length === 1, children !== null && children.length === 0 ? 'worker 空观察（叶子未被登记）' : 'worker 出现未知/额外子——一律保留')
    if (children !== null && children.length === 1) {
      const c = children[0]
      has(isObj(c) && isObj(c.spawn) && c.spawn.pid === workerLeaf?.pid, 'worker 观察的叶子 spawn/pid 失配')
      has(isObj(c) && exitClean(c.exit), 'worker 观察的叶子 exit 非真实正常退出')
      has(isObj(c) && exitClean(c.close), 'worker 观察的叶子 close 缺失或非正常')
    }
  }
  // 叶子报告（最内层事实）
  has(isObj(leafReport) && leafReport.schema === LEAF_REPORT_SCHEMA, '叶子回执报告缺失或 schema 不符')
  if (isObj(leafReport)) {
    has(okReceipt && leafReport.runId === receipt.runId && leafReport.nonce === receipt.nonce, '叶子报告 runId/nonce 与本轮失配')
    has(leafReport.role === 'leaf', '叶子报告 role 不符')
    has(isObj(workerLeaf) && isObj(leafReport.identity) && leafReport.identity.pid === workerLeaf.pid, '身份闭合断裂：worker 观察的子 pid≠自称叶子')
    has(isObj(leafReport.identity) && leafReport.identity.starttime > 0, '叶子活身份缺失')
    has(okReceipt && isObj(leafReport.tmp) && leafReport.tmp.real === receipt.tmp.real, '叶子私有 TMP 归属不符')
    has(okReceipt && isObj(leafReport.tmp) && leafReport.tmp.env === receipt.tmp.path, '叶子 TMPDIR env 与回执 tmp 路径不符')
    has(okReceipt && leafReport.home === receipt.home, '叶子 HOME 与创建时不一致（HOME 被改）')
    has(typeof leafReport.proofPath === 'string' && okReceipt && leafReport.proofPath.startsWith(receipt.root.path + sep), '叶子证明路径越出本轮根')
    const inSynapse = typeof leafReport.proofPath === 'string' && leafReport.proofPath.split(sep).some((seg) => seg.startsWith('synapse-'))
    has(typeof leafReport.proofPath === 'string' && !inSynapse, '叶子证明路径进入 synapse- 前缀命名空间（旧 sweep 面）')
    has(typeof leafReport.proofBytes === 'number' && leafReport.proofBytes > 0, '叶子证明文件为空或字节数缺失')
  }
  return reasons.length === 0 ? { eligible: true, reasons: [] } : { eligible: false, reasons }
}

// ── 归档（身份复核之后；源逐个 lstat＋open+fstat 对账，经 fd 读内容——不跟随副本） ──

const ARCHIVE_COPIES = [
  ['round-receipt.json', 'receiptPath'],
  ['cli-observed-children.json', 'cliObserved'],
  ['worker-observed-children.json', 'workerObserved'],
  ['worker-report.json', 'workerReport'],
  ['leaf-report.json', 'leafReport'],
  ['leaf-proof.txt', 'leafProof'],
  ['cli-stdout.log', 'cliStdoutLog'],
  ['cli-stderr.log', 'cliStderrLog']
]

/** 经已核身份对象读内容：lstat（常规/非链接）→ open → fstat 对账 → readFileSync(fd)。
 *  契约：本 helper 不吞异常——lstat/open/fstat 若因竞态等抛错会向上抛出，最终由
 *  reclaimRound 外层 catch 结构化保留（不删除、写明原因与路径）；因此本 helper
 *  只可在该结构化上下文内调用。 */
function readVerifiedFile(src) {
  const st = lstatSync(src)
  if (st.isSymbolicLink() || !st.isFile()) return { ok: false, reason: `归档源非常规文件/符号链接（不跟随）：${src}` }
  const fd = openSync(src, 'r')
  try {
    const fst = fstatSync(fd)
    if (fst.dev !== st.dev || fst.ino !== st.ino) return { ok: false, reason: `归档源句柄身份失配（open≠lstat）：${src}` }
    return { ok: true, content: readFileSync(fd), size: fst.size }
  } finally {
    closeSync(fd)
  }
}

/**
 * 把本轮证据复制到归档目录 <archiveDir>/<runId>/（0700、排他建）并核验：每个
 * 源件经 readVerifiedFile（lstat＋fd 对账，不跟随副本）读内容后写 0600 副本，
 * JSON 件归档后可解析复读。异常行为与本件头注对齐：读阶段抛错（lstat/open/
 * fstat/readFileSync 竞态等）**不在本函数内吞掉**、向上传播，由 reclaimRound
 * 外层 catch 统一结构化保留（不删除、写明原因与轮根路径）。缺失/非常规源件按
 * requireComplete 二分：=true 返回 {ok:false}（由 reclaimRound 外层结构化保留
 * ——不删除）；=false 继续归档其余源件、缺失清单随结果 missing 字段如实返回
 * （保留轮的尽力归档）。本函数自身从不删除任何对象。
 */
export function archiveRoundEvidence({ round, archiveDir, requireComplete = false }) {
  try {
    mkdirSync(archiveDir, { recursive: true, mode: 0o700 })
  } catch (e) {
    return { ok: false, reason: `归档目录创建失败：${e instanceof Error ? e.message : String(e)}` }
  }
  const archivePath = join(archiveDir, round.runId)
  try {
    mkdirSync(archivePath, { mode: 0o700 })
  } catch (e) {
    return { ok: false, reason: `归档轮目录创建失败（已存在同名？）：${e instanceof Error ? e.message : String(e)}` }
  }
  const files = []
  const missing = []
  for (const [name, key] of ARCHIVE_COPIES) {
    const src = key === 'receiptPath' ? round.receiptPath : round.artifacts[key]
    const read = readVerifiedFile(src)
    if (!read.ok) {
      if (requireComplete) return { ok: false, reason: `${read.reason}——整轮保留` }
      missing.push(name)
      continue
    }
    const dst = join(archivePath, name)
    try {
      writeFileSync(dst, read.content, { mode: 0o600 })
      if (name.endsWith('.json')) {
        const check = readJsonStrict(dst)
        if (!check.ok) return { ok: false, reason: `归档件核验失败：${name}（${check.reason}）` }
      }
      files.push(name)
    } catch (e) {
      return { ok: false, reason: `归档复制失败：${name}（${e instanceof Error ? e.message : String(e)}）` }
    }
  }
  return { ok: true, archivePath, files, missing }
}

function existsSafe(p) {
  try {
    lstatSync(p)
    return true
  } catch {
    return false
  }
}

/**
 * 当轮回收（只删本函数收到的本轮对象）。[r2 顺序——身份严格前置，读/删全程绑定]
 * ①创建时 fd 锚 ②三方身份复核（fd↔盘面 lstat↔创建快照；非链接/0700/属主/
 * realpath）——先于回执读取、证据读、归档 ③盘面回执本体核对＋槽目录身份核对
 * （receipt.dirs——晚子目录替换判定） ④校准门（覆盖回执创建事实；任何
 * calibrated:false 不删） ⑤证据读取＋删除准入 ⑥归档（fd 绑定读） ⑦删除前三方
 * 再复核＋removeTreeVerified（fd 绑定逐层对账） ⑧归档 reclaim 记录。
 * fd 在 finally 关闭。
 */
export function reclaimRound({ round, archiveDir, calibration, selfUid, deps = {} }) {
  const removeTree = deps.removeTree ?? removeTreeVerified
  const owner = typeof selfUid === 'number' ? selfUid : typeof process.getuid === 'function' ? process.getuid() : null
  try {
    // ① 创建时 fd 锚
    let fdSt
    try {
      fdSt = fstatSync(round.fd)
    } catch {
      return { status: 'retained', phase: 'identity', reasons: ['创建时 fd 不可用——无法锚定物理身份，整轮保留'] }
    }
    // ② 三方身份复核（fd↔盘面 lstat↔创建快照）——先于回执/证据/归档的一切读取
    let st
    try {
      st = lstatSync(round.root.path)
    } catch {
      return { status: 'retained', phase: 'identity', reasons: ['盘面根已不存在——无可删除对象'] }
    }
    if (st.isSymbolicLink() || !st.isDirectory()) return { status: 'retained', phase: 'identity', reasons: ['盘面根是符号链接或非目录——不碰可疑对象'] }
    if (st.dev !== fdSt.dev || st.ino !== fdSt.ino) return { status: 'retained', phase: 'identity', reasons: [`身份复核失败：盘面 dev/ino (${st.dev},${st.ino}) ≠ 创建时 fd (${fdSt.dev},${fdSt.ino})——疑替换，不碰`] }
    if (round.root.dev !== fdSt.dev || round.root.ino !== fdSt.ino) return { status: 'retained', phase: 'identity', reasons: ['身份复核失败：创建快照 root dev/ino ≠ 创建时 fd——不碰'] }
    if ((st.mode & 0o077) !== 0) return { status: 'retained', phase: 'identity', reasons: [`身份复核失败：根权限 ${st.mode.toString(8)} 非私有 0700`] }
    if (owner !== null && st.uid !== owner) return { status: 'retained', phase: 'identity', reasons: [`身份复核失败：属主 uid ${st.uid} ≠ 本进程 ${owner}`] }
    if (realpathSync(round.root.path) !== round.root.real) return { status: 'retained', phase: 'identity', reasons: ['身份复核失败：realpath 与创建时不一致'] }
    // ③ 盘面回执本体核对＋槽目录身份核对（晚子目录替换判定）
    const disk = readJsonStrict(join(round.root.path, RECEIPT_FILE))
    if (!disk.ok || !isObj(disk.data)) return { status: 'retained', phase: 'receipt', reasons: [`盘面回执缺失/不可解析：${disk.ok ? '形态不符' : disk.reason}`] }
    const receipt = disk.data
    if (receipt.schema !== ROUND_SCHEMA || receipt.runId !== round.runId || receipt.nonce !== round.nonce || (isObj(receipt.root) && receipt.root.path) !== round.root.path) {
      return { status: 'retained', phase: 'receipt', reasons: ['盘面回执与创建时快照失配（假标记/替换/错轮）——不碰'] }
    }
    if (isObj(receipt.root) && (receipt.root.dev !== fdSt.dev || receipt.root.ino !== fdSt.ino)) {
      return { status: 'retained', phase: 'identity', reasons: ['身份复核失败：回执 root dev/ino ≠ 创建时 fd——疑替换，不碰'] }
    }
    const dirs = isObj(receipt.dirs) ? receipt.dirs : null
    for (const name of ['tmp', 'xdg', 'observed', 'proof', 'logs']) {
      const recorded = dirs === null ? null : dirs[name]
      const dirPath = join(round.root.path, name)
      let dst = null
      try {
        dst = lstatSync(dirPath)
      } catch {
        dst = null
      }
      if (!isObj(recorded) || dst === null || dst.isSymbolicLink() || !dst.isDirectory() || dst.dev !== recorded.dev || dst.ino !== recorded.ino) {
        return { status: 'retained', phase: 'identity', reasons: [`身份复核失败：子目录 ${name} 与创建记录失配（缺失/链接/晚替换）——不碰`] }
      }
    }
    // ④ 校准门：必须覆盖回执创建事实（任何 calibrated:false 不删）
    if (!isObj(calibration)) {
      return { status: 'retained', phase: 'calibration', reasons: ['未校准（无有效校准记录）——未核实证据不自动开删除，整轮保留'] }
    }
    const cover = calibrationCovers(calibration, receipt, round)
    if (!cover.ok) return { status: 'retained', phase: 'calibration', reasons: cover.reasons }
    // ⑤ 证据读取＋删除准入
    const evidence = {}
    for (const [key, path] of [['cliObserved', round.artifacts.cliObserved], ['workerObserved', round.artifacts.workerObserved], ['workerReport', round.artifacts.workerReport], ['leafReport', round.artifacts.leafReport]]) {
      const r = readJsonStrict(path)
      if (!r.ok) return { status: 'retained', phase: 'evidence', reasons: [`回执工件缺失/不可解析：${key}（${r.reason}）`] }
      evidence[key] = r.data
    }
    const verdict = evaluateReclaimEligibility({ receipt, ...evidence })
    if (!verdict.eligible) return { status: 'retained', phase: 'eligibility', reasons: verdict.reasons }
    // ⑥ 归档先行（fd 绑定读；不完整即保留）
    const archived = archiveRoundEvidence({ round, archiveDir, requireComplete: true })
    if (!archived.ok) return { status: 'retained', phase: 'archive', reasons: [archived.reason, '归档不完整不删除——整轮保留'] }
    // ⑦ 删除：先三方再复核（fd↔lstat↔快照，归档后身份未漂移），再 fd 绑定有界删除
    const remainingIfLeft = () => {
      try {
        return existsSafe(round.root.path) ? readdirSync(round.root.path) : []
      } catch {
        return []
      }
    }
    let st2
    let fdSt2
    try {
      st2 = lstatSync(round.root.path)
      fdSt2 = fstatSync(round.fd)
    } catch (e) {
      return { status: 'retained', phase: 'delete', reasons: [`删除前再复核失败（${e instanceof Error ? e.message : String(e)}）——整轮保留`] }
    }
    if (st2.isSymbolicLink() || !st2.isDirectory() || st2.dev !== fdSt2.dev || st2.ino !== fdSt2.ino || fdSt2.dev !== fdSt.dev || fdSt2.ino !== fdSt.ino) {
      return { status: 'retained', phase: 'delete', reasons: ['删除前再复核失败：根身份在归档后发生漂移——整轮保留'] }
    }
    let treeResult
    try {
      treeResult = removeTree(round.root.path, round.fd, { dev: fdSt2.dev, ino: fdSt2.ino }, dirs)
      if (!treeResult || treeResult.ok !== true) throw new Error(treeResult && treeResult.reason ? treeResult.reason : '删除器未确认成功')
    } catch (e) {
      return {
        status: 'retained',
        phase: 'delete',
        reasons: [`删除中断（${e instanceof Error ? e.message : String(e)}）——部分删除，剩余条目如实保留`],
        partial: true,
        remaining: remainingIfLeft()
      }
    }
    if (existsSafe(round.root.path)) {
      return { status: 'retained', phase: 'delete', reasons: ['删除后根仍存在——如实保留'], partial: true, remaining: remainingIfLeft() }
    }
    // ⑧ 归档 reclaim 记录（轮已删，证据在归档）
    const record = writeJsonExclusive(join(archived.archivePath, 'reclaim.json'), {
      schema: RECLAIM_RECORD_SCHEMA,
      runId: round.runId,
      rootPath: round.root.path,
      dev: fdSt.dev,
      ino: fdSt.ino,
      reclaimedAt: new Date().toISOString()
    })
    return record.ok
      ? { status: 'reclaimed', archivePath: archived.archivePath }
      : { status: 'reclaimed', archivePath: archived.archivePath, warning: `reclaim 记录写盘失败（轮已删，证据在归档）：${record.reason}` }
    } catch (e) {
      // [返工 r3] 结构化兜底：任何未预期异常（含归档段抛错）一律结构化保留——
      // 不删除、不带异常穿透，写明原因与轮根路径。
      return {
        status: 'retained',
        phase: 'error',
        reasons: [`回收流程异常（${e instanceof Error ? e.message : String(e)}）——fail-closed 整轮保留，轮根=${round.root.path}`]
      }
  } finally {
    // [返工 r3] fd 全程持有（含归档段）——删除窗口收窄到「创建者持有 fd 的本轮根」
    // 的确定性区间：删除前最后一步三方复核后立即执行（见 ⑦）。
    try {
      closeSync(round.fd)
    } catch {
      // 已关闭即免
    }
  }
}
