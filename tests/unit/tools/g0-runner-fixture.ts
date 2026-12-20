/**
 * [F-G0RECLAIM-01 G0.3] tests/unit/tools/g0-runner.test.ts 的夹具（同前缀拆件，
 * 无用例，vitest 不收集）。注入面全为内存假面：不触真实构建、真窗、宿主 PID 与
 * 实际槽位，不装配任何处置（回收未启用）。
 * - fakeDeps：fs／spawnSync／roundFactory／摘要假面。形状沿
 *   tests/unit/tools/history-e2e-runner.test.ts 的 w5 两格夹具（PW JSON 双层
 *   真实形状、账本 ok 行、逐题 t3-case-audit、RoundSummaryInput 快照）；两格 T2
 *   轮号互异（lr-w5-isolation／lr-w5-regular），错用邻格身份即判红。每次 PW 假
 *   启动按本格轮号覆写仓根 round-summary-input-latest.json（真实运行由子 CLI
 *   exit 摘要步覆写）。
 * - makeRoundSeam：deps.beginCellRound 假装配——记录 begin 入参与 finish 入参，
 *   按发生顺序写 begin:／finish:／finish-end: 事件（事件名:格）；形状非法的句柄
 *   原样交给 runner，不替它补字段。
 * - installConsoleProbe：把 runner 的「开始」「格判读」日志行转成 start:／
 *   judge-log: 事件并记下 judge 字段，另留存 console.error 行（收尾单报的落点）。
 */
import { vi } from 'vitest'
import type {
  HistoryE2ECellFinishReport,
  HistoryE2ECellRoundBegin,
  HistoryE2ECellRoundFinishInput,
  HistoryE2ECellRoundHandle,
  HistoryE2ERunnerDeps
} from '../../utils/history-e2e-runner-core.mjs'

export const RUN_ID = 'b1c2d3e4-5f60-4718-9a0c-0305e82c3309'
export const CELL_ISO = 'w5:isolation'
export const CELL_REG = 'w5:regular'
const W5_BASENAME = 'w5-topic-finalize-isolation.spec.ts'
const W5_SPEC = `tests/e2e/${W5_BASENAME}`
export const ISO_TITLE = 'W5 隔离真实入口全局定稿：清两侧零新 SQL、逐篇不清、失败可显式重试'
export const REG_TITLE_A = 'W5 常规默认启动真实窗口：零工作定稿对照＋逐篇按钮 R 不清全局→图主钮 S 清两侧＋七方法＋零旧写'
export const REG_TITLE_B = 'W5 常规显式 lineage 启动真实窗口：零工作定稿对照＋Ctrl+S 逐篇不清全局→图域快捷键 S 清两侧＋七方法＋零旧写'
const SNAPSHOT_PATH = '/repo/test-results/round-summary-input-latest.json'
const JUDGE_LINE = /^\[history-e2e 格判读 ([^\]]+)\]/
const START_LINE = /^\[history-e2e\] (\S+) 开始（/

type Phase = 'isolation' | 'regular'
export type MaybePromise<T> = T | Promise<T>

export function phaseOf(cell: string): Phase {
  return cell.endsWith(':isolation') ? 'isolation' : 'regular'
}
export function roundRunIdOf(phase: Phase): string {
  return `lr-w5-${phase}`
}
export function evidenceDirOf(cell: string): string {
  return `/repo/test-results/history-e2e/${RUN_ID}/${cell.replace(':', '-')}`
}
export function leafOf(cell: string): string {
  return `/repo/test-results/run-${RUN_ID}-${cell.replace(':', '-')}`
}
/** 路径形态归一化（win32 反斜杠 → 正斜杠）：runner 以 node:path 拼路径，Windows
 *  CI 上产物含 `\`；假 fs 表键与断言统一为正斜杠形态再比对。 */
export function normPath(p: string): string {
  return p.split('\\').join('/')
}

