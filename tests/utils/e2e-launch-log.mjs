/**
 * [F-TESTSYS-01 T2·返工 r3] e2e 启动事件轮记录单源（plain ESM，无第三方依赖；
 * 类型垫片=同名 .d.mts）。消费方：tests/utils/e2e-launch.ts（启动器默认 sink）、
 * scripts/run-w5-isolation-e2e.mjs / run-w8-isolation-e2e.mjs（父层轮包裹）、
 * tests/e2e/global-setup.ts（Playwright CLI 父层轮）、
 * tests/unit/e2e-launch-log-round.test.ts（定向自测）。职责六条：
 *
 * 1. 轮所有权（r3 阻断 5）：执行轮一律由父层显式创建——W5/W8 runner 在 spawn
 *    playwright 前后、global-setup 在 Playwright CLI 进程成轮（runId/账本路径经
 *    SYNAPSE_LAUNCH_* env 贯穿 worker）；beginLaunchRound 恒写 mode:'execute'
 *    （账本在=执行轮）。收集模式（playwright --list）不产生任何轮记录——CLI
 *    进程没有 worker 门、globalSetup 不执行；零启动证明只能来自真实执行轮
 *    （start/end/mode=execute 齐全、attempts=0）。worker 惰性自铸轮仅作无父层 env
 *    时的兜底（启动器模块加载已加框架实名 TEST_WORKER_INDEX 门——r4 阻断 4 修正）。
 * 2. 尝试事件：writeAttemptEvent/writeOutcomeEvent 逐行追加 launch-attempts.jsonl
 *    （一行一事件、附 schema 与写盘时刻；事件带 launchId——逻辑启动标识，
 *    (runId, launchId, attempt) 唯一对账）。账本在成轮时排他创建（空文件）；
 *    追加走 O_WRONLY|O_APPEND（无 O_CREAT）——账本不存在即报错、不静默重建
 *    （r3 阻断 4b：默认追加模式 a 会静默重建已丢失账本、丢前序证据）。
 *    launch_attempt 由启动器在实际调 _electron.launch 前写入，写失败=不启动（plan-v3 §4 T2）。
 * 3. 启动身份（r3 阻断 3）：nextLaunchId 铸造「会话前缀-进程内序号」——每进程
 *    首次调用铸造一次性会话标识 w⟨pid36⟩⟨6hex⟩（进程单例），跨进程必异；
 *    同一逻辑启动的策略重试共用同一 launchId（attempt 区分）。
 * 4. runId 落点裁决：优先父层 env（SYNAPSE_LAUNCH_RUN_ID +
 *    SYNAPSE_LAUNCH_LOG_DIR——runners/global-setup 显式成轮时下发）；皆缺=
 *    worker 自铸 lr- 前缀 runId。T1 observed 槽写入路径已移除（r4 阻断 7——
 *    归属校验与归档回收契约属 T4）；T1 设施（/var/tmp t1run-*、校准记录）
 *    本件零读写。
 * 5. 退出收口（r3 阻断 6）：自建轮进程 exit 钩子=终结器+end（exitCode 入
 *    extra）；外部轮绑定同样注册 exit 钩子但只跑终结器、不写 end（end 归父层
 *    ——修复前外部轮提前返回不注册终结器，未确认退出回写不执行）；worker 被
 *    SIGKILL 时无钩子可跑——由仍存活的父层经 scanLedgerLaunches 判缺证
 *    （missingOutcome/missingExitEvidence 进 round-end extra），不冒充已交付。
 * 6. 判读与扫描（r2 阻断 3＋r3 阻断 4a 全枚举，见 summarizeRound 件注）：锚与
 *    首尾三者一致才可判读；不完整永不报 attempts 数；行级校验核 validateLedger
 *    =身份字段、孤立 outcome（两遍扫描）、attempt 同键与 outcome 三元重复；
 *    scanLedgerLaunches=父层在写 end 前的账本证据扫描；classifyCloseOrigin/
 *    classifyExitPhase=app-exit 行 phase 词表（证据标注，非控制流）。
 *
 * Windows 兼容：只用跨平台 fs API（O_WRONLY|O_APPEND 常量跨平台；0600/0700
 * 权限位在 Windows 被忽略，不影响语义）。
 */
