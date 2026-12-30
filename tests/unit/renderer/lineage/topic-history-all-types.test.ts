// @vitest-environment jsdom
/**
 * [F-UNDOHIST-ALLTYPES-01] 课题历史全类型整合件（e3-impl-plan §5.2·D4＝先替代
 * 后退旧：恰 2 格、≤350 物理行、单库两 adapter、真实 App 键——w8-key-routing
 * 世界＋窄只读查询/按需种子，不并挂第二个 mock 世界）。替代退役对照：
 * - 格 A 替代 lineage-history-unit.test.ts「保存后全类型 undo/redo」（旧 B8 栈
 *   连续写全轮——store.undo/redo×historyUnit 旧 IPC 路由）；
 * - 格 B 替代 w11-x-history-unit-after-drain.test.ts「W11-X B8 首撤同 ID 重读
 * （真实 store 链）」（旧 upsert 在途首撤、再锚后发 history-unit）。
 * 两旧前提的共同观察面（旧栈 push/pop＋旧 historyUnit IPC）随课题链唯一路由退役；
 * 等强断言迁至本件真实协调器＋真库＋全局键面（旧 IPC 零调用为恒在负锚）。
 * U17 时序强度（预 drain 回显再锚/服务器 createdAt）由
 * lineage-topic-write-payload.test.ts:220-235 与 w11-x-b8-first-undo.spec.ts 真窗
 * 共同承载（e3-impl-plan §5.2）。
 */
import { fixtureSource } from '../../../utils/history-folder-fixture'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { press } from '../w8-key-routing-steps'
import {
  FOLDER_A, dbAnnotationRowsOf, dbEdge, dbLineTypeNamesMeta, dbNodeRow, dbNoteRow, dbNoteRows,
  mountHooks, publishedReaderTop, seedGraphFamily, seedReaderTab, setupW8Keys, showGraph,
  snap, stubApi, teardownW8Keys, unitSubmits, reverseSubmits, submitCount
} from '../w8-key-routing-fixture'
import { useLineageStore } from '../../../../src/renderer/features/lineage/lineage.store'
import { runWithNoteWriteSource } from '../../../../src/renderer/features/lineage/lineage-note-draft-identity'
import {
  dispatchCommentSave,
  resetCommentIsolationForTests
} from '../../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import {
  allocateTopicHistoryRequestId,
  observeAndRefresh,
  peekTopicHistorySession
} from '../../../../src/renderer/shared/history/topic-history-client'
import { topicHistoryResponseSchema } from '../../../../src/shared/history/topic-isolation-surface'
import { defaultLineTypeNames, type LineageAnchor, type LineageEdge } from '../../../../src/shared/models/lineage'

beforeEach(setupW8Keys)
afterEach(() => {
  teardownW8Keys()
  resetCommentIsolationForTests()
})

const st = () => useLineageStore.getState()
const save = (): Promise<void> => st().save()
const NAMES = ['主线', '副线', '对比', '支撑', '衍生', '否证']
const DRAW = { dashed: false, color: '#c07a2a', label: '初始名', fromAnchor: { side: 'left', slot: 0 } as LineageAnchor, toAnchor: { side: 'right', slot: 1 } as LineageAnchor }
const UNDO = { key: 'z', ctrlKey: true } as KeyboardEventInit
const redoInit = (i: number): KeyboardEventInit => (i % 2 === 0 ? { key: 'y', ctrlKey: true } : { key: 'Z', ctrlKey: true, shiftKey: true })
const bridge = (): NonNullable<typeof window.apiHistoryIsolation> => window.apiHistoryIsolation as NonNullable<typeof window.apiHistoryIsolation>

/** store↔SQLite 中间态全投影互证（节点行/边行/笔记行/色行名 meta；可空字段 undefined↔null 归一） */
function expectStoreDb(): void {
  for (const n of st().nodes) expect(dbNodeRow(n.id)).toEqual(n)
  for (const e of st().edges as LineageEdge[]) {
    const norm = (row: LineageEdge): LineageEdge => ({ ...row, via: row.via ?? null, fromAnchor: row.fromAnchor ?? null, toAnchor: row.toAnchor ?? null }) as LineageEdge
    expect(norm(dbEdge(e.id)!)).toEqual(norm(e))
  }
  expect(dbNoteRows().filter((n) => n.folderId === FOLDER_A)).toEqual(st().floatingNotes)
  expect(st().lineTypeNames).toEqual(dbLineTypeNamesMeta(FOLDER_A) ?? defaultLineTypeNames())
}

