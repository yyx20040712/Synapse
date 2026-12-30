/**
 * [F-TESTSYS-01 ②批 2026-12-04] e2e 首败存档纯逻辑/FS 辅助件（规划=
 * .zcode/dev-troupe/test-system-upgrade/wave2-impl-plan.md §2；单测=
 * tests/unit/e2e-result-archive.test.ts；薄壳消费方=
 * tests/e2e/first-failure-reporter.ts。探针实测形态按原样消费：reporter
 * 构造期无轮 env（onBegin 才懒读）；attachment path/body 双形态（禁止把
 * body 当路径）；无 message 的 thrown value 只有 value（不因缺 message 丢
 * 错误正文）；error-context.md 不等于页面快照（另记 pageSnapshot 三态）。
 * 职责：
 * 1. 首败谓词（status!=='skipped' && status!==expectedStatus，且该用例本
 *    轮尚未存过非预期结果——不硬编码 retry=0）与存档键（完整键=轮/平台/
 *    组档/项目/用例/repeat/retry；case-hash=完整键 SHA-256，仅路径安全）。
 * 2. 错误正文提取（逐错误 stack??message??value；意外通过是唯一允许无正
 *    文的非预期结果——errorTextState 三态区分，不伪造 Error）。
 * 3. lastStage=最深层、最后一个带错误的 steps 标题路径（不从错误词猜阶段）。
 * 4. 附件白名单（error-context＋text/*＋application/json）＋path/body 双
 *    读取；error-context 优先；整轮共享 ROUND_ATTACHMENT_CAP_BYTES=262144
 *    B（样本下界×16 头寸——bytes.json 在档，非总体估计）：超限整件略过并
 *    登记 omitted-round-cap，不截断、继续尝试后续能完整容纳的小附件；
 *    trace/zip、视频、PDF 等记 skipped-policy 不冒充已保存。
 * 5. pageSnapshot 三态：已存 error-context 含「# Page snapshot」独立行=
 *    present；未登记或已存者皆无该标题=absent；读取/写盘/上限缺席=unknown。
 * 6. latest 会话写入：本轮首个首案连同清单写入 staging，可写后才换名替换
 *    旧 latest（staging→latest 三步换名＋回滚尝试）；同轮后续首案追加；
 *    同 base 键第二次非预期不覆盖（幂等复用）。工作树只保留固定一个
 *    first-failure-latest——下一有首败轮整体替换（仓外复制是验收必经步）。
 * 全部 I/O 异常记 archiveErrors 不上抛（调用方=reporter——归档失败不改
 * 测试结论与退出码，见 INV-200；写本件时同步回写）。
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** 每轮附件共享预算（字节）——已知最大样本 8639 B×16=138224，取 262144
 *  头寸；样本是下界非总体估计，超限必须显式降档登记（规划 §1.2/§10.4） */
export const ROUND_ATTACHMENT_CAP_BYTES = 262144

// ── ③-B 快照往返编码恢复对（补切片复审 finding 1）──
// 附件 body 可为 Buffer（ObservedAttachment）：RoundSummaryInput 原样
// JSON.stringify 会把 Buffer 变成 {type:'Buffer',data:[…]} 普通对象，父层读回
// 后 recordDigest 对其 createHash.update 抛 TypeError——违反「父层 end 后复用
// 同一纯摘要函数」的无损要求。本对函数只在两个落点使用：reporter 落盘点
// （encode→stringify）与 runner-core 读回点（parse→decode）；不进
// e2e-round-summary 纯函数（其对 Buffer 直构输入的判读不变）。
const SNAPSHOT_BUFFER_TAG = '__synapse_snapshot_buffer__'

/** JSON 落盘前的深变换：Buffer/Uint8Array → 显式标记形态（base64）；数组与
 *  普通对象深遍历，其余值原样。迭代实现（显式工作栈，无递归深度限制）——
 *  ③真窗验收 B 首跑实证朴素递归在真实失败 result 的深嵌套错误对象上爆栈
 *  （RangeError: Maximum call stack size exceeded，证据=仓外 20261205-w3-
 *  accept-b/01-group-all.log reporter exit 摘要步），快照缺失使 runner 判
 *  缺账红。语义与递归版逐位一致（无环假设同 JSON.stringify）。 */
