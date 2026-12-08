/**
 * W9③ 独立批注删除领域执行体（矩阵③行——W9①② 先例：主件只分派，执行体驻
 * 分件）。三方向共用 W1 外层事务（topic-history-domain-runner 持有）：
 * - forward：严格比对非空实读行（annotationDeleteStrictInTransaction——冻结整
 *   行 expected、事务内核指纹）、删除、删后核缺席；结算 forward=实读删前行、
 *   inverse.undo=重建载荷（冻结业务行的 input 投影＋无回显）、inverse.redo=
 *   forward；deps 两向=paper+annotation+comment（comment 是批注行字段、键用
 *   annotationId）。
 * - undo：从冻结业务行 annotations.insert 重建——expected 声明目标缺席，insert
 *   后 findById 核真实行；结算把 selected 三侧与 deps 改指重建新 UUID（重建的
 *   新 id/createdAt 取实回显；input 由回显行投影，业务值与冻结行恒等），depen
 *   dencyUnits 同提交改指两侧既有单元。
 * - redo：再删除严格期望最新重建行（selected.forward 携带上次重建回显行），
 *   结算=selected 原样（下次 undo 再 insert 得另一新 UUID）。
 * 本执行体不调用永久删除、不触碰 papers/folders/.trash 行；旧文本目标的失效
 * 由重建改指与拒绝表承载。
 */
import {
  readerAnnotationCreateChangeSchema,
  readerAnnotationDeleteChangeSchema,
  type ReaderAnnotationDeleteChange
} from '../../../shared/history/reader-topic-contract'
import type {
  TopicHistoryDomainInput,
  TopicHistoryDomainResult,
  TopicHistoryUnit
} from '../../../shared/history/topic-contract'
import type { Annotation, AnnotationInput } from '../../../shared/models/annotation'
import { singleKindKey } from '../../../shared/history/topic-entity-deps'
import { dependencyUnitsForRebuild } from './reader-topic-annotation-remap'
import {
  ReaderExpectationError,
  annotationCreateInTransaction,
  annotationDeleteStrictInTransaction,
  sameAnnotationFingerprint,
  type ReaderConditionalWriteDeps
} from '../reader-write-guard'

/** 重建输入=行的 input 投影（id/paperId/时间戳由 repo 生成；业务值跨重建周期恒等）。 */
function rebuildInputOf(row: Annotation): AnnotationInput {
  return {
    page: row.page, kind: row.kind, color: row.color, quoteText: row.quoteText,
    prefixText: row.prefixText, suffixText: row.suffixText, startOffset: row.startOffset,
    endOffset: row.endOffset, rects: row.rects.map((rect) => ({ ...rect })), comment: row.comment
  }
}

/** 删除/重建共用的实体依赖键（两向一致；重建后随改指更新为新 UUID）。 */
function deleteEntityDeps(paperId: string, annotationId: string): TopicHistoryUnit['entityDeps'] {
  const keys = [singleKindKey('paper', paperId), singleKindKey('annotation', annotationId), singleKindKey('comment', annotationId)]
  return { forward: keys, inverse: keys }
}

/**
 * 删除单元结算（forward 与 undo 重建共用单源）：forward=删前行（row——forward
 * 提交=实读行、重建后=实回显行）、inverse.undo=重建载荷（input=行的 input 投
 * 影；annotation=echo——forward 提交=null 待重建、重建后=实回显行）、
 * inverse.redo=forward（redo 严格期望最新重建行）。
 */
function deleteSettlement(
  selected: TopicHistoryUnit,
  workspaceId: string,
  paperId: string,
  row: Annotation,
  echo: Annotation | null
): TopicHistoryUnit {
  const forward: ReaderAnnotationDeleteChange = {
    kind: 'annotation-delete', workspaceId, paperId, annotationId: row.id, annotation: row
  }
  return {
    ...selected,
    entityDeps: deleteEntityDeps(paperId, row.id),
    forward,
    inverse: {
      undo: { kind: 'annotation-create', workspaceId, paperId, input: rebuildInputOf(row), annotation: echo },
      redo: forward
    }
  }
}

