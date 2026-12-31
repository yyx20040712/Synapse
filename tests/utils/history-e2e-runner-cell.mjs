/**
 * 历史 e2e 逐格启动后的执行流程（history-e2e-runner-core.mjs 的同前缀拆件；
 * 调用点=core 的 runCell，位于每格父层建轮成功之后、收尾之前）。
 *
 * 自 core 迁出（F-G0RECLAIM-01 G0.3：core 接入每格父层建轮/收尾接缝后超 500 行
 * 上限，按职责拆件；函数体与注释原样随迁，行为不变）。职责：
 * 1. executeCell：spawn→endRound→轮对账→子码落盘→外部父轮完整摘要收口→同步 CI
 *    取件→子码早退（judge 不调）／原判读（子码零只调一次）。
 * 2. collectParentRoundSummary 及其读盘助手：外部父轮完整摘要收口（成功/失败格
 *    都收口）。类型垫片=同名 .d.mts。
 */
import { join } from 'node:path'
import { buildRoundSummary } from './e2e-round-summary.ts'
import { decodeFromSnapshot } from './e2e-first-failure.ts'
import { judgeHistoryCell } from './history-e2e-judge.mjs'

export function readTextSafe(fs, path) {
  try {
    return fs.readFileSync(path, 'utf-8')
  } catch {
    return null
  }
}

/** round-end.json 的 exitCode（父层在 endRound extra 里写入；缺/非法=null 缺证） */
function readRoundEndExitCode(fs, roundDir) {
  const raw = readTextSafe(fs, join(roundDir, 'round-end.json'))
  if (raw === null) return null
  try {
    const end = JSON.parse(raw)
    return typeof end?.exitCode === 'number' ? end.exitCode : null
  } catch {
    return null
  }
}

/**
 * 外部父轮完整摘要收口（②工单点名交③的收口面）：reporter exit 摘要步已把该次
 * RoundSummaryInput 原样落 `test-results/round-summary-input-latest.json`（活
 * 观测，不经 pw.json 有损重建）；但该步在子 CLI 进程退出时执行——彼时父层尚未
 * 写 round-end.json，子侧摘要的 T2 数恒为 null。本函数在每格 endRound＋账本
 * 扫描之后、子码早退与 judge 之前运行（成功/失败格都收口——总规「成功和失败
 * 各留一份小摘要」）：读快照→核 runId（不一致不采用、记 reason 不猜）→
 * 覆盖父层才知字段（cliExitCode=子码、roundEndExitCode=round-end.json 的
 * exitCode、launchDir=本格执行轮目录）→复用同一 buildRoundSummary 把完整摘要
 * 经 writeRoundSummaryFileSync 写进该格证据目录。快照缺失/形状非法/轮号不符→
 * 无摘要＋reason（缺账如实，不造假摘要；不改变 passed/skipped 等既有判据）。
 */
export function collectParentRoundSummary({ fs, writeSummary, repoRoot, evidenceDir, round, childStatus, notes }) {
  const snapshotPath = join(repoRoot, 'test-results', 'round-summary-input-latest.json')
  const raw = readTextSafe(fs, snapshotPath)
  if (raw === null) {
    notes.push(`round-summary-input 快照缺失（reporter exit 摘要步未落盘——缺账如实）：${snapshotPath}`)
    return
  }
  let snapshot
  try {
    // 快照解码读回点（与 reporter 落盘点 encodeForSnapshot 成对）：标记形态恢复
    // Buffer——recordDigest 对其判读与子层直构同判（相同 body 幂等/不同 body 冲突）
    snapshot = decodeFromSnapshot(JSON.parse(raw))
  } catch {
    snapshot = null
  }
  const shapeOk =
    snapshot !== null && typeof snapshot === 'object' &&
    typeof snapshot.sawTestEnd === 'boolean' &&
    Array.isArray(snapshot.records) &&
    Array.isArray(snapshot.collectedCaseKeys)
  if (!shapeOk) {
    notes.push(`round-summary-input 快照形状非法（不采用、不猜）：${snapshotPath}`)
    return
  }
  if (snapshot.runId !== round.runId()) {
    notes.push(`round-summary-input 快照 runId 与本格轮不符（不采用、不猜）：${String(snapshot.runId)} ≠ ${round.runId()}`)
    return
  }
  snapshot.cliExitCode = childStatus
  snapshot.roundEndExitCode = readRoundEndExitCode(fs, round.dir)
  snapshot.launchDir = round.dir
  try {
    const summary = buildRoundSummary(snapshot)
    if (summary === null) {
      notes.push('buildRoundSummary 返回 null（sawTestEnd=false——快照与门不符，不造假摘要）')
      return
    }
    writeSummary(join(evidenceDir, 'round-summary-latest.json'), summary)
  } catch (err) {
    notes.push(`round-summary 构建/落盘失败：${err instanceof Error ? err.message : String(err)}`)
  }
}

/**
 * 逐格启动后的原流程：spawn→endRound→轮对账→子码落盘→父摘要收口→同步 CI 取件
 * →子码早退（judge 不调）／原判读（子码零只调一次）。子码非零保留原值；判据红
 * code=10。[G0.3] observed 记实际子码与信号，供收尾入参在正常返回与异常两路使用。
 */
