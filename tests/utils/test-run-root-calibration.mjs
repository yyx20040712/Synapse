/**
 * [F-TESTSYS-01 T1 首片·返工 r4] 校准记录单源（plain ESM）：loadCalibration 读取
 * 与实测核验、calibrationCovers 覆盖判定（双源）、CALIBRATION_SCHEMA/MARGIN 常量。
 * 自 test-run-root-reclaim.mjs 按职责拆出（回收流程仍在其件，经本件取校准判定）。
 * 类型垫片=test-run-root-calibration.d.mts。
 *
 * 裁决锚：T1 轻量分阶段用户裁决＋独审返工 r3/r4（2026-12-02/03）。
 * [r4 硬化] loader 形状之外的事实核验：
 * - runId 强约束：仅限 [A-Za-z0-9-]+（拒绝 ../ 与路径分隔符——路径逃逸面封死）；
 * - fixtureDir 必须真实存在（目录、非链接）且 realpath 解析在本记录所在校准区
 *   之内（越区/链接逃逸不采信）；
 * - 校准自证不作通用放行：每个 fixture 原件必须含结构完整的真轮回执
 *   （ROUND_SCHEMA＋三槽＋dirs），空回执/任意静态文件不采信；
 * - 原件逐文件字节求和实测===记录 bytes；peakBytes===实测最大；
 *   floorBytes===peakBytes×CALIBRATION_MARGIN（确定性关系，不得任意填数）。
 * [r4 双源] calibrationCovers：创建事实以创建内存快照 roundBudget 为不可伪造源，
 * 与盘面回执 budget 在 calibrated/floorSource/floorBytes/parent/fsType 五字段
 * 逐一等同（任何不一致保留）；createdAt 亦双源对账（回执时间戳不可单源采信）；
 * 任何 calibrated:false 不删；非迟到（calibratedAt 早于创建快照 createdAt）。
 * 只防误配，不针对同 UID 恶意伪造。
 */
