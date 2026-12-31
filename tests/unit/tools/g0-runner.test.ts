/**
 * [F-G0RECLAIM-01 G0.3] 历史每格父层收尾接缝（tests/utils/history-e2e-runner-core.mjs
 * 的 deps.beginCellRound／handle.finish）。只用注入缝与内存假面（夹具=
 * ./g0-runner-fixture）：不触真实构建、真窗、宿主 PID 与实际槽位；回收未启用，
 * 本件不装配任何处置。
 *
 * 锁定合约（计划「G0.3 普通轮和历史每格共用父层收尾」历史侧）：
 * - 顺序：证据目录、输出叶与执行轮就绪之后、spawn 之前 begin（入参=本格身份＋
 *   原命令 [cmd, ...args]）；endRound→父摘要→同步 CI 取件→原判读各保持原时机；
 *   最终格结果取得后、返回或启动下一格之前等待同一句柄的 finish（同步或同值
 *   Promise 均等兑现）。
 * - 子环境：cleanEnv 后只多 SYNAPSE_E2E_CALL_ID=<callId>；父层同名字段与轮次
 *   凭据不得成为本格凭据（未装配时该变量缺席），桌面／显示／语言变量保留。
 * - 原码：子码非零保留原值且 judge=not_run（不调判读）；子码零只跑一次原判读，
 *   红=10；收尾故障单列 finishReports，不改格结果；格流程异常先收尾再原样上抛。
 * - 续启门：唯一原件仍可能被覆盖（unsafeToContinue=true，或收尾抛错／拒绝／返回
 *   形状非法而无法确认）时，仅本格通过且有下一格才阻止后续启动——已过格保持
 *   通过、组码 1、未启动格记 notRun；末格与失败格原码不变。
 * - begin 故障=启动前证据目录故障（code 1）：本格零启动、无 finish 调用，本格
 *   及其后各格记未运行。
 */
import { describe, expect, it } from 'vitest'
import { runHistoryE2E } from '../../utils/history-e2e-runner-core.mjs'
import type {
  HistoryE2ECellFinishReport,
  HistoryE2ECellRoundHandle,
  HistoryE2ECellRunOutcome,
  HistoryE2ERunResult
} from '../../utils/history-e2e-runner-core.mjs'
import {
  CELL_ISO,
  CELL_REG,
  ISO_TITLE,
  RUN_ID,
  evidenceDirOf,
  fakeDeps,
  finishSafe,
  freshState,
  installConsoleProbe,
  leafOf,
  makeRoundSeam,
  normPath,
  phaseOf,
  pwSpawns,
  roundRunIdOf,
  seedCells,
  type FakeState,
  type MaybePromise,
  type RoundSeam
} from './g0-runner-fixture'

type Env = Record<string, string | undefined>
type RunOptions = Parameters<typeof fakeDeps>[1] & { env?: Env }

async function runAll(state: FakeState, seam: RoundSeam | null = null, opts: RunOptions = {}): Promise<HistoryE2ERunResult> {
  return runHistoryE2E({
    groupArg: 'w5',
    repoRoot: '/repo',
    env: opts.env ?? { PATH: '/bin', HOME: '/x' },
    platform: 'linux',
    deps: { ...fakeDeps(state, opts), ...(seam === null ? {} : seam.deps) }
  })
}

/** 某格的事件序列（去格后缀），按发生顺序 */
function timeline(state: FakeState, cell: string): string[] {
  return state.events.filter((e) => e.endsWith(`:${cell}`)).map((e) => e.slice(0, -cell.length - 1))
}

function at(state: FakeState, event: string): number {
  const index = state.events.indexOf(event)
  expect(index, `缺事件 ${event}；实际序列=${state.events.join(' > ')}`).toBeGreaterThanOrEqual(0)
  return index
}

function only<T>(items: readonly T[]): T {
  if (items.length !== 1) throw new Error(`期望恰一项，实际 ${items.length}`)
  return items[0] as T
}