export interface SpawnCall {
  cmd: string
  args: string[]
  env: Record<string, string | undefined>
}
export interface FakeState {
  files: Map<string, string>
  spawnCalls: SpawnCall[]
  /** 逐次 PW 调用的子码（按调用序消费；用尽=0）；null=以信号终止（pwSignalByIndex 同位） */
  pwStatusByIndex: Array<number | null>
  pwSignalByIndex: string[]
  /** 注入面事件（事件名:格），按发生顺序——核 begin/spawn/endRound/取件/判读/finish 时序 */
  events: string[]
  /** 设即让 PW 假启动同步抛出该异常（模拟 spawnSync 抛错，如 cwd 或参数非法） */
  spawnThrows: Error | null
  /** console.error 行（begin 故障与收尾单报的落点） */
  consoleErrors: string[]
  /** 「格判读」日志行的 judge 字段（not_run=未调 judge；pass／red=原判读结果） */
  judges: Array<{ cell: string; judge: string }>
}

export function freshState(): FakeState {
  return { files: new Map(), spawnCalls: [], pwStatusByIndex: [], pwSignalByIndex: [], events: [], spawnThrows: null, consoleErrors: [], judges: [] }
}

function base64Of(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf-8').toString('base64')
}

function auditAttachment(caseId: string, phase: Phase, launchId: string): unknown {
  return {
    name: 't3-case-audit',
    contentType: 'application/json',
    body: base64Of({
      schema: 't3-case-audit/1',
      caseId,
      retry: 0,
      sealed: true,
      violations: [],
      attempts: launchId === ''
        ? []
        : [{ channel: 't2', runId: 'g0-slot', attemptId: `att-${launchId}`, exit: { code: 0, signal: null }, sealed: true, nativeCalls: 0, ledgerRunId: roundRunIdOf(phase), launchId, attempt: 1 }]
    })
  }
}

/** 真实双层形状（t3-rw smoke.json 实证）：聚合 tests[].status=expected/skipped，
 *  终态 results[].status=passed/skipped＋retry=0。 */
function specOf(id: string, title: string, tags: string[], resultStatus: 'passed' | 'skipped', phase: Phase, launchId: string): unknown {
  return {
    title,
    ok: resultStatus === 'passed',
    tags,
    id,
    file: W5_BASENAME,
    line: 1,
    column: 1,
    tests: [{
      timeout: 90000,
      annotations: [],
      expectedStatus: 'passed',
      projectId: 'app',
      projectName: 'app',
      status: resultStatus === 'passed' ? 'expected' : 'skipped',
      results: [{
        workerIndex: 0,
        parallelIndex: 0,
        status: resultStatus,
        duration: 1,
        retry: 0,
        startTime: '2026-12-05T00:00:00.000Z',
        annotations: [],
        attachments: [auditAttachment(id, phase, launchId)],
        stdout: [],
        stderr: [],
        errors: []
      }]
    }]
  }
}

function reportOf(projectOutputDir: string, phase: Phase): unknown {
  const specs = phase === 'isolation'
    ? [specOf('case-iso', ISO_TITLE, ['history-isolation'], 'passed', phase, 'w1-L1'), specOf('case-reg-a', REG_TITLE_A, ['history-regular'], 'skipped', phase, ''), specOf('case-reg-b', REG_TITLE_B, ['history-regular'], 'skipped', phase, '')]
    : [specOf('case-iso', ISO_TITLE, ['history-isolation'], 'skipped', phase, ''), specOf('case-reg-a', REG_TITLE_A, ['history-regular'], 'passed', phase, 'w1-L2'), specOf('case-reg-b', REG_TITLE_B, ['history-regular'], 'passed', phase, 'w1-L3')]
  return {
    config: { rootDir: '/repo/tests/e2e', projects: [{ name: 'app', outputDir: projectOutputDir }, { name: 'probe', outputDir: projectOutputDir }] },
    suites: [{ title: W5_BASENAME, file: W5_BASENAME, column: 0, line: 0, specs }],
    errors: [],
    stats: {}
  }
}

