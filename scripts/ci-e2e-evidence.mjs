#!/usr/bin/env node
/**
 * [F-TESTSYS-01 ④B] CI e2e 取件器（规划 wave4-impl-plan §3.2；单测=
 * tests/unit/tools/ci-e2e-evidence.test.ts）。供 workflow 步骤与历史父层回调
 * （规划 §4.4）两种装配方式：本文件既可 `node scripts/ci-e2e-evidence.mjs
 * collect|record-not-run …` 独立运行，也导出 collectRoundEvidence /
 * notRunEvidenceResult / aggregateEvidenceResults 供 ④C 在
 * history-e2e-runner-core 的 endRound→collectParentRoundSummary 之后装配。
 * 职责边界：不实现 reporter、不重算业务结果、不新增存档格式——只核身份、按
 * 本轮内容选文件、限界拷贝进排他暂存根、独立判定取件合格性（INV-200 首败
 * 语义不变；被取件方退出码与字节一律不动）。
 * 复用（不重实现）：整轮附件预算常量、附件白名单谓词、case-hash=tests/utils/
 * e2e-first-failure.ts；T2 轮判读=summarizeRound（tests/utils/e2e-launch-log.mjs）。
 * 落点契约：仓根相对 test-results/（同 first-failure-reporter.ts 头注）；摘要
 * schema 单源=tests/utils/e2e-round-summary.ts、清单/案 schema 单源=tests/
 * utils/e2e-first-failure.ts（writer 未导出常量，此处按值核对并在 reason 带原值）。
 * 逐轮身份核验：预置 stamp（pwRunStamp）、平台、T2 round-start label（经摘要
 * groups——reporter 自 round-start 读取，同源）、摘要 runId、执行模式、CLI 与
 * round-end 退出码；绝不按 glob/mtime/最后一份 latest 猜轮。
 * 限界：数据驱动指针（archivePath/storedPath）按双分隔符解析，拒绝绝对/盘符/
 * UNC/../段/控制字符/跳根链接，逐级 lstat、末端须普通文件；不枚举整目录；按
 * bytes 核数；整 PW 轮附件共 262144 B（ROUND_ATTACHMENT_CAP_BYTES）不截断原文。
 * publish/ 布局：<暂存根>/publish/<slot>/<T2 轮号>/<各文件仓根相对路径>——摘要
 * 与首败档保持该轮相对布局（该轮目录=仓根影像，指针可按原值解析）；目的叶不
 * 覆盖；作业控制信息、PW JSON、round-summary-input-latest.json、诊断原件不进。
 * 退出码：0=已取件且合格（或 not_run 记账）；2=用法/暂存根不可用；3=本轮有
 * 取件缺陷（身份错/缺摘要/质量核失败——结果 JSON 仍落盘供作业末尾完整性检查，
 * 原因单列，不改任何 PW/构建步骤退出码）。
 */
import { copyFileSync, lstatSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ROUND_END_FILE, ROUND_START_FILE, summarizeRound } from '../tests/utils/e2e-launch-log.mjs'
import { ROUND_ATTACHMENT_CAP_BYTES, caseHash, isEligibleAttachment } from '../tests/utils/e2e-first-failure.ts'

export const RESULT_SCHEMA = 'synapse-ci-e2e-evidence-result/1'
const SUMMARY_SCHEMA = 'synapse-e2e-round-summary/1'
const MANIFEST_SCHEMA = 'synapse-e2e-first-failure/1'
const CASE_SCHEMA = 'synapse-e2e-first-failure-case/1'
const PUBLISH_DIR = 'publish'
const DEFAULT_SUMMARY_PATH = 'test-results/round-summary-latest.json'
const SAFE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/