/** 逐顶核：版本恰增、两侧完整顺序搬栈（同顶原 ID/域/命令——载荷随结算呈双形态，
 *  01a 台账 §3.2：意图形↔结算态 change 形，按身份字段核不比载荷全形）、每顶恰一
 *  请求、U 在、store/库同相、旧写零 */
function expectStep(before: ReturnType<typeof snap>, direction: 'undo' | 'redo'): void {
  const after = snap()
  expect(after.version, '版本恰增').toBe(before.version + 1)
  if (direction === 'undo') {
    expect(after.past.map((u) => u.unitId), 'past 尾弹出').toEqual(before.past.slice(0, -1).map((u) => u.unitId))
    expect(after.future.map((u) => [u.unitId, u.domain, u.command]), '原顶原 ID 入 future 首').toEqual([
      before.past.at(-1)!, ...before.future
    ].map((u) => [u.unitId, u.domain, u.command]))
  } else {
    expect(after.future.map((u) => u.unitId), 'future 首弹出').toEqual(before.future.slice(1).map((u) => u.unitId))
    expect(after.past.map((u) => [u.unitId, u.domain, u.command]), '原顶原 ID 回 past 尾').toEqual([
      ...before.past, before.future[0]!
    ].map((u) => [u.unitId, u.domain, u.command]))
  }
  expect(reverseSubmits().at(-1)).toMatchObject({ direction })
  expect(st().unfinalized, 'U：撤/重做重新置灰点').toBe(true)
  expectStoreDb()
  const legacy = stubApi()
  expect(legacy.lineage.historyUnit.mock.calls, '旧 historyUnit IPC 零').toHaveLength(0)
  expect(legacy.lineage.upsertEdge.mock.calls, '旧 upsert IPC 零').toHaveLength(0)
}

/** 图域十二类正向各一（每步等本号 committed 后再下一步；真实 store 手势+显式保存落库） */
async function forwardTwelve(): Promise<{ noteId: string; drawnId: string }> {
  expect(st().reorderMonthSlots({ folderId: FOLDER_A, generation: st().sessionGeneration, dragId: 'd-all', landing: { width: 528, slot: 0 } }, ['n-c', 'n-a', 'n-b', 'n-e'], 'n-c'), 'slot-reroute 有效换序').toBe(true)
  await save()
  const drawn = st().drawEdge('n-a', 'n-b', DRAW)
  expect(drawn).toMatchObject({ ok: true })
  const id = drawn.ok ? drawn.id : ''
  await save()
  st().editManualEdgeLabel(id, '改名后')
  await save()
  st().applyEdgeLineStyle(id, true, '#123456')
  await save()
  st().setEdgeVia(id, [{ x: 1, y: 2 }, { x: 1, y: 5 }]) // via 不变量①：相邻路点轴对齐
  await save()
  expect(st().reconnectEdge(id, { end: 'to', from: 'n-a', to: 'n-c', anchor: { side: 'top', slot: 1 } }), 'edge-reconnect 改至合法空对').toMatchObject({ ok: true })
  await save()
  st().removeEdge('e-seed')
  await save()
  st().saveLineTypeNames(NAMES)
  await save()
  // 悬浮笔记三子型：用户手势语境（生产 UI 同径——LineageFloatingNotes runWithNoteWriteSource 'user'）
  const user = (fn: () => void): void => runWithNoteWriteSource({ source: 'user' }, fn)
  user(() => st().addFloatingNote(30, 40, '整合笔记'))
  await save()
  const noteId = st().floatingNotes[0]!.id
  user(() => st().updateFloatingNote(noteId, { content: '整合笔记改' }))
  await save()
  user(() => st().removeFloatingNote(noteId))
  await save()
  st().removeNode('n-c')
  await save()
  return { noteId, drawnId: id }
}

const TWELVE = ['slot-reroute', 'edge-draw', 'edge-label', 'edge-style', 'edge-via', 'edge-reconnect', 'edge-delete', 'line-type-names', 'floating-note-add', 'floating-note-edit', 'floating-note-remove', 'remove-node']