export async function executeCell(ctx) {
  const { cell, runId, repoRoot, platform, fs, spawn, round, command, childEnv, evidenceDir, leafAbs, pwJsonPath, failBase, observed, summarize, scanLedger, writeSummary, onCellEvidence, specFiles } = ctx
  const [group, phase] = cell.split(':')
  const r = spawn(command.cmd, command.args, { cwd: repoRoot, env: childEnv, stdio: 'inherit' })
  const childStatus = typeof r.status === 'number' ? r.status : null
  observed.childStatus = childStatus
  observed.signal = r.signal ?? null
  try {
    round.endRound(childStatus === 0 ? 'ok' : `exit-${childStatus ?? `signal-${String(r.signal)}`}`, {
      // exitCode 供父层收口读 roundEndExitCode（与子码核对 roundEndExitCodeMatches）
      exitCode: childStatus,
      launchEvidence: scanLedger(round.attemptsPath, round.runId())
    })
  } catch {
    // end 写失败不改测试结论（end 缺席=记录不完整，由 summarize 如实呈现）
  }
  try {
    console.log(`[history-e2e 轮对账 ${cell}] ${JSON.stringify(summarize(round.dir, round.runId()))}`)
  } catch {
    // 对账摘要输出失败不影响测试结论
  }
  try {
    fs.writeFileSync(join(evidenceDir, 'exit-code.json'), `${JSON.stringify({ cell, childStatus, signal: r.signal ?? null })}\n`)
  } catch {
    // 子码落盘失败不阻塞判读（pw.json 与轮记录仍是判据主面）
  }
  // 外部父轮完整摘要收口（judge 与子码早退之前——成功/失败格都要随格留摘要；
  // 总规「成功和失败各留一份小摘要」）：缺账 reason 在失败路径追加进诊断、在
  // 成功路径进 judge reasons——只追加自己的缺证面，不改子码透传与既有判据
  const summaryNotes = []
  collectParentRoundSummary({ fs, writeSummary, repoRoot, evidenceDir, round, childStatus, notes: summaryNotes })
  // [F-TESTSYS-01 ④C §4.4] 逐格取件回调（可选父层同步缝；正常本地不装配，生产
  // 入口仅显式 CI 暂存上下文传）：位置=collectParentRoundSummary 之后、子码早退
  // /judge 与下一次 spawn 之前——成功格、失败格、judge 红而子码 0 的格走同一
  // 路（回调先于 judge，judge 红时取件已完成）。回调只收父层已知身份（UUID/
  // 组/档/T2 runId/round.dir/格目录/输出叶/子码），不含判读结果；格判读行归
  // judge 路径，不在回调里产生。装配侧只从格内读父摘要
  // （run-history-e2e.mjs cellEvidenceRequest）。异常单列 evidenceErrors：不进
  // reasons、不改子码/判据（父层留原子码），由末尾 CI 完整性检查按回执缺失
  // 独立判红。
  const evidenceErrors = []
  if (typeof onCellEvidence === 'function') {
    try {
      onCellEvidence({
        cell, runId, group, phase,
        t2RunId: round.runId(),
        roundDir: round.dir,
        evidenceDir,
        leafAbs,
        childStatus
      })
    } catch (err) {
      const message = `逐格取件回调异常（${cell}）：${err instanceof Error ? err.message : String(err)}`
      evidenceErrors.push(message)
      console.log(`[history-e2e 取件异常 ${cell}] ${message}——单列不判格，回执缺失由末尾 CI 完整性检查独立判红`)
    }
  }
  if (childStatus !== 0) {
    // [④C §4.4] 子码非零格的判读行：记子码本身、judge 标 not_run（不调 judge）
    console.log(`[history-e2e 格判读 ${cell}] ${JSON.stringify({ judge: 'not_run', childStatus })}`)
    return {
      ok: false,
      code: childStatus ?? 1,
      childStatus,
      reasons: [
        `playwright test（${cell}）子码 ${childStatus ?? `signal-${String(r.signal)}`}——子码保留原值，不盖 0`,
        ...summaryNotes
      ],
      evidenceErrors,
      attemptsPath: round.attemptsPath,
      ...failBase
    }
  }
  let report = null
  const reportRaw = readTextSafe(fs, pwJsonPath)
  if (reportRaw !== null) {
    try {
      report = JSON.parse(reportRaw)
    } catch {
      report = null
    }
  }
  const roundSummary = (() => {
    try {
      return summarize(round.dir, round.runId())
    } catch {
      return null
    }
  })()
  const scan = (() => {
    try {
      return scanLedger(round.attemptsPath, round.runId())
    } catch {
      return null
    }
  })()
  const ledgerRaw = readTextSafe(fs, round.attemptsPath)
  const verdict = judgeHistoryCell({
    activeCell: cell,
    specFiles,
    report,
    ledgerRaw,
    roundRunId: round.runId(),
    roundSummary,
    scan,
    expectedLeafAbs: leafAbs,
    caseAudit: platform === 'linux',
    extraReasons: summaryNotes
  })
  // [④C §4.4/§4.6] 子码 0 路径只调唯一一次原 judge（上方，未变）；判读结果在
  // 下一次 spawn 前写入作业日志（本函数返回后才轮到下一格）：组档、project、
  // 仓内相对 spec、原标题路径与真实状态（run/skip）＋格判读一行可核。
  console.log(`[history-e2e 格判读 ${cell}] ${JSON.stringify({
    judge: verdict.ok ? 'pass' : 'red',
    project: 'app',
    spec: specFiles,
    run: verdict.titles.run,
    skip: verdict.titles.skip,
    ...(verdict.ok ? {} : { failingTitles: verdict.failingTitles })
  })}`)
  if (!verdict.ok) {
    return {
      ok: false,
      code: 10,
      childStatus: 0,
      reasons: verdict.reasons,
      failingTitles: verdict.failingTitles,
      titles: verdict.titles,
      evidenceErrors,
      attemptsPath: round.attemptsPath,
      ...failBase
    }
  }
  return { ok: true, cell, evidenceDir, titles: verdict.titles, ledgerOkCount: verdict.ledgerOkCount, ledgerAttemptCount: verdict.ledgerAttemptCount, evidenceErrors }
}