function isPlainObject(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isDir(abs) {
  try {
    return statSync(abs).isDirectory()
  } catch {
    return false
  }
}

function repoRelOf(repoRoot, abs) {
  return relative(repoRoot, abs).split('\\').join('/')
}

/** JSON 文件只读解析（不可解析=undefined——缺证由调用方记原因，不猜不造假） */
function parseJsonFile(abs) {
  try {
    return JSON.parse(readFileSync(abs, 'utf-8'))
  } catch {
    return undefined
  }
}

/** 只读解析本轮 round-start.label（不经摘要 groups 中转；缺证 null） */
function t2StartLabelOf(abs) {
  const parsed = parseJsonFile(abs)
  return isPlainObject(parsed) && typeof parsed.label === 'string' ? parsed.label : null
}

/** 只读解析本轮 round-end.exitCode（不经摘要 cliExitCode/matches 中转；缺证 null） */
function t2EndExitCodeOf(abs) {
  const parsed = parseJsonFile(abs)
  return isPlainObject(parsed) && typeof parsed.exitCode === 'number' ? parsed.exitCode : null
}

/** 调用方可信路径（repoRoot/轮目录——非数据驱动）：仓根内解析，越根拒绝 */
function resolveInsideRoot(rootAbs, p) {
  const abs = resolve(rootAbs, p)
  const rel = relative(rootAbs, abs)
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return null
  return abs
}

/** 数据驱动指针（摘要/清单内容里的路径）：双分隔符解析（win32 指针在任何宿主
 * 可核——③ judge 分隔符归一同例）；拒绝绝对/盘符/UNC/./..段/控制字符；逐级
 * lstat 拒绝符号链接（跳出根），末端须普通文件。返回 {abs} 或 {error}。 */
function resolveDataPointer(rootAbs, pointer) {
  if (typeof pointer !== 'string' || pointer === '' || pointer.length > 4096) return { error: `指针缺失或过长：${String(pointer)}` }
  if (/[\x00-\x1f\x7f]/.test(pointer)) return { error: `指针含控制字符：${String(pointer)}` }
  if (pointer.startsWith('/') || pointer.startsWith('\\') || /^[A-Za-z]:/.test(pointer)) {
    return { error: `越界指针（绝对/盘符/UNC）：${pointer}` }
  }
  const segments = pointer.split(/[\\/]/)
  if (segments.some((seg) => seg === '' || seg === '.' || seg === '..' || /^[A-Za-z]:$/.test(seg))) {
    return { error: `越界指针（..／盘符段／空段）：${pointer}` }
  }
  let cur = rootAbs
  for (const seg of segments) {
    cur = join(cur, seg)
    try {
      if (lstatSync(cur).isSymbolicLink()) return { error: `越界指针（跳出根的链接）：${pointer}` }
    } catch {
      return { error: `路径缺失：${pointer}` }
    }
  }
  try {
    if (!statSync(cur).isFile()) return { error: `非普通文件：${pointer}` }
  } catch {
    return { error: `路径缺失：${pointer}` }
  }
  return { abs: cur }
}

function makeResult({ slot, roundNo, status, publishable, reasons, publishedFiles, checks }) {
  return {
    schema: RESULT_SCHEMA, slot, roundNo, status,
    publishable,
    // hasPublishable 与合格性分离（§3.2.5「缺应有叶时仍上传其他已核叶并使完整
    // 性检查红」）：按「已实际复制且身份已核的文件」判定——缺陷轮已核摘要照发
    // 照传（上传门不跳过），完整性红由 publishable/作业末尾完整性检查承担
    hasPublishable: status === 'collected' && publishedFiles.length > 0,
    reasons, publishedFiles, checks
  }
}

/** 拷一份并登记（staging 相对 posix 路径）；目的布局=该文件仓根相对路径 */
function copyOne(repoRoot, destLeaf, slot, roundNo, abs, published) {
  const rel = repoRelOf(repoRoot, abs)
  const dest = join(destLeaf, ...rel.split('/'))
  mkdirSync(dirname(dest), { recursive: true })
  copyFileSync(abs, dest)
  published.push([PUBLISH_DIR, slot, roundNo, ...rel.split('/')].join('/'))
}

/**
 * 单案核验：schema/hash（复用 caseHash 重算比对）/身份/complete/原文/附件
 * （saved 逐条白名单＋限界解析＋bytes 核数）。缺陷记 reason 并整案不传——
 * 保全可安全取回部分，不传身份或合规性不明的文件。返回 {files, savedBytes}
 * 或 null（缺陷案）。
 */
function verifyCase({ archiveRoot, repoRoot, entry, seenHashes, runId, platform, group, reasons }) {
  const hash = isPlainObject(entry) ? entry.hash : null
  const label = `案 ${String(hash ?? '?')}`
  if (!isPlainObject(entry)) {
    reasons.push('manifest 案条目非对象（不传该案）')
    return null
  }
  if (entry.schema !== CASE_SCHEMA) {
    reasons.push(`${label} schema 非法：${String(entry.schema)}`)
    return null
  }
  if (typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)) {
    reasons.push(`${label} hash 非法（须 64 位小写 hex）`)
    return null
  }
  if (seenHashes.has(hash)) {
    reasons.push(`${label} 重复条目（不传重份）`)
    return null
  }
  seenHashes.add(hash)
  if (typeof entry.fullKey !== 'string' || caseHash(entry.fullKey) !== hash) {
    reasons.push(`${label} hash 与 fullKey 重算不符（不传）`)
    return null
  }
  if (entry.runId !== runId || entry.platform !== platform || entry.group !== group) {
    reasons.push(`${label} 身份与 manifest 不符（runId/platform/group）`)
    return null
  }
  const caseRel = `cases/${hash}`
  const files = []
  for (const name of ['case.json', 'errors.json']) {
    const f = resolveDataPointer(archiveRoot, `${caseRel}/${name}`)
    if (f.error) {
      reasons.push(`${label} 缺 ${name}（${f.error}——不传该案）`)
      return null
    }
    files.push(f.abs)
  }
  // manifest 案条目与 case.json 一致性核（writer 同对象双写——两处漂移即缺陷）
  const caseJson = parseJsonFile(files[0] ?? '')
  if (caseJson === undefined) {
    reasons.push(`${label} case.json 不可解析（不传该案）`)
    return null
  }
  if (JSON.stringify(caseJson) !== JSON.stringify(entry)) {
    reasons.push(`${label} case.json 与 manifest 案条目不一致（不传该案）`)
    return null
  }
  if (entry.complete !== true) {
    reasons.push(`${label} complete=false（案内证据缺失或预算略过——不传缺陷案）`)
    return null
  }
  if (entry.errorTextState === 'ok') {
    const txt = resolveDataPointer(archiveRoot, `${caseRel}/error.txt`)
    if (txt.error) {
      reasons.push(`${label} 原文缺失（errorTextState=ok 但 error.txt 不可取：${txt.error}）`)
      return null
    }
    files.push(txt.abs)
  } else if (entry.errorTextState !== 'not-applicable-unexpected-pass' && entry.errorTextState !== 'missing-error-evidence') {
    reasons.push(`${label} errorTextState 非法：${String(entry.errorTextState)}`)
    return null
  }
  let savedBytes = 0
  const attachments = Array.isArray(entry.attachments) ? entry.attachments : []
  let attachmentBad = false
  for (const att of attachments) {
    if (!isPlainObject(att) || typeof att.disposition !== 'string') {
      reasons.push(`${label} 附件记录形状非法`)
      attachmentBad = true
    } else if (att.disposition === 'saved') {
      if (!isEligibleAttachment(att)) { reasons.push(`${label} saved 附件非白名单（${String(att.name)}/${String(att.contentType)}——②核准面外不传）`); attachmentBad = true; continue }
      if (typeof att.storedPath !== 'string' || att.storedPath === '') { reasons.push(`${label} saved 附件缺 storedPath（${String(att.name)}）`); attachmentBad = true; continue }
      const f = resolveDataPointer(archiveRoot, `${caseRel}/${att.storedPath}`)
      if (f.error) { reasons.push(`${label} 附件不可取（${f.error}）`); attachmentBad = true; continue }
      const size = statSync(f.abs).size
      if (att.bytes !== size) { reasons.push(`${label} 附件字节数不符（${String(att.name)}：登记 ${String(att.bytes)} ≠ 实际 ${String(size)}）`); attachmentBad = true; continue }
      files.push(f.abs)
      savedBytes += size
    } else if (att.disposition !== 'skipped-policy') {
      // lost / omitted-round-cap：writer 保证此时 complete=false——出现即矛盾
      reasons.push(`${label} 附件处置异常：${att.disposition}（${String(att.name)}）`)
      attachmentBad = true
    }
  }
  if (attachmentBad) return null
  if (entry.attachmentBytes !== savedBytes) {
    reasons.push(`${label} case.attachmentBytes ${String(entry.attachmentBytes)} ≠ saved 合计 ${String(savedBytes)}`)
    return null
  }
  for (const abs of files) {
    if (!repoRelOf(repoRoot, abs).startsWith('test-results/')) {
      reasons.push(`${label} 文件越出 test-results 布局（不传）：${repoRelOf(repoRoot, abs)}`)
      return null
    }
  }
  return { files, savedBytes }
}