it('格 A 图域全成员真实链：十二类正向各一提交落库（不封口）→Ctrl+Z 逆序搬完→Ctrl+Y/Shift+Z 原序搬完——逐顶版本恰增/两侧完整顺序/原 ID/store 与 SQLite 中间态/U/旧写零；末次 S 封口两侧不可撤', async () => {
  seedGraphFamily()
  showGraph(FOLDER_A)
  expect(snap()).toMatchObject({ version: 0, past: [], future: [] })
  const initialSlots = st().nodes.map((n) => [n.id, n.slot])
  const { noteId, drawnId } = await forwardTwelve()
  // 冻结：命令→unitId→版本→两侧完整顺序（正向各一）
  expect(snap().past.map((u) => u.command)).toEqual(TWELVE)
  expect(snap().future).toEqual([])
  const fwdIds = snap().past.map((u) => u.unitId)
  expect(new Set(fwdIds).size).toBe(12)
  expect(snap().version).toBe(12)
  expect(unitSubmits()).toHaveLength(12)
  expect(st().unfinalized).toBe(true)
  // 保存落库但不全局封口：终态一 store/SQLite 同相（删节点邻接见证：画边随 n-c 级联、行与投影一致）
  expectStoreDb()
  expect(dbNodeRow('n-c')).toBeNull()
  expect(dbEdge(drawnId)).toBeNull()
  expect(dbEdge('e-seed')).toBeNull()
  expect(dbNoteRow(noteId)).toBeNull()
  expect(dbLineTypeNamesMeta(FOLDER_A)).toEqual(NAMES)
  const unmount = mountHooks(['app'])
  try {
    // 真实 Ctrl+Z 逆序搬完
    for (let i = 0; i < 12; i++) {
      const before = snap()
      expect((await press(document.body, UNDO)).defaultPrevented).toBe(true)
      expectStep(before, 'undo')
    }
    expect(snap().version).toBe(24)
    // 终态二＝初态（原 ID 恒等：e-seed 回归、画边 UUID 消失、行名/笔记回空）
    expect(st().nodes.map((n) => [n.id, n.slot])).toEqual(initialSlots)
    expect(st().edges.map((e) => e.id)).toEqual(['e-seed'])
    expect(st().floatingNotes).toEqual([])
    expect(st().lineTypeNames).toEqual(dbLineTypeNamesMeta(FOLDER_A))
    expect(st().lineTypeNames).not.toEqual(NAMES)
    // Ctrl+Y/Shift+Z 原序搬完
    for (let i = 0; i < 12; i++) {
      const before = snap()
      expect((await press(document.body, redoInit(i))).defaultPrevented).toBe(true)
      expectStep(before, 'redo')
    }
    expect(snap().past.map((u) => u.unitId), '重做原序回搬（同顶同 ID）').toEqual(fwdIds)
    expect(snap().version).toBe(36)
    expect(reverseSubmits()).toHaveLength(24)
    expect(unitSubmits()).toHaveLength(12)
    // 终态一恢复（正向端态：画边已随 remove-node 级联再删、e-seed 已再删、笔记同 ID 摘除）
    expect(st().edges.map((e) => e.id)).toEqual([])
    expect(dbEdge(drawnId)).toBeNull()
    expect(st().nodes.map((n) => n.id)).toEqual(['n-a', 'n-b', 'n-e'])
    expect(st().lineTypeNames).toEqual(NAMES)
    expect(dbNoteRow(noteId)).toBeNull()
    expect(st().unfinalized).toBe(true)
  // 最后 S 另证封口（真实 transport finalize 单元——生产 submitFinalizeRequest 同径），两侧不可撤
  const session = peekTopicHistorySession()
  expect(session).not.toBeNull()
  const requestId = allocateTopicHistoryRequestId(session!)
  const raw = await bridge().submit({ generation: session!.generation, request: { requestId, source: fixtureSource(session!.workspaceId, session!.generation, FOLDER_A), finalize: { kind: 'finalize-folder', expectedHistoryVersion: snap().version } } })
  const response = topicHistoryResponseSchema.parse((raw as { data: unknown }).data)
  expect(response.status).toBe('committed')
  await observeAndRefresh(session!, response)
  expect(snap()).toMatchObject({ version: 37, past: [], future: [] })
  // （注：本封口=真实 transport 面直发——coordinator 的参与者 U 清账面归
  // runTopicGlobalFinalize 成功路径承载，w5/真窗已覆盖；此处只证两侧不可撤）
  const writes = submitCount()
  expect((await press(document.body, UNDO)).defaultPrevented, '封口后键仍消费但零写').toBe(true)
  expect(submitCount()).toBe(writes)
  expect(snap()).toMatchObject({ past: [], future: [] })
  } finally {
    unmount()
  }
})