function parseDeleteChange(value: unknown): ReaderAnnotationDeleteChange | null {
  const parsed = readerAnnotationDeleteChangeSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/** 删除/重建事务内的删除写体：命中行才删，删后核缺席（零幂等 ack 冒充实删）。 */
function deleteRowStrictly(repos: ReaderConditionalWriteDeps['repos'], annotationId: string): true {
  if (!repos.annotations.delete(annotationId)) {
    throw new ReaderExpectationError('CONFLICT', '独立删除未命中标注行', 'HISTORY_MISSING')
  }
  if (repos.annotations.findById(annotationId) !== null) {
    throw new ReaderExpectationError('CONFLICT', '独立删除后行仍未缺席', 'HISTORY_STALE')
  }
  return true
}

/** 重建 insert＋核真实行（同事务；核读不一致抛回=整事务回滚零残留）。 */
function insertRebuildVerified(
  repos: ReaderConditionalWriteDeps['repos'],
  paperId: string,
  input: AnnotationInput
): Annotation {
  const inserted = repos.annotations.insert(paperId, input)
  const verified = repos.annotations.findById(inserted.id)
  if (verified === null || !sameAnnotationFingerprint(verified, inserted)) {
    throw new ReaderExpectationError('CONFLICT', '重建回显核真实行不一致', 'HISTORY_MISSING')
  }
  return inserted
}

export function executeAnnotationDelete(
  deps: ReaderConditionalWriteDeps,
  repos: ReaderConditionalWriteDeps['repos'],
  input: TopicHistoryDomainInput,
  selected: TopicHistoryUnit,
  paperId: string
): TopicHistoryDomainResult {
  const requireWorkspace = (workspaceId: string): TopicHistoryDomainResult | null => {
    if (deps.currentWorkspaceId === undefined || deps.currentWorkspaceId() !== workspaceId) {
      return { kind: 'rejected', reason: 'workspace-stale' }
    }
    return null
  }
  const rejectedOr = (error: unknown): TopicHistoryDomainResult => {
    if (!(error instanceof ReaderExpectationError)) throw error
    return { kind: 'rejected', reason: 'conditional-write-conflict' }
  }

  if (input.direction === 'forward') {
    const change = parseDeleteChange(selected.forward)
    if (change === null || change.paperId !== paperId) return { kind: 'rejected', reason: 'unit-payload-conflict' }
    const stale = requireWorkspace(change.workspaceId)
    if (stale !== null) return stale
    try {
      const row = annotationDeleteStrictInTransaction(
        deps,
        { workspaceId: change.workspaceId, paperId: change.paperId, annotationId: change.annotationId, row: change.annotation },
        change.annotationId,
        (current) => {
          deleteRowStrictly(repos, current.id)
          return current
        }
      )
      return {
        kind: 'committed',
        committedWrite: {
          actualWrite: { unitId: selected.unitId, domain: 'reader', change: { annotationId: row.id } },
          settlementUnit: deleteSettlement(selected, change.workspaceId, paperId, row, null)
        }
      }
    } catch (error) {
      return rejectedOr(error)
    }
  }

  if (input.direction === 'undo') {
    const rebuild = readerAnnotationCreateChangeSchema.safeParse(selected.inverse.undo)
    const deleteChange = parseDeleteChange(selected.forward)
    if (!rebuild.success || deleteChange === null || rebuild.data.paperId !== paperId || deleteChange.paperId !== paperId) {
      return { kind: 'rejected', reason: 'unit-payload-conflict' }
    }
    const stale = requireWorkspace(rebuild.data.workspaceId)
    if (stale !== null) return stale
    try {
      const echo = annotationCreateInTransaction(
        deps,
        {
          workspaceId: rebuild.data.workspaceId,
          paperId: rebuild.data.paperId,
          annotationId: rebuild.data.annotation?.id ?? deleteChange.annotationId,
          row: null
        },
        rebuild.data.paperId,
        () => insertRebuildVerified(repos, rebuild.data.paperId, rebuild.data.input)
      )
      return {
        kind: 'committed',
        committedWrite: {
          actualWrite: { unitId: selected.unitId, domain: 'reader', change: { annotationId: echo.id } },
          settlementUnit: deleteSettlement(selected, rebuild.data.workspaceId, paperId, echo, echo),
          dependencyUnits: dependencyUnitsForRebuild(input.relatedUnits, paperId, deleteChange.annotationId, echo.id, echo)
        }
      }
    } catch (error) {
      return rejectedOr(error)
    }
  }

  const redoChange = parseDeleteChange(selected.inverse.redo)
  if (redoChange === null || redoChange.paperId !== paperId) return { kind: 'rejected', reason: 'unit-payload-conflict' }
  const stale = requireWorkspace(redoChange.workspaceId)
  if (stale !== null) return stale
  try {
    annotationDeleteStrictInTransaction(
      deps,
      { workspaceId: redoChange.workspaceId, paperId: redoChange.paperId, annotationId: redoChange.annotationId, row: redoChange.annotation },
      redoChange.annotationId,
      (current) => {
        deleteRowStrictly(repos, current.id)
        return true
      }
    )
    return {
      kind: 'committed',
      committedWrite: {
        actualWrite: { unitId: selected.unitId, domain: 'reader', change: { annotationId: redoChange.annotationId } },
        settlementUnit: selected
      }
    }
  } catch (error) {
    return rejectedOr(error)
  }
}
