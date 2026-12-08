/**
 * [W9⑥] 悬浮笔记的类型化回显判读件（正向提交与 W8 双向逆向共用单源；结构门
 * 复用 lineage-topic-node-echo 的三道门单源 topicEchoAdmitted——不复制 per-graph
 * owner）。判读单源=结算单元 forward（main 恒携带本方向实际端态——W3 node-move
 * 同约定）：
 * - floating-note-create{note}：笔记以该服务器行在场（精确恢复后=恢复时戳）；
 * - floating-note-delete{noteId}：该笔记缺席（回收后不选替代物）；
 * - floating-note-update{after}：笔记以 after 服务器行在场。
 * 门序与 node 回显一致：本图同代准入 → 结构失效 epoch 未推进（旧回执跳过旧 UI
 * 上下文，权威值随图和解重读）→ 定稿边界前且投影已推进的提交回执不回写（不覆
 * 新投影）。非本图/非本代/过期=零回显不反改业务。
 * bumpRevision：正向提交=false（接纳段已随乐观应用推进 editRevision——同一编辑
 * 修订不随 DB 回执再加一〔w9-impl-plan §3.1〕）；W8 逆向=true（权威外部变化，
 * node 回显同语义）。正向应用前以本地现值甄别更晚编辑：本地 (x,y,content) 已
 * 不等于回显端态=存在更晚同目标操作，跳过不覆新草稿（权威值随图和解重读）。
 */
import {
  floatingNoteExecutableSchema,
  type FloatingNoteExecutable
} from '@shared/history/lineage-floating-note-contract'
import type { FloatingNote } from '@shared/models/lineage'
import type { TopicHistoryUnit } from '@shared/history/topic-contract'
import { topicEchoAdmitted, type TopicNodeEchoDeps } from './lineage-topic-node-echo'

/** 结算单元→笔记端态载荷（非本族单元=null——node-move/edge 等由各自判读件消费） */
export function noteEchoOf(unit: TopicHistoryUnit | undefined): FloatingNoteExecutable | null {
  if (unit === undefined) return null
  const parsed = floatingNoteExecutableSchema.safeParse(unit.forward)
  return parsed.success ? parsed.data : null
}

/** 端态行（delete=null；update 取 after；create 取 note）——UI 投影应用值 */
export function noteEchoTarget(echo: FloatingNoteExecutable): { noteId: string; note: FloatingNote | null } {
  if (echo.kind === 'floating-note-delete') return { noteId: echo.noteId, note: null }
  if (echo.kind === 'floating-note-update') return { noteId: echo.noteId, note: echo.after }
  return { noteId: echo.note.id, note: echo.note }
}

/**
 * 笔记单元回显（lane 正向提交成功与 runReverse 成功共用）。返回已应用的端态行
 * （delete=null）；门任一不过/非本族=null（调用方照常结算，不定位不重试）。
 */
export function applyTopicNoteEcho(
  deps: TopicNodeEchoDeps,
  unit: TopicHistoryUnit | undefined,
  folderId: string,
  generation: number,
  committedVersion: number | undefined,
  /** 意图冻结时的目标图 invalidationEpoch；已推进=旧回执跳过目标图回显。 */
  epochAtFreeze: number | undefined,
  /** 正向提交=false（接纳段已推进修订）；W8 逆向=true（权威外部变化）。 */
  bumpRevision: boolean
): FloatingNote | null {
  const echo = noteEchoOf(unit)
  if (echo === null) return null
  if (!topicEchoAdmitted(deps, folderId, generation, committedVersion, epochAtFreeze)) return null
  const { noteId, note } = noteEchoTarget(echo)
  deps.write((s) => {
    const current = s.floatingNotes.find((n) => n.id === noteId)
    // 更晚同目标操作甄别（仅正向——W8 逆向为权威外部变化，回显前已先收口草稿）
    if (!bumpRevision && note !== null && current !== undefined &&
        (current.x !== note.x || current.y !== note.y || current.content !== note.content)) {
      return {}
    }
    return {
      floatingNotes: note === null
        ? s.floatingNotes.filter((n) => n.id !== noteId)
        : current !== undefined
          ? s.floatingNotes.map((n) => (n.id === noteId ? note : n))
          : [...s.floatingNotes, note],
      unfinalized: true,
      ...(bumpRevision ? { editRevision: s.editRevision + 1 } : {})
    }
  })
  return note
}