export function encodeForSnapshot(value: unknown): unknown {
  if (Buffer.isBuffer(value)) {
    return { [SNAPSHOT_BUFFER_TAG]: true, encoding: 'base64', data: value.toString('base64') }
  }
  if (!Array.isArray(value) && (value === null || typeof value !== 'object')) return value
  const encoded = Array.isArray(value) ? ([] as unknown[]) : ({} as Record<string, unknown>)
  const work: Array<{ source: Record<string, unknown> | unknown[]; target: Record<string, unknown> | unknown[] }> = [
    { source: value as unknown[], target: encoded }
  ]
  // 环防护（③真窗验收 B 复跑 OOM 实据）：仅「正在展开中」的源对象入 WeakSet
  //（pop 处理开始时加入、该层 keys 完成后移除）——DAG 共享（同对象多引用）
  // 合法展开多份、真环（PW step.parent 回引、error.cause 自环等）抛清晰错误
  // 快照失败，不再以 OOM/爆栈形态终止 reporter 进程
  const inProgress = new WeakSet<object>()
  while (work.length > 0) {
    const { source, target } = work.pop() as { source: Record<string, unknown> | unknown[]; target: Record<string, unknown> | unknown[] }
    inProgress.add(source as object)
    const keys: Array<number | string> = Array.isArray(source)
      ? source.map((_, i) => i)
      : Object.keys(source as Record<string, unknown>)
    for (const key of keys) {
      const item: unknown = (source as Record<string, unknown>)[key as never]
      if (Buffer.isBuffer(item)) {
        ;(target as Record<string, unknown>)[key as string] = { [SNAPSHOT_BUFFER_TAG]: true, encoding: 'base64', data: item.toString('base64') }
        continue
      }
      if (Array.isArray(item) || (item !== null && typeof item === 'object')) {
        if (inProgress.has(item as object)) {
          throw new Error(`[snapshot] 循环引用——快照不可 JSON 序列化（路径键=${String(key)}；请核对 record 投影面）`)
        }
        const child: Record<string, unknown> | unknown[] = Array.isArray(item) ? ([] as unknown[]) : ({} as Record<string, unknown>)
        ;(target as Record<string, unknown>)[key as string] = child
        work.push({ source: item as Record<string, unknown>, target: child })
      } else {
        ;(target as Record<string, unknown>)[key as string] = item
      }
    }
    inProgress.delete(source as object)
  }
  return encoded
}

/** JSON 读回后的深变换：标记形态（tag 恒真＋encoding=base64＋data 字符串三者
 *  齐备才恢复，普通对象不受影响）→ Buffer；数组与普通对象递归，其余原样。 */
export function decodeFromSnapshot(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => decodeFromSnapshot(item))
  if (value !== null && typeof value === 'object') {
    const rec = value as Record<string, unknown>
    if (rec[SNAPSHOT_BUFFER_TAG] === true && rec.encoding === 'base64' && typeof rec.data === 'string') {
      return Buffer.from(rec.data, 'base64')
    }
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(rec)) {
      out[key] = decodeFromSnapshot(item)
    }
    return out
  }
  return value
}

export type ErrorTextState = 'ok' | 'not-applicable-unexpected-pass' | 'missing-error-evidence'
export type PageSnapshotState = 'present' | 'absent' | 'unknown'
export type AttachmentDisposition = 'saved' | 'skipped-policy' | 'omitted-round-cap' | 'lost'

export interface ObservedErrorEntry {
  message?: string; stack?: string; value?: string
  location?: unknown; snippet?: unknown; cause?: unknown
}
export interface ObservedStep {
  category?: string; title: string
  error?: ObservedErrorEntry | null; steps?: ObservedStep[]
}
export interface ObservedAttachment {
  name: string; contentType: string
  path?: string | null; body?: Buffer | null
}

/**
 * onTestEnd 记录面投影（③真窗验收 B 复跑实据：PW 原生 result 的 steps 带
 * parent→children 回引、error.cause 可成环，运行时对象比本文件声明的最小
 * 记录面宽——原样引用曾使快照编码 OOM（4GB heap 耗尽 abort，证据=仓外
 * 20261205-w3-accept-b/01-group-all.log 复跑段）。本组函数按声明面投影：
 * 只挑声明过的字段，剥掉 parent/cause 链环与未声明的宿主引用，让运行时
 * 与「reporter 在 onTestEnd 处投影的最小记录面」（本件既有声明）一致。
 * 纯函数、无 IO；error 投影复用 pickErrorFields 的 depth≤3 cause 语义。
 */
