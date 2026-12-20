/**
 * reader 条件写事务守卫（F-UNDOHIST-02 第二批）。
 * 每个受保护写调用都在 repos.withTransaction 内完成 workspace/paper/当前行
 * 检查、语义端态比对和原 repo 写；不符或装配缺失抛 CONFLICT，事务零写。
 */
import type { Annotation } from '../../shared/models/annotation'
import type { Note } from '../../shared/models/note'
import {
  readerAnnotationExpectationSchema,
  readerNoteExpectationSchema,
  type ReaderAnnotationExpectation,
  type ReaderHistoryConflictReason,
  type ReaderNoteExpectation
} from '../../shared/ipc/reader-write-expectation.schemas'
import type { Repos } from '../db/repos'
import { DomainError } from './shared/domain-error'

export class ReaderExpectationError extends DomainError {}

export interface ReaderConditionalWriteDeps {
  repos: Pick<Repos, 'annotations' | 'notes' | 'papers' | 'withTransaction'>
  currentWorkspaceId?: () => string
  /**
   * 普通写在原事务内核实篇归属；历史适配器由协调器核来源与原实例。
   * [T6.4 去重] 第二参=本守卫以一次 folderIdOf 实读的篇归属（缺篇已先判）：
   * 接收方只核已安装范围并比对归属，不再二次实读。
   */
  requirePaperScope?: (paperId: string, folderId: string) => void
}

function conflict(reason: ReaderHistoryConflictReason, message: string): never {
  throw new ReaderExpectationError('CONFLICT', message, reason)
}

/**
 * [INV-196 · T6.3 批次 A1] 服务面 expected 显式校验：普通写一律条件写——
 * expected 缺席（省略/undefined/null）或形状不符（缺字段/未知字段/row 错型）
 * 在进事务、触达 repo 之前即拒 CONFLICT/HISTORY_INVALID。判定复用共享 strict
 * schema 单源；合法传入值不做任何改写，原值透传 guard。
 */
export function requireValidAnnotationExpectation(value: unknown): void {
  if (!readerAnnotationExpectationSchema.safeParse(value).success) {
    conflict('HISTORY_INVALID', 'expected 条件缺席或形状不符')
  }
}

export function requireValidNoteExpectation(value: unknown): void {
  if (!readerNoteExpectationSchema.safeParse(value).success) {
    conflict('HISTORY_INVALID', 'expected 条件缺席或形状不符')
  }
}

/** 指纹覆盖身份、归属和业务字段；updatedAt 可独立刷新，不参与比对。 */
function annotationFingerprint(row: Annotation): Omit<Annotation, 'updatedAt'> {
  const { updatedAt: _updatedAt, ...rest } = row
  void _updatedAt
  return rest
}

/** 指纹语义比对（剔除 updatedAt 类易变字段）；W4 和解判定共用同一单源。 */
export function sameAnnotationFingerprint(left: Annotation, right: Annotation): boolean {
  return JSON.stringify(annotationFingerprint(left)) === JSON.stringify(annotationFingerprint(right))
}

function sameAnnotation(expected: Annotation, current: Annotation): boolean {
  return sameAnnotationFingerprint(expected, current)
}

function sameNote(expected: Note, current: Note): boolean {
  return (
    expected.id === current.id &&
    expected.paperId === current.paperId &&
    expected.contentMd === current.contentMd &&
    expected.createdAt === current.createdAt
  )
}

/** 总评指纹语义比对（updatedAt 独立刷新不参与；W9① 和解判定共用同一单源）。 */
export function sameNoteFingerprint(left: Note, right: Note): boolean {
  return sameNote(left, right)
}

function requireWorkspace(deps: ReaderConditionalWriteDeps, expectedWorkspaceId: string): void {
  if (deps.currentWorkspaceId === undefined) {
    conflict('HISTORY_DEPENDENCY_MISSING', '条件写缺少当前课题装配')
  }
  if (deps.currentWorkspaceId() !== expectedWorkspaceId) {
    conflict('HISTORY_WORKSPACE_STALE', '条件写工作区已变化')
  }
}

