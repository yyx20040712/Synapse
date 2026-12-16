/**
 * [回炉 W-B2b·第 4 项 / 设计稿 §8.1 步骤 1「提交 A 的悬浮笔记草稿」、§2.5 #37/#38、§6.3、§12.2
 * quit-gate 行「内部 flush 放行」；io-phase-inventory §11.3] lineage-note-draft-settle ——
 * 未收口草稿残留的出口：正文经内部 settle 写路径（lane.settleEdit——[回炉 W-B2·R-B2]）串行入其
 * 所属会话的写链并落库。
 *
 * ── 行为层 ──
 * - 已关联失败的稿不能按正文等值清除。原行缺席时不在出口新建笔记，保持待写，
 *   由退出握手 ④ 复查；回页时走内存重挂（「原笔记已不存在，将作为新笔记」）。
 * - 所属会话：[W9⑥-B1 返工] 用户稿按捕获的 workspace、folderId、sessionGeneration、
 *   epoch 与 noteId 锁定原会话。身份失配时保稿零写，不认领他图或新代的同 id 行。
 *   其余快照按 noteId 先查活动图，再查其他在册会话。这里选择交接目标，不改变写入来源。
 * - 交接：原行在场才同步移交快照。正文与原行相同则不重复提交；异文经 lane.settleEdit
 *   在原图写链交接，调用 noteOps.updateFloatingNote 时标注 residual 来源。它是内部收口，
 *   不是新用户编辑。入链后等待 lane.save() 和本次意图的回执，退出和切换还要复查待写。
 * - 先移交再提交，避免回页时把仍在交接的笔记当成缺行残稿误建到其他图。未能成单元时
 *   回驻原稿，保留其间出现的新稿。
 *   [E2 回炉 r1-F2] 课题链意图（user/residual 唯一路由）无队列保留面：交接后等待本次
 *   意图终态回执（lane.residualNoteOutcome——residual 单槽 deferred，see
 *   lineage-session-lane/lineage-topic-note-run）；终局拒绝/结果未知/拦截零提交时回驻
 *   原快照（不覆盖其间新草稿）——quit 查态 noteDraftPending=true 降级确认，不静默丢。
 *
 * ── 接口层 ── export async function settleNoteDraftResidual(): Promise<boolean>
 *   （true=正文已成编辑单元并落库，或正文本就等于笔记现值；false=未执行，或已提交但
 *   本次意图终态为终局拒绝/结果未知）
 *
 * ── 架构层 ── 纯编排件：registry 与注册族读取；被 lineage.store（切 folder）、quit-flush、
 * workspace-switch 调用，不被它们的上游 import（零环）。
 */
import { lineageRegistry as registry, type SessionEntry } from './lineage-session-registry'
import { hasFailedNoteDraftTarget, noteDraftSnapshot, restoreCapturedNoteDraft, retainFailedNoteDraft, setNoteDraftSnapshot, syncNoteDraftSnapshot } from './lineage-note-draft'
import { noteDraftIdentity, runWithNoteWriteSource, type NoteDraftIdentity } from './lineage-note-draft-identity'
import { currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'

/** 原会话内移交快照，经 settleEdit 串行写入；未接纳或落库失败时回驻。 */
async function handoff(
  owner: SessionEntry,
  note: { id: string; content: string },
  snap: { noteId: string; text: string },
  captured: NoteDraftIdentity | null
): Promise<boolean> {
  const { id: noteId } = note
  const { text } = snap
  syncNoteDraftSnapshot(null) // 交接：快照同步清，正文由下面的写链接管
  if (note.content === text) return true
  const lane = owner.lane
  const applied = await lane.settleEdit(() => {
    // [W9⑥] 'residual' 语境在闭包执行期同步包裹（语境不跨 await）：隔离路由以
    // 原会话代/结构代/原图域冻结——owner 会话已换代或结构代已推进时交接抛错
    // （下方快照回驻，不覆盖较新草稿、不借新图同 id 写）
    runWithNoteWriteSource(
      captured !== null
        ? { source: 'residual', sessionGeneration: captured.sessionGeneration, epochAtCapture: captured.epoch, workspaceId: captured.workspaceId, folderId: captured.folderId, draftIdentity: captured }
        : { source: 'residual' },
      () => lane.noteOps.updateFloatingNote(noteId, { content: text })
    )
  })
  if (!applied) {
    // 未能成单元：普通残稿按捕获身份回驻，不覆盖较新草稿，也不伪造成已派发失败。
    if (noteDraftSnapshot() === null) {
      if (captured !== null) restoreCapturedNoteDraft(snap, captured)
      else setNoteDraftSnapshot({ noteId, text })
    }
    return false
  }
  await lane.save()
  // [E2 回炉 r1-F2] 提交被接纳≠落库：课题链意图真实终态经 residual 回执识别——
  // 终局拒绝/结果未知（传输抛错）/准入·epoch·排空门拦截零提交时，课题链不留任何
  // 队列写（ioUnsettled=Q∨F 直判，错误相位不是第三输入），快照又已在交接时清除
  // ——原实现此处直接 return true，quit 查态 ioUnsettled=Q∨F 与 noteDraftPending
  // 双假放行，未落库正文随退出丢失（审核 r1 F2 丢稿链）。修法：等待本次意图终态
  // 回执，失败面把原快照回驻（不覆盖其间新草稿）——quit 查态经 noteDraftPending
  // =true 降级确认，不谎报 clean；正文由回页内存残稿再挂/下次出口重试承接。
  const outcome = lane.residualNoteOutcome()
  if (outcome !== null && !(await outcome)) {
    if (noteDraftSnapshot() === null) {
      // [G1] 终局拒绝/未知：保留完整捕获身份并标记失败，禁止第二次 settle
      // 按乐观等值假成功；legacy 无身份样本仍沿既有 B8 回驻。
      if (captured !== null) retainFailedNoteDraft(snap, captured)
      else setNoteDraftSnapshot({ noteId, text })
    }
    return false
  }
  return true
}

export async function settleNoteDraftResidual(): Promise<boolean> {
  const snap = noteDraftSnapshot()
  if (snap === null) return false
  // [G1] 已关联失败的稿没有新成功凭据；等值、死 id 和第二次出口均不得清 D。
  if (hasFailedNoteDraftTarget(snap.noteId)) return false
  const identity = noteDraftIdentity()
  // [W9⑥-B1 返工] 残稿 owner 按**完整捕获身份**选择：身份在（source=user）时唯一
  // 候选=workspace+folderId+sessionGeneration+epoch 全等且仍在册未换代的原会话，
  // 且原笔记仍在该会话。失配（原会话已移除重建、改键或 remap 换代、结构代已推进、
  // workspace 已切、或原笔记已不在——含他图/新代恰有同 id 笔记）→保快照零写直接返回：不落
  // B8、不改选活动图/其他会话/新代的同 id 笔记（跨代相同 id 不共用身份——
  // ADR-0034 决策 17；原 owner 唯一，找不到=留给页内再挂按「原笔记已不存在」裁决）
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
    return await handoff(entry!, note, snap, identity)
  }
  const active = registry.entry(registry.activeFolder())
  const owner: SessionEntry | undefined =
    active !== undefined && active.data.floatingNotes.some((n) => n.id === snap.noteId)
      ? active
      : registry.sessions().find((e) => e.data.floatingNotes.some((n) => n.id === snap.noteId))
  if (owner === undefined || !registry.isAlive(owner)) return false
  const note = owner.data.floatingNotes.find((n) => n.id === snap.noteId)
  if (note === undefined) return false
  return await handoff(owner, note, snap, null)
}
