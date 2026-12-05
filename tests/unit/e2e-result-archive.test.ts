/**
 * [F-TESTSYS-01 ②批] e2e 首败存档与轮小摘要合约测试（实现=
 * tests/utils/e2e-first-failure.ts＋tests/utils/e2e-round-summary.ts；消费方=
 * tests/e2e/first-failure-reporter.ts 薄壳——reporter 本身由真窗 A/B/C 验收，
 * 不在 vitest 面（vitest exclude tests/e2e/**）。合成 record/ledger＋真实 fs
 * 临时目录；用例名=规划 §6.3 逐条照抄，先红后绿（红证=新导出缺失）。判定
 * 依据：首败谓词不限定 retry=0；意外通过是唯一允许无错误正文的非预期结果；
 * 缺账=null 不是 0；附件整轮共享 262144 B 预算、超限整件略过不截断；
 * error-context≠页面快照（pageSnapshot 三态）；归档失败不改退出码。
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ROUND_ATTACHMENT_CAP_BYTES, caseHash, createFirstFailureSession, decodeFromSnapshot,
  encodeForSnapshot, extractErrorText, firstFailureArchiveKey, isUnexpectedResult, lastStageOf,
  projectAttachment, projectStep,
  type FirstFailureCaseRecord, type FirstFailureManifest, type ObservedTestEnd
} from '../utils/e2e-first-failure'
import {
  buildRoundSummary, caseKeyOfParts, writeRoundSummaryFileSync,
  type RoundSummary, type RoundSummaryInput
} from '../utils/e2e-round-summary'
import {
  ATTEMPTS_FILE, LAUNCH_ATTEMPT_SCHEMA, LAUNCH_OUTCOME_SCHEMA, LAUNCH_ROUND_SCHEMA
} from '../utils/e2e-launch-log.mjs'

const tmps: string[] = []
function freshDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tmps.push(dir)
  return dir
}
afterEach(async () => {
  for (const dir of tmps.splice(0)) await rmSync(dir, { recursive: true, force: true })
})

const RUN = 'lr-w2-unit'
const FAIL_ERR = { message: 'Error: W2-ORIGINAL-FIRST-FAIL', stack: 'Error: W2-ORIGINAL-FIRST-FAIL\n    at w2.spec.ts:7:11' }

/** 合成 onTestEnd 记录（默认=retry0 通过的普通用例） */
function rec(patch: Partial<ObservedTestEnd>): ObservedTestEnd {
  return {
    runId: RUN, platform: 'linux', group: 'playwright-cli', project: 'app',
    testId: 'c1', title: 'c1', titlePath: ['c1'], file: 'w2.spec.ts',
    repeatEachIndex: 0, retry: 0, expectedStatus: 'passed', status: 'passed',
    error: null, errors: [], steps: [], attachments: [], ...patch
  }
}
/** 普通首败记录（message+stack 齐全） */
function failRec(patch: Partial<ObservedTestEnd>): ObservedTestEnd {
  return rec({ status: 'failed', error: FAIL_ERR, errors: [FAIL_ERR], ...patch })
}

function latestDirOf(root: string): string {
  return join(root, 'first-failure-latest')
}
function readManifest(root: string): FirstFailureManifest {
  return JSON.parse(readFileSync(join(latestDirOf(root), 'manifest.json'), 'utf-8')) as FirstFailureManifest
}
function readCase(root: string, hash: string): FirstFailureCaseRecord {
  return JSON.parse(readFileSync(join(latestDirOf(root), 'cases', hash, 'case.json'), 'utf-8')) as FirstFailureCaseRecord
}

/** 合成轮目录（round-start/end＋ledger——§6.3 第 13/14/15 例用） */
function attemptLine(runId: string, launchId: string, attempt: number): string {
  return `${JSON.stringify({ schema: LAUNCH_ATTEMPT_SCHEMA, runId, launchId, attempt, groupPhase: 'all', tMonoMs: 1.5 })}\n`
}
function outcomeLine(runId: string, launchId: string, attempt: number, outcome: string): string {
  return `${JSON.stringify({ schema: LAUNCH_OUTCOME_SCHEMA, runId, launchId, attempt, outcome, pid: 4242, durationMs: 8 })}\n`
}
function makeRoundDir(runId: string, ledger: string, withEnd = true, withLedger = true): string {
  const dir = freshDir('w2-round-')
  writeFileSync(join(dir, 'round-start.json'), `${JSON.stringify({ schema: LAUNCH_ROUND_SCHEMA, phase: 'start', runId, mode: 'execute', label: 'playwright-cli', hostPid: 1, argv: [], startedAt: '2026-12-04T00:00:00.000Z' })}\n`)
  if (withEnd) writeFileSync(join(dir, 'round-end.json'), `${JSON.stringify({ schema: LAUNCH_ROUND_SCHEMA, phase: 'end', runId, status: 'cli-exit', endedAt: '2026-12-04T00:00:09.000Z', hostPid: 1, exitCode: 0 })}\n`)
  if (withLedger) writeFileSync(join(dir, ATTEMPTS_FILE), ledger)
  return dir
}