/** 条件写缺篇拒因单源（HISTORY_PAPER_MISSING——存在核与归属核共用） */
function paperMissing(paperId: string): never {
  conflict('HISTORY_PAPER_MISSING', `条件写文献不存在：${paperId}`)
}

function requirePaper(deps: ReaderConditionalWriteDeps, expectedPaperId: string): void {
  const requireScope = deps.requirePaperScope
  if (requireScope === undefined) {
    // 无范围口（历史适配器与无 scope 装配）：只核存在
    if (deps.repos.papers.findById(expectedPaperId) === null) paperMissing(expectedPaperId)
    return
  }
  // [T6.4 去重] 一次 folderIdOf 同判缺篇与归属：papers.folder_id 列级 NOT NULL
  // （papers.repo folderIdOf 头注——null 仅表示行未命中）。缺篇仍先于范围核、
  // 原因码不变；归属交范围口比对，不再 findById 之后又 folderIdOf。
  const folderId = deps.repos.papers.folderIdOf(expectedPaperId)
  if (folderId === null) paperMissing(expectedPaperId)
  requireScope(expectedPaperId, folderId)
}

function requireRequestIdentity(expectedPaperId: string, requestPaperId: string): void
function requireRequestIdentity(expectedAnnotationId: string, requestAnnotationId: string): void
function requireRequestIdentity(expectedId: string, requestId: string): void {
  if (expectedId !== requestId) {
    conflict('HISTORY_INVALID', '请求目标与 expected 身份不一致')
  }
}

function requireAnnotation(
  deps: ReaderConditionalWriteDeps,
  expected: ReaderAnnotationExpectation,
  expectedPresence: boolean
): Annotation | null {
  requireWorkspace(deps, expected.workspaceId)
  requirePaper(deps, expected.paperId)
  if (expected.row !== null) {
    if (expected.row.id === '') {
      conflict('HISTORY_INVALID', 'expected 注释 row 缺少身份')
    }
    if (expected.annotationId !== expected.row.id) {
      conflict('HISTORY_INVALID', 'expected 注释身份与 row 不一致')
    }
    if (expected.row.paperId !== expected.paperId) {
      conflict('HISTORY_INVALID', 'expected 注释归属与目标不一致')
    }
  }
  const current = deps.repos.annotations.findById(expected.annotationId)
  if (expectedPresence && expected.row === null) {
    if (current === null) conflict('HISTORY_MISSING', '条件写目标标注已缺席')
    conflict('HISTORY_STALE', '条件写目标标注端态已变化')
  }
  if (expectedPresence && current === null) {
    conflict('HISTORY_MISSING', '条件写目标标注已缺席')
  }
  if (!expectedPresence && current !== null) {
    conflict('HISTORY_STALE', '条件写目标标注已出现')
  }
  if (expected.row !== null && current !== null && !sameAnnotation(expected.row, current)) {
    conflict('HISTORY_STALE', '条件写标注端态已变化')
  }
  return current
}

function requireNote(deps: ReaderConditionalWriteDeps, expected: ReaderNoteExpectation): Note | null {
  requireWorkspace(deps, expected.workspaceId)
  requirePaper(deps, expected.paperId)
  const current = deps.repos.notes.findByPaper(expected.paperId)
  if (expected.row === null) {
    if (current !== null) conflict('HISTORY_STALE', '条件写总评已出现')
    return null
  }
  if (current === null || !sameNote(expected.row, current)) {
    conflict('HISTORY_STALE', '条件写总评端态已变化')
  }
  return current
}

