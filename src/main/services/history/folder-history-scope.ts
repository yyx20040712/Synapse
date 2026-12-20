/**
 * [T6.2-D1] 来源夹剩余工作事实的只读判定（主端 D1 单源）。
 *
 * ── 判定对象（需求 §3.2 D1；本件=main 侧事实，renderer 另补已接收输入）──
 * 「本夹是否仍有未确认业务修改、有效撤销/重做记录或仍可恢复的重做资格」在
 * main 的对应物：past/future 同源单元、remountGrants 未消费资格、requests
 * 非终态。不读栈大小/工具栏亮灭/凭据表原始大小，从会话实算；不发空查询、
 * 不装范围、不移栈、不摘资格、不补确认、不发布。
 *
 * ── 归属核实（单元逐项，不只看顶）──
 * reader 的唯一 scopeId[0] 是篇，须与载荷篇、课题及 papers.folderIdOf 的实夹
 * 一致；lineage 的唯一项是实际在场的图夹，须与载荷和可信 graph 键一致。
 * 应已淘汰却仍在栈（命中已删键/截止实例）、异夹、来源不明、读库异常均不能
 * 证明独占——停（明确冲突上抛），不跳顶、不滤出可用子栈。不要求历史每个
 * 实体此刻存在：撤销删除本就需要恢复缺席行，展示图不可见不等于记录失效
 * （scope 实体=篇/图夹仍须在场，依赖键缺席行不查）。
 *
 * ── 重挂资格（主控裁决 2026-12-17；topic-history-stack 邻接锚语义）──
 * 状态异常明确冲突，不假称有可恢复工作或无资格：键与原件 unitId 不一致、
 * 非 reader 文本资格（图无重挂机制）、资格单元仍在双侧、原件身份不明（无可
 * 信依赖键/无可识别目标/目标行归属与原篇不符）、锚链无根环。只对证实已删
 * （annotations.findById 按原 ID 缺行——重建新行不改指本资格不当旧目标）、
 * 截止（拒绝表命中）、原 UUID 缺失或已换（notes.findByPaper 行缺/换 ID；首写
 * 撤回的同 ID 空总评仍在=有效）、断锚（前驱不在两侧且非有效资格）判无资格。
 * 仅对判明可恢复（链活）的原件核来源夹（与栈单元同一归属核），且全部链活资
 * 格逐一核完才放行——断锚/已删不核，不因选走后残留前夹而永久拦新夹；不在首
 * 个有效资格提前 true，异属项照常拒绝。资格不要求现在处于 after，真实重做才达到 after。可恢复=锚有
 * 恢复路径：null 前驱是合法栈首；past 中的前驱可直接使用；future 中的前驱
 * 可能经 redo 回到 past；前驱也是移出单元时，沿仍有效的资格查到上述根才有
 * 恢复路径；前驱因关页、真实删除、新分支清 future 或容量截断而断链，整条后
 * 继链不算工作。实际重挂仍只接受 null 或当前 past 前驱（settlement 核实），
 * 本判定只报「main 还允许恢复」。
 *
 * ── 调用方 ──
 * 协调器 readFolderHistory（本代+进程锁门）→ 活动夹范围服务 readWork 与异夹
 * select 同步终检共用；写前校验接入共用同一函数。一次调用内按篇/夹/行去重
 * 查询（记忆已判结果），不跨异步缓存；满额栈首重挂可能自截消费资格且版本
 * 不动——资格不按版本缓存，每次查询实算。
 */
import type { FolderContext, FolderWork } from '../../../shared/history/folder-context'
import type { Folder } from '../../../shared/models/folder'
import type { Annotation } from '../../../shared/models/annotation'
import type { Note } from '../../../shared/models/note'
import type { TopicHistoryUnit } from '../../../shared/history/topic-contract'
import { DomainError } from '../shared/domain-error'
import { topicUnitRejectionReason } from './topic-history-eviction'
import {
  isTerminal,
  type TopicRemountGrant,
  type TopicSessionState
} from './topic-history-state'

/** 域错误载体（基类一行继承=services/shared/domain-error——F-DEDUP-01 单源） */
export class FolderHistoryScopeError extends DomainError {}

function conflict(message: string): never {
  throw new FolderHistoryScopeError('CONFLICT', message)
}