import { closeSync, constants as fsConstants, existsSync, mkdirSync, openSync, readFileSync, writeFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'

export const LAUNCH_ROUND_SCHEMA = 'synapse-launch-round/1'
export const LAUNCH_ATTEMPT_SCHEMA = 'synapse-launch-attempt/1'
export const LAUNCH_OUTCOME_SCHEMA = 'synapse-launch-outcome/1'
export const ROUND_START_FILE = 'round-start.json'
export const ROUND_END_FILE = 'round-end.json'
export const ATTEMPTS_FILE = 'launch-attempts.jsonl'
/** 父层显式轮 env（runners/global-setup 下发；子进程只读） */
export const LAUNCH_LOG_DIR_ENV = 'SYNAPSE_LAUNCH_LOG_DIR'
export const LAUNCH_RUN_ID_ENV = 'SYNAPSE_LAUNCH_RUN_ID'
/** r4 阻断 7：T1 env 常量已随写入路径移除（SYNAPSE_T1_ROUND_ROOT/RUN_ID 现设
 *  不生效；归属校验与归档回收契约归 T4，届时另立带回执的接缝）。 */

function stampRunId(now) {
  return `lr-${now.toISOString().replace(/[-:]/g, '').slice(0, 15)}-${randomBytes(3).toString('hex')}`
}

// ── 启动身份（r3 阻断 3：跨进程唯一） ──

let launchSession = null
let launchSeq = 0

/**
 * 逻辑启动身份：会话前缀（每进程一次性铸造，pid36＋6hex 随机——跨进程必异）
 * ＋进程内序号。同一逻辑启动的策略重试共用同一 launchId（attempt 区分）；
 * 两个独立 Node 进程绑定同一父轮不再产生相同身份（修复前 `L⟨n⟩` 仅进程内
 * 唯一，两进程同发 L1——审核岗实测）。
 */
export function nextLaunchId() {
  if (launchSession === null) {
    launchSession = `w${process.pid.toString(36)}${randomBytes(3).toString('hex')}`
  }
  launchSeq += 1
  return `${launchSession}-L${launchSeq}`
}

/** 一次性 JSON 写（已存在即抛——start/end 均不可覆写） */
function writeJsonOnce(filePath, data) {
  writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600, flag: 'wx' })
}

/**
 * 逐行追加（r3 阻断 4b＋r4 阻断 3）：O_WRONLY|O_APPEND（无 O_CREAT）——账本不
 * 存在即抛「拒绝追加」，不静默重建（重建会丢前序证据）；O_APPEND 原子尾写；
 * writeSync 字节数逐一核对——短写＝账本已截断，抛错阻止本次 launch 并保留损坏
 * 证据（审核岗实测短写发生过；截断本身成为 summarizeRound 的缺证信号）。
 */
function appendLine(attemptsPath, schema, fields) {
  let fd
  try {
    fd = openSync(attemptsPath, fsConstants.O_WRONLY | fsConstants.O_APPEND)
  } catch (e) {
    if (e !== null && typeof e === 'object' && e.code === 'ENOENT') {
      throw new Error(`[e2e-launch-log] 账本不存在、拒绝追加（防静默重建丢前序证据——r3 阻断 4）：${attemptsPath}`)
    }
    throw e
  }
  try {
    const payload = `${JSON.stringify({ schema, writtenAt: new Date().toISOString(), ...fields })}\n`
    const written = writeSync(fd, payload)
    const total = Buffer.byteLength(payload)
    if (written !== total) {
      throw new Error(`[e2e-launch-log] 账本短写（${String(written)}/${String(total)} 字节）——阻止本次 launch，损坏证据保留在案（不删除不重写）：${attemptsPath}`)
    }
  } finally {
    closeSync(fd)
  }
}

/**
 * 显式成轮（执行轮——mode 恒 'execute'：账本在=执行轮，收集模式不产轮记录）：
 * 排他创建轮目录＋写 round-start.json。rootDir 缺省=⟨cwd⟩/test-results。
 * runId=lr-⟨UTC 时间戳⟩-⟨6hex⟩；目录名 run-launchlog-<runId>（run- 前缀接既有修剪）。
 * 撞名即重掷一次性名字（最多 5 次；绝不认领已有目录）。失败上抛——调用方（父层）决定是否放行本轮。
 */
export function beginLaunchRound({ label, rootDir, now = () => new Date() }) {
  const root = rootDir ?? join(process.cwd(), 'test-results')
  mkdirSync(root, { recursive: true })
  let dir = null
  let runId = null
  for (let i = 0; i < 5 && dir === null; i++) {
    runId = stampRunId(now())
    const candidate = join(root, `run-launchlog-${runId}`)
    try {
      mkdirSync(candidate, { mode: 0o700 })
      dir = candidate
    } catch {
      // 名字撞上既有对象：换一次性名字重掷
    }
  }
  if (dir === null || runId === null) {
    throw new Error(`[e2e-launch-log] 轮目录排他创建失败（5 次撞名）：${root}`)
  }
  writeJsonOnce(join(dir, ROUND_START_FILE), {
    schema: LAUNCH_ROUND_SCHEMA,
    phase: 'start',
    runId,
    // r3 阻断 5：执行模式标记——收集模式（--list）不写任何轮记录
    mode: 'execute',
    label,
    hostPid: process.pid,
    argv: process.argv,
    startedAt: now().toISOString()
  })
  const attemptsPath = join(dir, ATTEMPTS_FILE)
  // [r2 阻断 3] 账本成轮即排他创建（空文件）：后续写入依赖既存账本；账本缺席
  // 本身成为「未建记录」缺证信号（不能当 0），EACCES 等创建失败即成轮失败上抛
  writeFileSync(attemptsPath, '', { mode: 0o600, flag: 'wx' })
  return {
    kind: 'self',
    runId: () => runId,
    dir,
    attemptsPath,
    writeAttemptEvent: (fields) => appendLine(attemptsPath, LAUNCH_ATTEMPT_SCHEMA, fields),
    writeOutcomeEvent: (fields) => appendLine(attemptsPath, LAUNCH_OUTCOME_SCHEMA, fields),
    endRound(status, extra = {}) {
      writeJsonOnce(join(dir, ROUND_END_FILE), {
        schema: LAUNCH_ROUND_SCHEMA,
        phase: 'end',
        runId,
        status,
        endedAt: new Date().toISOString(),
        hostPid: process.pid,
        ...extra
      })
      return { ok: true }
    }
  }
}