/** 新建同步体：外层事务由调用方持有；检查与写不拆事务。 */
export function annotationCreateInTransaction<T>(
  deps: ReaderConditionalWriteDeps,
  expected: ReaderAnnotationExpectation,
  requestPaperId: string,
  write: () => T
): T {
  requireRequestIdentity(expected.paperId, requestPaperId)
  if (expected.row !== null) conflict('HISTORY_INVALID', '创建 expected 必须声明目标缺席')
  requireAnnotation(deps, expected, false)
  return write()
}

/** 新建：expected 必须声明缺行；缺 workspace 依赖或端态不符时零写。 */
export function guardAnnotationCreate<T>(
  deps: ReaderConditionalWriteDeps,
  expected: ReaderAnnotationExpectation,
  requestPaperId: string,
  write: () => T
): T {
  return deps.repos.withTransaction(() =>
    annotationCreateInTransaction(deps, expected, requestPaperId, write)
  )
}

/** 更新：expected 必须命中同一行；查询与写同事务。 */
export function guardAnnotationUpdate<T>(
  deps: ReaderConditionalWriteDeps,
  expected: ReaderAnnotationExpectation,
  payload: Annotation,
  write: () => T
): T {
  requireRequestIdentity(expected.paperId, payload.paperId)
  requireRequestIdentity(expected.annotationId, payload.id)
  return deps.repos.withTransaction(() => {
    const current = requireAnnotation(deps, expected, true)
    if (current === null) conflict('HISTORY_MISSING', '条件写目标标注已缺席')
    if (payload.id !== current.id || payload.paperId !== current.paperId) {
      conflict('HISTORY_INVALID', '更新载荷与 expected 目标不一致')
    }
    return write()
  })
}

/**
 * W4 批注 comment 保存同步体（裁决 4）：外层事务由 W1 协调器持有。端态门=
 * 事务内实读行的身份/归属/课题核对——不要求 comment 等于冻结前值（补写语义：
 * 旧写成功但落后一个修订时仍落冻结新值）；comment 已等于目标值时交由写体
 * 判 noop（零业务变化零单元）。
 */
export function annotationCommentSaveInTransaction<T>(
  deps: ReaderConditionalWriteDeps,
  payload: { workspaceId: string; paperId: string; annotationId: string; comment: string },
  write: (current: Annotation) => T
): { current: Annotation; result: T } {
  requireWorkspace(deps, payload.workspaceId)
  requirePaper(deps, payload.paperId)
  const current = deps.repos.annotations.findById(payload.annotationId)
  if (current === null) conflict('HISTORY_MISSING', `条件写目标标注已缺席：${payload.annotationId}`)
  if (current.id !== payload.annotationId || current.paperId !== payload.paperId) {
    conflict('HISTORY_INVALID', '条件写目标身份与请求不一致')
  }
  return { current, result: write(current) }
}

/**
 * W4 comment 逆写同步体（撤销/重做共用，裁决 4）：expected 必须携带严格整行
 * （指纹语义比对，updatedAt 独立刷新不参与）；外层事务由 W1 协调器持有。
 */
export function annotationCommentRestoreInTransaction<T>(
  deps: ReaderConditionalWriteDeps,
  expected: ReaderAnnotationExpectation,
  requestAnnotationId: string,
  write: (current: Annotation) => T
): T {
  requireRequestIdentity(expected.annotationId, requestAnnotationId)
  const current = requireAnnotation(deps, expected, true)
  if (current === null) conflict('HISTORY_MISSING', '条件写目标标注已缺席')
  return write(current)
}

/**
 * W4 逆写端态分类（主控裁决：重叠端态零写结算）：workspace/paper 门后读行，
 * 按指纹三分类——execute=当前端态匹配期望行（正常写）、settle=当前端态已等于
 * 该方向写目标 settleRow（零写移栈，不留陈旧可执行项）、其余冲突抛回。
 */
