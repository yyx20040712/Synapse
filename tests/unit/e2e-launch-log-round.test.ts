/**
 * [F-TESTSYS-01 T2·返工 r4] 轮记录与尝试事件定向自测（真实 fs，独立 tmp 目录）。
 * 职责与 tests/unit/e2e-launch-policy.test.ts（启动策略）拆分——本件只测
 * tests/utils/e2e-launch-log.mjs：成轮排他、事件落盘、summarizeRound 完整性
 * 判读、runId 落点、跨进程启动身份、外部轮所有权与退出证据对账。回归面：
 * r2 阻断 3（缺证判读收紧——账本缺席/不可读/截断/身份不合法=不完整且 null）；
 * r3 阻断 4（锚三者一致才判读、不完整永不报 attempts 数、缺字段/孤立 outcome/
 * 重复键不完整、删账本后追加必须抛）；r3 阻断 3（两进程共享父轮 launchId 跨
 * 进程唯一）；r3 阻断 6（外部轮退出终结器＋SIGKILL 由父层 scanLedgerLaunches
 * 判缺证）；r3 阻断 7（先建完整轮再以跨平台可控读错误断言 EACCES 判读；Linux
 * chmod(000) 实物单列）；r4 阻断 2（外部轮换绑发现账本缺失即拒绝——绝不重建，
 * 探针 A/t2-r4-probe2-rebind.log）；r4 阻断 5（退出对账按 (launchId,attempt)
 * 组合关联）；r4 阻断 7（T1 observed 槽写入禁用——设了 env 也不写，探针
 * A/t2-r4-probe7-t1-write.log）。所有涉及框架行为的断言均有在案探针。
 */
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ATTEMPTS_FILE, LAUNCH_ATTEMPT_SCHEMA, LAUNCH_LOG_DIR_ENV, LAUNCH_ROUND_SCHEMA,
  LAUNCH_RUN_ID_ENV, ROUND_END_FILE, ROUND_START_FILE,
  beginLaunchRound, classifyCloseOrigin, classifyExitPhase, ensureWorkerRound,
  registerRoundExitFinalizer, resetWorkerRoundForTest, scanLedgerLaunches, summarizeRound
} from '../utils/e2e-launch-log.mjs'
import { FRAME_CASES, ORIGIN_PHASE, type FrameCase } from './e2e-launch-log-frame-cases'

const tmpDirs: string[] = []
function freshTmp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'e2e-launch-log-test-'))
  tmpDirs.push(dir)
  return dir
}
afterEach(() => {
  resetWorkerRoundForTest()
  delete process.env[LAUNCH_LOG_DIR_ENV]
  delete process.env[LAUNCH_RUN_ID_ENV]
  delete process.env.SYNAPSE_T1_ROUND_ROOT
  delete process.env.SYNAPSE_T1_RUN_ID
  for (const dir of tmpDirs.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      // 清理失败不掩盖断言结果（000 权限文件先 chmod 回来的用例自管）
    }
  }
})

/** 运行时探针件（写入 tmp——非仓库件）：绑定父层 env 轮、写 attempt+ok、按模式收尾 */
function writeProbe(root: string, name: string, sigkill: boolean): string {
  const probePath = join(root, name)
  writeFileSync(
    probePath,
    [
      'const mod = await import(process.argv[2])',
      'const sink = mod.ensureWorkerRound("probe")',
      'const launchId = mod.nextLaunchId()',
      'sink.writeAttemptEvent({ runId: sink.runId(), groupPhase: "probe", launchId, attempt: 1, tMonoMs: 0 })',
      'sink.writeOutcomeEvent({ runId: sink.runId(), groupPhase: "probe", launchId, attempt: 1, outcome: "ok", pid: process.pid, durationMs: 1 })',
      'console.log("PROBE " + JSON.stringify({ launchId }))',
      ...(sigkill ? ['process.kill(process.pid, "SIGKILL")'] : [])
    ].join('\n'),
    'utf-8'
  )
  return probePath
}

/** 探针 stdout 的 PROBE 行解析（launchId） */
function probeLaunchId(stdout: string | undefined): string {
  const line = (stdout ?? '').split('\n').find((l) => l.startsWith('PROBE '))
  expect(line).toBeDefined()
  return (JSON.parse(line!.slice('PROBE '.length)) as { launchId: string }).launchId
}

