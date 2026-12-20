/**
 * e2e globalSetup——[F-EVCTX-01] test-results/run-* 分 run 产物修剪薄壳（纯逻辑=
 * tests/utils/e2e-output-prune.ts——背景与保留 10 依据见该件头注）。
 *
 * [F-TESTSYS-01 T1a 2026-12-02] 跨轮清扫退役：be57caef 原在此调用的
 * sweepStaleUserData(tmpdir())（/tmp synapse-* 24h 全局清扫，见
 * tests/utils/e2e-userdata-sweep.ts 头注）不再自动执行——本轮撤下的 r1 轮次
 * 机制未交付，当前没有新的默认跨轮回收机制；该纯函数与其 24h/前缀合约测试
 * 原样保留（本仓尚无调用方）。e2e userData 仍为各 spec mkdtemp(tmpdir())
 * 的一次性目录，用例级不回收；/tmp 历史遗留不自动清理。
 *
 * [F-TESTSYS-01 T2·返工 r3] 执行轮父层（plan-v3 §4 T2「轮次的开始和结束记录由
 * 不依赖起窗的父层写入」——r3 阻断 5 收口）：本函数即 Playwright CLI 进程的
 * 父层，在 worker 尚未 spawn 时 beginLaunchRound（mode=execute），runId/账本
 * 路径经 SYNAPSE_LAUNCH_* env 贯穿 worker（worker 进程继承 CLI 进程 env）——
 * 单次执行=一份贯穿 CLI/worker 的关联轮，不再出现「CLI 收集进程 0 次轮＋
 * worker 轮」的分裂记录（修复前实测见审计 A/t2-r3-red-smoke.log）。轮结束挂
 * CLI 进程 exit 钩子同步写：status=cli-exit、extra 带 CLI exitCode 与
 * scanLedgerLaunches 的 launchEvidence（worker 被 SIGKILL 等缺证场景在此显式
 * 在案）；end 缺席=记录不完整，由 summarizeRound 如实呈现（摘要打 stdout）。
 * 收集模式（playwright --list）不执行本函数→零轮记录；零启动证明只能来自
 * 真实执行轮（start/end/mode=execute 齐全、attempts=0）。
 * 纪律：清理与轮记录故障禁阻塞 e2e——全程 try/catch+console.warn 不抛出。
 * 本件非 .test/.spec 后缀——vitest include 与 playwright testDir 双不拾。
 */
import { pruneRunDirs, PRUNE_KEEP } from '../utils/e2e-output-prune'
import {
  beginLaunchRound,
  LAUNCH_LOG_DIR_ENV,
  LAUNCH_RUN_ID_ENV,
  resolveExternalRound,
  scanLedgerLaunches,
  summarizeRound
} from '../utils/e2e-launch-log.mjs'
import { issueG0Owner, type G0OwnerHandle } from '../utils/g0-owner'
import { linkIssued } from '../utils/g0-evidence.mjs'
import { totalG0SlotsCost, measureG0DirBytes, checkG0DiskGates } from '../utils/g0-budget'