/** 装上日志探针跑 w5 两格（用毕还原 console） */
async function runProbed(state: FakeState, seam: RoundSeam | null = null, opts: RunOptions = {}): Promise<HistoryE2ERunResult> {
  const restore = installConsoleProbe(state)
  try {
    return await runAll(state, seam, opts)
  } finally {
    restore()
  }
}

/** 已启动格的事件时序（通过、判读红、子码非零三路同形）：建轮→开始→启动→轮
 *  end→父摘要→CI 取件→「格判读」日志行→收尾调用→收尾兑现。子码非零时该日志行
 *  记 judge=not_run（未调 judge，见 state.judges），收尾仍在取件之后。 */
const CELL_TIMELINE = ['begin', 'start', 'spawn', 'endRound', 'summary', 'evidence', 'judge-log', 'finish', 'finish-end']
const PASSED_ISO = expect.objectContaining({ cell: CELL_ISO, ok: true })

describe('G0.3 历史每格：建轮时机、入参与子环境', () => {
  it('spawn 之前先建轮：begin 收到本格身份与原命令，两格各一次、不串格；上一格收尾兑现后才为下一格建轮', async () => {
    const state = freshState()
    seedCells(state)
    const seam = makeRoundSeam(state)
    const result = await runProbed(state, seam, { onCellEvidence: () => {} })
    expect(result.ok, JSON.stringify(result)).toBe(true)
    expect(seam.begins.map((b) => b.cell)).toEqual([CELL_ISO, CELL_REG])
    for (const begin of seam.begins) {
      const spawn = only(pwSpawns(state).filter((c) => c.env.SYNAPSE_HISTORY_E2E_CELL === begin.cell))
      // 原命令=runner 实际 spawn 的同一 [cmd, ...args]（Linux 经显示包装）
      expect(begin.command).toEqual([spawn.cmd, ...spawn.args])
      expect(begin.repoRoot).toBe('/repo')
      expect(begin.runId).toBe(RUN_ID)
      expect(normPath(begin.leafAbs)).toBe(leafOf(begin.cell))
      expect(normPath(begin.evidenceDir)).toBe(evidenceDirOf(begin.cell))
      expect(normPath(begin.roundDir)).toBe(evidenceDirOf(begin.cell))
      expect(begin.t2RunId).toBe(roundRunIdOf(phaseOf(begin.cell)))
      expect(begin.command[0]).toBe('bash')
      expect(normPath(String(begin.command[1])).endsWith('/scripts/run-e2e-1024.sh')).toBe(true)
      expect(normPath(String(begin.command.at(-1)))).toContain('first-failure-reporter')
    }
    expect(at(state, `begin:${CELL_ISO}`)).toBeLessThan(at(state, `start:${CELL_ISO}`))
    expect(at(state, `start:${CELL_ISO}`)).toBeLessThan(at(state, `spawn:${CELL_ISO}`))
    expect(at(state, `finish-end:${CELL_ISO}`)).toBeLessThan(at(state, `begin:${CELL_REG}`))
  })

  it('子环境只多 SYNAPSE_E2E_CALL_ID=callId：父层伪造的同名字段与轮次凭据不成为本格凭据，桌面变量保留；未装配时该变量缺席', async () => {
    const polluted: Env = {
      PATH: '/bin',
      HOME: '/home/x',
      LANG: 'zh_CN.UTF-8',
      DISPLAY: ':99',
      XDG_RUNTIME_DIR: '/run/user/1000',
      SYNAPSE_E2E_CALL_ID: 'forged-parent-call',
      SYNAPSE_G0_ROOT: '/g0root',
      SYNAPSE_G0_RUN_ID: 'g0run',
      SYNAPSE_G0_NONCE: 'nonce',
      SYNAPSE_CI_E2E_EVIDENCE_STAGING: '/staging',
      CI: '1'
    }
    const state = freshState()
    seedCells(state)
    const seam = makeRoundSeam(state, { begin: (cell) => ({ callId: `issued-${cell}`, finish: () => finishSafe() }) })
    const result = await runAll(state, seam, { env: polluted })
    expect(result.ok, JSON.stringify(result)).toBe(true)
    const pws = pwSpawns(state)
    expect(pws.map((p) => p.env.SYNAPSE_E2E_CALL_ID)).toEqual([`issued-${CELL_ISO}`, `issued-${CELL_REG}`])
    for (const pw of pws) {
      expect(pw.env.SYNAPSE_G0_ROOT).toBeUndefined()
      expect(pw.env.SYNAPSE_G0_RUN_ID).toBeUndefined()
      expect(pw.env.SYNAPSE_G0_NONCE).toBeUndefined()
      expect(pw.env.SYNAPSE_CI_E2E_EVIDENCE_STAGING).toBeUndefined()
      expect(pw.env.CI).toBeUndefined()
      expect(pw.env.LANG).toBe('zh_CN.UTF-8')
      expect(pw.env.DISPLAY).toBe(':99')
      expect(pw.env.XDG_RUNTIME_DIR).toBe('/run/user/1000')
    }
    for (const build of state.spawnCalls.filter((c) => c.env.SYNAPSE_HISTORY_E2E_CELL === undefined)) {
      expect(build.env.SYNAPSE_E2E_CALL_ID).toBeUndefined()
    }
    // 未装配 beginCellRound：父层同名字段被剥离，不得成为本格凭据
    const bare = freshState()
    seedCells(bare)
    const bareResult = await runAll(bare, null, { env: polluted })
    expect(bareResult.ok, JSON.stringify(bareResult)).toBe(true)
    for (const pw of pwSpawns(bare)) expect(pw.env.SYNAPSE_E2E_CALL_ID).toBeUndefined()
  })

  it('begin 返回 Promise（同值）：兑现并取得 callId 之后才启动', async () => {
    const state = freshState()
    seedCells(state)
    let release: (handle: HistoryE2ECellRoundHandle) => void = () => {}
    const seam = makeRoundSeam(state, {
      begin: (cell) => (cell === CELL_ISO
        ? new Promise<HistoryE2ECellRoundHandle>((resolve) => { release = resolve })
        : { callId: 'call-regular', finish: () => finishSafe() })
    })
    const running = runAll(state, seam)
    await new Promise((resolve) => setTimeout(resolve, 0))
    // 未兑现：建轮已进入、零启动
    expect(state.events).toEqual([`begin:${CELL_ISO}`])
    release({ callId: 'call-isolation', finish: () => finishSafe() })
    const result = await running
    expect(result.ok, JSON.stringify(result)).toBe(true)
    expect(pwSpawns(state).map((p) => p.env.SYNAPSE_E2E_CALL_ID)).toEqual(['call-isolation', 'call-regular'])
  })

  const beginFaults: Array<[string, () => MaybePromise<HistoryE2ECellRoundHandle>]> = [
    ['抛错', () => { throw new Error('archive root unavailable') }],
    ['拒绝', () => Promise.reject(new Error('archive root rejected'))],
    ['返回缺 callId', () => ({ finish: () => finishSafe() }) as unknown as HistoryE2ECellRoundHandle],
    ['返回缺 finish', () => ({ callId: 'c1' }) as unknown as HistoryE2ECellRoundHandle]
  ]
  it.each(beginFaults)('begin %s：启动前证据目录故障 code 1——本格零启动、无 finish，已过格保持通过，本格及其后记未运行', async (_label, beginOf) => {
    const state = freshState()
    seedCells(state)
    const seam = makeRoundSeam(state, {
      begin: (cell) => (cell === CELL_REG ? beginOf() : { callId: `call-${cell}`, finish: () => finishSafe() })
    })
    const result = await runProbed(state, seam)
    expect(result.ok).toBe(false)
    expect(result.code).toBe(1)
    expect(result.cell).toBe(CELL_REG)
    expect(result.notRun).toEqual([CELL_REG])
    expect(result.results).toEqual([PASSED_ISO])
    expect(pwSpawns(state).map((p) => p.env.SYNAPSE_HISTORY_E2E_CELL)).toEqual([CELL_ISO])
    expect(seam.begins.map((b) => b.cell)).toEqual([CELL_ISO, CELL_REG])
    // 无句柄不产生 finish：上一格收尾照常恰一次，本格零次
    expect(seam.finishes.map((f) => (f.result as HistoryE2ECellRunOutcome).cell)).toEqual([CELL_ISO])
    expect(timeline(state, CELL_REG)).toEqual(['begin'])
    expect(result.reasons?.join('\n')).toContain('启动前证据目录故障')
    expect(result.finishReports).toEqual([])
  })

  it('首格启动前故障：begin 抛错→code 1 且计划格全部未运行；既有输出叶已存在→仍 code 4 且不建轮', async () => {
    const state = freshState()
    seedCells(state)
    const seam = makeRoundSeam(state, { begin: () => { throw new Error('evidence dir not writable') } })
    const result = await runProbed(state, seam)
    expect(result.ok).toBe(false)
    expect(result.code).toBe(1)
    expect(result.cell).toBe(CELL_ISO)
    expect(result.notRun).toEqual([CELL_ISO, CELL_REG])
    expect(result.results).toEqual([])
    expect(pwSpawns(state)).toHaveLength(0)
    expect(seam.finishes).toEqual([])
    expect(result.reasons?.join('\n')).toContain('evidence dir not writable')
    // 既有启动前故障（输出叶已存在）先于建轮：原码 4 不变，零建轮
    const occupied = freshState()
    seedCells(occupied)
    occupied.files.set(leafOf(CELL_ISO), 'occupied')
    const occupiedSeam = makeRoundSeam(occupied)
    const occupiedResult = await runAll(occupied, occupiedSeam)
    expect(occupiedResult.ok).toBe(false)
    expect(occupiedResult.code).toBe(4)
    expect(occupiedSeam.begins).toEqual([])
    expect(occupiedSeam.finishes).toEqual([])
  })
})