describe('成轮排他创建（start/end/空账本三件）', () => {
  it('begin 即排他创建轮目录、round-start（mode=execute）与空账本（后续写入依赖既存账本）', () => {
    const root = freshTmp()
    const round = beginLaunchRound({ label: '排他成轮', rootDir: root })
    expect(existsSync(round.dir)).toBe(true)
    expect(statSync(round.dir).isDirectory()).toBe(true)
    expect(existsSync(join(round.dir, ROUND_START_FILE))).toBe(true)
    expect(existsSync(join(round.dir, ATTEMPTS_FILE))).toBe(true)
    expect(readFileSync(round.attemptsPath, 'utf-8')).toBe('')
    // r3 阻断 5：账本在=执行轮（round-start.mode 标记）；收集模式（--list）不产轮记录
    expect(JSON.parse(readFileSync(join(round.dir, ROUND_START_FILE), 'utf-8'))).toMatchObject({ mode: 'execute' })
  })

  it('start/end 各只写一次（二次写抛错——一次性记录不覆写）', () => {
    const root = freshTmp()
    const round = beginLaunchRound({ label: '一次性', rootDir: root })
    round.endRound('ok')
    expect(() => round.endRound('ok')).toThrow()
  })
})

describe('summarizeRound 完整性判读（缺证不能当 0）', () => {
  it('完整记录内 0 次：三件在场、账本空=complete 且 attempts 0', () => {
    const root = freshTmp()
    const round = beginLaunchRound({ label: '零启动轮', rootDir: root })
    round.endRound('ok')
    const s = summarizeRound(round.dir)
    expect(s.complete).toBe(true)
    expect(s.attempts).toBe(0)
    expect(s.status).toBe('ok')
    expect(s.runId).toBe(round.runId())
  })

  it('完整记录 ≥1 次：只累计 launch_attempt 行，outcome 行不计入 attempts', () => {
    const root = freshTmp()
    const round = beginLaunchRound({ label: '双启动轮', rootDir: root })
    round.writeAttemptEvent({ runId: round.runId(), groupPhase: 'w8-isolation', launchId: 'L1', attempt: 1, tMonoMs: 1 })
    round.writeAttemptEvent({ runId: round.runId(), groupPhase: 'w8-isolation', launchId: 'L2', attempt: 1, tMonoMs: 2 })
    round.writeOutcomeEvent({ runId: round.runId(), groupPhase: 'w8-isolation', launchId: 'L1', attempt: 1, outcome: 'ok', pid: 1, durationMs: 5 })
    round.endRound('ok')
    const s = summarizeRound(round.dir)
    expect(s.complete).toBe(true)
    expect(s.attempts).toBe(2)
    const firstLine = JSON.parse(readFileSync(round.attemptsPath, 'utf-8').split('\n')[0]!) as Record<string, unknown>
    expect(firstLine.schema).toBe(LAUNCH_ATTEMPT_SCHEMA)
    expect(firstLine.groupPhase).toBe('w8-isolation')
    expect(firstLine.launchId).toBe('L1')
    expect(typeof firstLine.writtenAt).toBe('string')
  })

  it('目录缺席／账本缺席=complete false、attempts null（缺证不能当 0）', () => {
    const root = freshTmp()
    const noDir = summarizeRound(join(root, 'no-such-round'))
    expect(noDir.complete).toBe(false)
    expect(noDir.attempts).toBeNull()
    expect(noDir.reasons.length).toBeGreaterThan(0)
    const round = beginLaunchRound({ label: '缺账本轮', rootDir: root })
    rmSync(round.attemptsPath)
    round.endRound('ok')
    const s = summarizeRound(round.dir)
    expect(s.complete).toBe(false)
    expect(s.attempts).toBeNull()
    expect(s.reasons.some((r) => r.includes('账本'))).toBe(true)
  })

  it('截断（尾行无换行）／空对象行／外来 runId／杂 schema=不完整、attempts null', () => {
    const root = freshTmp()
    const trunc = beginLaunchRound({ label: '截断轮', rootDir: root })
    trunc.writeAttemptEvent({ runId: trunc.runId(), groupPhase: 'w5-isolation', launchId: 'L1', attempt: 1, tMonoMs: 0 })
    appendFileSync(trunc.attemptsPath, '{"schema":"synapse-launch-at')
    trunc.endRound('ok')
    const sT = summarizeRound(trunc.dir)
    expect(sT.complete).toBe(false)
    expect(sT.attempts).toBeNull()
    expect(sT.reasons.some((r) => r.includes('截断'))).toBe(true)

    const empty = beginLaunchRound({ label: '空对象行轮', rootDir: root })
    empty.writeAttemptEvent({ runId: empty.runId(), groupPhase: 'regular', launchId: 'L1', attempt: 1, tMonoMs: 0 })
    appendFileSync(empty.attemptsPath, '{}\n')
    empty.endRound('ok')
    const sE = summarizeRound(empty.dir)
    expect(sE.complete).toBe(false)
    expect(sE.attempts).toBeNull()
    expect(sE.reasons.some((r) => r.includes('身份'))).toBe(true)

    const foreign = beginLaunchRound({ label: '外来行轮', rootDir: root })
    appendFileSync(foreign.attemptsPath, `${JSON.stringify({ schema: LAUNCH_ATTEMPT_SCHEMA, runId: 'lr-foreign-000', groupPhase: 'regular', launchId: 'L9', attempt: 1, tMonoMs: 0, writtenAt: 't' })}\n`)
    foreign.endRound('ok')
    const sF = summarizeRound(foreign.dir)
    expect(sF.complete).toBe(false)
    expect(sF.attempts).toBeNull()
    expect(sF.reasons.some((r) => r.includes('runId'))).toBe(true)

    const mixed = beginLaunchRound({ label: '杂 schema 轮', rootDir: root })
    appendFileSync(mixed.attemptsPath, `${JSON.stringify({ schema: LAUNCH_ROUND_SCHEMA, runId: mixed.runId(), writtenAt: 't' })}\n`)
    mixed.endRound('ok')
    const sM = summarizeRound(mixed.dir)
    expect(sM.complete).toBe(false)
    expect(sM.attempts).toBeNull()
  })
})