/**
 * 工作事实读口（组合根按实际仓储活取注入；查询抛错原样上抛——读库异常不是
 * 无工作，也不得当作资格过期）。
 */
export interface FolderHistoryReads {
  /** 篇实夹（papers.repo.folderIdOf；缺行=null） */
  folderIdOfPaper(paperId: string): string | null
  /** 夹在场（folders.repo.findById） */
  findFolder(folderId: string): Folder | null
  /** 批注行按 ID（annotations.repo.findById——资格原目标核 ID） */
  findAnnotation(annotationId: string): Annotation | null
  /** 总评行按篇（notes.repo.findByPaper——首写撤回的同 ID 空总评仍在） */
  findNoteByPaper(paperId: string): Note | null
}

/** 一次只读查询的工作事实（FolderWork 去 source；version=查询时会话版本） */
export type FolderHistoryFacts = Omit<FolderWork, 'source'>

/** 一次调用内的读口去重记忆（同实体只查一次；异常不缓存、原样上抛） */
interface InspectionMemo {
  paperFolder(paperId: string): string | null
  folder(folderId: string): Folder | null
  annotation(annotationId: string): Annotation | null
  note(paperId: string): Note | null
}

function createMemo(reads: FolderHistoryReads): InspectionMemo {
  function memoize<K, V>(fetch: (key: K) => V): (key: K) => V {
    const cache = new Map<K, V>()
    return (key) => {
      if (!cache.has(key)) cache.set(key, fetch(key))
      return cache.get(key) as V
    }
  }
  return {
    paperFolder: memoize((paperId) => reads.folderIdOfPaper(paperId)),
    folder: memoize((folderId) => reads.findFolder(folderId)),
    annotation: memoize((annotationId) => reads.findAnnotation(annotationId)),
    note: memoize((paperId) => reads.findNoteByPaper(paperId))
  }
}

/**
 * 只读判定入口（同步零 await；判定与库读同一同步段）。发布故障拒绝：投影
 * 未发布成功时事实面不完整，不猜无工作。查询发现正常工作是成功事实；混入、
 * 来源不明、应淘汰仍在栈、读库异常以明确冲突上抛。
 */
export function inspectFolderHistory(
  session: TopicSessionState,
  source: FolderContext,
  reads: FolderHistoryReads
): FolderHistoryFacts {
  if (session.publishFault) {
    conflict('课题历史发布故障未恢复，工作事实不明')
  }
  const memo = createMemo(reads)
  const snapshot = session.stack.snapshot()
  for (const unit of [...snapshot.past, ...snapshot.future]) {
    assertStackUnitOwnership(session, unit, source, memo)
  }
  return {
    version: session.version,
    hasHistory: snapshot.past.length > 0 || snapshot.future.length > 0,
    hasRecoverableRemount: anyRecoverableGrant(session, source, snapshot, memo),
    hasInFlight: [...session.requests.values()].some((record) => !isTerminal(record.status))
  }
}

/**
 * [T6.3-B/b-review] 写前整栈归属核（inspectFolderHistory 的归属部分——不含
 * publishFault 门、不产出聚合标志）：双侧逐单元归属 + 可恢复资格状态与来源
 * 归属（anyRecoverableGrant 原判定复用，布尔结果弃用——聚合标志不是拒因）。
 * 正向 pushForward 清 future、和解重挂容量裁决摘资格：本夹新写若栈内/资格链
 * 存在异夹归属项，提交会清掉或挤出异夹有效工作——必须在业务写前（正向/逆向
 * 领域执行面）与和解实际变动前拒绝。同夹有效工作（本夹历史/资格/在途）与
 * 自身在途不是拒因；违规以 FolderHistoryScopeError 冲突上抛，零写零变。
 */
export function assertStackOwnership(
  session: TopicSessionState,
  source: FolderContext,
  reads: FolderHistoryReads
): void {
  const memo = createMemo(reads)
  const snapshot = session.stack.snapshot()
  for (const unit of [...snapshot.past, ...snapshot.future]) {
    assertStackUnitOwnership(session, unit, source, memo)
  }
  anyRecoverableGrant(session, source, snapshot, memo)
}

