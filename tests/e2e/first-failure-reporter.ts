/**
 * [F-TESTSYS-01 ②批 2026-12-04] e2e 首败/轮摘要 Reporter 薄壳（纯逻辑全部
 * 在 tests/utils/e2e-first-failure.ts＋tests/utils/e2e-round-summary.ts——
 * 本件无第二份分类或附件逻辑；行为合约=docs/invariants.md INV-200）。
 * 时序红线（探针 20261204-wave2-first-fail-probe-pw 实测）：
 * - 构造期不读轮 env、不写文件——SYNAPSE_LAUNCH_* 在 globalSetup 之后才可见，
 *   onBegin 才懒读；组档=round-start.json 的 label。
 * - onEnd/onExit 时 round-end.json 尚未落盘——T2 数不得在 onEnd 采；在 onEnd
 *   注册 process.once('exit') 同步摘要步，利用既有 owner 钩子（globalSetup
 *   先登记：G0 收口→轮 end→本摘要）的注册顺序读到已写好的 end/ledger；
 *   读不到=缺证记 reasons，不等待、不猜 0。
 * - --list 无 onTestEnd：不发布执行摘要、不建首败档（sawTestEnd 门）。
 * - 归档任何失败只 console.warn／archiveErrors，不向外抛、不改 TestResult、
 *   不写 process.exitCode（onEnd 返回 void——Playwright 允许 reporter 以返回
 *   值改写退出码，本 reporter 绝不使用该通道）。
 * 落点契约：Playwright/npm 从仓根执行——相对 test-results 是 globalSetup 修剪、
 * first-failure-latest 与 round-summary-latest.json 的统一入口契约（同
 * global-setup.ts prune 段注释）。
 */
import type { FullConfig, FullResult, Reporter, Suite, TestCase, TestResult } from '@playwright/test/reporter'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  ROUND_ATTACHMENT_CAP_BYTES, createFirstFailureSession, encodeForSnapshot, isUnexpectedResult,
  projectAttachment, projectErrorEntry, projectStep,
  type FirstFailureSession, type ObservedAttachment, type ObservedErrorEntry, type ObservedStep, type ObservedTestEnd
} from '../utils/e2e-first-failure'
import {
  buildRoundSummary, caseKeyOfParts, writeRoundSummaryFileSync,
  type RoundSummary, type RoundSummaryInput
} from '../utils/e2e-round-summary'
import { LAUNCH_LOG_DIR_ENV, LAUNCH_RUN_ID_ENV, ROUND_END_FILE } from '../utils/e2e-launch-log.mjs'

/** 轮记录文件名取自单源常量（global-setup 同源）；落点=仓根相对路径 */
import { preserveFirstFailure } from '../utils/g0-evidence.mjs'

const RESULTS_DIR = 'test-results'
const ROUND_SUMMARY_FILE = 'round-summary-latest.json'
/** ③-B 追加切片：RoundSummaryInput 原样快照（外部父轮收口的活观测输入） */
const ROUND_SUMMARY_INPUT_FILE = 'round-summary-input-latest.json'

/** project 名=TestCase 沿 parent 链上行到 project 套件取其 project().name */
function projectNameOf(test: TestCase): string {
  let suite: Suite | undefined = test.parent
  while (suite !== undefined) {
    if (suite.type === 'project') return suite.project()?.name ?? ''
    suite = suite.parent
  }
  return ''
}

export class FirstFailureReporter implements Reporter {
  private launchDir: string | null = null
  private runId: string | null = null
  private group: string | null = null
  private pwRunStamp: string | null = null
  private session: FirstFailureSession | null = null
  private records: ObservedTestEnd[] = []
  private collectedCaseKeys: string[] = []
  private sawTestEnd = false
  private cliStatus: string | null = null

  /** 构造器只初始化内存状态（不读 env、不写文件——探针实测构造期 env 未设） */
  constructor() {}

