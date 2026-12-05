/**
 * [F-TESTSYS-01 ④B] CI e2e 取件器合约测试（实现=scripts/ci-e2e-evidence.mjs；
 * 规划=.zcode/dev-troupe/test-system-upgrade/wave4-impl-plan.md §3.2 逐条红绿）。
 * 夹具=合成轮（真实 fs 临时目录＋②真实 writer：createFirstFailureSession 产
 * first-failure-latest、buildRoundSummary 产 round-summary-latest.json）——
 * 不宣称验到真窗（无 Electron、无真实首窗）。逐轮身份核验（stamp/平台/label/
 * T2 runId/execute/退出码）、暂存而非累计（publish/<槽>/<轮号>/test-results/
 * 相对布局、目的叶不覆盖）、按本轮内容选文件（manifest/case.json/errors.json/
 * error.txt/核准 saved 附件）、限界（私有根内普通文件、拒绝对外路径/盘符/../
 * 跳根链接、bytes 核数、整轮 262144 B 预算）、合格性独立判定（缺摘要/轮号错/
 * manifest 旧轮/case complete=false/archiveErrors 报原因、不改被取件方字节）、
 * not_run 与聚合、CLI 两种装配形态（workflow 步骤＋历史父层回调导出）。
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ROUND_ATTACHMENT_CAP_BYTES, caseHash, createFirstFailureSession, type FirstFailureSession, type ObservedTestEnd
} from '../../utils/e2e-first-failure'
import { buildRoundSummary, caseKeyOfParts, writeRoundSummaryFileSync, type RoundSummary, type RoundSummaryInput } from '../../utils/e2e-round-summary'
import {
  ATTEMPTS_FILE, LAUNCH_ATTEMPT_SCHEMA, LAUNCH_OUTCOME_SCHEMA, LAUNCH_ROUND_SCHEMA,
  ROUND_END_FILE, ROUND_START_FILE
} from '../../utils/e2e-launch-log.mjs'
import {
  aggregateEvidenceResults, collectRoundEvidence, notRunEvidenceResult, RESULT_SCHEMA,
  type EvidenceResult
} from '../../../scripts/ci-e2e-evidence.mjs'

const TOOL = fileURLToPath(new URL('../../../scripts/ci-e2e-evidence.mjs', import.meta.url))

const tmps: string[] = []
function freshDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tmps.push(dir)
  return dir
}
afterEach(async () => {
  for (const dir of tmps.splice(0)) await rmSync(dir, { recursive: true, force: true })
})

function posixRel(from: string, to: string): string {
  return relative(from, to).split('\\').join('/')
}

// ── 合成记录夹具（形态同 e2e-result-archive.test.ts，字节/文案本轮专用） ──
const A_ERR = { message: 'Error: A-ROUND-ORIGINAL-FAIL', stack: 'Error: A-ROUND-ORIGINAL-FAIL\n    at a.spec.ts:7:11' }
const C_ERR = { message: 'Error: C-ROUND-ORIGINAL-FAIL', stack: 'Error: C-ROUND-ORIGINAL-FAIL\n    at c.spec.ts:3:5' }

function rec(patch: Partial<ObservedTestEnd>): ObservedTestEnd {
  return {
    runId: 'lr-x', platform: 'linux', group: 'playwright-cli', project: 'app',
    testId: 'c1', title: 'c1', titlePath: ['c1'], file: 'x.spec.ts',
    repeatEachIndex: 0, retry: 0, expectedStatus: 'passed', status: 'passed',
    error: null, errors: [], steps: [], attachments: [], ...patch
  }
}
function failRec(patch: Partial<ObservedTestEnd>): ObservedTestEnd {
  return rec({ status: 'failed', error: A_ERR, errors: [A_ERR], ...patch })
}

interface RoundSpec {
  runId: string
  stamp: string
  label?: string
  /** 实际 round-start.label（与摘要 groups 漂移的负控缝；缺省=label） */
  actualStartLabel?: string
  /** 实际 round-end.exitCode（与摘要 cliExitCode 漂移的负控缝；缺省=roundEndExitCode） */
  actualEndExitCode?: number
  platform?: string
  records: ObservedTestEnd[]
  collectedCaseKeys?: string[]
  session?: FirstFailureSession | null
  cliExitCode?: number
  cliStatus?: string
  roundEndExitCode?: number | null
  mode?: string
  /** 自定义账本原文（缺证负控用；缺省=空账本＝合法零尝试） */
  ledger?: string
  t2RunId?: string
  withT2?: boolean
  /** 摘要落盘前的字段篡改缝（子字段漂移负控——不同步 evidence.complete） */
  mutateSummary?: (summary: RoundSummary) => void
}

/** 账本事件行（与 e2e-launch-log writer 同 schema；负控账本用） */
function attemptLine(runId: string, launchId: string, attempt: number): string {
  return `${JSON.stringify({ schema: LAUNCH_ATTEMPT_SCHEMA, runId, launchId, attempt, groupPhase: 'all', tMonoMs: 1.5 })}\n`
}
function outcomeLine(runId: string, launchId: string, attempt: number, outcome: string): string {
  return `${JSON.stringify({ schema: LAUNCH_OUTCOME_SCHEMA, runId, launchId, attempt, outcome, pid: 4242, durationMs: 8 })}\n`
}

/** 合成一轮：T2 轮目录（beginLaunchRound 同名约定 run-launchlog-<runId>）＋
 * 可选首败档（调用方先用真实 session 产档）＋仓根相对 latest 摘要（②writer
 * 同构：writeRoundSummaryFileSync 落盘）。返回 manifest 仓根相对指针。 */
function buildRound(repoRoot: string, spec: RoundSpec): string | null {
  const resultsDir = join(repoRoot, 'test-results')
  mkdirSync(resultsDir, { recursive: true })
  const t2RunId = spec.t2RunId ?? spec.runId
  if (spec.withT2 !== false) {
    const t2Dir = join(resultsDir, `run-launchlog-${t2RunId}`)
    mkdirSync(t2Dir, { recursive: true })
    writeFileSync(join(t2Dir, ROUND_START_FILE), `${JSON.stringify({
      schema: LAUNCH_ROUND_SCHEMA, phase: 'start', runId: t2RunId, mode: spec.mode ?? 'execute',
      label: spec.actualStartLabel ?? spec.label ?? 'playwright-cli', hostPid: 1, argv: [], startedAt: '2026-12-05T00:00:00.000Z'
    })}\n`)
    writeFileSync(join(t2Dir, ROUND_END_FILE), `${JSON.stringify({
      schema: LAUNCH_ROUND_SCHEMA, phase: 'end', runId: t2RunId, status: 'cli-exit',
      endedAt: '2026-12-05T00:00:09.000Z', hostPid: 1,
      exitCode: spec.actualEndExitCode ?? spec.roundEndExitCode ?? spec.cliExitCode ?? 0
    })}\n`)
    writeFileSync(join(t2Dir, ATTEMPTS_FILE), spec.ledger ?? '')
  }
  const ff = spec.session === undefined || spec.session === null
    ? { expected: 0, archived: 0, attachmentBytes: 0, capBytes: ROUND_ATTACHMENT_CAP_BYTES, archivePath: null, archiveErrors: [] as string[] }
    : {
        expected: spec.session.unexpectedCount(),
        archived: spec.session.archivedCount(),
        attachmentBytes: spec.session.attachmentBytes(),
        capBytes: ROUND_ATTACHMENT_CAP_BYTES,
        archivePath: posixRel(repoRoot, spec.session.manifestPath() ?? ''),
        archiveErrors: [...spec.session.archiveErrors()]
      }
  const input: RoundSummaryInput = {
    sawTestEnd: true, runId: spec.runId, platform: spec.platform ?? 'linux', pwRunStamp: spec.stamp,
    groups: [spec.label ?? 'playwright-cli'], cliStatus: spec.cliStatus ?? 'passed',
    cliExitCode: spec.cliExitCode ?? 0, roundEndExitCode: spec.roundEndExitCode ?? spec.cliExitCode ?? 0,
    records: spec.records, collectedCaseKeys: spec.collectedCaseKeys ?? spec.records.map((r) => caseKeyOfParts(r.project, r.testId, r.repeatEachIndex)),
    launchDir: spec.withT2 === false ? null : join(resultsDir, `run-launchlog-${t2RunId}`),
    firstFailures: ff
  }
  const summary = buildRoundSummary(input)
  if (summary === null) throw new Error('夹具摘要构建失败（sawTestEnd 必真）')
  if (spec.mutateSummary !== undefined) spec.mutateSummary(summary)
  writeRoundSummaryFileSync(join(resultsDir, 'round-summary-latest.json'), summary)
  return spec.session === undefined || spec.session === null ? null : ff.archivePath
}