/** 外部绑定（父层 env 轮）：只提供 runId 与尝试事件写入；无 endRound——轮开始/
 *  结束记录归父层，worker 进程只写尝试事件。只允许轮所有者建账：绑定发现账本
 *  缺失即拒绝（r4 阻断 2——重建会让「丢账缺证」变回「complete:true 零启动」
 *  掩盖前序证据丢失，探针 A/t2-r4-probe2-rebind.log 实测）；绑定失败上抛=不启
 *  动（宁可红也不留无账启动）。 */
function bindExternalRound(runId, dir, kind) {
  const attemptsPath = join(dir, ATTEMPTS_FILE)
  if (!existsSync(attemptsPath)) {
    throw new Error(`[e2e-launch-log] 外部轮账本缺失、拒绝绑定（只允许轮所有者建账，绝不重建——r4 阻断 2）：${attemptsPath}`)
  }
  return {
    kind,
    runId: () => runId,
    dir,
    attemptsPath,
    writeAttemptEvent: (fields) => appendLine(attemptsPath, LAUNCH_ATTEMPT_SCHEMA, fields),
    writeOutcomeEvent: (fields) => appendLine(attemptsPath, LAUNCH_OUTCOME_SCHEMA, fields)
  }
}

/** 父层显式轮 env（runners/global-setup 下发）；皆缺=null。
 *  r4 阻断 7：T1 observed 槽写入路径已移除——仅凭 SYNAPSE_T1_ROUND_ROOT/RUN_ID
 *  两个 env 无回执/身份核验不得写 T1 槽（归属校验与归档回收契约属 T4；两 env
 *  现设不生效，探针 A/t2-r4-probe7-t1-write.log 实测修前无回执仍 wx 建账）。 */
export function resolveExternalRound() {
  const dir = process.env[LAUNCH_LOG_DIR_ENV]
  const runId = process.env[LAUNCH_RUN_ID_ENV]
  if (dir !== undefined && dir !== '' && runId !== undefined && runId !== '') {
    return bindExternalRound(runId, dir, 'external-parent')
  }
  return null
}

let workerRound = null
const exitFinalizers = []

/** 注册轮收口前的同步收尾（启动器挂的退出未确认标记等）；exit 钩子按注册顺序
 *  调用后写 end（自建轮）；收尾抛错不阻塞收口 */
export function registerRoundExitFinalizer(fn) {
  exitFinalizers.push(fn)
}

function runExitFinalizers() {
  try {
    for (const fn of exitFinalizers.splice(0)) fn()
  } catch {
    // 收尾失败不阻塞收口（end 缺席/回写缺席=记录不完整，如实呈现）
  }
}

/**
 * 进程单例 sink：外部轮 env 优先（r3 阻断 6——外部轮也注册进程 exit 钩子跑
 * 终结器，但不写 end——end 归父层）；否则自建轮＋exit 钩子收口（先跑收尾、再写
 * end——end 与起窗成败无关；exitCode 记入 end）。worker 被 SIGKILL 时钩子不
 * 执行——由仍存活的父层 scanLedgerLaunches 判缺证。rootDir 参数仅测试注入缝
 * （生产调用不传）。
 */
export function ensureWorkerRound(label = 'e2e-worker-launch', rootDir) {
  if (workerRound !== null) return workerRound
  const external = resolveExternalRound()
  if (external !== null) {
    process.once('exit', runExitFinalizers)
    workerRound = external
    return workerRound
  }
  const round = beginLaunchRound({ label: `${label}`, rootDir })
  process.once('exit', (exitCode) => {
    runExitFinalizers()
    try {
      round.endRound('process-exit', { exitCode: typeof exitCode === 'number' ? exitCode : null })
    } catch {
      // end 写失败不阻塞进程退出——end 缺席即记录不完整，由 summarizeRound 呈现
    }
  })
  workerRound = { kind: 'self', ...round }
  return workerRound
}

/** 进程单例复位（仅单元测试用；生产不调） */
export function resetWorkerRoundForTest() {
  workerRound = null
}

// ── 账本行级校验核（r2 阻断 3＋r3 阻断 4a 全枚举——判读与父层扫描共用） ──