/** 摘要输入基座（默认=无首败完整执行轮） */
function summaryInput(patch: Partial<RoundSummaryInput>): RoundSummaryInput {
  return {
    sawTestEnd: true, runId: RUN, platform: 'linux', pwRunStamp: 'w2-unit',
    groups: ['playwright-cli'], cliStatus: 'passed', cliExitCode: 0, roundEndExitCode: 0,
    records: [], collectedCaseKeys: [], launchDir: null,
    firstFailures: { expected: 0, archived: 0, attachmentBytes: 0, capBytes: ROUND_ATTACHMENT_CAP_BYTES, archivePath: null, archiveErrors: [] },
    ...patch
  }
}

describe('F-TESTSYS-01② 首败存档与轮小摘要（规划 §6.3 用例照抄）', () => {
  it('普通首败保存原始 message 和 stack，retry=1 passed 不覆盖 retry=0 原文', () => {
    const root = freshDir('w2-archive-')
    const session = createFirstFailureSession(root)
    const first = session.maybeArchive(failRec({ testId: 'c1', retry: 0 }))
    expect(first.archived).toBe(true)
    // retry=1 通过=预期结果——不存档、不改写首案
    expect(session.maybeArchive(failRec({ testId: 'c1', retry: 1, status: 'passed', error: null, errors: [] })).archived).toBe(false)
    const hash = first.caseHash
    expect(hash).not.toBeNull()
    const errorTxt = readFileSync(join(latestDirOf(root), 'cases', hash ?? '', 'error.txt'), 'utf-8')
    expect(errorTxt).toContain('W2-ORIGINAL-FIRST-FAIL')
    expect(errorTxt).toContain('at w2.spec.ts:7:11')
    const caseJson = readCase(root, hash ?? '')
    expect(caseJson.retry).toBe(0)
    expect(caseJson.errorTextState).toBe('ok')
    const errors = JSON.parse(readFileSync(join(latestDirOf(root), 'cases', hash ?? '', 'errors.json'), 'utf-8')) as { error: { message?: string } | null; errors: Array<{ stack?: string }> }
    expect(errors.error?.message).toContain('W2-ORIGINAL-FIRST-FAIL')
    expect(errors.errors[0]?.stack).toContain('at w2.spec.ts:7:11')
    // 完全重复的首败输入=幂等复用（archived 数不增加）
    expect(session.maybeArchive(failRec({ testId: 'c1', retry: 0 }))).toMatchObject({ archived: false, alreadySeen: true })
    expect(session.archivedCount()).toBe(1)
  })

  it('预期 failed 和 skipped 不入档，首个非预期结果不限定为 retry=0', () => {
    const root = freshDir('w2-archive-')
    const session = createFirstFailureSession(root)
    expect(session.maybeArchive(rec({ testId: 'ex', expectedStatus: 'failed', status: 'failed' })).archived).toBe(false)
    expect(session.maybeArchive(rec({ testId: 'sk', status: 'skipped' })).archived).toBe(false)
    // retry=0 skip、retry=1 才出现非预期——存 retry=1，不硬编码 retry=0
    const out = session.maybeArchive(failRec({ testId: 'mx', retry: 1 }))
    expect(out.archived).toBe(true)
    expect(readCase(root, out.caseHash ?? '').retry).toBe(1)
    expect(session.archivedCount()).toBe(1)
  })

  it('test.fail 意外通过即使 errors 为空也入档，errorTextState 为 not-applicable 且不伪造 Error', () => {
    const root = freshDir('w2-archive-')
    const session = createFirstFailureSession(root)
    const out = session.maybeArchive(rec({ testId: 'up', expectedStatus: 'failed', status: 'passed' }))
    expect(out.archived).toBe(true)
    const caseJson = readCase(root, out.caseHash ?? '')
    expect(caseJson.errorTextState).toBe('not-applicable-unexpected-pass')
    expect(caseJson.complete).toBe(true)
    const caseDir = join(latestDirOf(root), 'cases', out.caseHash ?? '')
    expect(existsSync(join(caseDir, 'error.txt'))).toBe(false)
    const errors = JSON.parse(readFileSync(join(caseDir, 'errors.json'), 'utf-8')) as { error: unknown; errors: unknown[] }
    expect(errors.error).toBeNull()
    expect(errors.errors).toEqual([])
  })

  it('无窗 thrown value 没有 message 仍写 error.txt，lastStage 为 pre-window refusal，pageSnapshot 为 absent', () => {
    const root = freshDir('w2-archive-')
    const session = createFirstFailureSession(root)
    const steps = [
      { category: 'hook', title: 'Before Hooks', error: null, steps: [] },
      { category: 'test.step', title: 'pre-window refusal', error: { value: "'W2-ORIGINAL-NO-WINDOW'" }, steps: [] },
      { category: 'hook', title: 'After Hooks', error: null, steps: [] }
    ]
    const valueErr = { value: "'W2-ORIGINAL-NO-WINDOW'" }
    const out = session.maybeArchive(rec({ testId: 'nw', status: 'failed', error: valueErr, errors: [valueErr], steps }))
    expect(out.archived).toBe(true)
    const caseJson = readCase(root, out.caseHash ?? '')
    expect(readFileSync(join(latestDirOf(root), 'cases', out.caseHash ?? '', 'error.txt'), 'utf-8')).toContain('W2-ORIGINAL-NO-WINDOW')
    expect(caseJson.lastStage).toBe('pre-window refusal')
    expect(caseJson.pageSnapshot).toBe('absent')
    expect(caseJson.errorTextState).toBe('ok')
  })

  it('path 与 body 附件均按原字节保存，contentType 和 sourceKind 不互换', () => {
    const root = freshDir('w2-archive-')
    const srcDir = freshDir('w2-att-')
    const pathFile = join(srcDir, 'note.txt')
    writeFileSync(pathFile, 'W2-PATH-BYTES')
    const session = createFirstFailureSession(root)
    const out = session.maybeArchive(failRec({ testId: 'att', attachments: [
      { name: 'note', contentType: 'text/plain', path: pathFile },
      { name: 'payload', contentType: 'application/json', body: Buffer.from('W2-BODY-BYTES') }
    ] }))
    expect(out.archived).toBe(true)
    const caseJson = readCase(root, out.caseHash ?? '')
    const [a1, a2] = caseJson.attachments
    expect(a1).toMatchObject({ name: 'note', contentType: 'text/plain', sourceKind: 'path', disposition: 'saved' })
    expect(a2).toMatchObject({ name: 'payload', contentType: 'application/json', sourceKind: 'body', disposition: 'saved' })
    expect(readFileSync(join(latestDirOf(root), 'cases', out.caseHash ?? '', a1?.storedPath ?? ''), 'utf-8')).toBe('W2-PATH-BYTES')
    expect(readFileSync(join(latestDirOf(root), 'cases', out.caseHash ?? '', a2?.storedPath ?? ''), 'utf-8')).toBe('W2-BODY-BYTES')
    expect(caseJson.complete).toBe(true)
  })

  it('error-context 无 Page snapshot 标题时为 absent，有该标题的正对照为 present', () => {
    const rootA = freshDir('w2-archive-')
    const sessionA = createFirstFailureSession(rootA)
    const outA = sessionA.maybeArchive(failRec({ testId: 'ctx', attachments: [
      { name: 'error-context', contentType: 'text/markdown', body: Buffer.from('# Instructions\n\n# Error details\n') }
    ] }))
    expect(readCase(rootA, outA.caseHash ?? '').pageSnapshot).toBe('absent')
    const rootB = freshDir('w2-archive-')
    const sessionB = createFirstFailureSession(rootB)
    const outB = sessionB.maybeArchive(failRec({ testId: 'ctx', attachments: [
      { name: 'error-context', contentType: 'text/markdown', body: Buffer.from('# Instructions\n\n# Page snapshot\n- button\n') }
    ] }))
    expect(readCase(rootB, outB.caseHash ?? '').pageSnapshot).toBe('present')
  })

  it('error-context 读取失败或被上限略过时 pageSnapshot 为 unknown 而不是 absent', () => {
    // 读取失败：path 指向不存在的文件
    const rootA = freshDir('w2-archive-')
    const sessionA = createFirstFailureSession(rootA)
    const outA = sessionA.maybeArchive(failRec({ testId: 'ctx', attachments: [
      { name: 'error-context', contentType: 'text/markdown', path: join(freshDir('w2-missing-'), 'absent.md') }
    ] }))
    expect(readCase(rootA, outA.caseHash ?? '').pageSnapshot).toBe('unknown')
    expect(readCase(rootA, outA.caseHash ?? '').complete).toBe(false)
    expect(sessionA.archiveErrors().length).toBeGreaterThan(0)
    // 上限略过：error-context 实体字节超过整轮预算——整件略过、不截断
    const rootB = freshDir('w2-archive-')
    const sessionB = createFirstFailureSession(rootB)
    const outB = sessionB.maybeArchive(failRec({ testId: 'ctx', attachments: [
      { name: 'error-context', contentType: 'text/markdown', body: Buffer.alloc(ROUND_ATTACHMENT_CAP_BYTES + 1, 65) }
    ] }))
    const caseB = readCase(rootB, outB.caseHash ?? '')
    expect(caseB.pageSnapshot).toBe('unknown')
    expect(caseB.complete).toBe(false)
    expect(caseB.attachments[0]?.disposition).toBe('omitted-round-cap')
    expect(existsSync(join(latestDirOf(rootB), 'cases', outB.caseHash ?? '', 'attachments'))).toBe(false)
  })

  it('ROUND_ATTACHMENT_CAP_BYTES 等于 262144，预算是整轮共享而非每用例各 256 KiB', () => {
    expect(ROUND_ATTACHMENT_CAP_BYTES).toBe(262144)
    const root = freshDir('w2-archive-')
    const session = createFirstFailureSession(root)
    expect(session.maybeArchive(failRec({ testId: 'c1', attachments: [
      { name: 'big-json', contentType: 'application/json', body: Buffer.alloc(200000, 65) }
    ] })).archived).toBe(true)
    // 第二个首案只剩 62144 B 余量：70000 B 附件整件略过（不按用例各给 256 KiB）
    const out = session.maybeArchive(failRec({ testId: 'c2', attachments: [
      { name: 'over-json', contentType: 'application/json', body: Buffer.alloc(70000, 66) }
    ] }))
    expect(out.archived).toBe(true)
    expect(session.attachmentBytes()).toBe(200000)
    const case2 = readCase(root, out.caseHash ?? '')
    expect(case2.attachments[0]).toMatchObject({ disposition: 'omitted-round-cap', bytes: 70000 })
    expect(case2.attachments[0]?.remainingBytes).toBe(62144)
    expect(case2.complete).toBe(false)
    expect(case2.errorTextState).toBe('ok')
  })

  it('附件超限整件略过且不截断，error-context 优先，原始错误正文仍完整', () => {
    const root = freshDir('w2-archive-')
    const session = createFirstFailureSession(root)
    const out = session.maybeArchive(failRec({ testId: 'c9', attachments: [
      { name: 'error-context', contentType: 'text/markdown', body: Buffer.from('# Instructions\n') },
      { name: 'huge', contentType: 'application/json', body: Buffer.alloc(300000, 66) },
      { name: 'small', contentType: 'text/plain', body: Buffer.from('tiny-bytes') }
    ] }))
    expect(out.archived).toBe(true)
    const caseJson = readCase(root, out.caseHash ?? '')
    expect(caseJson.attachments.map((a) => a.disposition)).toEqual(['saved', 'omitted-round-cap', 'saved'])
    const attDir = join(latestDirOf(root), 'cases', out.caseHash ?? '', 'attachments')
    expect(readdirSync(attDir).sort()).toEqual(['1-error-context', '3-small'])
    expect(readFileSync(join(attDir, '1-error-context'), 'utf-8')).toBe('# Instructions\n')
    expect(readFileSync(join(attDir, '3-small'), 'utf-8')).toBe('tiny-bytes')
    expect(readFileSync(join(latestDirOf(root), 'cases', out.caseHash ?? '', 'error.txt'), 'utf-8')).toContain('W2-ORIGINAL-FIRST-FAIL')
  })

  it('trace/zip、视频和非白名单二进制不进入首败档', () => {
    const root = freshDir('w2-archive-')
    const session = createFirstFailureSession(root)
    const out = session.maybeArchive(failRec({ testId: 'bin', attachments: [
      { name: 'trace', contentType: 'application/zip', body: Buffer.from('zip-bytes') },
      { name: 'video', contentType: 'video/webm', body: Buffer.from('video-bytes') },
      { name: 'doc', contentType: 'application/pdf', body: Buffer.from('pdf-bytes') }
    ] }))
    expect(out.archived).toBe(true)
    const caseJson = readCase(root, out.caseHash ?? '')
    expect(caseJson.attachments.map((a) => a.disposition)).toEqual(['skipped-policy', 'skipped-policy', 'skipped-policy'])
    expect(caseJson.attachmentBytes).toBe(0)
    expect(caseJson.complete).toBe(true)
    expect(caseJson.pageSnapshot).toBe('absent')
    expect(existsSync(join(latestDirOf(root), 'cases', out.caseHash ?? '', 'attachments'))).toBe(false)
  })

  it('相同 case/retry 记录输入两次计数不翻倍，冲突副本记 notRunOrMissingEvidence', () => {
    const root = freshDir('w2-archive-')
    const session = createFirstFailureSession(root)
    const src = failRec({ testId: 'dup', attachments: [{ name: 'note', contentType: 'text/plain', body: Buffer.from('x') }] })
    expect(session.maybeArchive(src).archived).toBe(true)
    expect(session.maybeArchive(src)).toMatchObject({ archived: false, alreadySeen: true })
    expect(session.archivedCount()).toBe(1)
    expect(session.attachmentBytes()).toBe(1)
    // 同 case/retry 不同正文=冲突：该例归 notRunOrMissingEvidence＋原因，不以先到者掩盖
    const summary = buildRoundSummary(summaryInput({ records: [
      failRec({ testId: 'cc', retry: 0, error: { message: 'A' }, errors: [{ message: 'A' }] }),
      failRec({ testId: 'cc', retry: 0, error: { message: 'B' }, errors: [{ message: 'B' }] })
    ] }))
    expect(summary?.cases.notRunOrMissingEvidence).toBe(1)
    expect(summary?.evidence.complete).toBe(false)
    expect(summary?.evidence.reasons.join('')).toContain('不同状态或正文')
  })

  // ── ③-B 快照往返（补切片复审 finding 1）：附件 body 可为 Buffer——reporter
  // 落盘点显式编码、runner-core 读回点成对恢复（不进 e2e-round-summary 纯函数）；
  // 往返后 recordDigest 必须与子层直构同判：相同 Buffer 幂等去重、不同 Buffer
  // 冲突归类。两路径断言同结果（父层 end 后复用同一纯摘要函数的无损要求）。 ──
  it('Buffer 附件经快照往返后相同 body 去重幂等——子层直构与快照往返双路径同结果', () => {
    const buildRecords = () => [
      rec({ testId: 'buf-dup', attachments: [{ name: 'audit', contentType: 'application/json', body: Buffer.from('same-audit-bytes') }] }),
      rec({ testId: 'buf-dup', attachments: [{ name: 'audit', contentType: 'application/json', body: Buffer.from('same-audit-bytes') }] })
    ]
    const direct = buildRoundSummary(summaryInput({ records: buildRecords() }))
    const roundTripped = decodeFromSnapshot(JSON.parse(JSON.stringify(encodeForSnapshot(summaryInput({ records: buildRecords() })))))
    const viaSnapshot = buildRoundSummary(roundTripped as RoundSummaryInput)
    for (const summary of [direct, viaSnapshot]) {
      expect(summary?.cases.firstPass).toBe(1)
      expect(summary?.framework.resultRecords).toBe(1)
      expect(summary?.cases.notRunOrMissingEvidence).toBe(0)
      // 幂等判据=零冲突原因（夹具 launchDir=null 自带轮目录缺失 reason，
      // evidence.complete 不作为幂等面）
      expect(summary?.evidence.reasons.join('')).not.toContain('不同状态或正文')
    }
    expect(JSON.stringify(viaSnapshot)).toEqual(JSON.stringify(direct))
  })

  it('Buffer 附件经快照往返后不同 body 按冲突归类——子层直构与快照往返双路径同结果', () => {
    const buildRecords = () => [
      rec({ testId: 'buf-cc', attachments: [{ name: 'audit', contentType: 'application/json', body: Buffer.from('payload-A') }] }),
      rec({ testId: 'buf-cc', attachments: [{ name: 'audit', contentType: 'application/json', body: Buffer.from('payload-B') }] })
    ]
    const direct = buildRoundSummary(summaryInput({ records: buildRecords() }))
    const roundTripped = decodeFromSnapshot(JSON.parse(JSON.stringify(encodeForSnapshot(summaryInput({ records: buildRecords() })))))
    const viaSnapshot = buildRoundSummary(roundTripped as RoundSummaryInput)
    for (const summary of [direct, viaSnapshot]) {
      expect(summary?.cases.notRunOrMissingEvidence).toBe(1)
      expect(summary?.evidence.complete).toBe(false)
      expect(summary?.evidence.reasons.join('')).toContain('不同状态或正文')
    }
  })

  // ③真窗验收 B 首跑实据（20261205-w3-accept-b/01-group-all.log）：真实失败
  // result 的错误对象嵌套 190+ 层，encodeForSnapshot 朴素递归在 reporter exit
  // 摘要步爆栈（RangeError: Maximum call stack size exceeded），快照缺失→
  // runner 判「round-summary-input 快照缺失」红。本例先红后绿驱动迭代化修复。
  it('深嵌套对象经 encodeForSnapshot 不爆栈且浅层往返保真', () => {
    // encode 面：30000 层（远超递归栈阈）不抛 RangeError，顶层结构与叶子
    // Buffer 标记形态保真（JSON.stringify 全量往返受 V8 自身深度限制，不是
    // 本修复责任面——真实 B 轮失败栈全在 encodeForSnapshot，见回执）
    let deep: Record<string, unknown> = { leaf: Buffer.from('deep-leaf') }
    for (let i = 0; i < 30000; i++) deep = { nested: deep }
    const encoded = encodeForSnapshot(deep) as Record<string, unknown>
    expect(Object.keys(encoded)).toEqual(['nested'])
    // decode 面：300 层完整 JSON 往返（该深度 stringify/parse 安全）
    let mid: Record<string, unknown> = { leaf: Buffer.from('mid-leaf') }
    for (let i = 0; i < 300; i++) mid = { nested: mid }
    const decoded = decodeFromSnapshot(JSON.parse(JSON.stringify(encodeForSnapshot(mid))))
    expect(decoded).toEqual(mid)
  })

  // ③真窗验收 B 复跑 OOM 实据（20261205-w3-accept-b/01-group-all.log 复跑段：
  // 4GB heap 耗尽 abort）：PW step.parent 回引/error.cause 自环使无防护编码
  // 无限展开。合约：真环→清晰 throw（不 OOM/不爆栈）；DAG 共享→合法多份展开。
  it('循环引用经 encodeForSnapshot 抛清晰错误；DAG 共享合法展开', () => {
    const cyclic: Record<string, unknown> = { name: 'c' }
    cyclic.self = cyclic
    expect(() => encodeForSnapshot(cyclic)).toThrow(/循环引用/)
    const shared = { payload: Buffer.from('shared-bytes') }
    const dag = { a: shared, b: shared }
    const encoded = JSON.parse(JSON.stringify(encodeForSnapshot(dag))) as { a: { payload: unknown }, b: { payload: unknown } }
    expect(JSON.stringify(encoded.a)).toEqual(JSON.stringify(encoded.b))
    expect((encoded.a.payload as { data: string }).data).toBe(Buffer.from('shared-bytes').toString('base64'))
  })

  it('projectStep/projectAttachment 按声明面投影——剥 parent 回引与未声明宿主字段', () => {
    // 模拟 PW 原生 step：声明面外带 parent 回引与宿主引用
    const parentLike: Record<string, unknown> = { title: '外层', category: 'hook' }
    const childLike: Record<string, unknown> = { title: '内层', steps: [], parent: parentLike, hostRef: globalThis }
    parentLike.steps = [childLike]
    const projected = projectStep(parentLike as unknown as Parameters<typeof projectStep>[0])
    expect(JSON.stringify(projected)).toBe(JSON.stringify({
      title: '外层',
      category: 'hook',
      steps: [{ title: '内层', steps: [] }]
    }))
    // 投影后对象可整体安全 JSON 化（含 encode 往返）
    expect(() => JSON.stringify(encodeForSnapshot(projected))).not.toThrow()
    const att = projectAttachment({ name: 'ctx', contentType: 'text/markdown', path: '/tmp/x.md', body: Buffer.from('z') } as Parameters<typeof projectAttachment>[0])
    expect(att).toEqual({ name: 'ctx', contentType: 'text/markdown', path: '/tmp/x.md', body: Buffer.from('z') })
  })

  it('首次通过、复跑通过、最终失败、未跑缺证分别归类，expected 和 skipped 独立计数', () => {
    const summary = buildRoundSummary(summaryInput({
      records: [
        rec({ testId: 'pa' }),
        failRec({ testId: 'rb', retry: 0 }),
        rec({ testId: 'rb', retry: 1 }),
        failRec({ testId: 'ff' }),
        rec({ testId: 'ex', expectedStatus: 'failed', status: 'failed' }),
        rec({ testId: 'sk', status: 'skipped' })
      ],
      collectedCaseKeys: ['app|pa|0', 'app|rb|0', 'app|ff|0', 'app|ex|0', 'app|sk|0', 'app|miss|0']
    }))
    expect(summary?.cases).toEqual({ firstPass: 1, retryPass: 1, failed: 1, notRunOrMissingEvidence: 1, expected: 1, skipped: 1 })
    expect(summary?.framework.resultRecords).toBe(6)
    expect(summary?.framework.retryAttempts).toBe(1)
    expect(summary?.evidence.complete).toBe(false)
    expect(summary?.evidence.reasons.join('')).toContain('app|miss|0')
  })

  it('完整 T2 账本按 runId launchId attempt 去重，首窗 outcome 重试与框架 retry 分开计数', () => {
    const ledger = [
      // 3 个逻辑启动、4 次尝试（L2 首窗挂起重试一次）——attempts=attempt 行数
      attemptLine(RUN, 's1-L1', 1), outcomeLine(RUN, 's1-L1', 1, 'ok'), outcomeLine(RUN, 's1-L1', 1, 'app-exit'),
      attemptLine(RUN, 's1-L2', 1), outcomeLine(RUN, 's1-L2', 1, 'firstwindow-timeout-retry'),
      attemptLine(RUN, 's1-L2', 2), outcomeLine(RUN, 's1-L2', 2, 'ok'), outcomeLine(RUN, 's1-L2', 2, 'app-exit'),
      attemptLine(RUN, 's1-L3', 1), outcomeLine(RUN, 's1-L3', 1, 'ok'), outcomeLine(RUN, 's1-L3', 1, 'app-exit')
    ].join('')
    const dir = makeRoundDir(RUN, ledger)
    const summary = buildRoundSummary(summaryInput({
      launchDir: dir,
      records: [failRec({ testId: 'fw', retry: 0 }), rec({ testId: 'fw', retry: 1 })]
    }))
    expect(summary?.launch).toMatchObject({ complete: true, attempts: 4, firstWindowRetries: 1, missingOutcomeCount: 0, missingExitEvidenceCount: 0 })
    expect(summary?.framework.retryAttempts).toBe(1)
    expect(summary?.framework.resultRecords).toBe(2)
    expect(summary?.evidence.complete).toBe(true)
  })

  it('同一有效轮摘要输入两次 attempts 和 firstWindowRetries 不翻倍', () => {
    const ledger = [
      attemptLine(RUN, 's1-L1', 1), outcomeLine(RUN, 's1-L1', 1, 'firstwindow-timeout-retry'),
      attemptLine(RUN, 's1-L1', 2), outcomeLine(RUN, 's1-L1', 2, 'ok'), outcomeLine(RUN, 's1-L1', 2, 'app-exit')
    ].join('')
    const dir = makeRoundDir(RUN, ledger)
    const input = summaryInput({ launchDir: dir, records: [failRec({ testId: 'fw' })], firstFailures: { expected: 1, archived: 1, attachmentBytes: 5, capBytes: ROUND_ATTACHMENT_CAP_BYTES, archivePath: 'test-results/first-failure-latest/manifest.json', archiveErrors: [] } })
    const a: RoundSummary | null = buildRoundSummary(input)
    const b: RoundSummary | null = buildRoundSummary(input)
    expect(a).not.toBeNull()
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
    expect(b?.launch.attempts).toBe(2)
    expect(b?.launch.firstWindowRetries).toBe(1)
    expect(writeRoundSummaryFileSync).toBeDefined()
    const file = join(freshDir('w2-sum-'), 'round-summary-latest.json')
    writeRoundSummaryFileSync(file, b as RoundSummary)
    expect(JSON.parse(readFileSync(file, 'utf-8'))).toEqual(b)
  })

  it('round-end 缺失、账本缺失、截断或重复键时 launch 数值为 null 且 reasons 非空', () => {
    const noEnd = makeRoundDir(RUN, attemptLine(RUN, 's1-L1', 1), false)
    const noLedger = makeRoundDir(RUN, '')
    rmSync(join(noLedger, ATTEMPTS_FILE))
    const truncated = makeRoundDir(RUN, attemptLine(RUN, 's1-L1', 1).trimEnd())
    const dupKey = makeRoundDir(RUN, attemptLine(RUN, 's1-L1', 1) + attemptLine(RUN, 's1-L1', 1))
    for (const dir of [noEnd, noLedger, truncated, dupKey]) {
      const summary = buildRoundSummary(summaryInput({ launchDir: dir }))
      expect(summary?.launch.complete).toBe(false)
      expect(summary?.launch.attempts).toBeNull()
      expect(summary?.launch.firstWindowRetries).toBeNull()
      expect(summary?.launch.missingOutcomeCount).toBeNull()
      expect(summary?.launch.missingExitEvidenceCount).toBeNull()
      expect(summary?.launch.reasons.length).toBeGreaterThan(0)
      expect(summary?.evidence.complete).toBe(false)
    }
  })

  it('成功轮保留旧首败档但摘要不引用旧档，下一有首败轮才替换 latest', () => {
    const root = freshDir('w2-archive-')
    const session1 = createFirstFailureSession(root)
    expect(session1.maybeArchive(failRec({ runId: 'lr-r1', testId: 'old' })).archived).toBe(true)
    const manifest1 = readManifest(root)
    expect(manifest1.runId).toBe('lr-r1')
    const oldCasePath = join(latestDirOf(root), 'cases', manifest1.cases[0]?.hash ?? '', 'errors.json')
    const oldBytes = readFileSync(oldCasePath)
    // 成功轮：摘要首败指针为 null（旧档保留但不被引用为本轮证据）
    const okSummary = buildRoundSummary(summaryInput({
      runId: 'lr-r2', records: [rec({ runId: 'lr-r2', testId: 'ok1' })],
      collectedCaseKeys: [caseKeyOfParts('app', 'ok1', 0)],
      firstFailures: { expected: 0, archived: 0, attachmentBytes: 0, capBytes: ROUND_ATTACHMENT_CAP_BYTES, archivePath: null, archiveErrors: [] }
    }))
    expect(okSummary?.firstFailures.archivePath).toBeNull()
    expect(readFileSync(oldCasePath)).toEqual(oldBytes)
    // 下一有首败轮：latest 换为新轮清单
    const session2 = createFirstFailureSession(root)
    expect(session2.maybeArchive(failRec({ runId: 'lr-r2', testId: 'new' })).archived).toBe(true)
    const manifest2 = readManifest(root)
    expect(manifest2.runId).toBe('lr-r2')
    expect(manifest2.cases).toHaveLength(1)
    expect(existsSync(join(latestDirOf(root), 'cases', manifest1.cases[0]?.hash ?? ''))).toBe(false)
  })

  it('归档写入失败只报告 archiveErrors，不改 TestResult、cliExitCode 或 process.exitCode', () => {
    const dir = freshDir('w2-archive-')
    const blocker = join(dir, 'blocker')
    writeFileSync(blocker, 'x')
    const beforeExitCode = process.exitCode
    const session = createFirstFailureSession(join(blocker, 'sub'))
    const out = session.maybeArchive(failRec({}))
    expect(out.archived).toBe(false)
    expect(session.archiveErrors().length).toBeGreaterThan(0)
    expect(session.unexpectedCount()).toBe(1)
    expect(process.exitCode).toBe(beforeExitCode)
    // 输入记录对象不被存档层改写（TestResult 非改写面）
    const src = failRec({ attachments: [{ name: 'note', contentType: 'text/plain', body: Buffer.from('y') }] })
    const snapshot = JSON.stringify(src)
    createFirstFailureSession(join(blocker, 'sub2')).maybeArchive(src)
    expect(JSON.stringify(src)).toBe(snapshot)
    // 摘要层携带同一原因：archived≠expected 且 archiveErrors 非空 → evidence 不完整
    const summary = buildRoundSummary(summaryInput({ firstFailures: { expected: 1, archived: 0, attachmentBytes: 0, capBytes: ROUND_ATTACHMENT_CAP_BYTES, archivePath: null, archiveErrors: [...session.archiveErrors()] } }))
    expect(summary?.evidence.complete).toBe(false)
    expect(summary?.evidence.reasons.join('')).toContain('归档错误')
  })

  it('无 onTestEnd 的 list 输入不产执行摘要；全跳过但有真实结果的执行轮可以产摘要', () => {
    expect(buildRoundSummary(summaryInput({ sawTestEnd: false }))).toBeNull()
    const allSkipped = buildRoundSummary(summaryInput({ records: [
      rec({ testId: 's1', status: 'skipped' }),
      rec({ testId: 's2', status: 'skipped' })
    ] }))
    expect(allSkipped).not.toBeNull()
    expect(allSkipped?.cases).toEqual({ firstPass: 0, retryPass: 0, failed: 0, notRunOrMissingEvidence: 0, expected: 0, skipped: 2 })
    expect(allSkipped?.framework.resultRecords).toBe(2)
  })

  // ── 谓词/提取纯函数钉（支撑 §6.3 判据，防实现漂移） ──

  it('谓词与存档键纯函数钉：skip 不算非预期、retry 入键、hash 仅路径安全', () => {
    expect(isUnexpectedResult({ status: 'failed', expectedStatus: 'passed' })).toBe(true)
    expect(isUnexpectedResult({ status: 'skipped', expectedStatus: 'passed' })).toBe(false)
    expect(isUnexpectedResult({ status: 'failed', expectedStatus: 'failed' })).toBe(false)
    expect(isUnexpectedResult({ status: 'passed', expectedStatus: 'failed' })).toBe(true)
    const base = { runId: RUN, platform: 'linux', group: null, project: 'app', testId: 't', repeatEachIndex: 2, retry: 1 }
    const key1 = firstFailureArchiveKey(rec(base))
    expect(key1).toContain('app')
    expect(key1).not.toBe(firstFailureArchiveKey(rec({ ...base, retry: 2 })))
    expect(caseHash(key1)).toMatch(/^[0-9a-f]{64}$/)
    const valueOnly = extractErrorText(rec({ status: 'failed', error: { value: "'X'" }, errors: [] }))
    expect(valueOnly.state).toBe('ok')
    expect(valueOnly.text).toContain('X')
    expect(extractErrorText(rec({ status: 'failed', error: null, errors: [] })).state).toBe('missing-error-evidence')
    const nested = [{ category: 'test.step', title: 'outer', error: { message: 'e' }, steps: [{ category: 'test.step', title: 'inner', error: { message: 'e' }, steps: [] }] }]
    expect(lastStageOf(rec({ status: 'failed', steps: nested }))).toBe('outer > inner')
    expect(lastStageOf(rec({ status: 'failed', steps: [] }))).toBeNull()
  })
})