function ledgerLine(phase: Phase, extra: Record<string, unknown>): string {
  return `${JSON.stringify({ schema: 'x', writtenAt: '2026-12-05T00:00:00.000Z', runId: roundRunIdOf(phase), groupPhase: 'w5', ...extra })}\n`
}

/** 账本原文；withOk=false 只删 ok 行（attempt 与 app-exit 行留档）——逐题首窗判据红 */
export function ledgerRawOf(phase: Phase, withOk = true): string {
  const launchIds = phase === 'isolation' ? ['w1-L1'] : ['w1-L2', 'w1-L3']
  const lines: string[] = []
  for (const launchId of launchIds) {
    lines.push(ledgerLine(phase, { schema: 'synapse-launch-attempt/1', launchId, attempt: 1, tMonoMs: 1 }))
    if (withOk) lines.push(ledgerLine(phase, { schema: 'synapse-launch-outcome/1', launchId, attempt: 1, outcome: 'ok', pid: 1, durationMs: 5 }))
    lines.push(ledgerLine(phase, { schema: 'synapse-launch-outcome/1', launchId, attempt: 1, outcome: 'app-exit', pid: 1, durationMs: null, phase: 'close', exit: { code: 0, signal: null } }))
  }
  return lines.join('')
}

/** 外部父轮收口夹具：RoundSummaryInput 快照（reporter exit 摘要步落盘的活观测
 *  形状——records 与 pw.json 夹具同构；PW_RUN_STAMP=父层预置值透传）。 */
function roundSummaryInput(phase: Phase): Record<string, unknown> {
  const mk = (testId: string, status: string) => ({
    runId: roundRunIdOf(phase),
    platform: 'linux',
    group: `history-w5-${phase}`,
    project: 'app',
    testId,
    titlePath: [testId],
    file: W5_SPEC,
    repeatEachIndex: 0,
    retry: 0,
    expectedStatus: 'passed',
    status,
    error: null,
    errors: [],
    steps: [],
    attachments: []
  })
  return {
    sawTestEnd: true,
    runId: roundRunIdOf(phase),
    platform: 'linux',
    pwRunStamp: `${RUN_ID}-w5-${phase}`,
    groups: [`history-w5-${phase}`],
    cliStatus: 'passed',
    cliExitCode: 77,
    roundEndExitCode: 88,
    records: phase === 'isolation'
      ? [mk('case-iso', 'passed'), mk('case-reg-a', 'skipped'), mk('case-reg-b', 'skipped')]
      : [mk('case-iso', 'skipped'), mk('case-reg-a', 'passed'), mk('case-reg-b', 'passed')],
    collectedCaseKeys: ['app|case-iso|0', 'app|case-reg-a|0', 'app|case-reg-b|0'],
    launchDir: '/stale/launch-dir-not-this-cell',
    firstFailures: { expected: 1, archived: 1, attachmentBytes: 10, capBytes: 262144, archivePath: null, archiveErrors: [] }
  }
}

/** 预置两格证据（pw.json＋账本）；withoutOk 列出的格删账本 ok 行→该格判读红而子码零 */
export function seedCells(state: FakeState, opts: { withoutOk?: string[] } = {}): void {
  for (const cell of [CELL_ISO, CELL_REG]) {
    const phase = phaseOf(cell)
    state.files.set(`${evidenceDirOf(cell)}/pw.json`, JSON.stringify(reportOf(leafOf(cell), phase)))
    state.files.set(`${evidenceDirOf(cell)}/launch-attempts.jsonl`, ledgerRawOf(phase, !opts.withoutOk?.includes(cell)))
  }
}

const ROUND_SUMMARY_OK = { complete: true, attempts: 1, reasons: [], status: 'ok', mode: 'execute', missingOutcome: [], missingExitEvidence: [] }
const SCAN_OK = { judgeable: true, reasons: [], attemptsCount: 1, missingOutcome: [], missingExitEvidence: [] }

export interface DepsOptions {
  occupiedRoot?: string | null
  onCellEvidence?: HistoryE2ERunnerDeps['onCellEvidence']
}