describe('summarizeRound 判读再收紧（r3 阻断 4a——锚三者一致才判读；不完整永不报 attempts 数）', () => {
  it('锚与首尾不一致（start=异号、end=锚）：complete false、attempts null——不再 complete:true attempts:0', () => {
    const root = freshTmp()
    const round = beginLaunchRound({ label: '锚不一致轮', rootDir: root })
    round.endRound('ok')
    writeFileSync(join(round.dir, ROUND_START_FILE), `${JSON.stringify({ schema: LAUNCH_ROUND_SCHEMA, phase: 'start', runId: 'lr-foreign-start-000', label: 'x' })}\n`)
    const s = summarizeRound(round.dir, round.runId())
    expect(s.complete).toBe(false)
    expect(s.attempts).toBeNull()
    expect(s.reasons.some((r) => r.includes('不一致'))).toBe(true)
  })

  it('坏 end＋空账本：attempts null（不再 0）；未收口轮：attempts null（不再报 1）', () => {
    const root = freshTmp()
    const badEnd = beginLaunchRound({ label: '坏 end 轮', rootDir: root })
    badEnd.endRound('ok')
    rmSync(join(badEnd.dir, ROUND_END_FILE))
    writeFileSync(join(badEnd.dir, ROUND_END_FILE), `${JSON.stringify({ schema: 'other/1', phase: 'end', runId: badEnd.runId() })}\n`)
    const sBad = summarizeRound(badEnd.dir)
    expect(sBad.complete).toBe(false)
    expect(sBad.attempts).toBeNull()

    const open = beginLaunchRound({ label: '未收口轮', rootDir: root })
    open.writeAttemptEvent({ runId: open.runId(), groupPhase: 'regular', launchId: 'L1', attempt: 1, tMonoMs: 0 })
    const sOpen = summarizeRound(open.dir)
    expect(sOpen.complete).toBe(false)
    expect(sOpen.attempts).toBeNull()
    expect(readFileSync(join(open.dir, ROUND_START_FILE), 'utf-8')).toContain('未收口轮')
  })

  it('attempt 行缺 launchId／缺 attempt 字段=不完整、attempts null（不再接纳）', () => {
    const root = freshTmp()
    const noId = beginLaunchRound({ label: '缺 launchId 轮', rootDir: root })
    appendFileSync(noId.attemptsPath, `${JSON.stringify({ schema: LAUNCH_ATTEMPT_SCHEMA, runId: noId.runId(), groupPhase: 'regular', attempt: 1, tMonoMs: 0 })}\n`)
    noId.endRound('ok')
    const sNoId = summarizeRound(noId.dir)
    expect(sNoId.complete).toBe(false)
    expect(sNoId.attempts).toBeNull()

    const noAtt = beginLaunchRound({ label: '缺 attempt 字段轮', rootDir: root })
    appendFileSync(noAtt.attemptsPath, `${JSON.stringify({ schema: LAUNCH_ATTEMPT_SCHEMA, runId: noAtt.runId(), groupPhase: 'regular', launchId: 'L1', tMonoMs: 0 })}\n`)
    noAtt.endRound('ok')
    const sNoAtt = summarizeRound(noAtt.dir)
    expect(sNoAtt.complete).toBe(false)
    expect(sNoAtt.attempts).toBeNull()
  })

  it('孤立 outcome（无对应尝试行）=不完整；重复键（attempt 同键／outcome 三元重复）=不完整', () => {
    const root = freshTmp()
    const orphan = beginLaunchRound({ label: '孤立 outcome 轮', rootDir: root })
    orphan.writeAttemptEvent({ runId: orphan.runId(), groupPhase: 'regular', launchId: 'L1', attempt: 1, tMonoMs: 0 })
    orphan.writeOutcomeEvent({ runId: orphan.runId(), groupPhase: 'regular', launchId: 'L9', attempt: 1, outcome: 'ok', pid: 1, durationMs: 1 })
    orphan.endRound('ok')
    const sOrphan = summarizeRound(orphan.dir)
    expect(sOrphan.complete).toBe(false)
    expect(sOrphan.attempts).toBeNull()

    const dupAttempt = beginLaunchRound({ label: 'attempt 重复键轮', rootDir: root })
    for (const _ of [1, 2]) {
      dupAttempt.writeAttemptEvent({ runId: dupAttempt.runId(), groupPhase: 'regular', launchId: 'L1', attempt: 1, tMonoMs: 0 })
    }
    dupAttempt.endRound('ok')
    const sDup = summarizeRound(dupAttempt.dir)
    expect(sDup.complete).toBe(false)
    expect(sDup.attempts).toBeNull()

    const dupOutcome = beginLaunchRound({ label: 'outcome 三元重复轮', rootDir: root })
    dupOutcome.writeAttemptEvent({ runId: dupOutcome.runId(), groupPhase: 'regular', launchId: 'L1', attempt: 1, tMonoMs: 0 })
    for (const _ of [1, 2]) {
      dupOutcome.writeOutcomeEvent({ runId: dupOutcome.runId(), groupPhase: 'regular', launchId: 'L1', attempt: 1, outcome: 'ok', pid: 1, durationMs: 1 })
    }
    dupOutcome.endRound('ok')
    const sDupO = summarizeRound(dupOutcome.dir)
    expect(sDupO.complete).toBe(false)
    expect(sDupO.attempts).toBeNull()
  })

  it('缺证清单按 (launchId, attempt) 组合关联（r4 阻断 5——首杀有退出＋二次 ok 后失 worker 不再被掩盖）', () => {
    const root = freshTmp()
    const round = beginLaunchRound({ label: '两段退出对账轮', rootDir: root })
    round.writeAttemptEvent({ runId: round.runId(), groupPhase: 'regular', launchId: 'L1', attempt: 1, tMonoMs: 0 })
    round.writeOutcomeEvent({ runId: round.runId(), groupPhase: 'regular', launchId: 'L1', attempt: 1, outcome: 'app-exit', pid: 1, durationMs: null })
    round.writeAttemptEvent({ runId: round.runId(), groupPhase: 'regular', launchId: 'L1', attempt: 2, tMonoMs: 1 })
    round.writeOutcomeEvent({ runId: round.runId(), groupPhase: 'regular', launchId: 'L1', attempt: 2, outcome: 'ok', pid: 2, durationMs: 5 })
    round.endRound('process-exit')
    const s = summarizeRound(round.dir)
    expect(s.complete).toBe(true)
    expect(s.attempts).toBe(2)
    // attempt 2 的 ok 无同组合退出证据——按 launchId 粗关联会把 attempt 1 的退出
    // 错算给 attempt 2（掩盖缺证）；组合关联后如实点名
    expect(s.missingExitEvidence).toEqual([{ launchId: 'L1', attempt: 2 }])
  })

  it('完整轮带 mode 与缺证清单：ok 无 app-exit→missingExitEvidence 命中（记录仍完整——内容如实）；补 app-exit 后清空', () => {
    const root = freshTmp()
    const round = beginLaunchRound({ label: '缺证清单轮', rootDir: root })
    round.writeAttemptEvent({ runId: round.runId(), groupPhase: 'regular', launchId: 'L1', attempt: 1, tMonoMs: 0 })
    round.writeOutcomeEvent({ runId: round.runId(), groupPhase: 'regular', launchId: 'L1', attempt: 1, outcome: 'ok', pid: 1, durationMs: 1 })
    round.endRound('ok')
    const s1 = summarizeRound(round.dir)
    expect(s1.complete).toBe(true)
    expect(s1.attempts).toBe(1)
    expect(s1.missingOutcome).toEqual([])
    expect(s1.missingExitEvidence).toEqual([{ launchId: 'L1', attempt: 1 }])
    round.writeOutcomeEvent({ runId: round.runId(), groupPhase: 'regular', launchId: 'L1', attempt: 1, outcome: 'app-exit', pid: 1, durationMs: null })
    const s2 = summarizeRound(round.dir)
    expect(s2.missingExitEvidence).toEqual([])
  })
})