export function projectErrorEntry(entry: ObservedErrorEntry): ObservedErrorEntry {
  return pickErrorFields(entry)
}

export function projectStep(step: ObservedStep): ObservedStep {
  const out: ObservedStep = { title: step.title }
  if (step.category !== undefined) out.category = step.category
  if (step.error !== undefined && step.error !== null) out.error = projectErrorEntry(step.error)
  if (step.steps !== undefined) out.steps = step.steps.map((child) => projectStep(child))
  return out
}

export function projectAttachment(attachment: ObservedAttachment): ObservedAttachment {
  const out: ObservedAttachment = { name: attachment.name, contentType: attachment.contentType }
  if (attachment.path !== undefined) out.path = attachment.path
  if (attachment.body !== undefined) out.body = attachment.body
  return out
}
/** reporter 在 onTestEnd 处投影的最小记录面（runId/platform/group 由薄壳自轮 env 填） */
export interface ObservedTestEnd {
  runId: string | null; platform: string; group: string | null
  project: string; testId: string; title: string; titlePath: string[]
  file: string | null; repeatEachIndex: number; retry: number
  expectedStatus: string; status: string
  error: ObservedErrorEntry | null; errors: ObservedErrorEntry[]
  steps: ObservedStep[]; attachments: ObservedAttachment[]
}

export interface ArchivedAttachmentRecord {
  name: string; contentType: string
  sourceKind: 'path' | 'body' | null; bytes: number; storedPath: string | null
  disposition: AttachmentDisposition; remainingBytes?: number; error?: string
}

export interface FirstFailureCaseRecord {
  schema: 'synapse-e2e-first-failure-case/1'
  hash: string; fullKey: string
  runId: string | null; platform: string; group: string | null
  project: string; testId: string; title: string; titlePath: string[]
  file: string | null; repeatEachIndex: number; retry: number
  expectedStatus: string; status: string
  errorTextState: ErrorTextState; lastStage: string | null; pageSnapshot: PageSnapshotState
  complete: boolean; attachmentBytes: number; attachments: ArchivedAttachmentRecord[]
}

export interface FirstFailureManifest {
  schema: 'synapse-e2e-first-failure/1'
  runId: string | null; platform: string; group: string | null
  cases: FirstFailureCaseRecord[]
}

/** 第一次非预期结果谓词（预期失败与 skip 不入首败；意外通过入档） */
export function isUnexpectedResult(record: Pick<ObservedTestEnd, 'status' | 'expectedStatus'>): boolean {
  return record.status !== 'skipped' && record.status !== record.expectedStatus
}

/** 首败判定键（retry 入前的 base——同一用例本轮只存第一次非预期结果） */
export function firstFailureBaseKey(record: ObservedTestEnd): string {
  return [record.runId ?? '', record.platform, record.group ?? '', record.project, record.testId, String(record.repeatEachIndex)].join('|')
}

/** 实际存档键（base 再加本次 retry） */
export function firstFailureArchiveKey(record: ObservedTestEnd): string {
  return `${firstFailureBaseKey(record)}|${String(record.retry)}`
}

/** case-hash=完整存档键 SHA-256（只负责路径安全，可读身份在 case.json） */
export function caseHash(archiveKey: string): string {
  return createHash('sha256').update(archiveKey).digest('hex')
}

/** 逐错误 stack??message??value；意外通过=not-applicable（唯一允许无正文）；
 *  应失败而全无 message/stack/value=missing-error-evidence（complete=false） */
export function extractErrorText(record: ObservedTestEnd): { text: string | null; state: ErrorTextState } {
  if (isUnexpectedResult(record) && record.status === 'passed') return { text: null, state: 'not-applicable-unexpected-pass' }
  const parts: string[] = []
  for (const entry of [record.error, ...record.errors]) {
    if (entry === null || entry === undefined) continue
    const text = entry.stack ?? entry.message ?? entry.value
    if (typeof text === 'string' && text !== '') parts.push(text)
  }
  if (parts.length === 0) return { text: null, state: 'missing-error-evidence' }
  return { text: parts.join('\n---\n'), state: 'ok' }
}