function isPlainObject(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** 计入退出证据的 outcome（ok 启动的应用退出须有其一，缺则=缺证） */
const EXIT_EVIDENCE_OUTCOMES = new Set(['app-exit', 'app-exit-unconfirmed'])

function invalidLedger(reasons) {
  return { valid: false, reasons, attemptCount: null, missingOutcome: null, missingExitEvidence: null }
}

/**
 * 账本全文行级校验（全枚举见 summarizeRound 件注）。raw=账本全文；roundRunId=判读锚。
 * 返回 valid/reasons/attemptCount/missingOutcome/missingExitEvidence；
 * 任一行不合法=整本缺证（valid=false，计数一律 null）。
 */
function validateLedger(raw, roundRunId) {
  if (raw !== '' && !raw.endsWith('\n')) {
    return invalidLedger(['账本截断（尾行无换行收尾，缺证——不能当 0）'])
  }
  const reasons = []
  const lines = raw === '' ? [] : raw.replace(/\n$/, '').split('\n')
  const attemptKeys = new Map()
  const keysWithOutcome = new Set()
  const outcomeTriples = new Set()
  const okAttempts = new Set()
  const exitConfirmed = new Set()
  let attemptCount = 0
  for (const line of lines) {
    let ev = null
    try {
      ev = JSON.parse(line)
    } catch {
      return invalidLedger([...reasons, '事件行不可解析（缺证——不能当 0）'])
    }
    const isAttempt = isPlainObject(ev) && ev.schema === LAUNCH_ATTEMPT_SCHEMA
    const isOutcome = isPlainObject(ev) && ev.schema === LAUNCH_OUTCOME_SCHEMA
    if ((!isAttempt && !isOutcome) || ev.runId !== roundRunId) {
      return invalidLedger([...reasons, '事件身份不合法（schema/runId，缺证——不能当 0）'])
    }
    if ((typeof ev.launchId !== 'string' || ev.launchId === '') || !(Number.isInteger(ev.attempt) && ev.attempt >= 1)) {
      return invalidLedger([...reasons, '事件身份不合法（缺 launchId/attempt——缺证不能当 0）'])
    }
    const key = `${ev.launchId}#${ev.attempt}`
    if (isAttempt) {
      if (typeof ev.groupPhase !== 'string' || ev.groupPhase === '' || typeof ev.tMonoMs !== 'number' || !Number.isFinite(ev.tMonoMs)) {
        return invalidLedger([...reasons, 'attempt 行字段不合法（groupPhase/tMonoMs——缺证不能当 0）'])
      }
      if (attemptKeys.has(key)) {
        return invalidLedger([...reasons, 'attempt 行重复键（launchId+attempt——缺证不能当 0）'])
      }
      attemptKeys.set(key, ev.launchId)
      attemptCount += 1
    } else {
      if (typeof ev.outcome !== 'string' || ev.outcome === '') {
        return invalidLedger([...reasons, 'outcome 行字段不合法（outcome——缺证不能当 0）'])
      }
      const triple = `${key}#${ev.outcome}`
      if (outcomeTriples.has(triple)) {
        return invalidLedger([...reasons, 'outcome 行重复键（launchId+attempt+outcome——缺证不能当 0）'])
      }
      outcomeTriples.add(triple)
      keysWithOutcome.add(key)
      // r4 阻断 5：成功与退出证据按 (launchId, attempt) 组合关联——launchId 粗
      // 关联会把首杀的退出错算给后续 ok 尝试，掩盖缺证
      if (ev.outcome === 'ok') okAttempts.add(key)
      if (EXIT_EVIDENCE_OUTCOMES.has(ev.outcome)) exitConfirmed.add(key)
    }
  }
  // 孤立 outcome（两遍扫描：先集齐 attempt 键，再验每个 outcome 有对应尝试）
  for (const triple of outcomeTriples) {
    const key = triple.split('#').slice(0, 2).join('#')
    if (!attemptKeys.has(key)) {
      return invalidLedger([...reasons, '孤立 outcome（无对应 attempt 行——缺证不能当 0）'])
    }
  }
  const missingOutcome = []
  for (const [key, launchId] of attemptKeys) {
    if (!keysWithOutcome.has(key)) missingOutcome.push({ launchId, attempt: Number(key.split('#')[1]) })
  }
  const missingExitEvidence = [...okAttempts]
    .filter((key) => !exitConfirmed.has(key))
    .map((key) => ({ launchId: key.split('#')[0], attempt: Number(key.split('#')[1]) }))
  return { valid: true, reasons, attemptCount, missingOutcome, missingExitEvidence }
}

/**
 * 完整性判读（全枚举——设计文档 t2-r3-design.md §5）：
 * - 判读锚（r3 阻断 4a）：start/end 身份合法（schema/phase/runId:string）且二者
 *   同轮号；给 expectedRunId 时须与首尾完全一致——三者一致才可判读，任一不符
 *   =不完整。
 * - 不完整永不报 attempts 数（null）——含坏 end/未收口/锚不一致/账本缺失等
 *   全部形态（修复前会报 0/1——审核岗实证）；完整时 attempts=launch_attempt 行数。
 * - 行级校验（validateLedger）：截断/不可解析/schema 不属两事件/runId 与轮不符/
 *   缺 launchId 或 attempt/attempt 行缺 groupPhase/tMonoMs/孤立 outcome（无对应
 *   尝试行）/attempt 同键重复/outcome 三元重复——一律整本缺证。
 * - 附加字段：mode（round-start.mode——'execute'=执行轮）；missingOutcome（有尝试无
 *   任何 outcome）、missingExitEvidence（ok 而无 app-exit/app-exit-unconfirmed）仅
 *   在 complete 时为数组、否则 null（父层判缺证的对账面）。
 * - 外部轮（无 start 文件）永远不完整——记录归父层；其证据
 *   判读用 scanLedgerLaunches(路径, 锚)。
 */
export function summarizeRound(dir, expectedRunId = null) {
  const reasons = []
  let start = null
  let end = null
  try {
    start = JSON.parse(readFileSync(join(dir, ROUND_START_FILE), 'utf-8'))
  } catch {
    reasons.push('round-start 缺失或不可解析')
  }
  try {
    end = JSON.parse(readFileSync(join(dir, ROUND_END_FILE), 'utf-8'))
  } catch {
    reasons.push('round-end 缺失或不可解析')
  }
  const startOk = isPlainObject(start) && start.schema === LAUNCH_ROUND_SCHEMA && start.phase === 'start' && typeof start.runId === 'string'
  const endOk = isPlainObject(end) && end.schema === LAUNCH_ROUND_SCHEMA && end.phase === 'end' && typeof end.runId === 'string'
  if (start !== null && !startOk) reasons.push('round-start 身份不合法（schema/phase/runId）')
  if (end !== null && !endOk) reasons.push('round-end 身份不合法（schema/phase/runId）')
  let identityOk = false
  let roundRunId = null
  if (startOk && endOk) {
    if (start.runId !== end.runId) {
      reasons.push('start/end runId 不一致')
    } else if (expectedRunId !== null && expectedRunId !== undefined && expectedRunId !== start.runId) {
      reasons.push('锚与首/尾轮号不一致')
    } else {
      identityOk = true
      roundRunId = start.runId
    }
  }
  const mode = startOk === true && typeof start.mode === 'string' ? start.mode : null
  let raw = null
  try {
    raw = readFileSync(join(dir, ATTEMPTS_FILE), 'utf-8')
  } catch {
    reasons.push('账本缺失或不可读')
  }
  let verdict = null
  if (identityOk && raw !== null) {
    verdict = validateLedger(raw, roundRunId)
    reasons.push(...verdict.reasons)
  }
  const complete = identityOk && raw !== null && verdict !== null && verdict.valid
  return {
    complete,
    attempts: complete === true ? verdict.attemptCount : null,
    reasons,
    runId: startOk === true ? start.runId : null,
    status: endOk === true && typeof end.status === 'string' ? end.status : null,
    mode,
    missingOutcome: complete === true ? verdict.missingOutcome : null,
    missingExitEvidence: complete === true ? verdict.missingExitEvidence : null
  }
}

/**
 * 父层账本证据扫描（r3 阻断 6——写 round-end 之前取数）：只读账本、按
 * validateLedger 行级校验，锚=expectedRunId（父层自知轮号）。返回
 * { judgeable, reasons, attemptsCount, missingOutcome, missingExitEvidence }；
 * 账本缺失/不可读=不可判。用途：runner/global-setup 写 end 时把结果放
 * extra.launchEvidence——worker 被 SIGKILL 等缺证场景由仍存活的父层显式判定，
 * 不冒充已交付。
 */
export function scanLedgerLaunches(attemptsPath, expectedRunId) {
  let raw = null
  try {
    raw = readFileSync(attemptsPath, 'utf-8')
  } catch {
    return { judgeable: false, reasons: ['账本缺失或不可读'], attemptsCount: null, missingOutcome: null, missingExitEvidence: null }
  }
  const verdict = validateLedger(raw, expectedRunId)
  return { judgeable: verdict.valid, reasons: verdict.reasons, attemptsCount: verdict.attemptCount, missingOutcome: verdict.missingOutcome, missingExitEvidence: verdict.missingExitEvidence }
}

// ── 应用退出未确认册（r2 阻断 5＋r3 阻断 6；落点=证据词表域随 app-exit 行迁
//    本件——e2e-launch.ts 的 500 行预算靠迁出代码达成，语义不变） ──
const pendingAppExits = new Map()
let armedSink = null

/** 兑现即武装：记录待确认退出的逻辑启动（launchId→组相/attempt/缓存 PID）并绑定回写 sink */
export function armAppExitWatch(launchId, meta, sink) {
  pendingAppExits.set(launchId, meta)
  armedSink = sink
}

/** 应用退出已确认（启动器退出观察兑现时调用——清册防误标） */
export function disarmAppExitWatch(launchId) {
  pendingAppExits.delete(launchId)
}

/** 退出未确认的显式标记（轮收口终结器与定向自测共用；重复调用幂等——标记后清册） */
export function markPendingAppExitsUnconfirmed() {
  if (armedSink === null || pendingAppExits.size === 0) return
  const sink = armedSink
  for (const [launchId, meta] of pendingAppExits) {
    try {
      sink.writeOutcomeEvent({
        runId: sink.runId(),
        groupPhase: meta.groupPhase,
        attempt: meta.attempt,
        launchId,
        outcome: 'app-exit-unconfirmed',
        pid: meta.pid,
        durationMs: null,
        detail: 'worker 收口时应用退出未确认——退出状态缺证，不留静默'
      })
    } catch {
      // 收口期写失败不再上抛（进程退出路径）；end 仍如实呈现
    }
  }
  pendingAppExits.clear()
}

// ── app-exit 行 phase 词表（r3 阻断 6b＋r5 阻断 2——证据标注，非控制流） ──

/**
 * close() 调用起源的栈帧归属——帧文法实现（设计 $M/t2-r5-frame-grammar.md
 * §3–§4；r5 阻断 2 与回工阻断的两版启发式按本设计整替换，落盘词表与
 * classifyExitPhase 不变）。一次只消费整行、不在一行里搜子串：带 at 的行先剥
 * 前缀与行边空白；裸位置优先（可选 `async ` 前缀只剥一次，余下整体以绝对
 * POSIX/盘符紧根/UNC/file:///node: 根开始才交位置解析，成功或失败都不再从该
 * 行内部另找位置）；只有以 `)` 收尾的具名帧才按「描述 SP '(' 位置 ')'」从行尾
 * 括号平衡回扫取最外层候选，校验左侧完整调用描述（不含 ( ) / \ : 与控制字符；
 * 可含点号、空白、[as …]、<anonymous>、async、new、Unicode 名——描述只作结构
 * 验证，绝不按函数名归因）与 payload 整体位置。位置＝定位符 ':' 正整数行 ':'
 * 正整数列（从最右端取两组 ASCII 正十进制数，不从第一个冒号拆；仅合法 node:
 * 模块允许无坐标），定位符根白名单＝显式 file://（内建 URL 解析后按 pathname
 * 分段、逐段解码一次；query/fragment 不参与身份；拒绝凭据/端口/控制字符/
 * 反斜杠/不完整转义/解码出路径分隔符的段）、合法 node: 模块（一律 N 跳过）、
 * UNC（server+share+非空文件段；不支持 \\?\\ . 设备命名空间）、盘符紧根（盘符
 * 相对/盘根/尾分隔拒绝）、绝对 POSIX（不尾随 /、有最终非空文件段、拒控制字符；
 * 原生 POSIX 文件名里的 \ 不当 Windows 目录层级）；其余（<anonymous>/native/
 * index N/明示 eval 复合来源/data: 等生成或非白名单形态）＝无可归因位置。
 * 分类决策表：Ø/N/W 跳过且不清除已有证据；wrapper＝归一文件段后缀精确
 * tests/utils/e2e-launch.ts 或 tests/utils/e2e-launch-log.mjs 两件（不是
 * basename 子串，e2e-launch.ts.backup.js 不匹配）；platform＝node_modules 完整
 * 段接 playwright|playwright-core 并有后续文件，或接 @playwright/<非空包名>/
 * <文件…>（notnode_modules、playwright-extra 等不算）——计 sawPlatform 后继续
 * 扫；其他有效绝对文件位置立即 test（P 后出现的独立 T 仍优先）；耗尽未遇 T 按
 * 是否见过 P 分别返回 platform/unavailable，仅 N、W、Ø 推不出平台。一个帧解析
 * 失败只跳过该帧，不覆盖此前平台证据、不阻止接收后续测试帧。仅按字符扫帧：
 * 不做文件系统查询、不实探路径、不动态执行栈文本；不验证多行 message 或
 * prepareStackTrace 自定义文本的来源。可判范围硬边界（设计 §1）：指定
 * sourceURL 的生成位置显示为普通文件时按同一文件形态处理，不作磁盘认证。
 */
export function classifyCloseOrigin(stack) {
  if (typeof stack !== 'string') return 'unavailable'
  let sawPlatform = false

  // 位置解析（§3.2）：从最右端取两组 ASCII 正十进制数作行列，其余为定位符；
  // 仅合法 node: 模块允许无坐标；非法 node: 不回退成普通文件
  function parseLocation(loc) {
    if (loc === '') return null
    const coords = /:([1-9][0-9]*):([1-9][0-9]*)$/.exec(loc)
    if (!coords) return isNodeModule(loc) ? { kind: 'node' } : null
    const locator = loc.slice(0, loc.length - coords[0].length)
    if (locator === '') return null
    if (locator.startsWith('file://')) return fileUrlLocation(locator)
    if (locator.startsWith('node:')) return isNodeModule(locator) ? { kind: 'node' } : null
    if (locator.startsWith('\\\\') || locator.startsWith('//')) return uncLocation(locator)
    if (/^[A-Za-z]:[\\\/]/.test(locator)) return driveLocation(locator)
    if (locator.startsWith('/')) return posixLocation(locator)
    return null
  }

  // 合法 node: 模块：node: 后至少一个非空段（ASCII 字母数字 _ . -），可用 / 连接
  function isNodeModule(locator) {
    const rest = locator.slice(5)
    if (rest === '') return false
    return rest.split('/').every((seg) => /^[A-Za-z0-9_.-]+$/.test(seg))
  }

  // 文件路径共同收口：段数组非空，最终文件段非空且非 . / ..（不以 stat 或
  // 存在性计分；本地仅盘符指示符的空段数组在此拒绝——四轮审核 F13）
  function withFileSegments(segs) {
    if (segs.length === 0) return null
    const file = segs[segs.length - 1]
    if (file === '' || file === '.' || file === '..') return null
    return { kind: 'file', segs }
  }

  // 绝对 POSIX：单 / 根；拒控制字符与尾随 /；中段空段（//）拒绝——主控裁决
  // 2026-12-03：与 UNC 空段族及保守拒绝原则一致（五轮审核 N04）；\ 保持为文件
  // 字符（不作 Windows 层级）
  function posixLocation(locator) {
    if (/[\x00-\x1f\x7f]/.test(locator)) return null
    if (locator.endsWith('/')) return null
    const segs = locator.slice(1).split('/')
    if (segs.some((seg) => seg === '')) return null
    return withFileSegments(segs)
  }

  // Windows 盘符紧根（[A-Za-z]: 后紧跟 \ 或 /；盘符相对/盘根/尾分隔已在上游拒绝）
  function driveLocation(locator) {
    const norm = locator.replace(/\\/g, '/')
    if (norm.startsWith('//?/') || norm.startsWith('//./')) return null
    return withFileSegments(norm.slice(3).split('/'))
  }

  // UNC：剥双根标记后保留空段——先验证 server、share 与最终文件段均非空、
  // 无尾随目录分隔（尾分隔使末段为空——四轮审核 F10），再移除根成分识别包
  // （缺失 share 不先删空段「修好」——F11）
  function uncLocation(locator) {
    const norm = locator.replace(/\\/g, '/')
    if (norm.startsWith('//?/') || norm.startsWith('//./')) return null
    const segs = norm.slice(2).split('/')
    if (segs.length < 3) return null
    if (segs[0] === '' || segs[1] === '') return null
    return withFileSegments(segs.slice(2))
  }

  // 显式 file:// URL：先验控制字符/反斜杠/不完整转义（不依赖 URL 宽松容错）；
  // ① 原始路径校验前置（在 new URL() 点段规范化之前——五轮审核 N10–N12：
  // %2F/../、%5c/%2e%2e、%00/../ 会被规范化吞用）：剥 query/fragment 后按 /
  // 切原始段，逐原始段单次解码——拒绝编码分隔符（%2F/%5C 解码为 / \）、NUL/
  // 控制字符、原始或解码形的 ./.. 段与中段空段（//——主控裁决 2026-12-03：
  // 与 UNC 空段族及保守拒绝原则一致）；身份不看 query/fragment（N09 正对照）；
  // 解码恰一次——解码后为「%2F」字面文本不算分隔符、不再二次解码（N13 正对照）
  // ② URL 结构校验（authority/share/盘符/凭据/端口）与规范化后逐段解码校验
  // 保留为后置防线；空/localhost authority＝本地根（/C:/ 为盘符根，仅 /C:/
  // 不算文件），其余 authority 按 UNC（share+文件）
  function fileUrlLocation(locator) {
    if (/[\x00-\x1f\x7f\\]/.test(locator)) return null
    if (/%(?![0-9A-Fa-f]{2})/.test(locator)) return null
    let rawBreak = locator.indexOf('?')
    const hashAt = locator.indexOf('#')
    if (hashAt !== -1 && (rawBreak === -1 || hashAt < rawBreak)) rawBreak = hashAt
    if (rawBreak === -1) rawBreak = locator.length
    const rawRemainder = locator.slice(7, rawBreak)
    const rawSlash = rawRemainder.indexOf('/')
    if (rawSlash === -1) return null
    const rawSegs = rawRemainder.slice(rawSlash).split('/')
    for (let i = 1; i < rawSegs.length; i++) {
      const raw = rawSegs[i]
      if (raw === '' || raw === '.' || raw === '..') return null
      let decodedSeg
      try {
        decodedSeg = decodeURIComponent(raw)
      } catch {
        return null
      }
      if (/[\x00-\x1f\x7f\\\/]/.test(decodedSeg)) return null
      if (decodedSeg === '.' || decodedSeg === '..') return null
    }
    let url
    try {
      url = new URL(locator)
    } catch {
      return null
    }
    if (url.protocol !== 'file:') return null
    if (url.username !== '' || url.password !== '' || url.port !== '') return null
    if (!url.pathname.startsWith('/')) return null
    const decoded = []
    for (const seg of url.pathname.slice(1).split('/')) {
      let part
      try {
        part = decodeURIComponent(seg)
      } catch {
        return null
      }
      if (/[\x00-\x1f\x7f\\\/]/.test(part)) return null
      decoded.push(part)
    }
    const host = url.hostname
    if (host !== '' && host !== 'localhost') {
      // 非 localhost authority 按 UNC 语义：pathname 首段=share（四轮审核
      // F12——空 share/仅段数不查不得产生平台证据），其后须有文件段
      if (decoded.length < 2) return null
      if (decoded[0] === '') return null
      return withFileSegments(decoded.slice(1))
    }
    if (decoded.length > 0 && /^[A-Za-z]:$/.test(decoded[0])) return withFileSegments(decoded.slice(1))
    return withFileSegments(decoded)
  }

  // 整帧 → 位置（§3.1）：裸位置优先（可选 async 前缀只剥一次，余下须整体过
  // 根白名单；带根即交位置解析，不再从行内另找）；否则具名分支
  function frameLocation(frame) {
    if (frame.startsWith('async ')) {
      const rest = frame.slice(6)
      if (hasLocationRoot(rest)) return parseLocation(rest)
    } else if (hasLocationRoot(frame)) {
      return parseLocation(frame)
    }
    return namedFrameLocation(frame)
  }

  // 裸位置根白名单：file://、node:、UNC 双根、盘符紧根、绝对 POSIX 单根
  function hasLocationRoot(text) {
    return (
      text.startsWith('file://') ||
      text.startsWith('node:') ||
      text.startsWith('\\\\') ||
      text.startsWith('//') ||
      /^[A-Za-z]:[\\\/]/.test(text) ||
      (text.startsWith('/') && !text.startsWith('//'))
    )
  }

  // 具名帧：行尾向左括号平衡回扫，第一次回到 0 的 ( 为候选外开括号；( 前须
  // 水平空白，左侧＝完整调用描述（禁 ( ) / \ : 与控制字符），payload＝整体位置
  // （不在两端加空白、不猜测丢失的括号或列号；嵌套括号属于路径——payload 内
  // 平衡的 ( ) 不再拆解）
  function namedFrameLocation(frame) {
    if (!frame.endsWith(')')) return null
    let depth = 0
    let open = -1
    for (let i = frame.length - 1; i >= 0; i--) {
      const ch = frame[i]
      if (ch === ')') depth++
      else if (ch === '(') {
        depth--
        if (depth === 0) {
          open = i
          break
        }
      }
    }
    if (open <= 0) return null
    const before = frame[open - 1]
    if (before !== ' ' && before !== '\t') return null
    let descEnd = open - 1
    while (descEnd > 0 && (frame[descEnd - 1] === ' ' || frame[descEnd - 1] === '\t')) descEnd--
    const desc = frame.slice(0, descEnd)
    if (desc === '' || /[()\\/:]/.test(desc) || /[\x00-\x1f\x7f\r\n]/.test(desc)) return null
    return parseLocation(frame.slice(open + 1, frame.length - 1))
  }

  // 归一文件段后缀精确为本启动器/词表两件（不是 basename 子串——
  // e2e-launch.ts.backup.js 不匹配）
  function isOwnWrapper(segs) {
    const n = segs.length
    return (
      n >= 3 &&
      segs[n - 3] === 'tests' &&
      segs[n - 2] === 'utils' &&
      (segs[n - 1] === 'e2e-launch.ts' || segs[n - 1] === 'e2e-launch-log.mjs')
    )
  }

  // node_modules 完整段接 playwright|playwright-core 带后续文件，或接
  // @playwright/<非空包名>/<文件…>；notnode_modules、playwright-extra 等不算
  function isPlaywrightPackage(segs) {
    for (let i = 0; i < segs.length; i++) {
      if (segs[i] !== 'node_modules') continue
      const next = segs[i + 1]
      if ((next === 'playwright' || next === 'playwright-core') && i + 2 < segs.length) return true
      if (next === '@playwright' && i + 3 < segs.length && segs[i + 2] !== '') return true
    }
    return false
  }

  for (const rawLine of stack.split(/\r?\n/).slice(1)) {
    const at = /^[\t ]*at[\t ]+(.*)$/.exec(rawLine)
    if (!at) continue
    const frame = at[1].trim()
    if (frame === '') continue
    const location = frameLocation(frame)
    if (location === null || location.kind === 'node') continue
    if (isOwnWrapper(location.segs)) continue
    if (isPlaywrightPackage(location.segs)) {
      sawPlatform = true
      continue
    }
    return 'test'
  }
  return sawPlatform ? 'platform' : 'unavailable'
}

/**
 * app-exit 行 phase（信号优先）：killed=信号终止（崩溃/强杀同档如实）；
 * close=测试体显式关闭（close 起源=测试代码帧）；worker-teardown=平台收尾关闭
 * （close 已调用且栈可归因=全内核帧）；unknown=优雅退出但不可归因——两种输入
 * 落此：closeOrigin=null（无 close() 调用观测——r4 阻断 6，探针
 * A/t2-r4-probe6-teardown.log 实测 worker teardown 服务端关闭与显式关闭/应用
 * 自退共用同一客户端事件面）与 closeOrigin='unavailable'（close 已调用但无可
 * 归因帧——r5 阻断 2，stackTraceLimit=0 下首次 close 实测旧词表误记
 * worker-teardown）。来源不可归因即如实记未知，不冒认。
 */
export function classifyExitPhase(signal, closeOrigin) {
  if (signal !== null) return 'killed'
  if (closeOrigin === 'test') return 'close'
  if (closeOrigin === 'platform') return 'worker-teardown'
  return 'unknown'
}