describe('追加要求账本已存在（r3 阻断 4b——O_APPEND 无 O_CREAT，防静默重建）', () => {
  it('删除账本后追加必须抛「账本不存在」，且不重建文件（不丢前序证据的失败形态）', () => {
    const root = freshTmp()
    const round = beginLaunchRound({ label: '拒重建轮', rootDir: root })
    round.writeAttemptEvent({ runId: round.runId(), groupPhase: 'regular', launchId: 'L1', attempt: 1, tMonoMs: 0 })
    rmSync(round.attemptsPath)
    expect(() => {
      round.writeAttemptEvent({ runId: round.runId(), groupPhase: 'regular', launchId: 'L2', attempt: 1, tMonoMs: 1 })
    }).toThrow(/账本不存在/)
    expect(existsSync(round.attemptsPath)).toBe(false)
  })
})

describe('跨平台读错误与 Linux 权限实物（r3 阻断 7——先建完整轮再制造读错误）', () => {
  function buildCompleteRound(root: string, label: string): ReturnType<typeof beginLaunchRound> {
    const round = beginLaunchRound({ label, rootDir: root })
    round.writeAttemptEvent({ runId: round.runId(), groupPhase: 'regular', launchId: 'L1', attempt: 1, tMonoMs: 0 })
    round.writeOutcomeEvent({ runId: round.runId(), groupPhase: 'regular', launchId: 'L1', attempt: 1, outcome: 'ok', pid: 1, durationMs: 1 })
    round.endRound('ok')
    return round
  }

  it('完整轮＋账本位被同名目录顶替（跨平台可控读错误）→不完整、attempts null（原完整轮不再误报）', () => {
    const root = freshTmp()
    const round = buildCompleteRound(root, '账本被顶替轮')
    rmSync(round.attemptsPath)
    mkdirSync(round.attemptsPath)
    try {
      const s = summarizeRound(round.dir)
      expect(s.complete).toBe(false)
      expect(s.attempts).toBeNull()
      expect(s.reasons.some((r) => r.includes('账本'))).toBe(true)
    } finally {
      rmSync(round.attemptsPath, { recursive: true, force: true })
    }
  })

  it.skipIf(process.platform !== 'linux')('Linux chmod(000)：完整轮账本不可读=不完整、attempts null（Windows 撤不了读权限——不在此平台跑）', () => {
    const root = freshTmp()
    const round = buildCompleteRound(root, 'chmod 不可读轮')
    chmodSync(round.attemptsPath, 0o000)
    try {
      const s = summarizeRound(round.dir)
      expect(s.complete).toBe(false)
      expect(s.attempts).toBeNull()
    } finally {
      chmodSync(round.attemptsPath, 0o600)
    }
  })
})

