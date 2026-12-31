/**
 * W9⑥ 悬浮笔记执行体（lineage 域 adapter 分派件——同族分派不加新域；预算
 * ≤200——注释记录取舍，不得删减凑数，压缩靠代码紧凑）。
 *
 * 正向（W1 外层事务内实读再验；三个实际提交各一 unit）：
 * - add ∅→N：实读在场即拒（UUID 意图捕获一次，不更新既有行）；落笔=现有
 *   floatingNotes 写体（upsertNote——幽灵 folder 拒+有限数守卫同源）；结算
 *   forward=写后实读行（真实 N）；逆向删除严格缺席。
 * - edit N→N′：隔离 update 必先验在场（missing 拒绝，不借 upsert 插幽灵）；
 *   语义比对冻结业务形状（去时间戳——floatingNoteStateMatches 单源）；同值
 *   noop（no_change 零写不移栈）；整定案值全载荷写同 id 行（created_at 保留
 *   ——repo upsert 在场分支）。
 * - remove N→∅：实读在且形状相符才删；删后核缺席（removed 计数）；缺席拒绝。
 * 逆向：结算面合成的三可执行形状经既有 history-unit 同体执行（floating-note
 * delta 原生支持——指纹/归属图/恢复时戳/精确恢复逐字同源，不复制该路径；嵌套
 * unit()=同一连接 savepoint——探针 graph-atomic-closure A 相实证外层单 COMMIT）。
 * 结算 forward 恒携带本方向实际端态（echo 判读单源——图域各执行体同约定）。
 * deps（事实重建，不信 renderer 指定值）：graph(folderId)+floating-note(noteId)
 * ——不是 notes 或 AI 笔记；W7a 删除足迹按同键命中整项。域错误折叠 rejected
 * （不降级普通 IPC）。[T6-A] scopeRejection/deps 迁驻 lineage-topic-ownership
 * （增声明夹存活）；edit/remove 在写前（同值早退前）比实读 current.folderId
 * 与外层声明（防同 id upsert 改 folder_id 的跨夹迁移）；add 既有真夹
 * （floatingNotes folderExists）与目标缺席守卫保持。
 */
import {
  floatingNoteExecutableSchema,
  floatingNoteIntentSchema,
  floatingNoteStateMatches,
  type FloatingNoteExecutable,
  type FloatingNoteIntentPayload
} from '../../../shared/history/lineage-floating-note-contract'
import type { FloatingNote } from '../../../shared/models/lineage'
import type { TopicHistoryDomainInput, TopicHistoryDomainResult, TopicHistoryUnit } from '../../../shared/history/topic-contract'
import type { TopicEntityKey } from '../../../shared/history/topic-entity-deps'
import { singleKindKey } from '../../../shared/history/topic-entity-deps'
import { DomainError } from '../shared/domain-error'
import { createLineageHistoryUnitService } from '../lineage/lineage-history-unit.service'
import { createFloatingNotesService } from '../lineage/floating-notes.service'
import { scopeRejection, type LineageEdgeExecutorDeps } from './lineage-topic-ownership'
import { settlementUnit } from './lineage-topic-settlement'

const CONFLICT = { kind: 'rejected' as const, reason: 'conditional-write-conflict' }

/** deps 键：graph(folderId)+floating-note(noteId)（事实实读后合成） */
function noteEntityKeys(folderId: string, noteId: string): TopicEntityKey[] {
  return [singleKindKey('graph', folderId), singleKindKey('floating-note', noteId)]
}

export function executeLineageFloatingNoteCommand(deps: LineageEdgeExecutorDeps, input: TopicHistoryDomainInput, selected: TopicHistoryUnit): TopicHistoryDomainResult {
  return input.direction === 'forward' ? noteForward(deps, selected) : noteReverse(deps, selected, input.direction)
}

/** 正向：三子型 strict 载荷；实读实际行再验；写体=现有 floatingNotes service */
function noteForward(deps: LineageEdgeExecutorDeps, selected: TopicHistoryUnit): TopicHistoryDomainResult {
  const parsed = floatingNoteIntentSchema.safeParse(selected.forward)
  if (!parsed.success) return { kind: 'rejected', reason: 'unit-payload-conflict' }
  const payload: FloatingNoteIntentPayload = parsed.data
  const scopeReject = scopeRejection(deps, selected, payload)
  if (scopeReject !== null) return { kind: 'rejected', reason: scopeReject }
  const repos = deps.repos
  const current = repos.lineageHistory.getFloatingNote(payload.noteId)
  if (payload.kind === 'floating-note-add') {
    if (current !== null) return CONFLICT // 在场即拒（UUID 意图捕获一次，不更新）
    return writeForward(deps, selected, payload, null, () =>
      createFloatingNotesService({
        repo: repos.floatingNotes,
        folderExists: (id) => repos.folders.findById(id) !== null
      }).upsertNote({ id: payload.noteId, folderId: payload.folderId, x: payload.x, y: payload.y, content: payload.content })
    )
  }
  if (current === null || !floatingNoteStateMatches(current, payload.expected)) return CONFLICT // missing 拒绝（不插幽灵）/stale 拒
  // [T6-A] 实读夹属与声明一致（写前且同值早退前——expected 含夹属但外层声明
  // 可另报他夹；不同即拒，防 upsert 同 id 改 folder_id 迁移乙夹行）
  if (current.folderId !== payload.folderId) return CONFLICT
  if (payload.kind === 'floating-note-remove') {
    const removed = repos.floatingNotes.remove(payload.noteId)
    if (removed === 0) return CONFLICT // 删后核缺席（事务内计数佐证真实缺席）
    const remove = { kind: 'floating-note-delete', workspaceId: payload.workspaceId, folderId: payload.folderId, noteId: payload.noteId, expected: current } as const
    return { kind: 'committed', committedWrite: { actualWrite: { unitId: selected.unitId, domain: 'lineage', change: remove },
      settlementUnit: settlementUnit(selected, noteEntityKeys(payload.folderId, payload.noteId), remove, { undo: remove, redo: remove }) } }
  }
  // floating-note-edit：同值 noop；整定案值写同 id 行（created_at 保留）
  if (current.x === payload.x && current.y === payload.y && current.content === payload.content) {
    return { kind: 'noop', reason: 'unchanged' }
  }
  return writeForward(deps, selected, payload, current, () =>
    createFloatingNotesService({
      repo: repos.floatingNotes,
      folderExists: (id) => repos.folders.findById(id) !== null
    }).upsertNote({ id: payload.noteId, folderId: payload.folderId, x: payload.x, y: payload.y, content: payload.content })
  )
}