export function classifyAnnotationRestoreInTransaction(
  deps: ReaderConditionalWriteDeps,
  expected: ReaderAnnotationExpectation,
  settleRow: Annotation,
  requestAnnotationId: string
): { kind: 'execute' | 'settle'; current: Annotation } {
  requireRequestIdentity(expected.annotationId, requestAnnotationId)
  requireWorkspace(deps, expected.workspaceId)
  requirePaper(deps, expected.paperId)
  if (expected.row === null) conflict('HISTORY_INVALID', '逆写 expected 必须携带整行')
  if (expected.row.id !== expected.annotationId || expected.row.paperId !== expected.paperId) {
    conflict('HISTORY_INVALID', 'expected 注释身份与 row 不一致')
  }
  const current = deps.repos.annotations.findById(expected.annotationId)
  if (current === null) conflict('HISTORY_MISSING', '条件写目标标注已缺席')
  if (sameAnnotation(expected.row, current)) return { kind: 'execute', current }
  if (sameAnnotation(settleRow, current)) return { kind: 'settle', current }
  conflict('HISTORY_STALE', '条件写标注端态已变化')
}

/** 删除同步体：外层事务由调用方持有；检查与写不拆事务。 */
export function annotationDeleteInTransaction<T>(
  deps: ReaderConditionalWriteDeps,
  expected: ReaderAnnotationExpectation,
  requestAnnotationId: string,
  write: (() => T) | null
): T {
  requireRequestIdentity(expected.annotationId, requestAnnotationId)
  requireAnnotation(deps, expected, expected.row !== null)
  if (write === null) return { ok: true } as T
  return write()
}

/**
 * W9③ 独立删除严格同步体（矩阵③行——不可用裸幂等 `{ok:true}` 当实删）：
 * expected 必须携带非空整行，事务内实读行存在且整行指纹一致（updatedAt 独立
 * 刷新不参与）才执行写体；删除后核缺席由写体自证。外层事务由 W1 协调器持有。
 */
export function annotationDeleteStrictInTransaction<T>(
  deps: ReaderConditionalWriteDeps,
  expected: ReaderAnnotationExpectation,
  requestAnnotationId: string,
  write: (current: Annotation) => T
): T {
  requireRequestIdentity(expected.annotationId, requestAnnotationId)
  if (expected.row === null) {
    conflict('HISTORY_INVALID', '独立删除 expected 必须携带整行')
  }
  const current = requireAnnotation(deps, expected, true)
  if (current === null) conflict('HISTORY_MISSING', '条件写目标标注已缺席')
  return write(current)
}

/** 删除：expected 可声明命中或缺席；缺席匹配保持幂等 ack。 */
export function guardAnnotationDelete<T>(
  deps: ReaderConditionalWriteDeps,
  expected: ReaderAnnotationExpectation,
  requestAnnotationId: string,
  write: (() => T) | null
): T {
  return deps.repos.withTransaction(() =>
    annotationDeleteInTransaction(deps, expected, requestAnnotationId, write)
  )
}

/**
 * 总评 upsert 同步体（W9① 抽取）：外层事务由调用方持有——原 notes.save 严格
 * 条件写（guardNoteUpsert）与 W1 paper-note-save 领域执行共用同一检查：请求
 * 身份、workspace/paper 门、物理 expected 端态核对。
 */
export function noteUpsertInTransaction<T>(
  deps: ReaderConditionalWriteDeps,
  expected: ReaderNoteExpectation,
  requestPaperId: string,
  write: () => T
): T {
  requireRequestIdentity(expected.paperId, requestPaperId)
  requireNote(deps, expected)
  return write()
}

/** 总评 upsert：expected 命中或声明缺行；查询与写同事务。 */
export function guardNoteUpsert<T>(
  deps: ReaderConditionalWriteDeps,
  expected: ReaderNoteExpectation,
  requestPaperId: string,
  write: () => T
): T {
  return deps.repos.withTransaction(() =>
    noteUpsertInTransaction(deps, expected, requestPaperId, write)
  )
}