describe('launchId 跨进程唯一（r3 阻断 3——两进程共享父轮）', () => {
  it('两 node 子进程绑定同一父轮各写尝试：launchId 会话前缀跨进程唯一、runId 同轮关联', async () => {
    const root = freshTmp()
    const round = beginLaunchRound({ label: '跨进程身份轮', rootDir: root })
    const probePath = writeProbe(root, 'identity-probe.mjs', false)
    const moduleUrl = pathToFileURL(process.cwd() + '/tests/utils/e2e-launch-log.mjs').href
    const childEnv = { ...process.env, [LAUNCH_LOG_DIR_ENV]: round.dir, [LAUNCH_RUN_ID_ENV]: round.runId() }
    const ids: string[] = []
    for (let i = 0; i < 2; i++) {
      const r = spawnSync(process.execPath, [probePath, moduleUrl], { env: childEnv, encoding: 'utf-8' })
      expect(r.status).toBe(0)
      ids.push(probeLaunchId(r.stdout))
    }
    expect(ids[0]).not.toBe(ids[1])
    expect(ids[0]).toMatch(/^w.+L\d+$/)
    expect(ids[1]).toMatch(/^w.+L\d+$/)
    // 同轮关联：两进程的尝试行落同一父层账本、同一 runId
    const raw = readFileSync(round.attemptsPath, 'utf-8')
    expect(raw).toContain(`"runId":"${round.runId()}"`)
    expect(raw).toContain(`"launchId":"${ids[0]}"`)
    expect(raw).toContain(`"launchId":"${ids[1]}"`)
    const s = summarizeRound(round.dir, round.runId())
    expect(s.complete).toBe(false) // 父层尚未写 end（轮仍开放）——attempts 不报数
    expect(s.attempts).toBeNull()
  })
})