/** lastStage=最深层、最后一个带错误的 steps 标题路径（DFS：更深必换、同深后到换；
 *  以原始变量承载结果——TS 闭包收窄不做跨函数分析，对象形会误收窄成 never） */
export function lastStageOf(record: ObservedTestEnd): string | null {
  let bestDepth = -1
  let bestPath: string | null = null
  const walk = (steps: ObservedStep[], trail: string[]): void => {
    for (const step of steps) {
      const path = [...trail, step.title]
      if (step.error !== null && step.error !== undefined && path.length >= bestDepth) {
        bestDepth = path.length
        bestPath = path.join(' > ')
      }
      if (step.steps !== undefined && step.steps.length > 0) walk(step.steps, path)
    }
  }
  walk(record.steps, [])
  return bestPath
}

/** 附件白名单：error-context＋text/*＋application/json（其余一律策略排除） */
export function isEligibleAttachment(att: Pick<ObservedAttachment, 'name' | 'contentType'>): boolean {
  return att.name === 'error-context' || att.contentType.startsWith('text/') || att.contentType === 'application/json'
}

/** 首败落盘和父层核对剩余额度共用同一顺序，保留同名附件各自的位置。 */
export function orderedFirstAttachments(attachments: ObservedAttachment[]): ObservedAttachment[] {
  const eligible = attachments.filter(isEligibleAttachment)
  return [...eligible.filter((a) => a.name === 'error-context'), ...eligible.filter((a) => a.name !== 'error-context')]
}

/** errors.json 的原始可序列化字段（message/stack/value/location/snippet/cause；
 *  cause 限深 3 防环） */
export function pickErrorFields(entry: ObservedErrorEntry, depth = 0): ObservedErrorEntry {
  const out: ObservedErrorEntry = {}
  if (typeof entry.message === 'string') out.message = entry.message
  if (typeof entry.stack === 'string') out.stack = entry.stack
  if (typeof entry.value === 'string') out.value = entry.value
  if (entry.location !== undefined) out.location = entry.location
  if (entry.snippet !== undefined) out.snippet = entry.snippet
  if (depth < 3 && entry.cause !== null && entry.cause !== undefined && typeof entry.cause === 'object') {
    out.cause = pickErrorFields(entry.cause as ObservedErrorEntry, depth + 1)
  }
  return out
}

export interface ArchiveOutcome {
  /** 本次调用是否新写入一个首案 */
  archived: boolean
  /** 同 base 键第二次非预期（幂等复用已存首案） */
  alreadySeen: boolean
  caseHash: string | null
  /** 本次新写入的附件字节数（幂等/失败=0） */
  bytes: number
}

export interface FirstFailureSession {
  maybeArchive(record: ObservedTestEnd): ArchiveOutcome
  /** 本轮已见非预期结果的用例数（=摘要 firstFailures.expected） */
  unexpectedCount(): number
  /** 实际写入的首案数（=摘要 firstFailures.archived；≠expected 即缺证） */
  archivedCount(): number
  attachmentBytes(): number
  archiveErrors(): readonly string[]
  /** 本轮 manifest.json 路径（相对仓根；无首败=null） */
  manifestPath(): string | null
}

const LATEST_DIR = 'first-failure-latest'
const STAGING_DIR = 'first-failure-staging'
const STAGING_OLD_DIR = 'first-failure-staging-old'
const MANIFEST_FILE = 'manifest.json'