import { lstatSync, readdirSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { ROUND_SCHEMA, readJsonStrict } from './test-run-root.mjs'

export const CALIBRATION_SCHEMA = 'synapse-t1-calibration/1'
/** 校准留量倍数（单源）：floorBytes === peakBytes × CALIBRATION_MARGIN（确定性关系） */
export const CALIBRATION_MARGIN = 100

/** 校准记录缺省路径：~/.cache/synapse-test-rounds/calibration/rounds-calibration.json */
export function defaultCalibrationDir() {
  return join(homedir(), '.cache', 'synapse-test-rounds', 'calibration')
}
export function defaultCalibrationPath() {
  return join(defaultCalibrationDir(), 'rounds-calibration.json')
}

function isObj(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** fixture 原件实测口径：逐文件字节求和（递归；链接/非常规类型即抛——不采信） */
export function measuredFixtureBytes(dir) {
  let sum = 0
  const entries = readdirSync(dir, { withFileTypes: true })
  for (const d of entries) {
    const p = join(dir, d.name)
    if (d.isSymbolicLink()) throw new Error(`原件含符号链接：${p}`)
    if (d.isDirectory()) sum += measuredFixtureBytes(p)
    else if (d.isFile()) sum += lstatSync(p).size
    else throw new Error(`原件含非常规类型：${p}`)
  }
  return sum
}

/**
 * fixture 原件内必须含结构完整的真轮回执（区分实测轮原件与任意静态文件）。
 * [返工 r5] 返回解析后的回执供创建签名对账（runId/createdAt/dirs 三方与记录
 * 签名逐一等同——由创建者写入、盘面回执与创建内存快照同源）。
 */
function requireRealRoundReceipt(roundDir) {
  let rr
  try {
    rr = readJsonStrict(join(roundDir, 'round-receipt.json'))
  } catch (e) {
    return { problem: `原件回执不可读：${e instanceof Error ? e.message : String(e)}` }
  }
  if (!rr.ok || !isObj(rr.data) || rr.data.schema !== ROUND_SCHEMA) return { problem: '空回执/非轮回执自证（schema 不符）——不采信' }
  const slots = isObj(rr.data.slots) ? rr.data.slots : null
  if (slots === null || !isObj(slots.cli) || !isObj(slots.worker) || !isObj(slots.leaf)) return { problem: '原件回执缺三槽结构——任意静态文件不采信' }
  const dirs = isObj(rr.data.dirs) ? rr.data.dirs : null
  if (dirs === null) return { problem: '原件回执缺槽目录身份（dirs）——不采信' }
  for (const k of ['tmp', 'xdg', 'observed', 'proof', 'logs']) {
    const id = isObj(dirs[k]) ? dirs[k] : null
    if (id === null || typeof id.dev !== 'number' || typeof id.ino !== 'number') return { problem: `原件回执 dirs.${k} 身份形态不符——不采信` }
  }
  if (typeof rr.data.runId !== 'string' || rr.data.runId.length === 0) return { problem: '原件回执缺 runId——不采信' }
  if (typeof rr.data.createdAt !== 'string' || Number.isNaN(Date.parse(rr.data.createdAt))) return { problem: '原件回执 createdAt 不可解析——不采信' }
  return { receipt: rr.data }
}

/**
 * 读取并核验校准记录（[返工 r4] 形状之外的事实核验）：显式固定路径、常规文件
 * （lstat 防链接）、0600 私有、schema/必备字段；runId 强约束（[A-Za-z0-9-]+，
 * 拒绝 ../ 与路径分隔符）；fixtureDir realpath 必须解析在本记录所在校准区内；
 * 每个 fixture 原件实测字节===记录 bytes 且含结构完整真轮回执；peakBytes=实测
 * 最大；floorBytes=peakBytes×CALIBRATION_MARGIN。任何不符如实报因。
 */
export function loadCalibration(path) {
  try {
    return loadCalibrationInner(path)
  } catch (e) {
    // [返工 r6] 任何记录解析/核验异常一律结构化返回——正式入口（runner 预检）
    // 不兜底，本件绝不允许裸抛。
    return { ok: false, reason: `未校准（校准记录核验异常：${e instanceof Error ? e.message : String(e)}）——不抛穿` }
  }
}

function loadCalibrationInner(path) {
  let st
  try {
    st = lstatSync(path)
  } catch {
    return { ok: false, reason: `未校准（校准记录缺失：${path}）` }
  }
  if (st.isSymbolicLink() || !st.isFile()) return { ok: false, reason: `未校准（校准记录是符号链接或非常规文件，不采信）：${path}` }
  if ((st.mode & 0o077) !== 0) return { ok: false, reason: '未校准（校准记录权限非 0600 私有，不采信）' }
  const r = readJsonStrict(path)
  if (!r.ok) return { ok: false, reason: `未校准（校准记录不可解析：${r.reason}）` }
  const c = r.data
  if (!isObj(c) || c.schema !== CALIBRATION_SCHEMA) return { ok: false, reason: '未校准（校准记录 schema 不符——仿冒不采信）' }
  for (const k of ['calibratedAt', 'parent', 'fsType', 'peakBytes', 'floorBytes', 'node', 'playwright', 'scope', 'fixtureDir', 'rounds']) {
    if (!(k in c)) return { ok: false, reason: `未校准（校准记录缺字段 ${k}）` }
  }
  if (!(typeof c.peakBytes === 'number' && c.peakBytes > 0) || !(typeof c.floorBytes === 'number' && c.floorBytes >= c.peakBytes)) {
    return { ok: false, reason: '未校准（校准记录峰值/下限形态不符——留量不得为负）' }
  }
  if (Number.isNaN(Date.parse(String(c.calibratedAt)))) return { ok: false, reason: '未校准（校准记录时间不可解析）' }
  // fixtureDir 必须真实存在且 realpath 解析在本记录所在校准区内（防越区/链接逃逸）
  if (typeof c.fixtureDir !== 'string' || c.fixtureDir.length === 0) return { ok: false, reason: '未校准（校准记录缺 fixtureDir——无实测原件锚定，不采信）' }
  let fixtureReal
  let areaReal
  try {
    fixtureReal = realpathSync(c.fixtureDir)
    areaReal = realpathSync(dirname(path))
  } catch (e) {
    return { ok: false, reason: `未校准（fixtureDir/记录区 realpath 失败：${e instanceof Error ? e.message : String(e)}）` }
  }
  if (fixtureReal !== areaReal && !fixtureReal.startsWith(areaReal + sep)) {
    return { ok: false, reason: '未校准（fixture 原件越出校准记录所在校准区——realpath 逃逸不采信）' }
  }
  const rounds = Array.isArray(c.rounds) ? c.rounds : null
  if (rounds === null || rounds.length === 0) return { ok: false, reason: '未校准（校准记录 rounds 缺失/为空——无实测锚定，不采信）' }
  let measuredMax = 0
  for (const entry of rounds) {
    if (!isObj(entry) || typeof entry.runId !== 'string' || !/^[A-Za-z0-9-]+$/.test(entry.runId)) {
      return { ok: false, reason: `未校准（校准记录 runId 格式不符（仅限 [A-Za-z0-9-]，拒绝 ../ 与路径分隔符）——路径逃逸不采信）` }
    }
    if (!(typeof entry.bytes === 'number' && entry.bytes > 0)) return { ok: false, reason: '未校准（校准记录 rounds 项 bytes 形态不符）' }
    // [返工 r5] 创建签名形态：runId+createdAt+dirs（由创建者写入、盘面回执与创建
    // 内存快照同源；loader 对 fixture 原件盘面回执逐项对账，无法核对即不采信）
    const sig = isObj(entry) ? entry.dirs : null
    if (typeof entry.createdAt !== 'string' || Number.isNaN(Date.parse(entry.createdAt))) {
      return { ok: false, reason: '未校准（校准记录 rounds 项 createdAt 不可解析——无创建签名，不采信）' }
    }
    if (!isObj(sig)) return { ok: false, reason: '未校准（校准记录 rounds 项缺创建签名 dirs（缺失/形态不符）——不采信）' }
    for (const k of ['tmp', 'xdg', 'observed', 'proof', 'logs']) {
      const id = isObj(sig[k]) ? sig[k] : null
      if (id === null || typeof id.dev !== 'number' || typeof id.ino !== 'number') return { ok: false, reason: `未校准（创建签名 dirs.${k} 身份形态不符）` }
    }
    const original = join(c.fixtureDir, entry.runId)
    let dst = null
    try {
      dst = lstatSync(original)
    } catch {
      dst = null
    }
    if (dst === null || dst.isSymbolicLink() || !dst.isDirectory()) return { ok: false, reason: `未校准（校准原件缺失/符号链接：${entry.runId}）` }
    let bytes = -1
    let rrCheck = null
    try {
      bytes = measuredFixtureBytes(original)
      rrCheck = requireRealRoundReceipt(original)
    } catch (e) {
      return { ok: false, reason: `未校准（校准原件不可核：${entry.runId}——${e instanceof Error ? e.message : String(e)}）` }
    }
    if (rrCheck.problem !== undefined) return { ok: false, reason: `未校准（${entry.runId}：${rrCheck.problem}）` }
    const rrReceipt = rrCheck.receipt
    if (rrReceipt.runId !== entry.runId) return { ok: false, reason: `未校准（${entry.runId}：原件回执 runId 与记录签名不一致——不采信）` }
    if (rrReceipt.createdAt !== entry.createdAt) return { ok: false, reason: `未校准（${entry.runId}：原件回执 createdAt 与记录创建签名不一致——不采信）` }
    for (const k of ['tmp', 'xdg', 'observed', 'proof', 'logs']) {
      const recorded = isObj(entry.dirs) && isObj(entry.dirs[k]) ? entry.dirs[k] : null
      const onDisk = isObj(rrReceipt.dirs) && isObj(rrReceipt.dirs[k]) ? rrReceipt.dirs[k] : null
      if (recorded === null || onDisk === null || onDisk.dev !== recorded.dev || onDisk.ino !== recorded.ino) {
        return { ok: false, reason: `未校准（${entry.runId}：创建签名 dirs.${k} 与原件盘面回执不一致——无法核对即不采信）` }
      }
    }
    if (bytes !== entry.bytes) {
      return { ok: false, reason: `未校准（校准原件与记录不一致：${entry.runId} 实测 ${bytes} ≠ 记录 ${entry.bytes}——原件被改/损坏，不采信）` }
    }
    if (bytes > measuredMax) measuredMax = bytes
  }
  if (c.peakBytes !== measuredMax) {
    return { ok: false, reason: `未校准（校准峰值与实测不一致：记录 ${String(c.peakBytes)} ≠ 实测最大 ${measuredMax}——不得以非实测值冒充峰值）` }
  }
  if (c.floorBytes !== c.peakBytes * CALIBRATION_MARGIN) {
    return { ok: false, reason: `未校准（校准下限不是峰值×${CALIBRATION_MARGIN} 留量的确定性结果：${String(c.floorBytes)} ≠ ${c.peakBytes * CALIBRATION_MARGIN}——不得任意填数）` }
  }
  return { ok: true, calibration: c }
}

/**
 * 校准必须覆盖本轮创建事实，且创建事实**双源一致**（[返工 r4] 创建内存快照
 * roundBudget 为不可伪造源，盘面回执 budget 为可写副本——两源在 calibrated/
 * floorSource/floorBytes/parent/fsType 五字段逐一等同才采信；任何不一致保留，
 * 任何 calibrated:false 不删）；createdAt 亦双源对账（回执时间戳不可单源采信）；
 * 校准记录 parent/fsType/floorBytes 须与创建事实等同；非迟到。
 */
export function calibrationCovers(calibration, receipt, round) {
  const reasons = []
  if (calibration.schema !== CALIBRATION_SCHEMA) reasons.push('校准记录 schema 不符（仿冒不采信）')
  const snap = isObj(round) && isObj(round.budget) ? round.budget : null
  if (snap === null) {
    reasons.push('创建内存快照缺预算事实（round.budget）——校准无从覆盖，不删')
    return { ok: false, reasons }
  }
  const disk = isObj(receipt) && isObj(receipt.budget) ? receipt.budget : null
  if (disk === null) {
    reasons.push('回执缺创建预算事实（budget）——与创建快照双源对不上，不删')
    return { ok: false, reasons }
  }
  for (const k of ['calibrated', 'floorSource', 'floorBytes', 'parent', 'fsType']) {
    if (JSON.stringify(disk[k]) !== JSON.stringify(snap[k])) {
      reasons.push(`创建事实双源不一致（回执 budget.${k}=${JSON.stringify(disk[k])} ≠ 创建快照 ${JSON.stringify(snap[k])}）——回执可写不可单源采信，不删`)
    }
  }
  if (snap.calibrated !== true || snap.floorSource !== 'calibrated') {
    reasons.push(`未校准创建（创建快照 budget.calibrated=${String(snap.calibrated)}/floorSource=${String(snap.floorSource)}）——校准对象不授权删除`)
  }
  if (calibration.parent !== snap.parent) reasons.push(`校准不覆盖本轮父目录（${String(calibration.parent)} ≠ ${String(snap.parent)}）——替换校准不采信`)
  if (calibration.fsType !== snap.fsType) reasons.push('校准文件系统与本轮候选区不符')
  if (calibration.floorBytes !== snap.floorBytes) reasons.push(`校准下限与本轮创建事实不一致（${String(calibration.floorBytes)} ≠ ${String(snap.floorBytes)}）——错位校准不采信`)
  // [返工 r4] createdAt 双源：回执时间戳不可单源采信（与 budget 双源同型）
  const snapCreated = Date.parse(String(round.createdAt))
  const diskCreated = Date.parse(String(receipt.createdAt))
  if (Number.isNaN(snapCreated) || Number.isNaN(diskCreated) || snapCreated !== diskCreated) {
    reasons.push('createdAt 双源不一致（回执 createdAt ≠ 创建快照 createdAt）——回执时间戳不可单源采信，不删')
  }
  const t = Date.parse(String(calibration.calibratedAt))
  if (Number.isNaN(t) || Number.isNaN(snapCreated) || t > snapCreated) reasons.push('迟到校准（校准时间不早于本轮创建）——不授权删除')
  return reasons.length === 0 ? { ok: true } : { ok: false, reasons }
}