describe('外部轮所有权与退出证据（r3 阻断 6＋r4 阻断 2——只允许轮所有者建账）', () => {
  it('外部轮换绑发现账本缺失即拒绝——绝不重建（r4 阻断 2，探针 A/t2-r4-probe2-rebind.log）', async () => {
    const root = freshTmp()
    const round = beginLaunchRound({ label: '换绑拒绝轮', rootDir: root })
    round.writeAttemptEvent({ runId: round.runId(), groupPhase: 'regular', launchId: 'L1', attempt: 1, tMonoMs: 0 })
    rmSync(round.attemptsPath)
    round.endRound('ok')
    // 换绑：新进程携同一父层 env 绑定该轮——账本缺失必须拒绝，绝不重建
    const probePath = join(root, 'rebind-probe.mjs')
    writeFileSync(
      probePath,
      [
        'const mod = await import(process.argv[2])',
        'try {',
        '  mod.ensureWorkerRound("rebind")',
        '  console.log("REBOUND")',
        '} catch (e) {',
        '  console.log("REFUSED " + String(e.message).slice(0, 80))',
        '}'
      ].join('\n'),
      'utf-8'
    )
    const moduleUrl = pathToFileURL(process.cwd() + '/tests/utils/e2e-launch-log.mjs').href
    const r = spawnSync(process.execPath, [probePath, moduleUrl], {
      cwd: root,
      env: { ...process.env, [LAUNCH_LOG_DIR_ENV]: round.dir, [LAUNCH_RUN_ID_ENV]: round.runId() },
      encoding: 'utf-8'
    })
    expect(r.stdout ?? '').not.toContain('REBOUND')
    expect(existsSync(round.attemptsPath)).toBe(false)
    // 丢账缺证不得被换绑洗回 complete:true
    const s = summarizeRound(round.dir)
    expect(s.complete).toBe(false)
    expect(s.attempts).toBeNull()
  })

  it('外部轮绑定也注册进程退出终结器：优雅退出时终结器行写入父层账本（不再 finalizerCalled:false）', () => {
    const root = freshTmp()
    const parentDir = join(root, 'parent-round')
    mkdirSync(parentDir, { recursive: true })
    // 轮所有者语义：父层 beginLaunchRound 已建账本（此处如实建模所有者建账）
    writeFileSync(join(parentDir, ATTEMPTS_FILE), '', { mode: 0o600 })
    process.env[LAUNCH_LOG_DIR_ENV] = parentDir
    process.env[LAUNCH_RUN_ID_ENV] = 'lr-parent-fin-1'
    const sink = ensureWorkerRound('外部轮终结器')
    expect(sink.kind).toBe('external-parent')
    sink.writeAttemptEvent({ runId: sink.runId(), groupPhase: 'regular', launchId: 'wmanual-L1', attempt: 1, tMonoMs: 0 })
    sink.writeOutcomeEvent({ runId: sink.runId(), groupPhase: 'regular', launchId: 'wmanual-L1', attempt: 1, outcome: 'ok', pid: process.pid, durationMs: 1 })
    registerRoundExitFinalizer(() => {
      sink.writeOutcomeEvent({ runId: sink.runId(), groupPhase: 'regular', launchId: 'wmanual-L1', attempt: 1, outcome: 'app-exit-unconfirmed', pid: process.pid, durationMs: null })
    })
    ;(process.emit as unknown as (event: string, code?: number) => boolean)('exit', 0)
    const raw = readFileSync(join(parentDir, ATTEMPTS_FILE), 'utf-8')
    expect(raw).toContain('"app-exit-unconfirmed"')
  })

  it('scanLedgerLaunches：ok 无 app-exit→missingExitEvidence 命中（judgeable、attemptsCount 对账）', () => {
    const root = freshTmp()
    const round = beginLaunchRound({ label: '父层扫描轮', rootDir: root })
    round.writeAttemptEvent({ runId: round.runId(), groupPhase: 'regular', launchId: 'L1', attempt: 1, tMonoMs: 0 })
    round.writeOutcomeEvent({ runId: round.runId(), groupPhase: 'regular', launchId: 'L1', attempt: 1, outcome: 'ok', pid: 1, durationMs: 1 })
    const s1 = scanLedgerLaunches(round.attemptsPath, round.runId())
    expect(s1.judgeable).toBe(true)
    expect(s1.attemptsCount).toBe(1)
    expect(s1.missingOutcome).toEqual([])
    expect(s1.missingExitEvidence).toEqual([{ launchId: 'L1', attempt: 1 }])
    round.writeOutcomeEvent({ runId: round.runId(), groupPhase: 'regular', launchId: 'L1', attempt: 1, outcome: 'app-exit', pid: 1, durationMs: null })
    expect(scanLedgerLaunches(round.attemptsPath, round.runId()).missingExitEvidence).toEqual([])
  })

  it('worker 被 SIGKILL：无钩子可跑——仍存活的父层扫描判缺证（missingExitEvidence 非空）', () => {
    const root = freshTmp()
    const round = beginLaunchRound({ label: 'SIGKILL 判缺证轮', rootDir: root })
    const probePath = writeProbe(root, 'sigkill-probe.mjs', true)
    const moduleUrl = pathToFileURL(process.cwd() + '/tests/utils/e2e-launch-log.mjs').href
    const r = spawnSync(process.execPath, [probePath, moduleUrl], {
      env: { ...process.env, [LAUNCH_LOG_DIR_ENV]: round.dir, [LAUNCH_RUN_ID_ENV]: round.runId() },
      encoding: 'utf-8'
    })
    // [20261203 Windows CI 修复] Node 语义：POSIX 下 SIGKILL 杀死子进程，
    // spawnSync 报 signal='SIGKILL'、status=null；Windows 无 POSIX 信号，
    // process.kill(.., 'SIGKILL') 走 TerminateProcess 无条件终止（libuv 映射），
    // 报 status=1、signal=null。「被强杀后无任何退出钩子可跑」这一被测行为
    // 两平台一致——退出字段按平台各自如实断言（本地探针证 POSIX 形态）。
    if (process.platform === 'win32') {
      expect(r.status).toBe(1)
      expect(r.signal).toBeNull()
    } else {
      expect(r.signal).toBe('SIGKILL')
    }
    const killedLaunchId = probeLaunchId(r.stdout)
    // 真实子进程强杀：无任何退出钩子执行（attempt+ok 在账、退出证据缺失）——
    // 父层（本测试进程）扫描判缺证，不冒充已交付
    const evidence = scanLedgerLaunches(round.attemptsPath, round.runId())
    expect(evidence.judgeable).toBe(true)
    expect(evidence.attemptsCount).toBe(1)
    expect(evidence.missingExitEvidence).toEqual([{ launchId: killedLaunchId, attempt: 1 }])
  })
})