/**
 * 按本轮 manifest 取首败档子集（规划 §3.2.3/3.2.4）：只复制本轮 manifest、
 * 列名 cases/<hash>/case.json、errors.json、有原文时 error.txt、disposition=
 * saved 的核准 storedPath。轮级身份/计数/预算不过→整档不传只发摘要。
 * 公共字段（capBytes/计数/archiveErrors）已由 collectRoundEvidence 对所有轮
 * 前置核验——本函数只做指针分支特有的 manifest/案/预算核。
 */
function collectFirstFailureArchive({ repoRoot, destLeaf, slot, roundNo, runId, platform, groups, ff, ffc, reasons, published }) {
  const manifest = resolveDataPointer(repoRoot, ff.archivePath)
  if (manifest.error) {
    reasons.push(`首败指针不可用（${manifest.error}——本轮首败缺证）`)
    return
  }
  const parsed = parseJsonFile(manifest.abs)
  if (parsed === undefined) {
    reasons.push(`manifest 不可解析：${ff.archivePath}`)
    return
  }
  if (!isPlainObject(parsed) || parsed.schema !== MANIFEST_SCHEMA) {
    reasons.push(`manifest schema 非法：${String(isPlainObject(parsed) ? parsed.schema : typeof parsed)}`)
    return
  }
  if (parsed.runId !== runId) {
    reasons.push(`manifest 属旧轮（runId=${String(parsed.runId)} ≠ 本轮 ${runId}）——不传旧档`)
    return
  }
  if (parsed.platform !== platform) { reasons.push(`manifest 平台与摘要不符：${String(parsed.platform)} ≠ ${platform}`); return }
  if (typeof parsed.group !== 'string' || !groups.includes(parsed.group)) { reasons.push(`manifest 组档缺证或与摘要 groups 不符：${String(parsed.group)}`); return }
  ffc.manifestVerified = true
  const cases = Array.isArray(parsed.cases) ? parsed.cases : null
  if (cases === null) { reasons.push('manifest.cases 非数组'); return }
  if (cases.length !== ff.archived) { reasons.push(`manifest 案数 ${String(cases.length)} ≠ 摘要 archived ${String(ff.archived)}`); return }
  ffc.caseCountMatchesArchived = true
  const archiveRoot = dirname(manifest.abs)
  const seenHashes = new Set()
  const plan = []
  let savedBytes = 0
  let defects = 0
  for (const entry of cases) {
    const verified = verifyCase({ archiveRoot, repoRoot, entry, seenHashes, runId, platform, group: parsed.group, reasons })
    if (verified === null) {
      defects += 1
      continue
    }
    plan.push(...verified.files)
    savedBytes += verified.savedBytes
  }
  ffc.caseDefectCount = defects
  ffc.savedAttachmentBytes = savedBytes
  if (savedBytes > ROUND_ATTACHMENT_CAP_BYTES) {
    reasons.push(`整轮附件预算超限（saved 合计 ${String(savedBytes)} > ${String(ROUND_ATTACHMENT_CAP_BYTES)} B——预算整轮共享非每案，整档不传）`)
    return
  }
  if (savedBytes !== ff.attachmentBytes) {
    reasons.push(`附件字节数与摘要不符（预算遗漏）：saved 合计 ${String(savedBytes)} ≠ 摘要 ${String(ff.attachmentBytes)}——整档不传`)
    return
  }
  ffc.budgetBytesMatch = true
  copyOne(repoRoot, destLeaf, slot, roundNo, manifest.abs, published)
  for (const abs of plan) copyOne(repoRoot, destLeaf, slot, roundNo, abs, published)
  ffc.copiedCases = cases.length - defects
}

