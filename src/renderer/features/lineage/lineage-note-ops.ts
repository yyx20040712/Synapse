// b3: P7-H
/**
 * [B4 L1 / 设计稿 §2.5 #3/#4、§5.2 #11-#13] lineage-note-ops —— 悬浮笔记动作域件
 * （三操作=编辑单元族；[B4 L1] 由快照撤销域改接同步编辑单元 recorder：登记该
 * 笔记 before→enqueue 乐观应用→commit 构造 changes）。
 * [F-VISFB-62 拆件] lineage-note-ops —— 悬浮笔记动作域件（自 lineage.store
 * 拆出 2026-10-17——store 496 行险位〔61 号遗留「62 号必须先拆件」清偿〕；
 * 先例=lineage-session-ops.ts〔F-VISFB-61 拆件位〕。
 *
 * ── 行为层 ──
 * - addFloatingNote：null→F'（本地 id 即持久 id——登记须先于乐观应用，故 id 在
 *   构造层生成；isNew 仅标记）。
 * - updateFloatingNote：F→F'（全载荷合成防半更新清字段）；空 patch 早退=无编辑
 *   语义（不入队不 dirty 不清 redo——RR13 同型）。
 * - removeFloatingNote：F→null；幽灵 id 先检后开单元=抛后零副作用。
 * - 三操作与边/节点写同链：gate（quit/recovery/conflict 冻结、同会话 saving 编辑
 *   锁）由宿主 editUnit 判定——返回 false=放弃写。store 级锁面（undo/redo/save
 *   往返/reload/folder 隔离/saving 锁）的测试=tests/unit/renderer/lineage-floating-notes.test.ts（61 号）。
 * - [W9⑥] 隔离路由（isolatedNote 钩子——来源语境单源=lineage-note-draft-identity）：
 *   'user'/'residual' 入 W1 图链（B8 recorder push 只对已接形状停用——undefined
 *   语境与 recovery-replay 仍走原链）；接纳段=同步乐观图投影+editRevision 前进
 *   +动作引用认领，提交回执不再加一同一修订。
 *
 * ── 接口层 ──
 * - export function createNoteOps(deps: NoteOpsDeps): NoteOps
 *   （get/editUnit/enqueue 结构注入——宿主=lineage.store 装配位；
 *   set 不注入：三操作写面全经 enqueue 乐观应用，无直写面）
 */
import type { LineageEditCommandKind } from '@shared/ipc/lineage-history.schemas'
import type { FloatingNote } from '@shared/models/lineage'
import type { WriteAction } from '@shared/recovery/schemas'
import { currentNoteWriteSource } from './lineage-note-draft-identity'
import type { TopicNoteGesture } from './lineage-topic-note-intent'
import type { EditUnit } from './lineage-session-ops'

export interface NoteOps {
  /** [F-VISFB-61] 悬浮笔记创建（当前图域——folderId=store.folderId；乐观
   *  应用+入队，不发 IPC；一单元=一撤销步）；62 号 UI 按 effective-scale
   *  换算内容坐标后传入（store 只存取画布 own 域坐标）。
   *  [F-NOTEFOCUS-01] onAccept=可选同步接纳回调：只对通过 editUnit、真实入暂存且
   *  乐观应用成功的创建，交出刚生成的 id 和该 isNew 动作对象（UUID 仍只在原处生成；
   *  拒绝/异常/回滚零接纳——转发走原泛型，三参调用与 void 返回不变） */
  addFloatingNote(x: number, y: number, content: string, onAccept?: (id: string, action: WriteAction) => void): void
  /** [F-VISFB-61] 编辑（content/x/y patch——全载荷合成防半更新清字段，
   *  A8 同族；同 id 队列合并最后写胜出） */
  updateFloatingNote(id: string, patch: Partial<Pick<FloatingNote, 'content' | 'x' | 'y'>>): void
  /** [F-VISFB-61] 删除（乐观移除+remove 动作入队；幽灵 id 抛） */
  removeFloatingNote(id: string): void
}

/** 域件依赖注入面（宿主 store 装配：get=笔记现值；editUnit=同步编辑单元边界；
 *  enqueue=暂存队列〔lineage-write-queue〕）。
 *  [W9⑥] isolatedNote=隔离路由钩子（语义同④ isolatedEdge：undefined=隔离未
 *  装配落回 B8；true=已接纳入链——接纳段已在钩子内乐观应用图投影并回调
 *  onAccept；false=闸拒绝/busy 不尝试 B8 兜底）。 */
export interface NoteOpsDeps {
  get(): { folderId: string; floatingNotes: FloatingNote[]; sessionGeneration: number; invalidationEpoch: number }
  editUnit(command: LineageEditCommandKind, body: (unit: EditUnit) => void): boolean
  enqueue(action: WriteAction): void
  isolatedNote?(gesture: TopicNoteGesture): boolean | undefined
}

