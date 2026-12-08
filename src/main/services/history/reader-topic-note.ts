/**
 * W9① 总评（paper-note-save）领域执行件。正向沿 notes.save 同一严格条件写体
 * （reader-write-guard.noteUpsertInTransaction）：同一 W1 外层核 workspace/
 * paper/物理 expected 并实读 before；按业务正文判变更（同值 noop；初始缺行且
 * 目标为空正文＝零业务变化，不为定稿/自动保存造行）；写后实读 Note（upsert
 * readById 回显）；deps=paper+实际 noteId。
 *
 * 撤销/重做按 readerNoteRestoreSchema 严格两端执行：当前端态指纹匹配 expected
 * →真写（同值 noop）；端态已等于该方向写回目标→零写移栈（zero-write-settled，
 * W8/R11 同裁决）；缺行或其他端态→拒绝（外部真删/旁路改行不放行）。首写撤销
 * ＝更新同 ID 为空行（不是 notes.remove），redo 以该空物理行作 expected。
 * 结算端态：before 分开记「初始缺行」（null）与「在场空行」（整行）。
 */
import {
  readerNoteRestoreSchema,
  readerNoteSaveDraftSchema,
  type ReaderNoteRestore,
  type ReaderNoteSaveChange
} from '../../../shared/history/reader-topic-contract'
import type {
  TopicHistoryDomainInput,
  TopicHistoryDomainResult,
  TopicHistoryUnit
} from '../../../shared/history/topic-contract'
import { singleKindKey, type TopicEntityKey } from '../../../shared/history/topic-entity-deps'
import type { Note } from '../../../shared/models/note'
import {
  ReaderExpectationError,
  noteUpsertInTransaction,
  sameNoteFingerprint,
  type ReaderConditionalWriteDeps
} from '../reader-write-guard'
import type { ZeroWriteCommittedResult } from './topic-history-write-fact'

/** 首写逆向的空行基线：同 ID/归属/createdAt、空正文（updatedAt 独立刷新不参与
 *  指纹——以冻结 after 行的 updatedAt 占位即可通过端态比对）。 */
export function emptyNoteRowOf(row: Note): Note {
  return { ...row, contentMd: '', updatedAt: row.updatedAt }
}

/** 结算单元的实体依赖键：两端=paper+实际 noteId（事务内实读/回显身份重建）。 */
function ownEntityDeps(keys: readonly TopicEntityKey[]): TopicHistoryUnit['entityDeps'] {
  return { forward: keys, inverse: keys }
}

/**
 * W9① 提交结算：undo/redo 携带严格两端 restore 载荷——undo 期望当前=提交后行、
 * 写回实读 before（初始缺行=同 ID 空行）；redo 对称（以空物理行/before 行作
 * expected，重写提交后值）。
 */
export function noteSaveSettlement(
  selected: TopicHistoryUnit,
  workspaceId: string,
  paperId: string,
  before: Note | null,
  after: Note
): TopicHistoryUnit {
  const forward: ReaderNoteSaveChange = {
    kind: 'paper-note-save',
    workspaceId,
    paperId,
    before,
    after
  }
  const restore = (expected: Note, row: Note): ReaderNoteRestore => ({
    kind: 'paper-note-restore',
    workspaceId,
    paperId,
    noteId: after.id,
    expected,
    row
  })
  const undoRow = before ?? emptyNoteRowOf(after)
  return {
    ...selected,
    entityDeps: ownEntityDeps([
      singleKindKey('paper', paperId),
      singleKindKey('note', after.id)
    ]),
    forward,
    inverse: {
      undo: restore(after, undoRow),
      redo: restore(undoRow, after)
    }
  }
}

