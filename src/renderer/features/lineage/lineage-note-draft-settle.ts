/**
 * [回炉 W-B2b·第 4 项 / 设计稿 §8.1 步骤 1「提交 A 的悬浮笔记草稿」、§2.5 #37/#38、§6.3、§12.2
 * quit-gate 行「内部 flush 放行」；io-phase-inventory §11.3] lineage-note-draft-settle ——
 * 未收口草稿残留的出口：正文经内部 settle 写路径（lane.settleEdit——[回炉 W-B2·R-B2]）串行入其
 * 所属会话的写链并落库。
 *
 * ── 行为层 ──
 * - 适用：快照非空 ∧ 未处于恢复冻结 ∧ 某个在册且未删的会话仍含该笔记 ∧ 正文与笔记现值有差。
 *   其余情况零动作（快照原样保留——留给回页再水化，或由退出握手 ④ 查态如实呈现）：
 *   · 恢复冻结期不落库（R5：冻结期提交拒绝——副本承载恢复）；
 *   · 笔记已不在任何会话：正文无从落回原笔记，留给再水化（「原笔记已不存在，将作为新笔记」
 *     ——确认建立才消费）。
 * - 所属会话：[W9⑥-B1 返工] 身份在（source=user）时按**完整捕获身份**唯一锁定
 *   原 owner（workspace/folderId/sessionGeneration/epoch 全等且原笔记仍在场）；
 *   失配=保快照零写（不落 B8、不改选活动图/他图/新代的同 id 笔记）。身份缺席或
 *   来源为恢复重放=既有选择（先活动会话、再其余在册会话按 noteId 找）落回 B8。
 * - 写法：lane.settleEdit(() => noteOps.updateFloatingNote(noteId, { content: text }))——与编辑器
 *   的 closeEdit 提交走同一 recorder（历史项+队列写），只是不经用户编辑闸（同会话 saving 锁、
 *   quit/recovery/conflict 冻结——它是收口写，不是新用户输入）；串行于该会话写链。入链后
 *   await lane.save() 落库——调用方的查态（quit ④ / allIoClean / anyUnsettled）读到的是结果。
 * - 快照的交接：入链前同步清快照（再水化与各读面不再看到它——否则回页再水化会把残留当成
 *   「笔记已不在图」而在目标图错位新建）；未能成单元时把快照放回（仍按未落库呈现，不丢）。
 *   落库失败=error+写保留在会话队列里，由调用方查态承接（不谎报 clean）。
 *
 * ── 接口层 ── export async function settleNoteDraftResidual(): Promise<boolean>
 *   （true=正文已成编辑单元并落库，或正文本就等于笔记现值；false=未执行）
 *
 * ── 架构层 ── 纯编排件：registry 与注册族读取；被 lineage.store（切 folder）、quit-flush、
 * workspace-switch、recovery-host-ports 调用，不被它们的上游 import（零环）。
 */
import { lineageRegistry as registry, type SessionEntry } from './lineage-session-registry'
import { noteDraftSnapshot, setNoteDraftSnapshot } from './lineage-note-draft'
import { noteDraftIdentity, runWithNoteWriteSource } from './lineage-note-draft-identity'
import { currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import { recoveryBlocked } from './recoveryScheduler'

/** 交接主体（身份命中走原会话隔离结算；legacy=B8 交接）：清快照→settleEdit→失败回驻 */
async function handoff(
  owner: SessionEntry,
  note: { id: string; content: string },
  text: string,
  captured: { sessionGeneration: number; epoch: number; workspaceId: string; folderId: string } | null
): Promise<boolean> {
  const { id: noteId } = note
  setNoteDraftSnapshot(null) // 交接：快照同步清，正文由下面的写链接管
  if (note.content === text) return true
  const lane = owner.lane
  const applied = await lane.settleEdit(() => {
    // [W9⑥] 'residual' 语境在闭包执行期同步包裹（语境不跨 await）：隔离路由以
    // 原会话代/结构代/原图域冻结——owner 会话已换代或结构代已推进时交接抛错
    // （下方快照回驻，不覆盖较新草稿、不借新图同 id 写）
    runWithNoteWriteSource(
      captured !== null
        ? { source: 'residual', sessionGeneration: captured.sessionGeneration, epochAtCapture: captured.epoch, workspaceId: captured.workspaceId, folderId: captured.folderId }
        : { source: 'residual' },
      () => lane.noteOps.updateFloatingNote(noteId, { content: text })
    )
  })
  if (!applied) {
    // 未能成单元（图在交接与入链之间变了）：快照放回，仍按未落库呈现（其间若已有新草稿则不覆盖）
    if (noteDraftSnapshot() === null) setNoteDraftSnapshot({ noteId, text })
    return false
  }
  await lane.save()
  return true
}

export async function settleNoteDraftResidual(): Promise<boolean> {
  const snap = noteDraftSnapshot()
  if (snap === null || recoveryBlocked()) return false
  const identity = noteDraftIdentity()
  // [W9⑥-B1 返工] 残稿 owner 按**完整捕获身份**选择：身份在（source=user）时唯一
  // 候选=workspace+folderId+sessionGeneration+epoch 全等且仍在册未换代的原会话，
  // 且原笔记仍在该会话。失配（原会话已 replace 换代、结构代已推进、workspace 已
  // 切、或原笔记已不在——含他图/新代恰有同 id 笔记）→保快照零写直接返回：不落
  // B8、不改选活动图/其他会话/新代的同 id 笔记（跨代相同 id 不共用身份——
  // ADR-0034 决策 17；原 owner 唯一，找不到=留给再水化按「原笔记已不存在」裁决）
  if (identity !== null && identity.source === 'user' && identity.noteId === snap.noteId) {
    const entry =
      identity.workspaceId === currentReaderHistoryWorkspaceId()
        ? registry.entry(identity.folderId)
        : undefined
    const matched =
      entry !== undefined &&
      registry.isAlive(entry) &&
      entry.data.sessionGeneration === identity.sessionGeneration &&
      entry.data.invalidationEpoch === identity.epoch &&
      entry.data.floatingNotes.some((n) => n.id === snap.noteId)
    if (!matched) return false
    // 身份命中：owner 锁定为原会话——不落入下方「活动优先」通用选择（活动图
    // 恰有同 id 笔记时不得改选）
    const note = entry!.data.floatingNotes.find((n) => n.id === snap.noteId)!
    const { text } = snap
    return await handoff(entry!, note, text, identity)
  }
  const active = registry.entry(registry.activeFolder())
  const owner: SessionEntry | undefined =
    active !== undefined && active.data.floatingNotes.some((n) => n.id === snap.noteId)
      ? active
      : registry.sessions().find((e) => e.data.floatingNotes.some((n) => n.id === snap.noteId))
  if (owner === undefined || !registry.isAlive(owner)) return false
  const note = owner.data.floatingNotes.find((n) => n.id === snap.noteId)
  if (note === undefined) return false
  return await handoff(owner, note, snap.text, null)
}