/**
 * [T6.3-B] 写前归属核（正向声明单元/逆向实顶/结算与替换项在实际写前共用）：
 * 复用本件栈单元归属核与可恢复资格核的同一纯判定（scopeId 唯一、领域实夹、
 * 载荷一致、可信图键），一次调用内按篇/夹去重实读。违规以 FolderHistoryScope
 * Error 冲突上抛——调用面转零写拒绝，不产生库/双侧/版本/资格/发布副作用。
 * 不消费工作事实聚合（hasInFlight/hasHistory/资格标志不参与判定——合法正向
 * 不被误拦），也不核 publishFault（该门在判定入口另有处置）。
 */
export function assertUnitsOwnership(
  source: FolderContext,
  units: readonly TopicHistoryUnit[],
  reads: FolderHistoryReads
): void {
  const memo = createMemo(reads)
  for (const unit of units) assertUnitOwnershipCore(unit, source, memo)
}

/** 载荷身份与来源一致性（只核顶层声明字段——缺字段不证伪，混形必拒） */
function assertPayloadConsistent(
  unit: TopicHistoryUnit,
  source: FolderContext,
  expected: { paperId?: string; folderId?: string }
): void {
  for (const change of [unit.forward, unit.inverse.undo, unit.inverse.redo]) {
    if (change === null || typeof change !== 'object') continue
    const record = change as Record<string, unknown>
    const workspaceId = record.workspaceId
    if (typeof workspaceId === 'string' && workspaceId !== source.workspaceId) {
      conflict('历史单元载荷课题与来源不符')
    }
    if (
      expected.paperId !== undefined &&
      typeof record.paperId === 'string' &&
      record.paperId !== expected.paperId
    ) {
      conflict('历史单元载荷篇与来源不符')
    }
    if (
      expected.folderId !== undefined &&
      typeof record.folderId === 'string' &&
      record.folderId !== expected.folderId
    ) {
      conflict('历史单元载荷图夹与来源不符')
    }
  }
}

/** 栈单元归属核实：应淘汰仍在栈=冲突；其余归属违例=冲突（双向遍历） */
function assertStackUnitOwnership(
  session: TopicSessionState,
  unit: TopicHistoryUnit,
  source: FolderContext,
  memo: InspectionMemo
): void {
  // G/R1 拒绝表与截止集：命中即应已淘汰仍在栈（淘汰漏网不能证明独占）
  const rejection = topicUnitRejectionReason(session, unit)
  if (rejection !== null) conflict(`应淘汰的历史单元仍在栈：${rejection}`)
  assertUnitOwnershipCore(unit, source, memo)
}

/** 归属核（栈单元与可恢复资格共用）：scopeId 唯一、领域实夹、载荷一致 */
function assertUnitOwnershipCore(
  unit: TopicHistoryUnit,
  source: FolderContext,
  memo: InspectionMemo
): void {
  const scopeEntity = unit.scopeId[0]
  if (unit.scopeId.length !== 1 || scopeEntity === undefined || scopeEntity === '') {
    conflict('历史单元来源不明：scopeId 非唯一实体')
  }
  if (unit.domain === 'reader') {
    assertPayloadConsistent(unit, source, { paperId: scopeEntity })
    const folderId = memo.paperFolder(scopeEntity)
    if (folderId === null) conflict('历史单元来源不明：篇已不在库中')
    if (folderId !== source.folderId) conflict('历史单元混入其他文件夹的篇')
    return
  }
  if (unit.domain === 'lineage') {
    if (memo.folder(scopeEntity) === null) conflict('历史单元来源不明：图夹已不在库中')
    if (scopeEntity !== source.folderId) conflict('历史单元混入其他文件夹的图')
    if (unit.entityDeps !== undefined) {
      for (const key of [...unit.entityDeps.forward, ...unit.entityDeps.inverse]) {
        if (key.kind === 'graph' && key.id !== scopeEntity) {
          conflict('历史单元与可信图键归属不符')
        }
      }
    }
    assertPayloadConsistent(unit, source, { folderId: scopeEntity })
    return
  }
  conflict('历史单元来源不明：未知领域')
}