/**
 * 单轮取件主入口（workflow 步骤与历史父层回调共用；纯核验＋拷贝，不 spawn、
 * 不改被取件方任何字节与退出码）。身份不明（摘要缺/解析败/schema 错/stamp/
 * 平台/label/runId 不符）→ status='failed' 零发布；身份已明→发布该轮摘要并
 * 继续质量核（evidence/launch/退出码/首败档），publishable=原因数为 0。
 */
export function collectRoundEvidence(options) {
  const { repoRoot, stagingRoot, slot, expectedStamp, expectedPlatform, expectedLabel } = options
  if (typeof repoRoot !== 'string' || !isDir(repoRoot)) throw new Error(`repo-root 非目录：${String(repoRoot)}`)
  if (typeof stagingRoot !== 'string' || !isDir(stagingRoot)) {
    throw new Error(`staging-root 非目录（须由调用方按作业排他创建）：${String(stagingRoot)}`)
  }
  if (typeof slot !== 'string' || !SAFE_NAME_RE.test(slot)) {
    throw new Error(`slot 非法（${String(SAFE_NAME_RE)}，不得含路径分隔符/冒号）：${String(slot)}`)
  }
  for (const [name, value] of [['expectedStamp', expectedStamp], ['expectedPlatform', expectedPlatform], ['expectedLabel', expectedLabel]]) {
    if (typeof value !== 'string' || value === '') throw new Error(`${name} 须为非空字符串：${String(value)}`)
  }
  if (options.roundNo !== undefined && (typeof options.roundNo !== 'string' || !SAFE_NAME_RE.test(options.roundNo))) {
    throw new Error(`round-no 非法（${String(SAFE_NAME_RE)}）：${String(options.roundNo)}`)
  }
  const reasons = []
  const published = []
  const checks = { summaryPresent: false, summarySchemaOk: false, stampMatches: null, platformMatches: null, labelMatches: null, roundIdKnown: false, t2RoundComplete: null, t2Mode: null, t2StartLabel: null, t2EndExitCode: null, t2MissingOutcomeCount: null, t2MissingExitEvidenceCount: null, cliExitCode: null, roundEndExitCodeMatches: null, evidenceComplete: null, launchComplete: null, firstFailures: null }
  const failedWith = (roundNo, reason) => makeResult({ slot, roundNo, status: 'failed', publishable: false, reasons: [reason, ...reasons], publishedFiles: [], checks })
  const summaryRel = options.summaryPath ?? DEFAULT_SUMMARY_PATH
  const summaryLexical = resolveInsideRoot(repoRoot, summaryRel)
  if (summaryLexical === null) {
    return failedWith(null, `round-summary 路径越出仓根：${summaryRel}`)
  }
  // 摘要载体与数据指针同限界面：逐级 lstat 拒符号链接（越根链接/junction），
  // 末端须普通文件——仓外内容不得经链接进 publish/
  const summaryResolved = resolveDataPointer(repoRoot, repoRelOf(repoRoot, summaryLexical))
  if (summaryResolved.error) {
    return failedWith(null, `round-summary 不可用（${summaryResolved.error}）`)
  }
  const summaryAbs = summaryResolved.abs
  const summary = parseJsonFile(summaryAbs)
  if (summary === undefined) {
    return failedWith(null, `round-summary 不可解析（缺证——不造空摘要）：${summaryRel}`)
  }
  checks.summaryPresent = true
  if (!isPlainObject(summary) || summary.schema !== SUMMARY_SCHEMA) {
    return failedWith(null, `round-summary schema 非法：${String(isPlainObject(summary) ? summary.schema : typeof summary)}`)
  }
  checks.summarySchemaOk = true
  // 逐轮身份核验（stamp/平台/label/runId——任一不符=身份不明，零发布）
  checks.stampMatches = summary.pwRunStamp === expectedStamp
  if (checks.stampMatches !== true) {
    return failedWith(null, `PW_RUN_STAMP 与预置不符（身份不明——不传）：摘要 ${String(summary.pwRunStamp)} ≠ 预置 ${expectedStamp}`)
  }
  checks.platformMatches = summary.platform === expectedPlatform
  if (checks.platformMatches !== true) {
    return failedWith(null, `平台与预置不符（身份不明——不传）：摘要 ${String(summary.platform)} ≠ 预置 ${expectedPlatform}`)
  }
  checks.labelMatches = Array.isArray(summary.groups) && summary.groups.includes(expectedLabel)
  if (checks.labelMatches !== true) {
    return failedWith(null, `T2 组档 label 与预置不符（身份不明——不传）：摘要 ${JSON.stringify(summary.groups ?? null)} 不含 ${expectedLabel}`)
  }
  const runId = typeof summary.runId === 'string' && summary.runId !== '' ? summary.runId : null
  checks.roundIdKnown = runId !== null
  if (runId === null) {
    return failedWith(null, '摘要 runId 缺失（身份不明——不传）')
  }
  const roundNo = options.roundNo ?? runId
  if (!SAFE_NAME_RE.test(roundNo)) {
    return failedWith(roundNo, `轮号不可作目录名（${String(SAFE_NAME_RE)}）：${roundNo}`)
  }
  const destLeaf = join(stagingRoot, PUBLISH_DIR, slot, roundNo)
  try {
    mkdirSync(dirname(destLeaf), { recursive: true })
    mkdirSync(destLeaf, { recursive: false }) // 目的叶排他——已存在即失败（不覆盖）
  } catch {
    return makeResult({ slot, roundNo, status: 'failed', publishable: false, reasons: [`目的叶已存在（每轮不覆盖）：publish/${slot}/${roundNo}`], publishedFiles: [], checks })
  }
  // T2 轮核验（start/end/账本三者一致且 execute——目录默认按 beginLaunchRound
  // 同名约定 run-launchlog-<runId>；历史父层经 roundDir 显式传入格目录）
  const roundDirAbs = resolveInsideRoot(repoRoot, options.roundDir ?? `test-results/run-launchlog-${runId}`)
  const t2 = roundDirAbs === null ? { complete: false, mode: null, reasons: ['roundDir 越出仓根'] } : summarizeRound(roundDirAbs, runId)
  checks.t2RoundComplete = t2.complete === true
  checks.t2Mode = typeof t2.mode === 'string' ? t2.mode : null
  if (t2.complete !== true) {
    reasons.push(`T2 轮记录不完整（start/end/账本任一缺席或轮号不符——缺证不能当 0）：${(Array.isArray(t2.reasons) ? t2.reasons : []).join('；') || roundNo}`)
  } else {
    // complete=true 仍须核缺证面（审查项 1——writer 摘要 launch.complete 不反映
    // missingOutcome/missingExitEvidence，缺证账本会被误当完整轮放行）
    const missingOutcome = Array.isArray(t2.missingOutcome) ? t2.missingOutcome : null
    const missingExitEvidence = Array.isArray(t2.missingExitEvidence) ? t2.missingExitEvidence : null
    checks.t2MissingOutcomeCount = missingOutcome === null ? null : missingOutcome.length
    checks.t2MissingExitEvidenceCount = missingExitEvidence === null ? null : missingExitEvidence.length
    if (missingOutcome === null || missingExitEvidence === null) {
      reasons.push('T2 账本缺证面缺失（complete=true 但 missingOutcome/missingExitEvidence 非数组——判读面不完整）')
    } else {
      if (missingOutcome.length > 0) {
        reasons.push(`T2 账本有尝试无 outcome（缺证 ${String(missingOutcome.length)} 项：${missingOutcome.map((m) => `${String(m.launchId)}#${String(m.attempt)}`).join(',')}——缺证不能当 0）`)
      }
      if (missingExitEvidence.length > 0) {
        reasons.push(`T2 账本 ok 后缺退出证据（缺证 ${String(missingExitEvidence.length)} 项：${missingExitEvidence.map((m) => `${String(m.launchId)}#${String(m.attempt)}`).join(',')}——退出状态缺证）`)
      }
    }
    // 摘要自报缺证计数同核（复审阻断 1）：launch.complete=true 时摘要两计数须为
    // 0 且与实际 T2 缺证计数一致——「摘要声明有缺证、取件却判合格」即矛盾证据包
    const smoc = summary.launch?.missingOutcomeCount
    const smec = summary.launch?.missingExitEvidenceCount
    if (smoc !== 0) reasons.push(`摘要 launch.missingOutcomeCount=${String(smoc)} ≠ 0（摘要自报缺证——不合格）`)
    if (smec !== 0) reasons.push(`摘要 launch.missingExitEvidenceCount=${String(smec)} ≠ 0（摘要自报缺证——不合格）`)
    if (smoc !== checks.t2MissingOutcomeCount) reasons.push(`摘要 missingOutcomeCount ${String(smoc)} 与实际 T2 缺证 ${String(checks.t2MissingOutcomeCount)} 不符`)
    if (smec !== checks.t2MissingExitEvidenceCount) reasons.push(`摘要 missingExitEvidenceCount ${String(smec)} 与实际 T2 缺证 ${String(checks.t2MissingExitEvidenceCount)} 不符`)
  }
  if (t2.mode !== 'execute') {
    reasons.push(`T2 轮非执行模式：mode=${String(t2.mode)}（收集模式不产启动证据）`)
  }
  // 实际 T2 文件直接核（不经摘要中转——round-start.label 与 round-end.exitCode
  // 由本工具只读解析本轮文件，防摘要 groups/cliExitCode/matches 字段漂移放行）
  let actualStartLabel = null
  let actualEndExitCode = null
  if (roundDirAbs !== null) {
    actualStartLabel = t2StartLabelOf(join(roundDirAbs, ROUND_START_FILE))
    actualEndExitCode = t2EndExitCodeOf(join(roundDirAbs, ROUND_END_FILE))
  }
  checks.t2StartLabel = actualStartLabel
  checks.t2EndExitCode = actualEndExitCode
  if (actualStartLabel !== expectedLabel) {
    reasons.push(`实际 round-start.label 与预置不符（不经摘要 groups 中转）：${String(actualStartLabel)} ≠ ${expectedLabel}`)
  }
  if (actualEndExitCode === null || actualEndExitCode !== summary.cliExitCode) {
    reasons.push(`实际 round-end 退出码与摘要 cliExitCode 不一致或缺证：end=${String(actualEndExitCode)} cli=${String(summary.cliExitCode)}`)
  }
  copyOne(repoRoot, destLeaf, slot, roundNo, summaryAbs, published) // 拷出摘要不改字节
  // 摘要质量核（另判取件合格性——不能只信顶层成功）
  checks.cliExitCode = typeof summary.cliExitCode === 'number' ? summary.cliExitCode : null
  checks.roundEndExitCodeMatches = summary.roundEndExitCodeMatches === true
  if (summary.evidence?.complete !== true) {
    const detail = Array.isArray(summary.evidence?.reasons) ? summary.evidence.reasons.join('；') : '无原因明细'
    reasons.push(`轮摘要 evidence.complete=false：${detail}`)
  }
  checks.evidenceComplete = summary.evidence?.complete === true
  if (summary.launch?.complete !== true) reasons.push('T2 launch 判读不完整（launch.complete=false——缺证）')
  checks.launchComplete = summary.launch?.complete === true
  if (summary.roundEndExitCodeMatches !== true) {
    reasons.push(`CLI 与 round-end 退出码不一致或缺证：roundEndExitCodeMatches=${String(summary.roundEndExitCodeMatches)}`)
  }
  const ff = isPlainObject(summary.firstFailures) ? summary.firstFailures : null
  if (ff === null) {
    reasons.push('firstFailures 段缺失（摘要形状非法）')
  } else {
    // 公共字段核前置（对所有轮——指针 null 分支不漏核 capBytes/archiveErrors/
    // attachmentBytes 自洽；子字段篡改不依赖 evidence.complete 同步即被抓）
    const capOk = ff.capBytes === ROUND_ATTACHMENT_CAP_BYTES
    const countsOk = typeof ff.expected === 'number' && Number.isInteger(ff.expected) && ff.expected >= 0 &&
      typeof ff.archived === 'number' && Number.isInteger(ff.archived) && ff.archived >= 0
    const ffc = {
      expected: countsOk ? ff.expected : null,
      archived: countsOk ? ff.archived : null,
      capBytesOk: capOk,
      pointerPresent: ff.archivePath !== null && ff.archivePath !== undefined,
      manifestVerified: false, caseCountMatchesArchived: false,
      caseDefectCount: 0, savedAttachmentBytes: 0, budgetBytesMatch: false, copiedCases: 0
    }
    checks.firstFailures = ffc
    if (capOk !== true) {
      reasons.push(`摘要 capBytes ${String(ff.capBytes)} ≠ 整轮预算 ${String(ROUND_ATTACHMENT_CAP_BYTES)}（B——所有轮均核）`)
    }
    if (!countsOk) {
      reasons.push(`firstFailures 计数非法（expected=${String(ff.expected)} archived=${String(ff.archived)}）`)
    } else {
      if (ff.expected !== ff.archived) {
        reasons.push(`首败应存 ${String(ff.expected)} 实存 ${String(ff.archived)}——存档面缺证`)
      }
      if (!Number.isInteger(ff.attachmentBytes) || ff.attachmentBytes < 0) {
        reasons.push(`firstFailures attachmentBytes 非非负整数：${String(ff.attachmentBytes)}`)
      }
      if (!Array.isArray(ff.archiveErrors)) {
        reasons.push('firstFailures archiveErrors 非数组（摘要形状非法）')
      } else if (ff.archiveErrors.length > 0) {
        reasons.push(`archiveErrors 非空（${String(ff.archiveErrors.length)} 项）：${ff.archiveErrors.join('；')}`)
      }
      if (ff.archivePath === undefined) {
        // 摘要合约（§3.1）：无首败 archivePath 必须为显式 null——字段缺失=摘要
        // 必要字段缺席（fail-closed），不按合法无指针语义放行、不读 manifest
        reasons.push('firstFailures.archivePath 字段缺失（摘要必要字段缺席——须显式 null 或指针）')
      } else if (ff.expected === 0) {
        // 无首败轮按 expected 判分支（复审阻断 2——不按指针存在选择）：
        // §3.2.3「无首败只发布摘要、不访问旧首败档」——指针必须为 null 且不声明
        // 附件字节；非 null 指针（含身份匹配的空 manifest）记缺陷且不读取不复制
        if (ff.archivePath !== null) {
          reasons.push(`expected=0 但首败指针非 null（${String(ff.archivePath)}）——无首败轮不访问/不复制 manifest（§3.2.3）`)
        } else if (ff.attachmentBytes !== 0) {
          reasons.push(`无首败指针但 attachmentBytes=${String(ff.attachmentBytes)}（无存档却声明附件字节——不自洽）`)
        }
      } else if (ff.archivePath === null) {
        reasons.push(`expected>0 但首败指针为 null（expected=${String(ff.expected)}）——本轮首败缺证`)
      } else {
        collectFirstFailureArchive({ repoRoot, destLeaf, slot, roundNo, runId, platform: summary.platform, groups: Array.isArray(summary.groups) ? summary.groups : [], ff, ffc, reasons, published })
      }
    }
  }
  const publishable = reasons.length === 0
  return makeResult({ slot, roundNo, status: 'collected', publishable, reasons, publishedFiles: published, checks })
}

/** 未启动轮的记账条目（规划 §3.2.5：not_run——未执行不造摘要、零发布） */
export function notRunEvidenceResult({ slot, reason }) {
  if (typeof slot !== 'string' || !SAFE_NAME_RE.test(slot)) {
    throw new Error(`slot 非法（${String(SAFE_NAME_RE)}）：${String(slot)}`)
  }
  return makeResult({
    slot, roundNo: null, status: 'not_run', publishable: false,
    reasons: [reason ?? 'PW 步骤未启动（not_run）——未执行不造摘要'],
    publishedFiles: [], checks: {}
  })
}

/** 多轮聚合（供 workflow 末尾完整性检查与 has_publishable 类判定） */
export function aggregateEvidenceResults(results) {
  const list = Array.isArray(results) ? results : []
  const count = (status) => list.filter((r) => isPlainObject(r) && r.status === status).length
  // 上传门与合格轮按 status/publishedFiles 重算（复审项 3：不信任回执布尔——
  // ④C 从文件系统汇总回执时，损坏回执不得影响上传门）；publishableRounds 仅认 collected
  const isCollectedWithFiles = (r) => isPlainObject(r) && r.status === 'collected' && Array.isArray(r.publishedFiles) && r.publishedFiles.length > 0
  return {
    schema: RESULT_SCHEMA,
    hasPublishable: list.some(isCollectedWithFiles),
    total: list.length, collected: count('collected'), failed: count('failed'), notRun: count('not_run'),
    publishableRounds: list.filter((r) => isPlainObject(r) && r.status === 'collected' && r.publishable === true).length
  }
}

// ── CLI 形态（workflow 步骤装配；历史父层回调走上面导出的函数） ──

function writeResultJson(path, result) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(result, null, 2)}\n`)
}

function parseArgs(argv, required, optional) {
  const allowed = new Set([...required, ...optional])
  const values = {}
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i]
    const value = argv[i + 1]
    const name = typeof flag === 'string' && flag.startsWith('--') ? flag.slice(2) : null
    if (name === null || !allowed.has(name) || typeof value !== 'string' || value === '') {
      throw new Error(`非法参数（${String(flag)} ${String(value ?? '')}；允许：${[...allowed].join(' ')}）`)
    }
    if (name in values) throw new Error(`参数重复：--${name}`)
    values[name] = value
  }
  for (const name of required) {
    if (!(name in values)) throw new Error(`缺参数：--${name}`)
  }
  return values
}

function runCli(argv) {
  const [command, ...rest] = argv
  if (command === 'collect') {
    let args
    let result
    try {
      args = parseArgs(rest, ['staging-root', 'slot', 'stamp', 'platform', 'label', 'result-json'], ['repo-root', 'summary', 'round-dir', 'round-no'])
      result = collectRoundEvidence({
        repoRoot: args['repo-root'] ?? process.cwd(),
        stagingRoot: args['staging-root'], slot: args.slot,
        expectedStamp: args.stamp, expectedPlatform: args.platform, expectedLabel: args.label,
        summaryPath: args.summary, roundDir: args['round-dir'], roundNo: args['round-no']
      })
      writeResultJson(args['result-json'], result) // 回执写入纳入受控错误（EISDIR 等→exit 2）
    } catch (err) {
      // 受控错误处理覆盖解析/取件/回执写入（审查项 6：--result-json 指向目录等
      // 写入失败按工具/暂存错误返回 2，不裸崩 exit 1）
      console.error(`ci-e2e-evidence: 结果回执/取件失败：${err instanceof Error ? err.message : String(err)}`)
      return 2
    }
    console.log(JSON.stringify(result, null, 2))
    return result.publishable ? 0 : 3
  }
  if (command === 'record-not-run') {
    try {
      const args = parseArgs(rest, ['slot', 'result-json'], ['reason'])
      const result = notRunEvidenceResult({ slot: args.slot, reason: args.reason })
      writeResultJson(args['result-json'], result)
      console.log(JSON.stringify(result, null, 2))
      return 0
    } catch (err) {
      console.error(`ci-e2e-evidence: ${err instanceof Error ? err.message : String(err)}`)
      return 2
    }
  }
  console.error('用法: node scripts/ci-e2e-evidence.mjs collect --staging-root <排他暂存根> --slot <步/格> --stamp <PW_RUN_STAMP> --platform <win32> --label <T2 label> --result-json <路径> [--repo-root <仓根>] [--summary <仓根相对>] [--round-dir <仓根相对>] [--round-no <T2 轮号>]\n      node scripts/ci-e2e-evidence.mjs record-not-run --slot <步/格> --result-json <路径> [--reason <说明>]')
  return 2
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  process.exit(runCli(process.argv.slice(2)))
}
