/**
 * [F-TESTSYS-01 T2·返工 r4] runId 落点与模块加载边界定向自测（自 e2e-launch-log-
 * round.test.ts 拆件——两单测文件过 500 行预算靠拆件达成，语义不变）。职责：
 * runId 三层落点（父层 env → worker 自铸；T1 槽写入已禁用——r4 阻断 7）与
 * 零启动反证（r2 阻断 4 获批口径：不调用启动器也有完整轮记录、0 次可证）。
 * 零启动反证直调 ensureWorkerRound＝启动器模块加载边界的等价机制；真实导入
 * 边界（Node 24 type-strip 导入启动器 TS＋框架实名 TEST_WORKER_INDEX）在
 * e2e-launch-policy.test.ts。
 */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ATTEMPTS_FILE, LAUNCH_LOG_DIR_ENV, LAUNCH_RUN_ID_ENV, ROUND_END_FILE, ensureWorkerRound, resetWorkerRoundForTest, summarizeRound } from '../utils/e2e-launch-log.mjs'

const tmpDirs: string[] = []
function freshTmp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'e2e-launch-runid-test-'))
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
      // 清理失败不掩盖断言结果
    }
  }
})

describe('runId 落点（父层 env → worker 自铸；T1 槽写入已禁用）', () => {
  it('父层显式轮 env：runId 沿用父层实际轮号、尝试事件落父层账本（所有者建账）、不另建轮', () => {
    const root = freshTmp()
    const parentDir = join(root, 'parent-round')
    mkdirSync(parentDir, { recursive: true })
    // 轮所有者语义：父层 beginLaunchRound 已建账本（如实建模）
    writeFileSync(join(parentDir, ATTEMPTS_FILE), '', { mode: 0o600 })
    process.env[LAUNCH_LOG_DIR_ENV] = parentDir
    process.env[LAUNCH_RUN_ID_ENV] = 'lr-parent-0001-x'
    const sink = ensureWorkerRound('单元')
    expect(sink.runId()).toBe('lr-parent-0001-x')
    sink.writeAttemptEvent({ runId: sink.runId(), groupPhase: 'regular', launchId: 'L1', attempt: 1, tMonoMs: 0 })
    // 外部轮无 start/end（归父层）——判读经调用方提供 runId 锚；不完整永不报 attempts 数
    const s = summarizeRound(parentDir, 'lr-parent-0001-x')
    expect(s.complete).toBe(false)
    expect(s.attempts).toBeNull()
    expect(s.runId).toBeNull()
    expect(readFileSync(join(parentDir, ATTEMPTS_FILE), 'utf-8')).toContain('lr-parent-0001-x')
    // 锚与事件不符=缺证（不能当 0）
    const sWrong = summarizeRound(parentDir, 'lr-other-999')
    expect(sWrong.complete).toBe(false)
    expect(sWrong.attempts).toBeNull()
  })

  it('T1 observed 槽写入已禁用（r4 阻断 7，探针 A/t2-r4-probe7-t1-write.log）：设了两个 env 也不写', () => {
    const root = freshTmp()
    const observed = join(root, 't1root', 'observed')
    // 真实 T1 语义：observed/ 槽目录由 T1 件创建（test-run-root.mjs:382）——如实建模
    mkdirSync(observed, { recursive: true })
    process.env.SYNAPSE_T1_ROUND_ROOT = join(root, 't1root')
    process.env.SYNAPSE_T1_RUN_ID = 't1run-20261203T000000-abc123'
    const sink = ensureWorkerRound('单元')
    expect(sink.kind).toBe('self') // 不再绑定 external-t1
    expect(sink.runId()).toMatch(/^lr-/) // 自铸——不沿 T1 env
    sink.writeAttemptEvent({ runId: sink.runId(), groupPhase: 'w4-isolation', launchId: 'L1', attempt: 1, tMonoMs: 0 })
    // T4 明确归属校验与归档回收契约前零写入（T1 件零改动）
    expect(readdirSync(observed)).toEqual([])
  })

  it('无 env：worker 自铸 lr- runId；进程 exit 钩子写 end（含 exitCode）', () => {
    const root = freshTmp()
    const sink = ensureWorkerRound('单元惰性轮', root)
    expect(sink.runId()).toMatch(/^lr-/)
    sink.writeAttemptEvent({ runId: sink.runId(), groupPhase: 'regular', launchId: 'L1', attempt: 1, tMonoMs: 0 })
    ;(process.emit as unknown as (event: string, code?: number) => boolean)('exit', 0)
    const dir = sinkDirOf(root)
    expect(dir).not.toBeNull()
    const s = summarizeRound(dir as string)
    expect(s.complete).toBe(true)
    expect(s.attempts).toBe(1)
    expect(s.status).toBe('process-exit')
    const end = JSON.parse(readFileSync(join(dir as string, ROUND_END_FILE), 'utf-8')) as Record<string, unknown>
    expect(end.exitCode).toBe(0)
  })

  it('零启动反证（r2 阻断 4 获批口径）：不调用启动器也有完整轮记录、完整记录内 0 次可证', () => {
    const root = freshTmp()
    // worker 加载启动器模块即成轮（e2e-launch 模块级直调 ensureWorkerRound，r4 起
    // 以框架实名 TEST_WORKER_INDEX 判定——真实导入边界测试在 e2e-launch-policy.test.ts）；
    // 本反证直调同一入口＝模块加载边界的等价机制：无任何 writeAttempt/writeOutcome
    const sink = ensureWorkerRound('零启动 worker', root)
    expect(sink.runId()).toMatch(/^lr-/)
    ;(process.emit as unknown as (event: string, code?: number) => boolean)('exit', 0)
    const dir = sinkDirOf(root)
    expect(dir).not.toBeNull()
    const s = summarizeRound(dir as string)
    expect(s.complete).toBe(true)
    expect(s.attempts).toBe(0)
  })
})

/** 惰性轮目录定位（root 下唯一 run-launchlog- 子目录）——r2 阻断 4 反证共用 */
function sinkDirOf(root: string): string | null {
  const entries = readdirSync(root)
  const hit = entries.find((n) => n.startsWith('run-launchlog-'))
  return hit === undefined ? null : join(root, hit)
}