/**
 * 任一未消费资格仍有恢复路径（锚链分析，一次局部 ID 集与记忆已判结果，不
 * 枚举操作顺序）。状态异常明确冲突——键与原件不一致、非 reader 文本资格
 * （图无重挂机制）、资格单元仍在双侧、原件身份不明（无可信依赖键/无可识别
 * 目标/目标行归属与原篇不符）、锚链无根环；只对证实已删（按原 ID 缺行）、截止
 * （拒绝表命中）、原 UUID 已换（总评行换 ID）判无资格。仅对判明可恢复（链
 * 活）的原件核来源夹，且全部链活资格逐一核完才放行——断锚/已删项不核（不因
 * 选走后残留前夹而永久拦新夹），不在首个有效资格提前 true 以免漏异属项。
 * null/past/future 前驱=根；前驱也是有效资格时沿链；前驱不在两侧且非有效
 * 资格=断锚，整条后继链不算工作。
 */
function anyRecoverableGrant(
  session: TopicSessionState,
  source: FolderContext,
  snapshot: { past: readonly TopicHistoryUnit[]; future: readonly TopicHistoryUnit[] },
  memo: InspectionMemo
): boolean {
  const pastIds = new Set(snapshot.past.map((unit) => unit.unitId))
  const futureIds = new Set(snapshot.future.map((unit) => unit.unitId))
  const candidates = new Map<string, TopicRemountGrant>()
  for (const [grantId, grant] of session.remountGrants) {
    if (grant.unit.unitId !== grantId) conflict('重挂资格键与原件不一致')
    if (grant.unit.domain !== 'reader') conflict('重挂资格只存在于 reader 文本域')
    if (pastIds.has(grantId) || futureIds.has(grantId)) conflict('资格原件仍在双侧栈内')
    if (topicUnitRejectionReason(session, grant.unit) !== null) continue
    if (!grantTargetAlive(grant.unit, memo)) continue
    candidates.set(grantId, grant)
  }
  const judged = new Map<string, boolean>()
  const visiting = new Set<string>()
  const chainDead = (grantId: string): boolean => {
    const cached = judged.get(grantId)
    if (cached !== undefined) return cached
    if (visiting.has(grantId)) conflict('重挂资格锚链无根环')
    visiting.add(grantId)
    const grant = candidates.get(grantId)
    const predecessor = grant === undefined ? null : grant.anchor.predecessorUnitId
    let dead: boolean
    if (predecessor === null || pastIds.has(predecessor) || futureIds.has(predecessor)) {
      dead = false
    } else if (candidates.has(predecessor)) {
      dead = chainDead(predecessor)
    } else {
      dead = true
    }
    visiting.delete(grantId)
    judged.set(grantId, dead)
    return dead
  }
  let anyAlive = false
  for (const [grantId, grant] of candidates) {
    if (!chainDead(grantId)) {
      // 与栈单元同一归属核；冲突即整查询拒绝（含后续异属项——不提前放行）
      assertUnitOwnershipCore(grant.unit, source, memo)
      anyAlive = true
    }
  }
  return anyAlive
}

/**
 * 资格原目标核 ID（reader 文本域，依赖键=main 事务内重建的可信身份）：
 * 批注按原 ID 实读——缺行=证实已删（无资格），行在但归属与原篇不符=原件身
 * 份不明（冲突）；总评按篇实读——行缺或已换 ID=原 UUID 缺失或已换（无资格），
 * 首写撤回的同 ID 空总评仍在=有效。无可信依赖键或无可识别目标=身份不明（冲
 * 突）。实际夹由调用方的归属核覆盖。
 */
function grantTargetAlive(unit: TopicHistoryUnit, memo: InspectionMemo): boolean {
  const deps = unit.entityDeps
  if (deps === undefined) conflict('重挂资格原件身份不明：无可信依赖键')
  let annotationId: string | null = null
  let noteId: string | null = null
  for (const key of [...deps.forward, ...deps.inverse]) {
    if ((key.kind === 'annotation' || key.kind === 'comment') && annotationId === null) {
      annotationId = key.id
    }
    if (key.kind === 'note' && noteId === null) noteId = key.id
  }
  const paperId = unit.scopeId[0]
  if (annotationId !== null) {
    const row = memo.annotation(annotationId)
    if (row === null) return false
    if (row.paperId !== paperId) conflict('重挂资格原件身份不明：目标行归属与原篇不符')
    return true
  }
  if (noteId !== null) {
    if (typeof paperId !== 'string') conflict('重挂资格原件身份不明：scopeId 非唯一实体')
    const row = memo.note(paperId)
    return row !== null && row.id === noteId
  }
  conflict('重挂资格原件身份不明：无可识别目标')
}