export function createNoteOps(deps: NoteOpsDeps): NoteOps {
  const { get, editUnit, enqueue } = deps

  // [W9⑥] 隔离路由（来源语境单源=lineage-note-draft-identity：null/'recovery-
  // replay'→undefined 落回既有 B8——未知调用方与恢复重放不换游标；'user'/'residual'
  // →钩子入链。钩子 undefined=隔离未装配/未开放（B8）；false=闸拒绝。residual
  // 落链被拒时抛（交接调用方据 settleEdit 的 applied 回驻快照，不静默丢——settle
  // 域免用户闸，抛是它唯一的未成单元信号）
  const isolated = (gesture: TopicNoteGesture): boolean | undefined => {
    const ctx = currentNoteWriteSource()
    if (deps.isolatedNote === undefined || ctx === null || ctx.source === 'recovery-replay') return undefined
    const accepted = deps.isolatedNote(gesture)
    if (accepted === undefined) return undefined
    if (!accepted && ctx.source === 'residual') {
      throw new Error('悬浮笔记残稿交接未能入链（图会话已变化或写链占用）——快照回驻')
    }
    return accepted
  }

  // 悬浮笔记三动作（editUnit→enqueue——与边/节点写同链：乐观+changes+可等待；
  // [W9⑥] 隔离接纳段在钩子内乐观应用图投影并同步认领动作引用——创建接纳=本地
  // 同一 UUID、原动作引用和图代，editRevision 随接纳段前进，不以回执回填修订）
  const addFloatingNote = (x: number, y: number, content: string, onAccept?: (id: string, action: WriteAction) => void): void => {
    const id = crypto.randomUUID() // 本地乐观 id=落库 id（登记先于乐观应用；隔离/常规同一次生成）
    // undefined=隔离未装配/未知来源落回 B8；true=已接纳；false=闸拒绝（busy——不尝试 B8 兜底）
    if (isolated({ command: 'add', noteId: id, x, y, content, onAccept }) !== undefined) return
    // [F-NOTEFOCUS-01] 同步接纳：body 内捕获本创建的 id+动作引用，editUnit 通过且
    // 队列前进后才回调——动作引用=入队同一对象（withLocalId 对已携 id 笔记原样返回）
    const acceptedBox: { accepted: { id: string; action: WriteAction } | null } = { accepted: null }
    const ok = editUnit('addFloatingNote', (u) => {
      u.watchNote(id)
      const action: WriteAction = { kind: 'upsert-floating-note', input: { id, folderId: get().folderId, x, y, content }, isNew: true }
      acceptedBox.accepted = { id, action }
      enqueue(action)
    })
    const accepted = acceptedBox.accepted
    if (ok && accepted !== null && onAccept !== undefined) onAccept(accepted.id, accepted.action)
  }

  const updateFloatingNote = (id: string, patch: Partial<Pick<FloatingNote, 'content' | 'x' | 'y'>>): void => {
    const n = get().floatingNotes.find((f) => f.id === id)
    if (n === undefined) throw new Error(`悬浮笔记不在图中：${id}`)
    // [回炉 R4] 空 patch 早退：无任何键=无编辑语义——不产生编辑单元（不入队
    // 不 dirty 不清 redoStack 不刷 updated_at）
    if (Object.keys(patch).length === 0) return
    // 全载荷合成（现值+patch 覆盖——防半更新清字段，A8 同族；[W9⑥] 隔离载荷
    // 同形=整定案值）
    const target = { x: patch.x ?? n.x, y: patch.y ?? n.y, content: patch.content ?? n.content }
    if (isolated({ command: 'edit', row: n, ...target }) !== undefined) return
    editUnit('updateFloatingNote', (u) => {
      u.watchNote(n.id)
      enqueue({ kind: 'upsert-floating-note', input: { id: n.id, folderId: n.folderId, ...target } })
    })
  }

  const removeFloatingNote = (id: string): void => {
    // [回炉 R1] 幽灵 id 抛（与 updateFloatingNote 对称——接口注释契约落地；
    // 先检后开单元=抛后零副作用：不入队不清 redoStack 不置 dirty）
    const n = get().floatingNotes.find((f) => f.id === id)
    if (n === undefined) {
      throw new Error(`悬浮笔记不在图中：${id}`)
    }
    if (isolated({ command: 'remove', row: n }) !== undefined) return
    editUnit('removeFloatingNote', (u) => {
      u.watchNote(id)
      enqueue({ kind: 'remove-floating-note', id })
    })
  }

  return { addFloatingNote, updateFloatingNote, removeFloatingNote }
}
