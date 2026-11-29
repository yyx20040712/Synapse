/**
 * reader 条件写事务守卫（F-UNDOHIST-02 第二批）。
 * 每个受保护写调用都在 repos.withTransaction 内完成 workspace/paper/当前行
 * 检查、语义端态比对和原 repo 写；不符或装配缺失抛 CONFLICT，事务零写。
 */
import type { Annotation } from '../../shared/models/annotation'
import type { Note } from '../../shared/models/note'
import type {
  ReaderAnnotationExpectation,
  ReaderHistoryConflictReason,
  ReaderNoteExpectation
} from '../../shared/ipc/reader-write-expectation.schemas'
import type { Repos } from '../db/repos'
import { DomainError } from './shared/domain-error'

export class ReaderExpectationError extends DomainError {}

export interface ReaderConditionalWriteDeps {
  repos: Pick<Repos, 'annotations' | 'notes' | 'papers' | 'withTransaction'>
  currentWorkspaceId?: () => string
}

function conflict(reason: ReaderHistoryConflictReason, message: string): never {
  throw new ReaderExpectationError('CONFLICT', message, reason)
}

/** 指纹覆盖身份、归属和业务字段；updatedAt 可独立刷新，不参与比对。 */
function annotationFingerprint(row: Annotation): Omit<Annotation, 'updatedAt'> {
  const { updatedAt: _updatedAt, ...rest } = row
  void _updatedAt
  return rest
}

function sameAnnotation(expected: Annotation, current: Annotation): boolean {
  return JSON.stringify(annotationFingerprint(expected)) === JSON.stringify(annotationFingerprint(current))
}

function sameNote(expected: Note, current: Note): boolean {
  return (
    expected.id === current.id &&
    expected.paperId === current.paperId &&
    expected.contentMd === current.contentMd &&
    expected.createdAt === current.createdAt
  )
}

function requireWorkspace(deps: ReaderConditionalWriteDeps, expectedWorkspaceId: string): void {
  if (deps.currentWorkspaceId === undefined) {
    conflict('HISTORY_DEPENDENCY_MISSING', '条件写缺少当前课题装配')
  }
  if (deps.currentWorkspaceId() !== expectedWorkspaceId) {
    conflict('HISTORY_WORKSPACE_STALE', '条件写工作区已变化')
  }
}

function requirePaper(deps: ReaderConditionalWriteDeps, expectedPaperId: string): void {
  if (deps.repos.papers.findById(expectedPaperId) === null) {
    conflict('HISTORY_PAPER_MISSING', `条件写文献不存在：${expectedPaperId}`)
  }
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

/** 总评 upsert：expected 命中或声明缺行；查询与写同事务。 */
export function guardNoteUpsert<T>(
  deps: ReaderConditionalWriteDeps,
  expected: ReaderNoteExpectation,
  requestPaperId: string,
  write: () => T
): T {
  requireRequestIdentity(expected.paperId, requestPaperId)
  return deps.repos.withTransaction(() => {
    requireNote(deps, expected)
    return write()
  })
}