function parseNoteRestore(value: unknown): ReaderNoteRestore | null {
  const parsed = readerNoteRestoreSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/**
 * 逆写端态分类（重叠端态零写结算，W4 同裁决）：workspace/paper 门后读行，
 * 按指纹三分类——execute=当前端态匹配 expected（正常写）、settle=当前端态已
 * 等于该方向写回目标行（零写移栈）、缺行或其他端态冲突抛回。
 */
function classifyNoteRestoreInTransaction(
  deps: ReaderConditionalWriteDeps,
  change: ReaderNoteRestore
): { kind: 'execute' | 'settle'; current: Note } {
  if (deps.currentWorkspaceId === undefined) {
    throw new ReaderExpectationError('CONFLICT', '条件写缺少当前课题装配', 'HISTORY_DEPENDENCY_MISSING')
  }
  if (deps.currentWorkspaceId() !== change.workspaceId) {
    throw new ReaderExpectationError('CONFLICT', '条件写工作区已变化', 'HISTORY_WORKSPACE_STALE')
  }
  if (deps.repos.papers.findById(change.paperId) === null) {
    throw new ReaderExpectationError('CONFLICT', `条件写文献不存在：${change.paperId}`, 'HISTORY_PAPER_MISSING')
  }
  const current = deps.repos.notes.findByPaper(change.paperId)
  if (current === null) {
    throw new ReaderExpectationError('CONFLICT', '条件写总评已缺席', 'HISTORY_MISSING')
  }
  if (sameNoteFingerprint(change.expected, current)) return { kind: 'execute', current }
  if (sameNoteFingerprint(change.row, current)) return { kind: 'settle', current }
  throw new ReaderExpectationError('CONFLICT', '条件写总评端态已变化', 'HISTORY_STALE')
}

/** W9① 总评保存与逆写的领域执行：正向严格条件写＋同值 noop；撤销/重做按严格
 *  两端 restore 执行，同一实读行不重复读出事务。 */
export function executeNoteSave(
  deps: ReaderConditionalWriteDeps,
  repos: ReaderConditionalWriteDeps['repos'],
  input: TopicHistoryDomainInput,
  selected: TopicHistoryUnit,
  paperId: string
): TopicHistoryDomainResult {
  if (input.direction === 'forward') {
    const parsed = readerNoteSaveDraftSchema.safeParse(selected.forward)
    if (!parsed.success || parsed.data.paperId !== paperId) {
      return { kind: 'rejected', reason: 'unit-payload-conflict' }
    }
    const change = parsed.data
    if (deps.currentWorkspaceId === undefined || deps.currentWorkspaceId() !== change.workspaceId) {
      return { kind: 'rejected', reason: 'workspace-stale' }
    }
    try {
      let before: Note | null = null
      const written = noteUpsertInTransaction(
        deps,
        { workspaceId: change.workspaceId, paperId: change.paperId, row: change.expectedRow },
        change.paperId,
        () => {
          before = repos.notes.findByPaper(paperId)
          // 按业务正文判变更：同值零写；初始缺行且目标空正文＝零业务变化
          //（不为定稿/自动保存造行——W9① 前提）
          if (before === null && change.contentMd === '') return null
          if (before !== null && before.contentMd === change.contentMd) return null
          return repos.notes.upsert({ paperId: change.paperId, contentMd: change.contentMd })
        }
      )
      if (written === null) return { kind: 'noop', reason: 'unchanged' }
      const beforeRow = before
      return {
        kind: 'committed',
        committedWrite: {
          actualWrite: {
            unitId: selected.unitId,
            domain: 'reader',
            change: { noteId: written.id, contentMd: written.contentMd }
          },
          settlementUnit: noteSaveSettlement(selected, change.workspaceId, paperId, beforeRow, written)
        }
      }
    } catch (error) {
      if (!(error instanceof ReaderExpectationError)) throw error
      return { kind: 'rejected', reason: 'conditional-write-conflict' }
    }
  }

  const change = parseNoteRestore(input.direction === 'undo' ? selected.inverse.undo : selected.inverse.redo)
  if (change === null || change.paperId !== paperId) {
    return { kind: 'rejected', reason: 'unit-payload-conflict' }
  }
  try {
    // 主控裁决（重叠端态）：执行前先分类——当前端态已等于该方向写回目标行时
    // 零写结算并移栈，不留陈旧可执行项
    const classified = classifyNoteRestoreInTransaction(deps, change)
    if (classified.kind === 'settle') {
      const settled: ZeroWriteCommittedResult = {
        kind: 'committed',
        committedWrite: {
          actualWrite: {
            unitId: selected.unitId,
            domain: 'reader',
            change: { noteId: change.noteId, contentMd: classified.current.contentMd }
          },
          settlementUnit: selected
        },
        zeroWrite: true
      }
      return settled
    }
    if (classified.current.contentMd === change.row.contentMd) {
      return { kind: 'noop', reason: 'unchanged' }
    }
    const saved = repos.notes.upsert({ paperId: change.paperId, contentMd: change.row.contentMd })
    if (saved === null || saved.id !== change.noteId) {
      throw new ReaderExpectationError('CONFLICT', '总评写回缺失', 'HISTORY_MISSING')
    }
    return {
      kind: 'committed',
      committedWrite: {
        actualWrite: {
          unitId: selected.unitId,
          domain: 'reader',
          change: { noteId: saved.id, contentMd: saved.contentMd }
        },
        settlementUnit: selected
      }
    }
  } catch (error) {
    if (!(error instanceof ReaderExpectationError)) throw error
    return { kind: 'rejected', reason: 'conditional-write-conflict' }
  }
}