/** 取件便捷封装（staging 每测自建；默认期望 linux＋playwright-cli） */
function collect(repoRoot: string, staging: string, slot: string, opts: {
  stamp: string; platform?: string; label?: string; summaryPath?: string; roundDir?: string; roundNo?: string
}): EvidenceResult {
  return collectRoundEvidence({
    repoRoot, stagingRoot: staging, slot,
    expectedStamp: opts.stamp,
    expectedPlatform: opts.platform ?? 'linux',
    expectedLabel: opts.label ?? 'playwright-cli',
    summaryPath: opts.summaryPath,
    roundDir: opts.roundDir,
    roundNo: opts.roundNo
  })
}

function publishedRel(result: EvidenceResult): string[] {
  return [...result.publishedFiles].sort()
}

function bytesAt(root: string, rel: string): Buffer {
  return readFileSync(join(root, rel))
}

describe('F-TESTSYS-01④B 逐轮取件（规划 §3.2 红绿场景）', () => {
  it('A 首败后 retry 绿→按顺序取件：A 发布摘要＋manifest＋案＋原文＋核准附件（逐字节）', () => {
    const repo = freshDir('w4b-repo-')
    const staging = freshDir('w4b-stage-')
    const session = createFirstFailureSession(join(repo, 'test-results'))
    session.maybeArchive(failRec({
      runId: 'lr-a', testId: 'fa', retry: 0, file: 'a.spec.ts',
      attachments: [
        { name: 'note', contentType: 'text/plain', path: (() => { const p = join(freshDir('w4b-src-'), 'a-note.txt'); writeFileSync(p, 'A-PATH-BYTES'); return p })() },
        { name: 'payload', contentType: 'application/json', body: Buffer.from('A-BODY-BYTES') }
      ]
    }))
    session.maybeArchive(rec({ runId: 'lr-a', testId: 'fa', retry: 1, error: null, errors: [] }))
    buildRound(repo, { runId: 'lr-a', stamp: 'ci-r1-a1-off', records: [failRec({ runId: 'lr-a', testId: 'fa', retry: 0 }), rec({ runId: 'lr-a', testId: 'fa', retry: 1, error: null, errors: [] })], session })
    const result = collect(repo, staging, 'reader-off', { stamp: 'ci-r1-a1-off' })
    expect(result.status).toBe('collected')
    expect(result.publishable).toBe(true)
    expect(result.reasons).toEqual([])
    expect(result.hasPublishable).toBe(true)
    const hash = readdirSync(join(repo, 'test-results', 'first-failure-latest', 'cases'))[0] ?? ''
    const base = `publish/reader-off/lr-a/test-results/first-failure-latest`
    expect(publishedRel(result)).toEqual([
      `${base}/cases/${hash}/attachments/1-note`,
      `${base}/cases/${hash}/attachments/2-payload`,
      `${base}/cases/${hash}/case.json`,
      `${base}/cases/${hash}/errors.json`,
      `${base}/cases/${hash}/error.txt`,
      `${base}/manifest.json`,
      'publish/reader-off/lr-a/test-results/round-summary-latest.json'
    ].sort())
    // 拷出字节逐字节不改（摘要与原文）
    expect(bytesAt(staging, 'publish/reader-off/lr-a/test-results/round-summary-latest.json'))
      .toEqual(bytesAt(repo, 'test-results/round-summary-latest.json'))
    const caseBase = `publish/reader-off/lr-a/test-results/first-failure-latest/cases/${hash}`
    // 逐字节核（规划 §3.2 红绿：A/C 各自原文逐字节，不用 toContain 近似）
    expect(bytesAt(staging, `${caseBase}/error.txt`))
      .toEqual(bytesAt(repo, `test-results/first-failure-latest/cases/${hash}/error.txt`))
    expect(bytesAt(staging, `${caseBase}/error.txt`).toString()).toContain('A-ROUND-ORIGINAL-FAIL')
    // writer storedPath=序号-净化名（不加扩展名）
    expect(readdirSync(join(staging, caseBase, 'attachments')).sort()).toEqual(['1-note', '2-payload'])
    expect(bytesAt(staging, `${caseBase}/attachments/1-note`).toString()).toBe('A-PATH-BYTES')
    expect(bytesAt(staging, `${caseBase}/attachments/2-payload`).toString()).toBe('A-BODY-BYTES')
  })

  it('B 首次全过且根仍有 A 旧档→只发布该轮摘要，不访问旧首败档', () => {
    const repo = freshDir('w4b-repo-')
    const staging = freshDir('w4b-stage-')
    // 先产 A 旧档（latest 被 A 占据）
    const sessionA = createFirstFailureSession(join(repo, 'test-results'))
    sessionA.maybeArchive(failRec({ runId: 'lr-a', testId: 'old' }))
    buildRound(repo, { runId: 'lr-a', stamp: 'ci-r1-a1-off', records: [failRec({ runId: 'lr-a', testId: 'old' })], session: sessionA })
    collect(repo, staging, 'reader-off', { stamp: 'ci-r1-a1-off' })
    // B 轮：无首败（archivePath=null），摘要覆盖 latest；A 旧档仍在根
    const aBytes = bytesAt(repo, 'test-results/first-failure-latest/manifest.json')
    buildRound(repo, { runId: 'lr-b', stamp: 'ci-r1-a1-full', records: [rec({ runId: 'lr-b', testId: 'ok1' })] })
    const result = collect(repo, staging, 'pw-full', { stamp: 'ci-r1-a1-full' })
    expect(result.status).toBe('collected')
    expect(result.publishable).toBe(true)
    expect(publishedRel(result)).toEqual(['publish/pw-full/lr-b/test-results/round-summary-latest.json'])
    // A 旧档原字节未动（工具未触碰旧档）
    expect(bytesAt(repo, 'test-results/first-failure-latest/manifest.json')).toEqual(aBytes)
    expect(existsSync(join(staging, 'publish', 'pw-full', 'lr-b', 'test-results', 'first-failure-latest'))).toBe(false)
  })

  it('C 再有首败替换 latest→C 取得新案；旧策略（末尾只看 latest/只看成败）应丢 A 或错传 B', () => {
    const repo = freshDir('w4b-repo-')
    const staging = freshDir('w4b-stage-')
    const sessionA = createFirstFailureSession(join(repo, 'test-results'))
    const outA = sessionA.maybeArchive(failRec({ runId: 'lr-a', testId: 'a1' }))
    buildRound(repo, { runId: 'lr-a', stamp: 'ci-r1-a1-off', records: [failRec({ runId: 'lr-a', testId: 'a1' })], session: sessionA })
    const aResult = collect(repo, staging, 'step-a', { stamp: 'ci-r1-a1-off' })
    expect(aResult.publishable).toBe(true)
    // A 叶原文留底（源档即将被 C 整体替换——逐字节核只能对暂存叶自证）
    const aHash = readdirSync(join(staging, 'publish', 'step-a', 'lr-a', 'test-results', 'first-failure-latest', 'cases'))[0] ?? ''
    const aErrorLeaf = bytesAt(staging, `publish/step-a/lr-a/test-results/first-failure-latest/cases/${aHash}/error.txt`)
    buildRound(repo, { runId: 'lr-b', stamp: 'ci-r1-a1-full', records: [rec({ runId: 'lr-b', testId: 'b1' })] })
    expect(collect(repo, staging, 'step-b', { stamp: 'ci-r1-a1-full' }).publishable).toBe(true)
    // C 替换 latest（A 案目录被整体换名清掉）
    const sessionC = createFirstFailureSession(join(repo, 'test-results'))
    sessionC.maybeArchive(failRec({ runId: 'lr-c', testId: 'c1', error: C_ERR, errors: [C_ERR], attachments: [{ name: 'note', contentType: 'text/plain', body: Buffer.from('C-BODY-BYTES') }] }))
    buildRound(repo, { runId: 'lr-c', stamp: 'ci-r1-a1-fix', records: [failRec({ runId: 'lr-c', testId: 'c1', error: C_ERR, errors: [C_ERR] })], session: sessionC })
    const cResult = collect(repo, staging, 'step-c', { stamp: 'ci-r1-a1-fix' })
    expect(cResult.publishable).toBe(true)
    const cHash = readdirSync(join(repo, 'test-results', 'first-failure-latest', 'cases'))[0] ?? ''
    // 逐字节核 C 原文（源档在仓内直接对比）
    expect(bytesAt(staging, `publish/step-c/lr-c/test-results/first-failure-latest/cases/${cHash}/error.txt`))
      .toEqual(bytesAt(repo, `test-results/first-failure-latest/cases/${cHash}/error.txt`))
    expect(bytesAt(staging, `publish/step-c/lr-c/test-results/first-failure-latest/cases/${cHash}/error.txt`).toString()).toContain('C-ROUND-ORIGINAL-FAIL')
    // 负控①：末尾才取 A——latest 已被 C 替换，A 的案目录已不存在（丢 A）
    expect(existsSync(join(repo, 'test-results', 'first-failure-latest', 'cases', outA.caseHash ?? 'na'))).toBe(false)
    // 负控②：把末态（C）摘要错传给 B 槽——stamp 身份核验拒绝，零发布
    const naive = collect(repo, freshDir('w4b-stage-'), 'step-b', { stamp: 'ci-r1-a1-full' })
    expect(naive.status).toBe('failed')
    expect(naive.publishedFiles).toEqual([])
    expect(naive.reasons.join('')).toContain('PW_RUN_STAMP')
    // 各轮叶互不干扰：A 叶原文逐字节不变
    expect(bytesAt(staging, `publish/step-a/lr-a/test-results/first-failure-latest/cases/${aHash}/error.txt`)).toEqual(aErrorLeaf)
  })

  it('无首败轮 publish/ 只进摘要：作业控制信息、PW JSON、round-summary-input、诊断原件与档内杂项不进 publish/', () => {
    const repo = freshDir('w4b-repo-')
    const staging = freshDir('w4b-stage-')
    buildRound(repo, { runId: 'lr-ok', stamp: 'ci-r1-a1-off', records: [rec({ runId: 'lr-ok', testId: 'ok1' })] })
    const resultsDir = join(repo, 'test-results')
    // 作业控制面杂项（真实轮会存在的形态）与档内未列名杂物
    writeFileSync(join(resultsDir, 'round-summary-input-latest.json'), '{"sawTestEnd":true}\n')
    writeFileSync(join(resultsDir, 'pw.json'), '{"suites":[]}\n')
    writeFileSync(join(resultsDir, 'exit-code.json'), '{"childStatus":0}\n')
    mkdirSync(join(resultsDir, 'run-launchlog-lr-ok-late'), { recursive: true })
    mkdirSync(join(resultsDir, 'first-failure-latest', 'cases', 'decoy'), { recursive: true })
    writeFileSync(join(resultsDir, 'first-failure-latest', 'cases', 'decoy', 'secret.txt'), 'decoy')
    writeFileSync(join(resultsDir, 'first-failure-latest', 'stray.txt'), 'stray')
    const result = collect(repo, staging, 'reader-off', { stamp: 'ci-r1-a1-off' })
    expect(result.publishable).toBe(true)
    const leaf = join(staging, 'publish', 'reader-off', 'lr-ok', 'test-results')
    expect(readdirSync(leaf).sort()).toEqual(['round-summary-latest.json'])
    expect(existsSync(join(leaf, 'first-failure-latest'))).toBe(false)
  })

  it('失败轮（最终红）照常取件且摘要记原 CLI 退出码——取件不改被取件方字节与子码', () => {
    const repo = freshDir('w4b-repo-')
    const staging = freshDir('w4b-stage-')
    const session = createFirstFailureSession(join(repo, 'test-results'))
    session.maybeArchive(failRec({ runId: 'lr-red', testId: 'rf' }))
    buildRound(repo, {
      runId: 'lr-red', stamp: 'ci-r1-a1-full', cliExitCode: 1, cliStatus: 'failed', roundEndExitCode: 1,
      records: [failRec({ runId: 'lr-red', testId: 'rf' })], session
    })
    const before = new Map<string, Buffer>()
    for (const rel of ['test-results/round-summary-latest.json', 'test-results/first-failure-latest/manifest.json']) {
      before.set(rel, bytesAt(repo, rel))
    }
    const result = collect(repo, staging, 'pw-full', { stamp: 'ci-r1-a1-full' })
    expect(result.status).toBe('collected')
    expect(result.publishable).toBe(true)
    expect(result.checks.cliExitCode).toBe(1)
    expect(result.checks.roundEndExitCodeMatches).toBe(true)
    for (const [rel, buf] of before) expect(bytesAt(repo, rel)).toEqual(buf)
    expect(bytesAt(staging, 'publish/pw-full/lr-red/test-results/round-summary-latest.json')).toEqual(before.get('test-results/round-summary-latest.json') ?? Buffer.alloc(0))
  })

  it('无窗（pageSnapshot=absent 且有原文）不等于失败未发生——案与原文照常取件', () => {
    const repo = freshDir('w4b-repo-')
    const staging = freshDir('w4b-stage-')
    const valueErr = { value: "'W4B-ORIGINAL-NO-WINDOW'" }
    const steps = [
      { category: 'hook', title: 'Before Hooks', error: null, steps: [] },
      { category: 'test.step', title: 'pre-window refusal', error: valueErr, steps: [] }
    ]
    const session = createFirstFailureSession(join(repo, 'test-results'))
    session.maybeArchive(rec({ runId: 'lr-nw', testId: 'nw', status: 'failed', error: valueErr, errors: [valueErr], steps }))
    buildRound(repo, {
      runId: 'lr-nw', stamp: 'ci-r1-a1-full',
      records: [rec({ runId: 'lr-nw', testId: 'nw', status: 'failed', error: valueErr, errors: [valueErr], steps })], session
    })
    const result = collect(repo, staging, 'pw-full', { stamp: 'ci-r1-a1-full' })
    expect(result.publishable).toBe(true)
    const hash = readdirSync(join(repo, 'test-results', 'first-failure-latest', 'cases'))[0] ?? ''
    const caseJson = JSON.parse(readFileSync(join(staging, 'publish', 'pw-full', 'lr-nw', 'test-results', 'first-failure-latest', 'cases', hash, 'case.json'), 'utf-8')) as { pageSnapshot: string; complete: boolean }
    expect(caseJson.pageSnapshot).toBe('absent')
    expect(caseJson.complete).toBe(true)
    expect(readFileSync(join(staging, 'publish', 'pw-full', 'lr-nw', 'test-results', 'first-failure-latest', 'cases', hash, 'error.txt'), 'utf-8')).toContain('W4B-ORIGINAL-NO-WINDOW')
  })

  it('身份错（stamp/平台/label）→身份不明不发布零文件；缺摘要→缺证不造空', () => {
    const repo = freshDir('w4b-repo-')
    buildRound(repo, { runId: 'lr-id', stamp: 'ci-r1-a1-off', records: [rec({ runId: 'lr-id', testId: 'ok1' })] })
    const stampStaging = freshDir('w4b-stage-')
    const wrongStamp = collect(repo, stampStaging, 'reader-off', { stamp: 'ci-other-stamp' })
    expect(wrongStamp.status).toBe('failed')
    expect(wrongStamp.publishedFiles).toEqual([])
    expect(wrongStamp.reasons.join('')).toContain('PW_RUN_STAMP')
    // 身份不明零写入：暂存根内不产生 publish/（也即槽目录不存在）
    expect(existsSync(join(stampStaging, 'publish'))).toBe(false)
    const wrongPlatform = collect(repo, freshDir('w4b-stage-'), 'reader-off', { stamp: 'ci-r1-a1-off', platform: 'win32' })
    expect(wrongPlatform.status).toBe('failed')
    expect(wrongPlatform.reasons.join('')).toContain('win32')
    const wrongLabel = collect(repo, freshDir('w4b-stage-'), 'reader-off', { stamp: 'ci-r1-a1-off', label: 'history-w2-isolation' })
    expect(wrongLabel.status).toBe('failed')
    expect(wrongLabel.publishedFiles).toEqual([])
    // 缺摘要
    const noSummary = collect(repo, freshDir('w4b-stage-'), 'reader-off', { stamp: 'ci-r1-a1-off', summaryPath: 'test-results/round-summary-missing.json' })
    expect(noSummary.status).toBe('failed')
    expect(noSummary.publishedFiles).toEqual([])
    expect(noSummary.reasons.join('')).toContain('缺失')
  })

  it('T2 轮身份错（mode 非 execute/轮目录 runId 与摘要不符）→报原因，摘要照发、不冒充完整', () => {
    const repo = freshDir('w4b-repo-')
    const staging = freshDir('w4b-stage-')
    buildRound(repo, { runId: 'lr-m', stamp: 'ci-r1-a1-off', records: [rec({ runId: 'lr-m', testId: 'ok1' })], mode: 'collect' })
    const r1 = collect(repo, staging, 'reader-off', { stamp: 'ci-r1-a1-off' })
    expect(r1.status).toBe('collected')
    expect(r1.publishable).toBe(false)
    expect(r1.reasons.join('')).toContain('执行模式')
    expect(publishedRel(r1)).toEqual(['publish/reader-off/lr-m/test-results/round-summary-latest.json'])
    const repo2 = freshDir('w4b-repo-')
    buildRound(repo2, { runId: 'lr-s', t2RunId: 'lr-other', stamp: 'ci-r1-a1-off', records: [rec({ runId: 'lr-s', testId: 'ok1' })] })
    const r2 = collect(repo2, freshDir('w4b-stage-'), 'reader-off', { stamp: 'ci-r1-a1-off' })
    expect(r2.publishable).toBe(false)
    expect(r2.reasons.join('')).toContain('轮')
    expect(r2.checks.t2RoundComplete).toBe(false)
  })

  it('expected>0 但指针 null 与摘要 schema 非法分别报原因', () => {
    const repo = freshDir('w4b-repo-')
    // 指针 null：绕过 buildRound 直写摘要（writer 不会产此形态——负控防实现漏判）
    buildRound(repo, { runId: 'lr-np', stamp: 'ci-r1-a1-off', records: [failRec({ runId: 'lr-np', testId: 'f1' })] })
    const summaryPath = join(repo, 'test-results', 'round-summary-latest.json')
    const raw = JSON.parse(readFileSync(summaryPath, 'utf-8')) as Record<string, unknown>
    writeFileSync(summaryPath, `${JSON.stringify({ ...raw, firstFailures: { expected: 1, archived: 1, attachmentBytes: 0, capBytes: ROUND_ATTACHMENT_CAP_BYTES, archivePath: null, archiveErrors: [] } }, null, 2)}\n`)
    const r1 = collect(repo, freshDir('w4b-stage-'), 'reader-off', { stamp: 'ci-r1-a1-off' })
    expect(r1.status).toBe('collected')
    expect(r1.publishable).toBe(false)
    expect(r1.reasons.join('')).toContain('指针')
    // schema 非法
    const repo2 = freshDir('w4b-repo-')
    buildRound(repo2, { runId: 'lr-sc', stamp: 'ci-r1-a1-off', records: [rec({ runId: 'lr-sc', testId: 'ok1' })] })
    writeFileSync(join(repo2, 'test-results', 'round-summary-latest.json'), '{"schema":"other/9"}\n')
    const r2 = collect(repo2, freshDir('w4b-stage-'), 'reader-off', { stamp: 'ci-r1-a1-off' })
    expect(r2.status).toBe('failed')
    expect(r2.reasons.join('')).toContain('schema')
  })

  it('manifest 属旧轮→不传旧档只发摘要；expected≠archived 报存档面缺证', () => {
    const repo = freshDir('w4b-repo-')
    const staging = freshDir('w4b-stage-')
    const session = createFirstFailureSession(join(repo, 'test-results'))
    session.maybeArchive(failRec({ runId: 'lr-old', testId: 'stale' }))
    buildRound(repo, { runId: 'lr-new', stamp: 'ci-r1-a1-off', records: [failRec({ runId: 'lr-old', testId: 'stale' })], session })
    const result = collect(repo, staging, 'reader-off', { stamp: 'ci-r1-a1-off' })
    expect(result.status).toBe('collected')
    expect(result.publishable).toBe(false)
    expect(result.reasons.join('')).toContain('lr-old')
    expect(publishedRel(result)).toEqual(['publish/reader-off/lr-new/test-results/round-summary-latest.json'])
  })

  it('案文件缺失、case.complete=false＋archiveErrors→逐项报原因，缺陷案不进 publish/', () => {
    const repo = freshDir('w4b-repo-')
    const staging = freshDir('w4b-stage-')
    const session = createFirstFailureSession(join(repo, 'test-results'))
    session.maybeArchive(failRec({ runId: 'lr-df', testId: 'd1' }))
    buildRound(repo, { runId: 'lr-df', stamp: 'ci-r1-a1-off', records: [failRec({ runId: 'lr-df', testId: 'd1' })], session })
    const hash = readdirSync(join(repo, 'test-results', 'first-failure-latest', 'cases'))[0] ?? ''
    rmSync(join(repo, 'test-results', 'first-failure-latest', 'cases', hash, 'case.json'))
    const result = collect(repo, staging, 'reader-off', { stamp: 'ci-r1-a1-off' })
    expect(result.publishable).toBe(false)
    expect(result.reasons.join('')).toContain('case.json')
    expect(result.checks.firstFailures?.manifestVerified).toBe(true)
    const leafCases = join(staging, 'publish', 'reader-off', 'lr-df', 'test-results', 'first-failure-latest', 'cases')
    expect(existsSync(leafCases)).toBe(false)
  })

  it('case.complete=false（附件丢失）与 archiveErrors 同报，缺陷案文件不进 publish/', () => {
    const repo = freshDir('w4b-repo-')
    const staging = freshDir('w4b-stage-')
    const session = createFirstFailureSession(join(repo, 'test-results'))
    session.maybeArchive(failRec({
      runId: 'lr-lost', testId: 'l1',
      attachments: [{ name: 'error-context', contentType: 'text/markdown', path: join(freshDir('w4b-miss-'), 'absent.md') }]
    }))
    buildRound(repo, { runId: 'lr-lost', stamp: 'ci-r1-a1-off', records: [failRec({ runId: 'lr-lost', testId: 'l1' })], session })
    const result = collect(repo, staging, 'reader-off', { stamp: 'ci-r1-a1-off' })
    expect(result.publishable).toBe(false)
    const joined = result.reasons.join('；')
    expect(joined).toContain('complete=false')
    expect(joined).toContain('archiveErrors')
    expect(existsSync(join(staging, 'publish', 'reader-off', 'lr-lost', 'test-results', 'first-failure-latest', 'cases'))).toBe(false)
  })

  it('附件实际字节与登记 bytes 不符→该案不取（不截断原文，源不动）', () => {
    const repo = freshDir('w4b-repo-')
    const staging = freshDir('w4b-stage-')
    const session = createFirstFailureSession(join(repo, 'test-results'))
    session.maybeArchive(failRec({ runId: 'lr-bm', testId: 'b1', attachments: [{ name: 'note', contentType: 'text/plain', body: Buffer.from('exact-bytes') }] }))
    buildRound(repo, { runId: 'lr-bm', stamp: 'ci-r1-a1-off', records: [failRec({ runId: 'lr-bm', testId: 'b1' })], session })
    const hash = readdirSync(join(repo, 'test-results', 'first-failure-latest', 'cases'))[0] ?? ''
    const att = join(repo, 'test-results', 'first-failure-latest', 'cases', hash, 'attachments', '1-note')
    writeFileSync(att, 'exact-bytes-TAMPERED')
    const result = collect(repo, staging, 'reader-off', { stamp: 'ci-r1-a1-off' })
    expect(result.publishable).toBe(false)
    expect(result.reasons.join('')).toContain('字节')
    expect(existsSync(join(staging, 'publish', 'reader-off', 'lr-bm', 'test-results', 'first-failure-latest', 'cases', hash))).toBe(false)
  })

  it('越界指针全拒：绝对外路径、.. 上跳、盘符逃逸、跳根链接；非白名单冒充 saved 不上传', () => {
    const repo = freshDir('w4b-repo-')
    const session = createFirstFailureSession(join(repo, 'test-results'))
    session.maybeArchive(failRec({ runId: 'lr-esc', testId: 'e1', attachments: [{ name: 'note', contentType: 'text/plain', body: Buffer.from('ok-bytes') }] }))
    buildRound(repo, { runId: 'lr-esc', stamp: 'ci-r1-a1-off', records: [failRec({ runId: 'lr-esc', testId: 'e1' })], session })
    const casesRoot = join(repo, 'test-results', 'first-failure-latest', 'cases')
    const hash = readdirSync(casesRoot)[0] ?? ''
    // 案记录双写（manifest.json 索引＋case.json 副本）——负控同步篡改两处，
    // 绕开一致性核后专测指针限界与白名单
    const manifestPath = join(repo, 'test-results', 'first-failure-latest', 'manifest.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as { cases: Array<Record<string, unknown>> }
    const caseJsonPath = join(casesRoot, hash, 'case.json')
    const outside = join(freshDir('w4b-out-'), 'outside.txt')
    writeFileSync(outside, 'outside-bytes')
    const savedRecord = (storedPath: string): unknown => ({
      name: 'note', contentType: 'text/plain', sourceKind: 'path', bytes: 12, storedPath, disposition: 'saved'
    })
    const rewriteCaseAttachments = (attachments: unknown): void => {
      const caseJson = JSON.parse(readFileSync(caseJsonPath, 'utf-8')) as Record<string, unknown>
      caseJson.attachments = attachments
      manifest.cases[0] = caseJson
      writeFileSync(caseJsonPath, `${JSON.stringify(caseJson, null, 2)}\n`)
      writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
    }
    for (const [label, pointer] of [
      ['绝对', '/etc/passwd'],
      ['上跳', '..\\..\\outside.txt'],
      ['盘符', 'C:\\Windows\\outside.txt']
    ] as const) {
      rewriteCaseAttachments([savedRecord(pointer)])
      const st = freshDir('w4b-stage-')
      const r = collect(repo, st, 'reader-off', { stamp: 'ci-r1-a1-off' })
      expect(r.publishable, label).toBe(false)
      expect(r.reasons.join(''), label).toContain('越界')
      expect(existsSync(join(st, 'publish', 'reader-off', 'lr-esc', 'test-results', 'first-failure-latest', 'cases')), label).toBe(false)
    }
    // 跳根链接：storedPath 指向根内链接（链接指向仓外真实文件）
    const linkPath = join(casesRoot, hash, 'attachments', '1-leak')
    mkdirSync(dirname(linkPath), { recursive: true })
    symlinkSync(outside, linkPath)
    rewriteCaseAttachments([savedRecord('attachments/1-leak')])
    const rLink = collect(repo, freshDir('w4b-stage-'), 'reader-off', { stamp: 'ci-r1-a1-off' })
    expect(rLink.publishable).toBe(false)
    expect(rLink.reasons.join('')).toContain('链接')
    // 非白名单 contentType 冒充 saved 也不上传
    const zipPath = join(casesRoot, hash, 'attachments', '1-trace')
    writeFileSync(zipPath, 'zip-bytes')
    rewriteCaseAttachments([{
      name: 'trace', contentType: 'application/zip', sourceKind: 'path',
      bytes: Buffer.byteLength('zip-bytes'), storedPath: 'attachments/1-trace', disposition: 'saved'
    }])
    const rZip = collect(repo, freshDir('w4b-stage-'), 'reader-off', { stamp: 'ci-r1-a1-off' })
    expect(rZip.publishable).toBe(false)
    expect(rZip.reasons.join('')).toContain('白名单')
  })

  it('整轮附件预算 262144 B（非每案）：两案各 150000 B 合计超限→整档不传并报预算超限', () => {
    const repo = freshDir('w4b-repo-')
    const staging = freshDir('w4b-stage-')
    // 直构两案合成档（writer 档内不会出现该形态——负控证明取件侧独立执行整轮预算）
    const casesRoot = join(repo, 'test-results', 'first-failure-latest', 'cases')
    const big = Buffer.alloc(150000, 65)
    const hashes: string[] = []
    for (const id of ['c1', 'c2']) {
      const hash = caseHash(`lr-cap|linux|playwright-cli|app|${id}|0|0`)
      hashes.push(hash)
      const dir = join(casesRoot, hash)
      mkdirSync(join(dir, 'attachments'), { recursive: true })
      writeFileSync(join(dir, 'attachments', '1-note.txt'), big)
      const caseJson = {
        schema: 'synapse-e2e-first-failure-case/1', hash, fullKey: `lr-cap|linux|playwright-cli|app|${id}|0|0`,
        runId: 'lr-cap', platform: 'linux', group: 'playwright-cli', project: 'app', testId: id, title: id,
        titlePath: [id], file: 'x.spec.ts', repeatEachIndex: 0, retry: 0, expectedStatus: 'passed', status: 'failed',
        errorTextState: 'ok', lastStage: null, pageSnapshot: 'absent', complete: true, attachmentBytes: 150000,
        attachments: [{ name: 'note', contentType: 'text/plain', sourceKind: 'body', bytes: 150000, storedPath: 'attachments/1-note.txt', disposition: 'saved' }]
      }
      writeFileSync(join(dir, 'case.json'), `${JSON.stringify(caseJson, null, 2)}\n`)
      writeFileSync(join(dir, 'errors.json'), '{"error":null,"errors":[]}\n')
      writeFileSync(join(dir, 'error.txt'), 'boom\n')
    }
    writeFileSync(join(repo, 'test-results', 'first-failure-latest', 'manifest.json'), `${JSON.stringify({
      schema: 'synapse-e2e-first-failure/1', runId: 'lr-cap', platform: 'linux', group: 'playwright-cli',
      cases: hashes.map((h) => JSON.parse(readFileSync(join(casesRoot, h, 'case.json'), 'utf-8')))
    }, null, 2)}\n`)
    buildRound(repo, {
      runId: 'lr-cap', stamp: 'ci-r1-a1-off', records: [failRec({ runId: 'lr-cap', testId: 'c1' }), failRec({ runId: 'lr-cap', testId: 'c2' })],
      session: {
        maybeArchive: () => ({ archived: false, alreadySeen: false, caseHash: null, bytes: 0 }),
        unexpectedCount: () => 2, archivedCount: () => 2, attachmentBytes: () => 300000,
        archiveErrors: () => [], manifestPath: () => join(repo, 'test-results', 'first-failure-latest', 'manifest.json')
      } as unknown as FirstFailureSession
    })
    const result = collect(repo, staging, 'reader-off', { stamp: 'ci-r1-a1-off' })
    expect(result.publishable).toBe(false)
    expect(result.reasons.join('')).toContain('预算')
    expect(result.reasons.join('')).toContain(String(ROUND_ATTACHMENT_CAP_BYTES))
    expect(existsSync(join(staging, 'publish', 'reader-off', 'lr-cap', 'test-results', 'first-failure-latest'))).toBe(false)
  })

  it('预算遗漏：摘要 attachmentBytes 与档内 saved 字节合计不符→报预算并整档不传', () => {
    const repo = freshDir('w4b-repo-')
    const staging = freshDir('w4b-stage-')
    const session = createFirstFailureSession(join(repo, 'test-results'))
    session.maybeArchive(failRec({ runId: 'lr-om', testId: 'o1', attachments: [{ name: 'note', contentType: 'text/plain', body: Buffer.from('five!') }] }))
    buildRound(repo, { runId: 'lr-om', stamp: 'ci-r1-a1-off', records: [failRec({ runId: 'lr-om', testId: 'o1' })], session })
    const summaryPath = join(repo, 'test-results', 'round-summary-latest.json')
    const raw = JSON.parse(readFileSync(summaryPath, 'utf-8')) as { firstFailures: { attachmentBytes: number } }
    raw.firstFailures.attachmentBytes = 0
    writeFileSync(summaryPath, `${JSON.stringify(raw, null, 2)}\n`)
    const result = collect(repo, staging, 'reader-off', { stamp: 'ci-r1-a1-off' })
    expect(result.publishable).toBe(false)
    expect(result.reasons.join('')).toContain('预算')
    expect(existsSync(join(staging, 'publish', 'reader-off', 'lr-om', 'test-results', 'first-failure-latest'))).toBe(false)
  })

  it('每轮目的叶不覆盖：同槽同轮号二次取件失败且首轮文件原字节不动', () => {
    const repo = freshDir('w4b-repo-')
    const staging = freshDir('w4b-stage-')
    buildRound(repo, { runId: 'lr-twice', stamp: 'ci-r1-a1-off', records: [rec({ runId: 'lr-twice', testId: 'ok1' })] })
    const first = collect(repo, staging, 'reader-off', { stamp: 'ci-r1-a1-off' })
    expect(first.publishable).toBe(true)
    const summaryRel = 'publish/reader-off/lr-twice/test-results/round-summary-latest.json'
    const bytes = bytesAt(staging, summaryRel)
    const second = collect(repo, staging, 'reader-off', { stamp: 'ci-r1-a1-off' })
    expect(second.publishable).toBe(false)
    expect(second.reasons.join('')).toContain('已存在')
    expect(bytesAt(staging, summaryRel)).toEqual(bytes)
  })

  it('not_run 记账与聚合：未启动轮零发布、has_publishable 按已核轮判定', () => {
    const notRun = notRunEvidenceResult({ slot: 'pw-full' })
    expect(notRun.status).toBe('not_run')
    expect(notRun.publishedFiles).toEqual([])
    expect(notRun.hasPublishable).toBe(false)
    expect(notRun.reasons.join('')).toContain('未启动')
    const repo = freshDir('w4b-repo-')
    const staging = freshDir('w4b-stage-')
    buildRound(repo, { runId: 'lr-ag', stamp: 'ci-r1-a1-off', records: [rec({ runId: 'lr-ag', testId: 'ok1' })] })
    const ok = collect(repo, staging, 'reader-off', { stamp: 'ci-r1-a1-off' })
    const agg = aggregateEvidenceResults([ok, notRun])
    expect(agg.hasPublishable).toBe(true)
    expect(agg.collected).toBe(1)
    expect(agg.notRun).toBe(1)
    const agg2 = aggregateEvidenceResults([notRun])
    expect(agg2.hasPublishable).toBe(false)
  })
})

describe('F-TESTSYS-01④B 审查负控（独立实现审查 6 项，先红后绿）', () => {
  it('T2 账本缺证独立核：有尝试无 outcome、ok 后缺退出证据——writer 摘要自称完整仍判不合格', () => {
    // 两类账本 summarizeRound 均 complete=true（writer 摘要 launch.complete=true）
    // ——取件侧必须独立核 missingOutcome/missingExitEvidence 两计数为 0
    for (const [name, ledger, missingKey] of [
      ['缺 outcome', attemptLine('lr-mo', 's1-L1', 1), 'outcome'],
      ['ok 后缺退出证据', attemptLine('lr-me', 's1-L1', 1) + outcomeLine('lr-me', 's1-L1', 1, 'ok'), '退出证据']
    ] as const) {
      const repo = freshDir('w4b-repo-')
      const runId = name === '缺 outcome' ? 'lr-mo' : 'lr-me'
      buildRound(repo, {
        runId, stamp: 'ci-r1-a1-off', ledger, records: [rec({ runId, testId: 'ok1' })],
        collectedCaseKeys: [caseKeyOfParts('app', 'ok1', 0)]
      })
      const raw = JSON.parse(readFileSync(join(repo, 'test-results', 'round-summary-latest.json'), 'utf-8')) as { launch: { complete: boolean; missingOutcomeCount: number | null } }
      expect(raw.launch.complete, name).toBe(true)
      const result = collect(repo, freshDir('w4b-stage-'), 'reader-off', { stamp: 'ci-r1-a1-off' })
      expect(result.publishable, name).toBe(false)
      expect(result.reasons.join(''), name).toContain(missingKey)
      if (name === '缺 outcome') {
        expect(result.checks.t2MissingOutcomeCount).toBe(1)
        expect(result.checks.t2MissingExitEvidenceCount).toBe(0)
      } else {
        expect(result.checks.t2MissingExitEvidenceCount).toBe(1)
      }
    }
  })

  it('缺陷轮已核摘要仍聚合可上传：hasPublishable 按已发布判定，完整性按 publishable 红', () => {
    const repo = freshDir('w4b-repo-')
    const staging = freshDir('w4b-stage-')
    buildRound(repo, { runId: 'lr-hp', stamp: 'ci-r1-a1-off', records: [rec({ runId: 'lr-hp', testId: 'ok1' })], mode: 'collect' })
    const result = collect(repo, staging, 'reader-off', { stamp: 'ci-r1-a1-off' })
    expect(result.status).toBe('collected')
    expect(result.publishable).toBe(false)
    expect(result.publishedFiles.length).toBeGreaterThan(0)
    expect(result.hasPublishable).toBe(true)
    const agg = aggregateEvidenceResults([result])
    expect(agg.hasPublishable).toBe(true)
    expect(agg.publishableRounds).toBe(0)
    expect(agg.failed).toBe(0)
  })

  it('实际 T2 文件与摘要漂移直接核：start label 漂移、end.exitCode 漂移、摘要 cliExitCode 篡改', () => {
    // a) 实际 round-start.label=other（摘要 groups 仍 claim playwright-cli）
    const repoA = freshDir('w4b-repo-')
    buildRound(repoA, { runId: 'lr-drift', stamp: 'ci-r1-a1-off', records: [rec({ runId: 'lr-drift', testId: 'ok1' })], actualStartLabel: 'other-label' })
    const rA = collect(repoA, freshDir('w4b-stage-'), 'reader-off', { stamp: 'ci-r1-a1-off' })
    expect(rA.publishable, 'label 漂移').toBe(false)
    expect(rA.reasons.join('')).toContain('label')
    expect(rA.checks.t2StartLabel).toBe('other-label')
    // b) 实际 round-end.exitCode=9（摘要 claim 0/0/matches=true）
    const repoB = freshDir('w4b-repo-')
    buildRound(repoB, { runId: 'lr-drift2', stamp: 'ci-r1-a1-off', records: [rec({ runId: 'lr-drift2', testId: 'ok1' })], actualEndExitCode: 9 })
    const rB = collect(repoB, freshDir('w4b-stage-'), 'reader-off', { stamp: 'ci-r1-a1-off' })
    expect(rB.publishable, 'end 退出码漂移').toBe(false)
    expect(rB.reasons.join('')).toContain('退出码')
    expect(rB.checks.t2EndExitCode).toBe(9)
    // c) 摘要 cliExitCode 被篡改为 null（实际 end=0——不为 null 放行）
    const repoC = freshDir('w4b-repo-')
    buildRound(repoC, {
      runId: 'lr-drift3', stamp: 'ci-r1-a1-off', records: [rec({ runId: 'lr-drift3', testId: 'ok1' })],
      mutateSummary: (s) => { s.cliExitCode = null }
    })
    const rC = collect(repoC, freshDir('w4b-stage-'), 'reader-off', { stamp: 'ci-r1-a1-off' })
    expect(rC.publishable, '摘要 cliExitCode=null').toBe(false)
    expect(rC.reasons.join('')).toContain('退出码')
  })

  it('默认摘要为越根符号链接→拒并零发布（仓外内容不进 publish/）', () => {
    const repo = freshDir('w4b-repo-')
    const staging = freshDir('w4b-stage-')
    const outside = freshDir('w4b-out-')
    buildRound(repo, { runId: 'lr-slink', stamp: 'ci-r1-a1-off', records: [rec({ runId: 'lr-slink', testId: 'ok1' })] })
    const outsideSummary = join(outside, 'controlled-outside-summary.json')
    // 仓外载体内容是合法摘要（证明「内容合法但载体越根」同样拒绝）
    writeFileSync(outsideSummary, readFileSync(join(repo, 'test-results', 'round-summary-latest.json')))
    rmSync(join(repo, 'test-results', 'round-summary-latest.json'))
    symlinkSync(outsideSummary, join(repo, 'test-results', 'round-summary-latest.json'))
    const result = collect(repo, staging, 'reader-off', { stamp: 'ci-r1-a1-off' })
    expect(result.status).toBe('failed')
    expect(result.publishedFiles).toEqual([])
    expect(result.reasons.join('')).toContain('链接')
    expect(existsSync(join(staging, 'publish'))).toBe(false)
  })

  it('无首败轮 firstFailures 公共字段独立核：capBytes、archiveErrors、attachmentBytes 自洽', () => {
    // a) capBytes=1（指针 null、expected=0——公共字段也必须过整轮预算常量核）
    const repoA = freshDir('w4b-repo-')
    buildRound(repoA, {
      runId: 'lr-cap1', stamp: 'ci-r1-a1-off', records: [rec({ runId: 'lr-cap1', testId: 'ok1' })],
      mutateSummary: (s) => { s.firstFailures.capBytes = 1 }
    })
    const rA = collect(repoA, freshDir('w4b-stage-'), 'reader-off', { stamp: 'ci-r1-a1-off' })
    expect(rA.publishable, 'capBytes=1').toBe(false)
    expect(rA.reasons.join('')).toContain('capBytes')
    expect(rA.checks.firstFailures?.capBytesOk).toBe(false)
    // b) archiveErrors 非空（指针 null 分支也要报——不依赖 evidence.complete 同步）
    const repoB = freshDir('w4b-repo-')
    buildRound(repoB, {
      runId: 'lr-ae', stamp: 'ci-r1-a1-off', records: [rec({ runId: 'lr-ae', testId: 'ok1' })],
      mutateSummary: (s) => { s.firstFailures.archiveErrors = ['synthetic-archive-error'] }
    })
    const rB = collect(repoB, freshDir('w4b-stage-'), 'reader-off', { stamp: 'ci-r1-a1-off' })
    expect(rB.publishable, 'archiveErrors 非空').toBe(false)
    expect(rB.reasons.join('')).toContain('synthetic-archive-error')
    // c) 无指针却声明附件字节（attachmentBytes 自洽）
    const repoC = freshDir('w4b-repo-')
    buildRound(repoC, {
      runId: 'lr-att', stamp: 'ci-r1-a1-off', records: [rec({ runId: 'lr-att', testId: 'ok1' })],
      mutateSummary: (s) => { s.firstFailures.attachmentBytes = 5 }
    })
    const rC = collect(repoC, freshDir('w4b-stage-'), 'reader-off', { stamp: 'ci-r1-a1-off' })
    expect(rC.publishable, '无指针 attachmentBytes=5').toBe(false)
    expect(rC.reasons.join('')).toContain('attachmentBytes')
  })

  it('摘要自报缺证计数独立核：篡改 missingOutcomeCount/missingExitEvidenceCount≠0→不合格', () => {
    // 实际 T2 两缺证数组为空（空账本合法零尝试）——只篡改摘要子字段、不同步
    // evidence.complete，形成「摘要声明有缺证、取件却判合格」矛盾包（复审阻断 1）
    for (const [label, field] of [
      ['摘要 missingOutcomeCount=1', 'missingOutcomeCount'],
      ['摘要 missingExitEvidenceCount=1', 'missingExitEvidenceCount']
    ] as const) {
      const repo = freshDir('w4b-repo-')
      buildRound(repo, {
        runId: 'lr-mo2', stamp: 'ci-r1-a1-off', records: [rec({ runId: 'lr-mo2', testId: 'ok1' })],
        mutateSummary: (s) => {
          if (field === 'missingOutcomeCount') s.launch.missingOutcomeCount = 1
          else s.launch.missingExitEvidenceCount = 1
        }
      })
      const r = collect(repo, freshDir('w4b-stage-'), 'reader-off', { stamp: 'ci-r1-a1-off' })
      expect(r.publishable, label).toBe(false)
      expect(r.reasons.join(''), label).toContain(field)
    }
  })

  it('零首败＋合法空 manifest→不访问不复制旧档：仅摘要保留、publishable=false', () => {
    const repo = freshDir('w4b-repo-')
    const staging = freshDir('w4b-stage-')
    buildRound(repo, { runId: 'lr-empty', stamp: 'ci-r1-a1-off', records: [rec({ runId: 'lr-empty', testId: 'ok1' })] })
    // 合法空 manifest（schema/runId/平台/组档全匹配、cases=[]）＋摘要指针指向它
    // ——§3.2.3：无首败只发布摘要，不访问旧首败档（复审阻断 2）
    const manifestDir = join(repo, 'test-results', 'first-failure-latest')
    mkdirSync(manifestDir, { recursive: true })
    writeFileSync(join(manifestDir, 'manifest.json'), `${JSON.stringify({ schema: 'synapse-e2e-first-failure/1', runId: 'lr-empty', platform: 'linux', group: 'playwright-cli', cases: [] }, null, 2)}\n`)
    const summaryPath = join(repo, 'test-results', 'round-summary-latest.json')
    const raw = JSON.parse(readFileSync(summaryPath, 'utf-8')) as { firstFailures: { archivePath: string | null } }
    raw.firstFailures.archivePath = 'test-results/first-failure-latest/manifest.json'
    writeFileSync(summaryPath, `${JSON.stringify(raw, null, 2)}\n`)
    const r = collect(repo, staging, 'reader-off', { stamp: 'ci-r1-a1-off' })
    expect(r.status).toBe('collected')
    expect(r.publishable).toBe(false)
    expect(publishedRel(r)).toEqual(['publish/reader-off/lr-empty/test-results/round-summary-latest.json'])
    expect(r.reasons.join('')).toContain('expected=0')
    expect(existsSync(join(staging, 'publish', 'reader-off', 'lr-empty', 'test-results', 'first-failure-latest'))).toBe(false)
  })

  it('聚合器不信任回执布尔：failed 回执带已发布文件不计入上传门与合格轮', () => {
    const synthetic = {
      schema: RESULT_SCHEMA, slot: 'x', roundNo: 'lr-x', status: 'failed',
      publishable: true, hasPublishable: true, reasons: [], publishedFiles: ['publish/x/lr-x/s.json'], checks: {}
    } as unknown as EvidenceResult
    const agg = aggregateEvidenceResults([synthetic])
    expect(agg.hasPublishable).toBe(false)
    expect(agg.publishableRounds).toBe(0)
    expect(agg.failed).toBe(1)
    // 真实合格轮仍正常计入（对照）
    const repo = freshDir('w4b-repo-')
    const staging = freshDir('w4b-stage-')
    buildRound(repo, { runId: 'lr-agg2', stamp: 'ci-r1-a1-off', records: [rec({ runId: 'lr-agg2', testId: 'ok1' })] })
    const ok = collect(repo, staging, 'reader-off', { stamp: 'ci-r1-a1-off' })
    const agg2 = aggregateEvidenceResults([ok])
    expect(agg2.hasPublishable).toBe(true)
    expect(agg2.publishableRounds).toBe(1)
  })

  it('archivePath 字段缺失（undefined）→必要字段缺席判不合格，仅摘要发布', () => {
    // 摘要合约（§3.1）：无首败 archivePath 必须为显式 null——从真实 buildRoundSummary
    // 产物删除该字段（其余字段合法、evidence.complete 不同步）不得按无指针语义放行
    const repo = freshDir('w4b-repo-')
    const staging = freshDir('w4b-stage-')
    buildRound(repo, {
      runId: 'lr-noptr', stamp: 'ci-r1-a1-off', records: [rec({ runId: 'lr-noptr', testId: 'ok1' })],
      mutateSummary: (s) => { delete (s.firstFailures as { archivePath?: unknown }).archivePath }
    })
    const raw = JSON.parse(readFileSync(join(repo, 'test-results', 'round-summary-latest.json'), 'utf-8')) as { firstFailures: Record<string, unknown> }
    expect('archivePath' in raw.firstFailures, '夹具确已删字段').toBe(false)
    const r = collect(repo, staging, 'reader-off', { stamp: 'ci-r1-a1-off' })
    expect(r.status).toBe('collected')
    expect(r.publishable).toBe(false)
    expect(r.reasons.join('')).toContain('archivePath')
    expect(publishedRel(r)).toEqual(['publish/reader-off/lr-noptr/test-results/round-summary-latest.json'])
  })
})

describe('F-TESTSYS-01④B CLI 装配形态（workflow 步骤回调）', () => {
  it('collect 子命令产出机器可读结果（exit 0=合格、exit 3=缺陷、exit 2=用法）', () => {
    const repo = freshDir('w4b-repo-')
    const staging = freshDir('w4b-stage-')
    buildRound(repo, { runId: 'lr-cli', stamp: 'ci-r1-a1-off', records: [rec({ runId: 'lr-cli', testId: 'ok1' })] })
    const resultJson = join(staging, 'res', 'reader-off.json')
    const okRun = spawnSync(process.execPath, [
      TOOL, 'collect', '--repo-root', repo, '--staging-root', staging, '--slot', 'reader-off',
      '--stamp', 'ci-r1-a1-off', '--platform', 'linux', '--label', 'playwright-cli', '--result-json', resultJson
    ], { encoding: 'utf-8' })
    expect(okRun.status, okRun.stderr).toBe(0)
    const parsed = JSON.parse(readFileSync(resultJson, 'utf-8')) as EvidenceResult
    expect(parsed.schema).toBe(RESULT_SCHEMA)
    expect(parsed.hasPublishable).toBe(true)
    expect(parsed.publishedFiles).toEqual(['publish/reader-off/lr-cli/test-results/round-summary-latest.json'])
    expect(JSON.parse(okRun.stdout) as EvidenceResult).toEqual(parsed)
    // 缺陷轮→exit 3（结果文件仍落，供作业末尾完整性检查）
    const repo2 = freshDir('w4b-repo-')
    buildRound(repo2, { runId: 'lr-cli2', t2RunId: 'lr-x', stamp: 'ci-r1-a1-off', records: [rec({ runId: 'lr-cli2', testId: 'ok1' })] })
    const badRun = spawnSync(process.execPath, [
      TOOL, 'collect', '--repo-root', repo2, '--staging-root', staging, '--slot', 'reader-off-2',
      '--stamp', 'ci-r1-a1-off', '--platform', 'linux', '--label', 'playwright-cli',
      '--result-json', join(staging, 'res', 'bad.json')
    ], { encoding: 'utf-8' })
    expect(badRun.status).toBe(3)
    expect((JSON.parse(readFileSync(join(staging, 'res', 'bad.json'), 'utf-8')) as EvidenceResult).publishable).toBe(false)
    // 用法错→exit 2
    const usage = spawnSync(process.execPath, [TOOL, 'collect', '--repo-root', repo], { encoding: 'utf-8' })
    expect(usage.status).toBe(2)
    // record-not-run→exit 0 且状态 not_run
    const nr = spawnSync(process.execPath, [
      TOOL, 'record-not-run', '--slot', 'pw-full', '--reason', '步骤未执行（构建前红）',
      '--result-json', join(staging, 'res', 'nr.json')
    ], { encoding: 'utf-8' })
    expect(nr.status).toBe(0)
    expect((JSON.parse(readFileSync(join(staging, 'res', 'nr.json'), 'utf-8')) as EvidenceResult).status).toBe('not_run')
    // 回执路径不可写（指向目录）→受控 exit 2＋stderr 具体错误（不裸崩 exit 1）
    const eisdir = spawnSync(process.execPath, [
      TOOL, 'collect', '--repo-root', repo, '--staging-root', staging, '--slot', 'reader-off-eisdir',
      '--stamp', 'ci-r1-a1-off', '--platform', 'linux', '--label', 'playwright-cli',
      '--result-json', staging
    ], { encoding: 'utf-8' })
    expect(eisdir.status).toBe(2)
    expect(eisdir.stderr).toContain('EISDIR')
  })
})