export default async function globalSetup(): Promise<void> {
  try {
    // playwright 运行 cwd=repo 根（npm run test:e2e 脚本链）——相对路径基准成立
    // [F-EVCTX-02②/F-TESTSYS-01②批] cwd 入口契约：Playwright/npm 一律从仓根
    // 执行——「相对 test-results」是本修剪、首败档（first-failure-reporter 的
    // first-failure-latest）与轮摘要（round-summary-latest.json）的统一落点
    // 契约；非仓根 cwd 的裸调不在承诺面。枚举非目录类降级经 console.warn 上报
    //（ENOENT 静默=首跑常态），零删零抛语义不变。
    await pruneRunDirs('test-results', PRUNE_KEEP, console.warn)
  } catch (err) {
    console.warn('[F-EVCTX-01] test-results run-* 修剪失败（不阻塞 e2e 运行）', err)
  }
  // [F-TESTSYS-01 T3] 轮所有权（Linux）：在既有 T2 外层轮 early return **之前**
  // 取得活 grant——重入（完整字段）只验证/复用，无字段才签发，部分/错误字段硬拒
  //（--list 收集模式不执行本函数=不发凭据）。失败不被 T2 warn 吞掉：Linux 禁止
  // 回落到 legacy，直接抛（globalSetup 红）；win32/非 Linux 不读 G0、不签发。
  let owner: G0OwnerHandle | undefined
  let reportExit: ReturnType<typeof linkIssued>
  function associate(t2: { runId(): string; dir: string } | null): void {
    if (!owner) return
    try {
      reportExit = linkIssued(owner, t2 ? { runId: t2.runId(), dir: t2.dir } : null)
    } catch (err) {
      console.warn('[G0] 签发关联失败，原轮保留', err)
    }
  }
  if (process.platform === 'linux') {
    const issued = issueG0Owner()
    if (!issued.ok) {
      throw new Error(`[G0] 凭据签发/复用失败（Linux 不降级）：${issued.reason} ${issued.detail ?? ''}`)
    }
    Object.assign(process.env, issued.value.envPatch)
    if (issued.value.issued) {
      owner = issued.value
      process.once('exit', (code) => {
        let retained = false
        try {
          retained = issued.value.retain('T3 轮收口留置（owner-retained）').ok
          const cost = measureG0DirBytes(issued.value.grant.root.path)
          const baseDir = issued.value.grant.root.path.slice(0, issued.value.grant.root.path.lastIndexOf('/'))
          const slots = totalG0SlotsCost(baseDir)
          const gates = checkG0DiskGates()
          console.log(`T3_PILOT_RETAIN ${JSON.stringify({
            runId: issued.value.grant.runId,
            stage: 'owner-retained',
            retained,
            occupiedSlots: slots.ok ? slots.value.present.length : 0,
            slotBytes: cost.ok ? cost.value.bytes : 0,
            totalBytes: slots.ok ? slots.value.totalBytes : 0,
            diskFree: gates.ok ? gates.value.freeDedicatedBytes : 0,
            tmpFree: gates.ok ? gates.value.freeTmpBytes : 0
          })}`)
        } catch (err) {
          console.warn('[G0] retain 收口失败（凭据照常留置）', err)
        }
        try {
          reportExit?.(retained, typeof code === 'number' ? code : null)
        } catch (err) {
          console.warn('[G0] 留置结果交接失败，不改 CLI 码', err)
        }
      })
    }
  }
  // 轮所有权（r3 阻断 5）：已有父层轮 env（历史入口 run-history-e2e.mjs 经
  // spawnSync 下发，或未来 T4 的 T1 轮）时本 CLI 是其子进程——不另成轮、不覆写
  // env，worker 事件沿继承 env 落父层账本；轮开始/结束记录归那个父层（runner
  // 收尾已扫描+end）。仅无父层 env 的裸 CLI（npm run test:e2e）才自任父层成轮。
  const external = resolveExternalRound()
  if (external !== null) {
    associate(external)
    return
  }
  try {
    const round = beginLaunchRound({ label: 'playwright-cli' })
    process.env[LAUNCH_LOG_DIR_ENV] = round.dir
    process.env[LAUNCH_RUN_ID_ENV] = round.runId()
    associate(round)
    process.once('exit', (exitCode) => {
      try {
        round.endRound('cli-exit', {
          exitCode: typeof exitCode === 'number' ? exitCode : null,
          // 父层判缺证（r3 阻断 6）：worker 被强杀等缺证场景不冒充已交付
          launchEvidence: scanLedgerLaunches(round.attemptsPath, round.runId())
        })
      } catch (err) {
        console.warn('[e2e-launch] 轮结束记录写盘失败（记录不完整，不改测试结论）', err)
      }
      try {
        console.log(`[e2e-launch 轮（执行模式）] ${JSON.stringify(summarizeRound(round.dir))}`)
      } catch (err) {
        console.warn('[e2e-launch] 轮对账摘要输出失败（不影响测试结论）', err)
      }
    })
  } catch (err) {
    associate(null)
    console.warn('[e2e-launch] 执行轮创建失败（本轮无父层轮记录——缺证如实，不阻塞 e2e）', err)
  }
}