describe('classify 词表：栈起源与退出阶段（r5 非阻断 3——恢复红版词表边界断言）', () => {
  // 帧材料与 P3 探针同源：p=Playwright 内核（Windows 反斜杠）、t=测试帧、
  // w=本启动器 wrapper、i=Node 调度帧
  const p = '    at close (C:\\ci\\node_modules\\playwright-core\\lib\\client.js:2:3)'
  const t = '    at demo (/tmp/spec.ts:3:4)'
  const w = '    at app.close (/repo/tests/utils/e2e-launch.ts:2:3)'
  const i = '    at run (node:internal/process/task_queues:2:4)'

  it('只用可归因帧区分 test/platform；无帧为 unavailable', () => {
    // 不可归因输入——r4 旧实现误判 platform/test（P3 探针红证），本轮修复点
    expect(classifyCloseOrigin(undefined)).toBe('unavailable')
    expect(classifyCloseOrigin(null)).toBe('unavailable')
    expect(classifyCloseOrigin(42)).toBe('unavailable')
    expect(classifyCloseOrigin('')).toBe('unavailable')
    expect(classifyCloseOrigin('Error')).toBe('unavailable')
    expect(classifyCloseOrigin('Error\n   ')).toBe('unavailable')
    expect(classifyCloseOrigin('Error\n乱码行')).toBe('unavailable')
    expect(classifyCloseOrigin(`Error\n${w}\n${i}`)).toBe('unavailable')
    // 正对照：Windows 反斜杠归一后 Playwright 内核栈→platform；混合栈最终有
    // 独立测试文件帧→test
    expect(classifyCloseOrigin(`Error\n${w}\n${p}\n${i}`)).toBe('platform')
    expect(classifyCloseOrigin(`Error\n${p}\n${t}`)).toBe('test')
  })

  it('信号优先；显式、平台、无调用和无可归因调用映射到对应 phase', () => {
    expect(classifyExitPhase('SIGKILL', 'test')).toBe('killed')
    expect(classifyExitPhase('SIGKILL', 'platform')).toBe('killed')
    expect(classifyExitPhase('SIGKILL', 'unavailable')).toBe('killed')
    expect(classifyExitPhase(null, 'test')).toBe('close')
    expect(classifyExitPhase(null, 'platform')).toBe('worker-teardown')
    expect(classifyExitPhase(null, null)).toBe('unknown')
    expect(classifyExitPhase(null, 'unavailable')).toBe('unknown')
    // r4 真红组合：无栈 close（stackTraceLimit=0）旧实现归 platform→误记
    // worker-teardown；新词表下 close 已调用但无可归因帧→unknown
    expect(classifyExitPhase(null, classifyCloseOrigin('Error'))).toBe('unknown')
  })

  it('无位置帧不归因不冒充（帧尾平衡提取定位，r5 回工阻断）；Windows 括号盘符路径正确定位', () => {
    // 真实 V8 无位置调度帧（探针 t2-r5-implrev-frame-location-probe 实测形态）：
    // 只跳过继续扫描，不冒充测试帧
    expect(classifyCloseOrigin('Error\n    at async Promise.all (index 0)')).toBe('unavailable')
    expect(classifyCloseOrigin(`Error\n${w}\n    at async Promise.all (index 0)`)).toBe('unavailable')
    expect(classifyCloseOrigin(`Error\n${w}\n${p}\n    at async Promise.all (index 0)`)).toBe('platform')
    expect(classifyCloseOrigin('Error\n    at no file or module')).toBe('unavailable')
    // 无位置的 at 行含 Playwright 子串：不冒充平台帧
    expect(classifyCloseOrigin('Error\n    at node_modules/playwright/remarks')).toBe('unavailable')
    expect(classifyCloseOrigin('Error\n    at node_modules/playwright-core/lib/client.js')).toBe('unavailable')
    // Windows 盘符路径含括号：帧尾平衡回扫取全路径再归因（不截断）
    expect(classifyCloseOrigin('Error\n    at close (C:\\build (local)\\node_modules\\playwright-core\\lib\\client.js:2:3)')).toBe('platform')
    expect(classifyCloseOrigin('Error\n    at app.close (D:\\repo\\tests\\utils\\e2e-launch.ts:2:3)\n    at demo (E:\\spec\\demo.spec.ts:3:4)')).toBe('test')
  })

  // 帧文法轮黑盒语料（设计 $M/t2-r5-frame-grammar.md §2/§5——64 向量静态期望
  // 在 e2e-launch-log-frame-cases.ts，期望独立于被测实现）：四组各一用例，
  // expect.soft 逐向量带 ID 累计断言（一个用例多个向量，不冒充 64 个新 it）；
  // 断言前先验 ID 全表唯一与逐组行数，防空表假绿。各组在冻结实现上均有已知
  // 真反例（红基线 t2-r5-fg-matrix-red：64/34=R7/W3/A4/X20），已对的 30 向量
  // 断言在红阶段即绿，如实区分申报。
  function runFrameGroup(cases: FrameCase[]): void {
    const all = [...FRAME_CASES.R, ...FRAME_CASES.W, ...FRAME_CASES.A, ...FRAME_CASES.X, ...FRAME_CASES.F, ...FRAME_CASES.N]
    const ids = all.map((c) => c.id)
    expect(new Set(ids).size).toBe(75)
    for (const c of cases) {
      const stack = ['Error', ...c.frames.map((f) => `    at ${f}`)].join('\n')
      const origin = classifyCloseOrigin(stack)
      const phase = classifyExitPhase(null, origin)
      expect.soft([origin, phase], c.id).toEqual([c.origin, ORIGIN_PHASE[c.origin]])
    }
  }

  it('R 组：真实采集 18 向量（具名/裸 file URL/async 裸位置/query/Node 调度/eval/无位置/sourceURL 限界）', () => {
    expect(FRAME_CASES.R).toHaveLength(18)
    runFrameGroup(FRAME_CASES.R)
  })

  it('W 组：Windows 合成 7 向量（盘符/UNC/file URL/盘符相对——真实 Windows not_run，合成文本口径）', () => {
    expect(FRAME_CASES.W).toHaveLength(7)
    runFrameGroup(FRAME_CASES.W)
  })

  it('A 组：两轮审核回归 12 向量（无位置帧/子串冒充/括号畸形/正对照）', () => {
    expect(FRAME_CASES.A).toHaveLength(12)
    runFrameGroup(FRAME_CASES.A)
  })

  it('X 组：对抗矩阵 27 向量（伪坐标/根白名单/包身份/括号平衡）', () => {
    expect(FRAME_CASES.X).toHaveLength(27)
    runFrameGroup(FRAME_CASES.X)
  })

  it('F 组：四轮审核对抗 4 向量（UNC 空尾段/缺 share、file URL 空 share/盘符指示符无文件段）', () => {
    expect(FRAME_CASES.F).toHaveLength(4)
    runFrameGroup(FRAME_CASES.F)
  })

  it('N 组：五轮审核段校验 7 向量（原始段/重复分隔裁决/编码段吞用/单次解码正对照）', () => {
    expect(FRAME_CASES.N).toHaveLength(7)
    runFrameGroup(FRAME_CASES.N)
  })
})