it('格 B 同库同代两域交错：reader→图→reader→图 真实提交各取不同 unitId——两域全局键逐项逆撤/正做，核归属/版本/实体，不因当前视图漏域', async () => {
  seedGraphFamily()
  showGraph(FOLDER_A)
  seedReaderTab('q', 'inst-q') // 原 tab 已开（reader 域执行凭据）；图页挂载（图域凭据）
  await publishedReaderTop() // ① reader：批注创建
  const ann = dbAnnotationRowsOf('q').find((a) => a.quoteText === 'W8 键面路由用例引文')
  expect(ann, '①的已落库行（同注解目标）').not.toBeUndefined()
  const drawn = st().drawEdge('n-a', 'n-c', DRAW) // ② 图：画线
  expect(drawn).toMatchObject({ ok: true })
  const drawnId = drawn.ok ? drawn.id : ''
  await save()
  const comment = await dispatchCommentSave({ annotation: ann!, comment: '交错批注' }) // ③ reader：同注解 comment 保存（TextRawWriteResult=boolean|echo）
  expect(comment === true || (typeof comment === 'object' && comment !== null && 'ok' in comment && comment.ok)).toBe(true)
  st().editManualEdgeLabel(drawnId, '交错标签') // ④ 图：改边标签
  await save()
  // 冻结：两域交错序、unitId 互异、版本 4、归属不随视图
  const seq = snap().past
  expect(seq.map((u) => [u.domain, u.command])).toEqual([
    ['reader', 'annotation-create'], ['lineage', 'edge-draw'], ['reader', 'annotation-comment-save'], ['lineage', 'edge-label']
  ])
  expect(new Set(seq.map((u) => u.unitId)).size).toBe(4)
  expect(snap()).toMatchObject({ version: 4, future: [] })
  const annId = ann!.id
  const unmount = mountHooks(['app'])
  try {
    for (let i = 0; i < 4; i++) {
      const before = snap()
      expect((await press(document.body, UNDO)).defaultPrevented).toBe(true)
      expectStep(before, 'undo')
    }
    // 逆序终态：画边/批注行消失、comment 回空前值已随删行消失、标签回画线初值已随删边消失
    expect(st().edges.map((e) => e.id), '画边被撤、种子边在场').toEqual(['e-seed'])
    expect(dbEdge(drawnId)).toBeNull()
    expect(dbAnnotationRowsOf('q')).toEqual([])
    expect(snap().future.map((u) => [u.domain, u.command])).toEqual([
      ['lineage', 'edge-label'], ['reader', 'annotation-comment-save'], ['lineage', 'edge-draw'], ['reader', 'annotation-create']
    ].reverse())
    for (let i = 0; i < 4; i++) {
      const before = snap()
      expect((await press(document.body, redoInit(i))).defaultPrevented).toBe(true)
      expectStep(before, 'redo')
    }
    // 正序终态：实体回正向端态（重建 UUID 跟随真实结算——批注同 ID、画边同 UUID、标签/comment 载荷同值）
    expect(snap().past.map((u) => u.unitId)).toEqual(seq.map((u) => u.unitId))
    expect(snap().version).toBe(12)
    const rows = dbAnnotationRowsOf('q')
    expect(rows, '批注行重建恰一行').toHaveLength(1)
    const rebuilt = rows[0]!
    expect(rebuilt.id, '重建 UUID 跟随真实结算（create 重建=新结算 UUID，reader-topic-delete 合同）').not.toBe(annId)
    expect(rebuilt.comment).toBe('交错批注')
    expect(rebuilt.quoteText).toBe(ann!.quoteText)
    expect(dbEdge(drawnId)).toMatchObject({ fromNode: 'n-a', toNode: 'n-c', label: '交错标签' })
    expect(st().edges.map((e) => e.id)).toEqual(['e-seed', drawnId])
    expect(st().unfinalized).toBe(true)
  } finally {
    unmount()
  }
})