/** 假 fs＋假子进程＋假执行轮；事件=spawn:/endRound:/summary:/evidence:＋格 */
export function fakeDeps(state: FakeState, opts: DepsOptions = {}): HistoryE2ERunnerDeps {
  const occupiedRoot = opts.occupiedRoot ?? null
  return {
    fs: {
      mkdirSync(path) {
        if (occupiedRoot !== null && normPath(path) === normPath(occupiedRoot)) {
          const e = new Error('EEXIST') as NodeJS.ErrnoException
          e.code = 'EEXIST'
          throw e
        }
      },
      existsSync(path) {
        // 构建产物布局与 electron.vite.config.ts 实际产物一致（preload=index.cjs）
        const n = normPath(path)
        if (n.endsWith('main/index.js') || n.endsWith('preload/index.cjs') || n.endsWith('renderer/index.html')) return true
        return state.files.has(n)
      },
      writeFileSync(path, data) {
        state.files.set(normPath(path), data)
      },
      readFileSync(path) {
        const content = state.files.get(normPath(path))
        if (content === undefined) throw new Error(`fake fs: missing ${path}`)
        return content
      }
    },
    spawnSync(cmd, args, spawnOpts) {
      const env = spawnOpts.env ?? {}
      state.spawnCalls.push({ cmd, args, env })
      const cell = env.SYNAPSE_HISTORY_E2E_CELL
      if (cell === undefined) return { status: 0, signal: null }
      state.events.push(`spawn:${cell}`)
      if (state.spawnThrows !== null) throw state.spawnThrows
      // 子 CLI exit 摘要步：按本格轮号覆写仓根快照（后格覆盖前格）
      state.files.set(SNAPSHOT_PATH, JSON.stringify(roundSummaryInput(phaseOf(cell))))
      const next = state.pwStatusByIndex.shift()
      if (next === null) return { status: null, signal: state.pwSignalByIndex.shift() ?? 'SIGKILL' }
      return { status: next ?? 0, signal: null }
    },
    roundFactory({ label }) {
      // label=history-<组>-<档>（runner 的 roundFactory 入参）；格=组:档
      const cell = label.replace(/^history-(w5)-/, '$1:')
      const dir = evidenceDirOf(cell)
      return {
        runId: () => roundRunIdOf(phaseOf(cell)),
        dir,
        attemptsPath: `${dir}/launch-attempts.jsonl`,
        endRound(status: string, extra: Record<string, unknown> = {}) {
          state.events.push(`endRound:${cell}`)
          state.files.set(`${dir}/round-end.json`, JSON.stringify({ schema: 'synapse-launch-round/1', phase: 'end', runId: roundRunIdOf(phaseOf(cell)), status, endedAt: '2026-12-05T00:00:00.000Z', ...extra }))
          return { ok: true }
        }
      }
    },
    summarizeRound: () => ROUND_SUMMARY_OK,
    scanLedger: () => SCAN_OK,
    writeRoundSummaryFileSync(path, summary) {
      const n = normPath(path)
      state.files.set(n, JSON.stringify(summary, null, 2))
      const cell = [CELL_ISO, CELL_REG].find((c) => n === `${evidenceDirOf(c)}/round-summary-latest.json`)
      if (cell !== undefined) state.events.push(`summary:${cell}`)
    },
    makeRunId: () => RUN_ID,
    ...(opts.onCellEvidence === undefined ? {} : {
      onCellEvidence: (ctx) => {
        state.events.push(`evidence:${ctx.cell}`)
        opts.onCellEvidence?.(ctx)
      }
    })
  }
}

/** PW 调用（带历史格选择变量的 spawn）；构建调用不带 */
export function pwSpawns(state: FakeState): SpawnCall[] {
  return state.spawnCalls.filter((c) => c.env.SYNAPSE_HISTORY_E2E_CELL !== undefined)
}