describe('G0.3 历史每格：收尾时机与入参', () => {
  it('收尾晚于 endRound、父摘要、同步 CI 取件与原判读，早于下一格建轮：每格恰一次且用本格句柄', async () => {
    const state = freshState()
    seedCells(state)
    const seam = makeRoundSeam(state)
    const result = await runProbed(state, seam, { onCellEvidence: () => {} })
    expect(result.ok, JSON.stringify(result)).toBe(true)
    expect(timeline(state, CELL_ISO)).toEqual(CELL_TIMELINE)
    expect(timeline(state, CELL_REG)).toEqual(CELL_TIMELINE)
    expect(state.judges).toEqual([{ cell: CELL_ISO, judge: 'pass' }, { cell: CELL_REG, judge: 'pass' }])
    expect(seam.finishes.map((f) => f.judge)).toEqual(['pass', 'pass'])
    for (const [index, input] of seam.finishes.entries()) {
      // result=原格结果（同一格、已通过、本格证据目录）；句柄与入参属同一格
      const outcome = input.result as HistoryE2ECellRunOutcome
      expect(outcome.ok).toBe(true)
      expect(outcome.cell).toBe(seam.begins[index]?.cell)
      expect(normPath(outcome.evidenceDir)).toBe(evidenceDirOf(seam.begins[index]?.cell ?? ''))
      expect(input.childStatus).toBe(0)
      expect(input.signal).toBe(null)
      expect(input.judge).toBe('pass')
    }
    expect(seam.finishes).toHaveLength(2)
    expect(at(state, `finish-end:${CELL_ISO}`)).toBeLessThan(at(state, `begin:${CELL_REG}`))
  })

  const childFailures: Array<[string, number | null, string[], number]> = [
    ['子码 23', 23, [], 23],
    ['信号终止', null, ['SIGKILL'], 1]
  ]
  it.each(childFailures)('%s：保留原返回码、judge=not_run 且不调判读；finish 仍在 CI 取件之后调用，不再为下一格建轮', async (_label, status, signals, expectedCode) => {
    const state = freshState()
    seedCells(state)
    state.pwStatusByIndex = [status]
    state.pwSignalByIndex = signals
    const seam = makeRoundSeam(state)
    const result = await runProbed(state, seam, { onCellEvidence: () => {} })
    expect(result.ok).toBe(false)
    expect(result.code).toBe(expectedCode)
    expect(result.childStatus).toBe(status)
    expect(timeline(state, CELL_ISO)).toEqual(CELL_TIMELINE)
    // 「格判读」行只记 not_run 与子码——judge 未被调用
    expect(state.judges).toEqual([{ cell: CELL_ISO, judge: 'not_run' }])
    expect(pwSpawns(state)).toHaveLength(1)
    expect(seam.begins).toHaveLength(1)
    const input = only(seam.finishes)
    expect(input.childStatus).toBe(status)
    expect(input.signal).toBe(status === null ? 'SIGKILL' : null)
    expect(input.judge).toBe('not_run')
    const outcome = input.result as HistoryE2ECellRunOutcome
    expect(outcome.ok).toBe(false)
    expect(outcome.code).toBe(expectedCode)
    expect(outcome.cell).toBe(CELL_ISO)
    expect(result.finishReports).toEqual([])
  })

  it('子码零而判读红（账本缺 ok 行）：code 10，finish 得 judge=red、childStatus=0 与原格结果（含首败标题）', async () => {
    const state = freshState()
    seedCells(state, { withoutOk: [CELL_ISO] })
    const seam = makeRoundSeam(state)
    const result = await runProbed(state, seam, { onCellEvidence: () => {} })
    expect(result.ok).toBe(false)
    expect(result.code).toBe(10)
    expect(result.childStatus).toBe(0)
    expect(result.failingTitles).toContain(ISO_TITLE)
    expect(state.judges).toEqual([{ cell: CELL_ISO, judge: 'red' }])
    expect(timeline(state, CELL_ISO)).toEqual(CELL_TIMELINE)
    const input = only(seam.finishes)
    expect(input.judge).toBe('red')
    expect(input.childStatus).toBe(0)
    const outcome = input.result as HistoryE2ECellRunOutcome
    expect(outcome.code).toBe(10)
    expect(outcome.failingTitles).toContain(ISO_TITLE)
    expect(pwSpawns(state)).toHaveLength(1)
  })

  it('finish 返回 Promise：兑现之前不建轮、不启动下一格', async () => {
    const state = freshState()
    seedCells(state)
    const seam = makeRoundSeam(state, {
      finish: (cell) => (cell === CELL_ISO
        ? new Promise<HistoryE2ECellFinishReport>((resolve) => setTimeout(() => resolve(finishSafe()), 15))
        : finishSafe())
    })
    const result = await runProbed(state, seam, { onCellEvidence: () => {} })
    expect(result.ok, JSON.stringify(result)).toBe(true)
    expect(timeline(state, CELL_ISO)).toEqual(CELL_TIMELINE)
    expect(at(state, `finish:${CELL_ISO}`)).toBeLessThan(at(state, `finish-end:${CELL_ISO}`))
    expect(at(state, `finish-end:${CELL_ISO}`)).toBeLessThan(at(state, `begin:${CELL_REG}`))
    expect(seam.finishes).toHaveLength(2)
  })
})