  onBegin(_config: FullConfig, suite: Suite): void {
    try {
      this.pwRunStamp = process.env.PW_RUN_STAMP ?? null
      const dir = process.env[LAUNCH_LOG_DIR_ENV]
      const runId = process.env[LAUNCH_RUN_ID_ENV]
      this.launchDir = typeof dir === 'string' && dir !== '' ? dir : null
      this.runId = typeof runId === 'string' && runId !== '' ? runId : null
      if (this.launchDir !== null) {
        try {
          const start = JSON.parse(readFileSync(join(this.launchDir, 'round-start.json'), 'utf-8')) as { label?: unknown }
          this.group = typeof start.label === 'string' && start.label !== '' ? start.label : null
        } catch {
          this.group = null // round-start 不可读=组档缺证（摘要如实记缺）
        }
      }
      this.collectedCaseKeys = suite.allTests().map((test) => caseKeyOfParts(projectNameOf(test), test.id, test.repeatEachIndex))
    } catch (err) {
      console.warn('[first-failure] onBegin 证据初始化降级（不阻塞 e2e）', err)
    }
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    this.sawTestEnd = true
    // ③真窗验收 B 复跑实据：PW 原生 error/steps/attachments 对象比声明面宽
    //（steps[].parent 回引成环、cause 链可自环）——按声明面投影（见
    // e2e-first-failure.ts project* 组注），原样引用曾使快照编码 OOM abort
    const record: ObservedTestEnd = {
      runId: this.runId,
      platform: process.platform,
      group: this.group,
      project: projectNameOf(test),
      testId: test.id,
      title: test.title,
      titlePath: test.titlePath(),
      file: test.location?.file ?? null,
      repeatEachIndex: test.repeatEachIndex,
      retry: result.retry,
      expectedStatus: test.expectedStatus,
      status: result.status,
      error: result.error === undefined ? null : projectErrorEntry(result.error as ObservedErrorEntry),
      errors: (result.errors ?? []).map((e) => projectErrorEntry(e as ObservedErrorEntry)),
      steps: (result.steps ?? []).map((s) => projectStep(s as ObservedStep)),
      attachments: (result.attachments ?? []).map((a) => projectAttachment(a as ObservedAttachment))
    }
    this.records.push(record)
    if (!isUnexpectedResult(record)) return
    try {
      if (this.session === null) this.session = createFirstFailureSession(RESULTS_DIR)
      const first = this.session.maybeArchive(record) // 同步写——onTestEnd 返回前首案已落盘
      if (first.archived && first.caseHash) preserveFirstFailure(first.caseHash)
    } catch (err) {
      console.warn('[first-failure] 首败存档失败（不改测试结论）', err)
    }
  }

  /** 返回 void：绝不使用 Playwright 的 onEnd 返回值改写退出码通道 */
  onEnd(result: FullResult): void {
    this.cliStatus = result.status
    process.once('exit', (code) => {
      this.writeSummaryAtExit(typeof code === 'number' ? code : null)
    })
  }

  private readRoundEndExitCode(): number | null {
    if (this.launchDir === null) return null
    try {
      const end = JSON.parse(readFileSync(join(this.launchDir, ROUND_END_FILE), 'utf-8')) as { exitCode?: unknown }
      return typeof end.exitCode === 'number' ? end.exitCode : null
    } catch {
      return null // end 缺席=round-end.exitCode 缺证（matches=null，reasons 由 launch 段记）
    }
  }

  /** exit 同步摘要步：owner 钩子（globalSetup 先登记）已写好 end 后才运行；
   *  全部异常降级为 console.warn——缺摘要本身即验收失败，不造假摘要。
   *  ③-B 追加：同一输入原样落 round-summary-input-latest.json（活观测快照）——
   *  外部父轮（历史 e2e 串行入口）在轮 end 后读它、核 runId、覆盖父层才知字段
   *  （cliExitCode/roundEndExitCode/launchDir），复用同一 buildRoundSummary 在
   *  格证据目录收口完整摘要；子进程此刻无内码、父层 round-end 未写——快照的
   *  cliExitCode/roundEndExitCode 恒 null（由父层覆盖，不在此猜值）。写失败只
   *  warn 不抛（与既有纪律一致；父层收口对缺失记 reason 不造假摘要）。 */
  private writeSummaryAtExit(exitCode: number | null): void {
    if (!this.sawTestEnd) return // --list：无执行积累，不发布执行摘要、不写快照
    const session = this.session
    const input: RoundSummaryInput = {
      sawTestEnd: this.sawTestEnd,
      runId: this.runId,
      platform: process.platform,
      pwRunStamp: this.pwRunStamp,
      groups: this.group === null ? [] : [this.group],
      cliStatus: this.cliStatus,
      cliExitCode: exitCode,
      roundEndExitCode: this.readRoundEndExitCode(),
      records: this.records,
      collectedCaseKeys: this.collectedCaseKeys,
      launchDir: this.launchDir,
      firstFailures: {
        expected: session === null ? 0 : session.unexpectedCount(),
        archived: session === null ? 0 : session.archivedCount(),
        attachmentBytes: session === null ? 0 : session.attachmentBytes(),
        capBytes: ROUND_ATTACHMENT_CAP_BYTES,
        archivePath: session === null ? null : session.manifestPath(),
        archiveErrors: session === null ? [] : [...session.archiveErrors()]
      }
    }
    try {
      // 快照编码落盘点（与 runner-core 读回点 decodeFromSnapshot 成对）：Buffer
      // 附件显式标记为 base64 形态——父层读回恢复 Buffer 后 recordDigest 与子
      // 层直构同判（相同 body 幂等/不同 body 冲突）。
      writeFileSync(join(RESULTS_DIR, ROUND_SUMMARY_INPUT_FILE), `${JSON.stringify(encodeForSnapshot(input), null, 2)}\n`)
    } catch (err) {
      console.warn('[first-failure] 轮摘要输入快照写盘失败（父层收口缺账如实；不改退出码）', err)
    }
    try {
      const summary: RoundSummary | null = buildRoundSummary(input)
      if (summary === null) return
      writeRoundSummaryFileSync(join(RESULTS_DIR, ROUND_SUMMARY_FILE), summary)
    } catch (err) {
      console.warn('[first-failure] 轮摘要写盘失败（缺摘要即验收失败；不改退出码）', err)
    }
  }
}

export default FirstFailureReporter