export interface RoundSeam {
  deps: Pick<HistoryE2ERunnerDeps, 'beginCellRound'>
  begins: HistoryE2ECellRoundBegin[]
  finishes: HistoryE2ECellRoundFinishInput[]
}
export interface RoundSeamOptions {
  /** 缺省=同步返回 { callId: `call-<格>`, finish } */
  begin?: (cell: string) => MaybePromise<HistoryE2ECellRoundHandle>
  /** 缺省=父层确认原件已保全（{ unsafeToContinue: false }） */
  finish?: (cell: string) => MaybePromise<HistoryE2ECellFinishReport>
}

export const finishSafe = (): HistoryE2ECellFinishReport => ({ unsafeToContinue: false })

function isPromise<T>(value: MaybePromise<T>): value is Promise<T> {
  return typeof (value as Promise<T> | undefined)?.then === 'function'
}

/** 句柄形状合法才包一层记录；形状非法的句柄原样交给 runner——是否算启动前故障由
 *  runner 判定（本夹具不替它补 finish 或 callId）。 */
function isHandleShaped(handle: HistoryE2ECellRoundHandle): boolean {
  return handle !== null && typeof handle === 'object' && typeof handle.callId === 'string' && handle.callId !== '' && typeof handle.finish === 'function'
}

/** deps.beginCellRound 假装配：begin 记入参与 begin: 事件；finish 按句柄所属的格记
 *  finish:／finish-end: 事件并入参（错用邻格句柄即事件串格；finish 自身抛错时无
 *  finish-end 事件）。 */
export function makeRoundSeam(state: FakeState, opts: RoundSeamOptions = {}): RoundSeam {
  const seam: RoundSeam = { deps: {}, begins: [], finishes: [] }
  const finishOf = opts.finish ?? (() => finishSafe())
  const wrap = (cell: string, handle: HistoryE2ECellRoundHandle): HistoryE2ECellRoundHandle => {
    if (!isHandleShaped(handle)) return handle
    return {
      callId: handle.callId,
      finish(input) {
        state.events.push(`finish:${cell}`)
        seam.finishes.push(input)
        const returned = handle.finish(input)
        if (isPromise(returned)) {
          return Promise.resolve(returned).then((report) => {
            state.events.push(`finish-end:${cell}`)
            return report
          })
        }
        state.events.push(`finish-end:${cell}`)
        return returned
      }
    }
  }
  seam.deps.beginCellRound = (begin) => {
    state.events.push(`begin:${begin.cell}`)
    seam.begins.push(begin)
    const handle: MaybePromise<HistoryE2ECellRoundHandle> = opts.begin === undefined
      ? { callId: `call-${begin.cell}`, finish: () => finishOf(begin.cell) }
      : opts.begin(begin.cell)
    return isPromise(handle) ? Promise.resolve(handle).then((h) => wrap(begin.cell, h)) : wrap(begin.cell, handle)
  }
  return seam
}

/** 从「[history-e2e 格判读 <格>] {json}」行取 judge 字段 */
function readLoggedJudge(line: string): string {
  try {
    const judge = (JSON.parse(line.slice(line.indexOf('] ') + 2)) as { judge?: unknown }).judge
    return typeof judge === 'string' ? judge : `非字符串:${String(judge)}`
  } catch {
    return '不可解析'
  }
}

/** 把 runner 的「开始」「格判读」console.log 行转成 start:／judge-log: 事件，并留存
 *  console.error 行。返回还原函数（用毕还原）。 */
export function installConsoleProbe(state: FakeState): () => void {
  const log = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    const first = args[0]
    if (typeof first !== 'string') return
    const judged = JUDGE_LINE.exec(first)
    if (judged?.[1] !== undefined) {
      state.events.push(`judge-log:${judged[1]}`)
      state.judges.push({ cell: judged[1], judge: readLoggedJudge(first) })
    }
    const started = START_LINE.exec(first)
    if (started?.[1] !== undefined) state.events.push(`start:${started[1]}`)
  })
  const error = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    state.consoleErrors.push(args.map(String).join(' '))
  })
  return () => {
    log.mockRestore()
    error.mockRestore()
  }
}