describe('G0.3 历史每格：收尾结果不改原码，只在可能丢唯一原件时阻止后续启动', () => {
  const finishFaults: Array<[string, () => MaybePromise<HistoryE2ECellFinishReport>, string]> = [
    ['抛错', () => { throw new Error('evidence sync failed') }, 'evidence sync failed'],
    ['拒绝', () => Promise.reject(new Error('evidence sync rejected')), 'evidence sync rejected'],
    ['返回 undefined', () => undefined as unknown as HistoryE2ECellFinishReport, '返回形状非法'],
    ['返回缺 unsafeToContinue', () => ({}) as HistoryE2ECellFinishReport, '返回形状非法']
  ]
  it.each(finishFaults)('收尾%s：无法确认唯一原件是否保全——本格已通过且有下一格，阻止后续启动（组码 1、已过格保持通过、后续格记未运行）', async (_label, finishOf, faultText) => {
    const state = freshState()
    seedCells(state)
    const seam = makeRoundSeam(state, { finish: (cell) => (cell === CELL_ISO ? finishOf() : finishSafe()) })
    const result = await runProbed(state, seam)
    expect(result.ok).toBe(false)
    expect(result.code).toBe(1)
    // 被拒启动的是下一格：本格结果保留在 results，不冒充本格子码
    expect(result.cell).toBe(CELL_REG)
    expect(result.childStatus).toBeUndefined()
    expect(result.notRun).toEqual([CELL_REG])
    expect(result.results).toEqual([PASSED_ISO])
    expect(pwSpawns(state)).toHaveLength(1)
    expect(seam.begins.map((b) => b.cell)).toEqual([CELL_ISO])
    expect(result.finishReports).toEqual([{ cell: CELL_ISO, unsafeToContinue: true, fault: expect.stringContaining(faultText) }])
    expect(result.reasons?.join('\n')).toContain('启动前证据目录故障')
    expect(state.consoleErrors.some((line) => line.includes('收尾单报') && line.includes(CELL_ISO))).toBe(true)
  })

  it('仅可变原件（unsafeToContinue=true）阻止后续启动；已有独副本（false）下一格照常启动——核当格结果、整组状态与下次启动次数', async () => {
    const run = async (onlyOriginal: boolean) => {
      const state = freshState()
      seedCells(state)
      const seam = makeRoundSeam(state, { finish: (cell) => (cell === CELL_ISO && onlyOriginal ? { unsafeToContinue: true } : finishSafe()) })
      const result = await runProbed(state, seam)
      return { state, seam, result }
    }
    const mutable = await run(true)
    expect(mutable.result.ok).toBe(false)
    expect(mutable.result.code).toBe(1)
    expect(mutable.result.notRun).toEqual([CELL_REG])
    // 当格（隔离）结果不变：仍记通过，父摘要与判读照常
    expect(mutable.result.results).toEqual([PASSED_ISO])
    expect(pwSpawns(mutable.state)).toHaveLength(1)
    expect(mutable.seam.finishes.map((f) => f.judge)).toEqual(['pass'])
    expect(mutable.result.finishReports).toEqual([{ cell: CELL_ISO, unsafeToContinue: true, fault: null }])
    const copied = await run(false)
    expect(copied.result.ok).toBe(true)
    expect(copied.result.code).toBe(0)
    expect(copied.result.notRun).toBeUndefined()
    expect(copied.result.finishReports).toEqual([])
    expect(pwSpawns(copied.state)).toHaveLength(2)
    expect(copied.seam.finishes.map((f) => f.judge)).toEqual(['pass', 'pass'])
  })

  it('末格收尾报告原件可能丢失：无后续可启动，本格与整组结果不变（仍通过），单报保留', async () => {
    const state = freshState()
    seedCells(state)
    const seam = makeRoundSeam(state, { finish: (cell) => (cell === CELL_REG ? { unsafeToContinue: true } : finishSafe()) })
    const result = await runProbed(state, seam)
    expect(result.ok, JSON.stringify(result)).toBe(true)
    expect(result.code).toBe(0)
    expect(result.results).toHaveLength(2)
    expect(pwSpawns(state)).toHaveLength(2)
    expect(result.notRun).toBeUndefined()
    expect(result.finishReports).toEqual([{ cell: CELL_REG, unsafeToContinue: true, fault: null }])
  })

  const failedCells: Array<[string, (state: FakeState) => void, () => MaybePromise<HistoryE2ECellFinishReport>, number, string]> = [
    ['子码 23 且收尾抛错', (state) => { state.pwStatusByIndex = [23] }, () => { throw new Error('finish boom') }, 23, 'finish boom'],
    ['判读红且仅可变原件', (state) => seedCells(state, { withoutOk: [CELL_ISO] }), () => ({ unsafeToContinue: true }), 10, '']
  ]
  it.each(failedCells)('%s：失败格原码不变、首错即停，收尾情况单列不改格结果', async (_label, prepare, finishOf, expectedCode, faultText) => {
    const state = freshState()
    seedCells(state)
    prepare(state)
    const seam = makeRoundSeam(state, { finish: () => finishOf() })
    const result = await runProbed(state, seam)
    expect(result.ok).toBe(false)
    expect(result.code).toBe(expectedCode)
    expect(result.cell).toBe(CELL_ISO)
    expect(result.notRun).toBeUndefined()
    expect(result.results).toEqual([expect.objectContaining({ cell: CELL_ISO, ok: false })])
    expect(pwSpawns(state)).toHaveLength(1)
    const input = only(seam.finishes)
    expect(input.judge).toBe(expectedCode === 23 ? 'not_run' : 'red')
    expect(input.childStatus).toBe(expectedCode === 23 ? 23 : 0)
    expect(result.finishReports).toEqual([{ cell: CELL_ISO, unsafeToContinue: true, fault: faultText === '' ? null : expect.stringContaining(faultText) }])
  })

  const ciRows: Array<[string, number[], number, boolean]> = [
    ['通过格', [], 0, true],
    ['子码 23 格', [23], 23, false]
  ]
  it.each(ciRows)('CI 取件回调抛错（%s）：单列 evidenceErrors、不改原码，finish 仍晚于取件调用', async (_label, pwStatus, expectedCode, nextStarted) => {
    const state = freshState()
    seedCells(state)
    state.pwStatusByIndex = pwStatus
    const seam = makeRoundSeam(state)
    const result = await runProbed(state, seam, { onCellEvidence: () => { throw new Error('取件器暂存根消失') } })
    expect(result.ok).toBe(expectedCode === 0)
    expect(result.code).toBe(expectedCode)
    // 通过路径两格各记一条取件异常；失败路径首错即停只记一条
    const evidenceErrors = result.evidenceErrors ?? []
    expect(evidenceErrors).toHaveLength(nextStarted ? 2 : 1)
    for (const message of evidenceErrors) expect(message).toContain('取件器暂存根消失')
    expect(JSON.stringify(result.reasons ?? [])).not.toContain('取件器暂存根消失')
    expect(timeline(state, CELL_ISO)).toEqual(CELL_TIMELINE)
    expect(result.finishReports).toEqual([])
    expect(seam.finishes).toHaveLength(nextStarted ? 2 : 1)
    expect(pwSpawns(state)).toHaveLength(nextStarted ? 2 : 1)
  })

  const exceptionRows: Array<[string, () => MaybePromise<HistoryE2ECellFinishReport>, boolean]> = [
    ['收尾正常', () => finishSafe(), false],
    ['收尾也抛错', () => { throw new Error('finish boom') }, true]
  ]
  it.each(exceptionRows)('格流程抛异常（%s）：先以异常说明收尾，再原样上抛原异常——收尾结果不覆盖异常', async (_label, finishOf, finishFails) => {
    const state = freshState()
    seedCells(state)
    const spawnError = new Error('spawn boom')
    state.spawnThrows = spawnError
    const seam = makeRoundSeam(state, { finish: () => finishOf() })
    const restore = installConsoleProbe(state)
    let thrown: unknown = null
    try {
      await runAll(state, seam)
    } catch (err) {
      thrown = err
    }
    restore()
    expect(thrown).toBe(spawnError)
    expect(seam.begins.map((b) => b.cell)).toEqual([CELL_ISO])
    expect(seam.finishes).toEqual([{
      childStatus: null,
      signal: null,
      judge: 'not_run',
      result: { threw: true, name: 'Error', message: 'spawn boom' }
    }])
    // spawn 抛错后无轮 end、无父摘要、无取件；收尾自身抛错则无兑现事件
    expect(timeline(state, CELL_ISO)).toEqual(finishFails ? ['begin', 'start', 'spawn', 'finish'] : ['begin', 'start', 'spawn', 'finish', 'finish-end'])
    // 收尾自身失败只单报（console.error），不改上抛的异常
    expect(state.consoleErrors.some((line) => line.includes('收尾单报') && line.includes('finish boom'))).toBe(finishFails)
    expect(pwSpawns(state)).toHaveLength(1)
  })
})