/** add/edit 共用写与结算（forward=写后实读行；add=∅→N 三槽 create 形，edit=N→N′
 *  三槽 update 全行时序形——方向决定核对端与写端，undo/redo 由 history-unit 同体走查） */
function writeForward(deps: LineageEdgeExecutorDeps, selected: TopicHistoryUnit, payload: FloatingNoteIntentPayload, before: FloatingNote | null, write: () => FloatingNote): TopicHistoryDomainResult {
  let echo: FloatingNote
  try {
    echo = write()
  } catch (error) {
    if (!(error instanceof DomainError)) throw error
    return CONFLICT // 守卫拒绝（幽灵 folder/非法坐标）零写
  }
  const change = before === null
    ? ({ kind: 'floating-note-create', workspaceId: payload.workspaceId, folderId: payload.folderId, note: echo } as const)
    : ({ kind: 'floating-note-update', workspaceId: payload.workspaceId, folderId: payload.folderId, noteId: payload.noteId, before, after: echo } as const)
  return { kind: 'committed', committedWrite: { actualWrite: { unitId: selected.unitId, domain: 'lineage', change },
    settlementUnit: settlementUnit(selected, noteEntityKeys(payload.folderId, payload.noteId), change, { undo: change, redo: change }) } }
}

/**
 * 逆向：三可执行形状经既有 history-unit 同体（savepoint 嵌套；floating-note
 * delta 指纹/归属/恢复时戳逐字同源）；结算 forward=本方向实际端态。
 */
function noteReverse(deps: LineageEdgeExecutorDeps, selected: TopicHistoryUnit, direction: 'undo' | 'redo'): TopicHistoryDomainResult {
  const source = direction === 'undo' ? selected.inverse.undo : selected.inverse.redo
  const parsed = floatingNoteExecutableSchema.safeParse(source)
  if (!parsed.success) return { kind: 'rejected', reason: 'unit-payload-conflict' }
  const payload: FloatingNoteExecutable = parsed.data
  const scopeReject = scopeRejection(deps, selected, payload)
  if (scopeReject !== null) return { kind: 'rejected', reason: scopeReject }
  const repos = deps.repos
  const noteId = payload.kind === 'floating-note-create' ? payload.note.id : payload.noteId
  const delta = payload.kind === 'floating-note-create'
    ? { kind: 'floating-note', id: payload.note.id, before: null, after: payload.note } as const
    : payload.kind === 'floating-note-delete'
      ? { kind: 'floating-note', id: payload.noteId, before: payload.expected, after: null } as const
      : { kind: 'floating-note', id: payload.noteId, before: payload.before, after: payload.after } as const
  let written: FloatingNote | null
  try {
    const res = createLineageHistoryUnitService({
      historyRepo: repos.lineageHistory,
      meta: repos.lineage,
      listGraph: () => repos.lineage.listGraph(),
      folderExists: (id) => repos.folders.findById(id) !== null,
      paperExists: (id) => repos.papers.findById(id) !== null,
      paperFolderIdOf: (id) => repos.papers.folderIdOf(id),
      withTransaction: repos.withTransaction
    }).unit({ folderId: payload.folderId, unitId: selected.unitId, direction, changes: [delta] })
    written = res.floatingNotes[0] ?? null
  } catch (error) {
    if (!(error instanceof DomainError)) throw error
    return CONFLICT // 指纹/归属不符或恢复守卫拒绝——零写回滚
  }
  const { workspaceId, folderId } = payload
  // 结算 forward=本方向实际端态（undo 后=create{恢复行}/redo 后=delete；同④边族对翻形）
  const forward: TopicHistoryUnit['forward'] = payload.kind === 'floating-note-update'
    ? { kind: 'floating-note-update', workspaceId, folderId, noteId,
        before: direction === 'undo' ? payload.after : payload.before,
        after: written ?? (direction === 'undo' ? payload.before : payload.after) }
    : payload.kind === 'floating-note-create'
      ? (direction === 'undo'
          ? { kind: 'floating-note-delete', workspaceId, folderId, noteId, expected: payload.note }
          : { kind: 'floating-note-create', workspaceId, folderId, note: written ?? payload.note })
      : (direction === 'undo'
          ? { kind: 'floating-note-create', workspaceId, folderId, note: written ?? payload.expected }
          : { kind: 'floating-note-delete', workspaceId, folderId, noteId, expected: written ?? payload.expected })
  return { kind: 'committed', committedWrite: {
    actualWrite: { unitId: selected.unitId, domain: 'lineage', change: { noteId, note: written } },
    settlementUnit: settlementUnit(selected, noteEntityKeys(folderId, noteId), forward)
  } }
}