/** 每轮一个会话（薄壳在首个首败前惰性创建；并发同树不在本批解决——规划 §10.6） */
export function createFirstFailureSession(rootDir: string): FirstFailureSession {
  const latestDir = join(rootDir, LATEST_DIR)
  const stagingDir = join(rootDir, STAGING_DIR)
  const stagingOldDir = join(rootDir, STAGING_OLD_DIR)
  const seenUnexpectedBase = new Set<string>()
  const archiveErrorList: string[] = []
  const cases: FirstFailureCaseRecord[] = []
  let bytesUsed = 0
  let archivedN = 0
  let swapped = false
  let swapBroken = false
  let manifestPathValue: string | null = null

  function noteError(code: string, err: unknown): void {
    archiveErrorList.push(`${code}: ${err instanceof Error ? err.message : String(err)}`)
  }

  function manifestObject(): FirstFailureManifest {
    const first = cases[0]
    return {
      schema: 'synapse-e2e-first-failure/1',
      runId: first?.runId ?? null,
      platform: first?.platform ?? process.platform,
      group: first?.group ?? null,
      cases
    }
  }

  function writeManifest(targetDir: string): void {
    writeFileSync(join(targetDir, MANIFEST_FILE), `${JSON.stringify(manifestObject(), null, 2)}\n`)
  }

  /** 附件处理：error-context 优先、其余按 result 原顺序；整轮共享预算；写盘
   *  即时落 caseDir/attachments（目录由 mkdirSync 递归建立） */
  function processAttachments(record: ObservedTestEnd, caseDir: string): {
    records: ArchivedAttachmentRecord[]
    bytes: number
    complete: boolean
    pageSnapshot: PageSnapshotState
  } {
    const out: ArchivedAttachmentRecord[] = []
    for (const att of record.attachments) {
      if (!isEligibleAttachment(att)) {
        out.push({ name: att.name, contentType: att.contentType, sourceKind: null, bytes: att.body !== null && att.body !== undefined ? att.body.length : 0, storedPath: null, disposition: 'skipped-policy' })
      }
    }
    const ordered = orderedFirstAttachments(record.attachments)
    let complete = true
    let caseBytes = 0
    let ctxSaved = 0
    let ctxSavedWithSnapshot = 0
    let ctxLost = 0
    let index = 0
    for (const att of ordered) {
      index += 1
      const isCtx = att.name === 'error-context'
      let buf: Buffer | null = null
      if (att.body !== null && att.body !== undefined) {
        buf = att.body
      } else if (typeof att.path === 'string' && att.path !== '') {
        try {
          buf = readFileSync(att.path)
        } catch (err) {
          noteError(`attachment-read-failure(${att.name})`, err)
          out.push({ name: att.name, contentType: att.contentType, sourceKind: 'path', bytes: 0, storedPath: null, disposition: 'lost', error: err instanceof Error ? err.message : String(err) })
          complete = false
          if (isCtx) ctxLost += 1
          continue
        }
      } else {
        noteError(`attachment-no-source(${att.name})`, 'path 与 body 均缺失')
        out.push({ name: att.name, contentType: att.contentType, sourceKind: null, bytes: 0, storedPath: null, disposition: 'lost', error: 'path 与 body 均缺失' })
        complete = false
        if (isCtx) ctxLost += 1
        continue
      }
      if (bytesUsed + buf.length > ROUND_ATTACHMENT_CAP_BYTES) {
        out.push({ name: att.name, contentType: att.contentType, sourceKind: att.body !== null && att.body !== undefined ? 'body' : 'path', bytes: buf.length, storedPath: null, disposition: 'omitted-round-cap', remainingBytes: ROUND_ATTACHMENT_CAP_BYTES - bytesUsed })
        complete = false
        if (isCtx) ctxLost += 1
        continue
      }
      const storedRel = join('attachments', `${index}-${att.name.replace(/[^A-Za-z0-9._-]/g, '_')}`)
      try {
        mkdirSync(join(caseDir, 'attachments'), { recursive: true })
        writeFileSync(join(caseDir, storedRel), buf)
      } catch (err) {
        noteError(`attachment-write-failure(${att.name})`, err)
        out.push({ name: att.name, contentType: att.contentType, sourceKind: att.body !== null && att.body !== undefined ? 'body' : 'path', bytes: buf.length, storedPath: null, disposition: 'lost', error: err instanceof Error ? err.message : String(err) })
        complete = false
        if (isCtx) ctxLost += 1
        continue
      }
      bytesUsed += buf.length
      caseBytes += buf.length
      out.push({ name: att.name, contentType: att.contentType, sourceKind: att.body !== null && att.body !== undefined ? 'body' : 'path', bytes: buf.length, storedPath: storedRel, disposition: 'saved' })
      if (isCtx) {
        ctxSaved += 1
        if (/^#\s*Page snapshot\s*$/m.test(buf.toString('utf-8'))) ctxSavedWithSnapshot += 1
      }
    }
    let pageSnapshot: PageSnapshotState = 'absent'
    if (ordered.length > 0) {
      if (ctxSavedWithSnapshot > 0) pageSnapshot = 'present'
      else if (ctxLost > 0) pageSnapshot = 'unknown'
      else if (ctxSaved > 0) pageSnapshot = 'absent'
    }
    return { records: out, bytes: caseBytes, complete, pageSnapshot }
  }

  function swapStagingIntoLatest(): boolean {
    let movedOld = false
    try {
      if (existsSync(latestDir)) {
        renameSync(latestDir, stagingOldDir)
        movedOld = true
      }
      renameSync(stagingDir, latestDir)
    } catch (err) {
      noteError('latest-swap-failure', err)
      if (movedOld && !existsSync(latestDir)) {
        try {
          renameSync(stagingOldDir, latestDir)
        } catch (rollbackErr) {
          noteError('latest-rollback-failure', rollbackErr)
        }
      }
      return false
    }
    if (movedOld) {
      try {
        rmSync(stagingOldDir, { recursive: true, force: true })
      } catch (cleanupErr) {
        noteError('staging-old-cleanup-failure', cleanupErr)
      }
    }
    swapped = true
    return true
  }

  function maybeArchive(record: ObservedTestEnd): ArchiveOutcome {
    if (!isUnexpectedResult(record)) return { archived: false, alreadySeen: false, caseHash: null, bytes: 0 }
    const base = firstFailureBaseKey(record)
    if (seenUnexpectedBase.has(base)) return { archived: false, alreadySeen: true, caseHash: null, bytes: 0 }
    if (swapBroken) return { archived: false, alreadySeen: false, caseHash: null, bytes: 0 }
    seenUnexpectedBase.add(base)
    const fullKey = firstFailureArchiveKey(record)
    const hash = caseHash(fullKey)
    const errorText = extractErrorText(record)
    try {
      // staging 阶段先清陈旧残留再写案（本轮首案可写+清单齐备后才换名替换旧
      // latest）；I/O 异常一律入 try 记 archiveErrors 不上抛
      if (!swapped) {
        rmSync(stagingDir, { recursive: true, force: true })
        mkdirSync(join(stagingDir, 'cases'), { recursive: true })
      }
      const caseDir = join(swapped ? latestDir : stagingDir, 'cases', hash)
      const att = processAttachments(record, caseDir)
      const caseJson: FirstFailureCaseRecord = {
        schema: 'synapse-e2e-first-failure-case/1',
        hash, fullKey,
        runId: record.runId, platform: record.platform, group: record.group,
        project: record.project, testId: record.testId, title: record.title, titlePath: record.titlePath,
        file: record.file, repeatEachIndex: record.repeatEachIndex, retry: record.retry,
        expectedStatus: record.expectedStatus, status: record.status,
        errorTextState: errorText.state, lastStage: lastStageOf(record), pageSnapshot: att.pageSnapshot,
        complete: att.complete && errorText.state !== 'missing-error-evidence',
        attachmentBytes: att.bytes, attachments: att.records
      }
      mkdirSync(caseDir, { recursive: true })
      writeFileSync(join(caseDir, 'case.json'), `${JSON.stringify(caseJson, null, 2)}\n`)
      writeFileSync(join(caseDir, 'errors.json'), `${JSON.stringify({ error: record.error === null || record.error === undefined ? null : pickErrorFields(record.error), errors: record.errors.map((entry) => pickErrorFields(entry)) }, null, 2)}\n`)
      if (errorText.text !== null) writeFileSync(join(caseDir, 'error.txt'), `${errorText.text}\n`)
      cases.push(caseJson)
      if (swapped) {
        writeManifest(latestDir)
      } else {
        writeManifest(stagingDir)
        if (!swapStagingIntoLatest()) {
          swapBroken = true
          return { archived: false, alreadySeen: false, caseHash: hash, bytes: 0 }
        }
      }
      archivedN += 1
      manifestPathValue = join(latestDir, MANIFEST_FILE)
      return { archived: true, alreadySeen: false, caseHash: hash, bytes: att.bytes }
    } catch (err) {
      noteError('archive-write-failure', err)
      return { archived: false, alreadySeen: false, caseHash: hash, bytes: 0 }
    }
  }

  return {
    maybeArchive,
    unexpectedCount: () => seenUnexpectedBase.size,
    archivedCount: () => archivedN,
    attachmentBytes: () => bytesUsed,
    archiveErrors: () => archiveErrorList,
    manifestPath: () => manifestPathValue
  }
}
