// @vitest-environment jsdom
/**
 * W8/S2 错图拒绝（双向，先核归属再入写链）——[T6.3 V02b] 用户裁决分层替代：跨夹写入拒绝归真窗
 * 验收，单测以真实原件验证遇异夹顶不越过，淘汰双夹都写成功的旧前提。① A 可见：正式 forwardNames
 * 造 A，独立协调器同库真实提交 B（必要时撤销），插 B 完整结算单元（造态=伴件 w8-lineage-mixed-state
 * 单源装配）——undo 尾 B 下有可撤 A、redo 首 B 后有可重做 A；真实 runKeyboard 连续两次 redo 分别
 * 拒绝；从造态完毕计每次恰一次读顶、nextRequestId 不增、main 零登记（不以低号无 ACK 代替零派发）、
 * 零提交/排空（排队写仍在）/切图/定位，焦点、图投影、两夹库行取绝对预期（undo=双图已写值、redo=
 * 双图默认）、版本与双侧完整原件不变；造态后 requestIds 与 nextId/queryRequest 证明零取号零登记；
 * 混合后继续写不作为合约。② 可执行 A 对照纯 A 夹建两个原单元（slot-reroute+names），B 只作实库
 * 静态对照，方向/编号/实例/一次逆写一次移栈保留。其余各题断言逐字保留不弱化（尤其失回执原号核账）。
 * 禁止假签或伪造 IPC。装配与桩=w8-lineage-scope-fixture 单源（拆件申报见其头注），断言全部在本文件，
 * 无弱化。
 * [Task 4 T5] ③「同名新代」的造态由 discardSession 改为会话失活重建（lineage-entry-rebuild 助手——弃会话入口随磁盘恢复域退役）；并先重显 A，使该步的拒绝只能来自同名新代（不与错图拒绝混同）。
 * [W12-E1②] 正向建栈由 node-move 位移换保留成员 line-type-names（forwardNames；写入代理由节点坐标换各夹色行名整组——scoping 断言等强：行名按 folder 键隔离，错域写零命中的证据面不变）。
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { TopicHistoryUnit } from '../../../src/shared/history/topic-contract'
import {
  FOLDER_A, FOLDER_B, NAMES_DEFAULT, noteCommitCount, setupW8Scope, teardownW8Scope, startReaderInB, reverseSubmits, submitCount,
  submitDelta, snapshotCount, snapshotDelta, patchNodeCalls, setFaulted, holdMain, releaseMain, setSnapshotHook, snap, genA,
  requestIds, annotationsCount, readerTabAnnotations, dbHandle, dbRepos, dbNode, submitProbe, show, forwardNames, forwardReroute,
  dbNames, namesSeeded, targetSession, createOn, seedReaderTab, holdPatchNodeOnce, loseReceiptAfterCommit, runKeyboard
} from './w8-lineage-scope-fixture' // 装配单源（拆件申报见其头注）
import { buildRedoHeadB, buildUndoTailB } from './w8-lineage-mixed-state'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { rebuildLineageEntry } from './lineage-entry-rebuild'
import { lineagePageMounted, lineagePageUnmounted } from '../../../src/renderer/features/lineage/lineage-page-presence'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { peekTopicHistorySession } from '../../../src/renderer/shared/history/topic-history-client'
import { lineageEdgeStateOf } from '../../../src/shared/history/lineage-edge-contract'

/**
 * ① 混史拒绝共用零效应合约（断言全在本文件；从造态完毕计）：一次被拒按键恰一次读顶（含一次归属
 * 判定）、renderer nextRequestId 与 main 账本零登记（零占号）、零派发零提交（不以低号无 ACK 代替）、
 * 零排空（排队写仍在）零切图零定位，焦点/图投影/两夹库行（rowsExpected 绝对预期）/版本与双侧完整
 * 原件不变；异夹顶=旁夹完整原单元。
 */
async function expectRefusalZeroEffect(direction: 'undo' | 'redo', unit: TopicHistoryUnit, stackBefore: ReturnType<typeof snap>, rowsExpected: [string[], string[]]): Promise<void> {
  const snapshotBefore = snapshotCount()
  const submitBefore = submitCount()
  const reverseBefore = reverseSubmits().length
  const noteBefore = noteCommitCount()
  const nextId = peekTopicHistorySession()!.nextRequestId
  const switchSeq = lineageRegistry.switchSeq()
  const projection = structuredClone(lineageRegistry.entry(FOLDER_A)!.data)
  const { coordinator, generation } = targetSession()
  expect(await runKeyboard(direction)).toBe(false)
  expect(snapshotDelta(snapshotBefore)).toBe(1)
  expect(submitDelta(submitBefore)).toBe(0)
  expect(reverseSubmits()).toHaveLength(reverseBefore) // 本次按键零新增逆写（造态既有记录不计）
  expect(peekTopicHistorySession()!.nextRequestId).toBe(nextId)
  expect(coordinator.queryRequest(generation, nextId)).toMatchObject({ status: 'unknown' })
  expect(patchNodeCalls()).toBe(0)
  expect(useLineageStore.getState().queue).toHaveLength(1)
  expect(useLineageStore.getState().saveStatus).toBe('clean')
  expect(noteCommitCount()).toBe(noteBefore) // 本次按键零新增（造态既有计数不计）
  expect(lineageRegistry.activeFolder()).toBe(FOLDER_A)
  expect(lineageRegistry.switchSeq()).toBe(switchSeq)
  expect(useLineageViewStore.getState().focusSet).toEqual([])
  expect(lineageRegistry.entry(FOLDER_A)!.data).toEqual(projection)
  expect(snap()).toEqual(stackBefore)
  expect(direction === 'undo' ? snap().past.at(-1) : snap().future[0]).toEqual(unit)
  expect([dbNames(FOLDER_A), dbNames(FOLDER_B)]).toEqual(rowsExpected)
}

beforeEach(setupW8Scope)
afterEach(teardownW8Scope)

it('① A 可见 undo 尾为 B：恰一次读顶一次归属判定，零占号零派发零副作用', async () => {
  const unit = await buildUndoTailB('乙')
  const stackBefore = snap()
  expect(stackBefore.past).toEqual([expect.objectContaining({ scopeId: [FOLDER_A] }), unit]) // 尾=B 完整原单元，尾下有可撤 A
  useLineageStore.setState({ queue: [{ kind: 'patch-node', id: 'n-a', patch: { x: 50, y: 60 } }] })
  await expectRefusalZeroEffect('undo', unit, stackBefore, [namesSeeded('一'), namesSeeded('乙')])
  expect(requestIds()).toEqual([1]) // 造态仅真实 A #1——按键零取号零登记（nextId 前后对照与 queryRequest 见合约）
})

it('① A 可见 redo 首为 B：连续两次 redo 分别拒绝，零占号零派发零副作用', async () => {
  const unit = await buildRedoHeadB('丁')
  const stackBefore = snap()
  expect(stackBefore.past).toHaveLength(0)
  expect(stackBefore.future).toEqual([unit, expect.objectContaining({ scopeId: [FOLDER_A] })]) // 首=B 完整原单元，首后有可重做 A
  useLineageStore.setState({ queue: [{ kind: 'patch-node', id: 'n-a', patch: { x: 50, y: 60 } }] })
  await expectRefusalZeroEffect('redo', unit, stackBefore, [NAMES_DEFAULT, NAMES_DEFAULT])
  await expectRefusalZeroEffect('redo', unit, stackBefore, [NAMES_DEFAULT, NAMES_DEFAULT]) // 连续第二次：栈未动仍异夹顶，同合约再拒
  expect(requestIds()).toEqual([1, 2]) // 造态已发 #1 正向与 #2 真撤销——按键零取号（nextId 前后对照与 queryRequest 见合约）
})

it('② A 可见且顶 A：两方向走既有 lane 各一逆写一次移栈（B 仅实库静态对照）', async () => {
  await forwardReroute(FOLDER_A)
  await forwardNames(FOLDER_A, '一')
  show(FOLDER_A)
  const unitIds = snap().past.map((u) => u.unitId)
  expect(dbNames(FOLDER_B)).toEqual(NAMES_DEFAULT) // B 只作实库静态对照（不插栈；两原单元见后移栈面）
  expect(await runKeyboard('undo')).toBe(true)
  expect(reverseSubmits()).toEqual([{ requestId: 3, direction: 'undo', expectedUnitId: unitIds[1], originInstance: genA() }])
  expect([dbNames(FOLDER_A), dbNames(FOLDER_B)]).toEqual([NAMES_DEFAULT, NAMES_DEFAULT])
  expect(dbNode('n-b')).toMatchObject({ x: 3, y: 4 }) // B 实库行零波及
  expect(snap()).toMatchObject({ past: [{ unitId: unitIds[0] }], future: [{ unitId: unitIds[1] }] })
  expect(await runKeyboard('redo')).toBe(true)
  expect(reverseSubmits()[1]).toEqual({ requestId: 4, direction: 'redo', expectedUnitId: unitIds[1], originInstance: genA() })
  expect(dbNames(FOLDER_A)).toEqual(namesSeeded('一'))
  expect(dbNames(FOLDER_B)).toEqual(NAMES_DEFAULT)
  expect(snap()).toMatchObject({ past: unitIds.map((unitId) => ({ unitId })), future: [] })
})

it('② 顶 reader 转唯一 reader 入口而非从图栈追下一项', async () => {
  await forwardNames(FOLDER_A, '一')
  await createOn('q', 'tab-q')
  seedReaderTab('q', 'tab-q')
  show(FOLDER_A)
  expect(await runKeyboard('undo')).toBe(true)
  expect(reverseSubmits()).toHaveLength(1)
  expect(reverseSubmits()[0]).toMatchObject({ direction: 'undo', originInstance: 'tab-q' })
  expect(annotationsCount('q')).toBe(0)
  expect(readerTabAnnotations('q')).toBe(0)
  expect(dbNames(FOLDER_A)).toEqual(namesSeeded('一'))
  expect(snap().past).toHaveLength(1)
})

it('③ 读顶中切图/离页/同名新代：均无新的逆写', async () => {
  await forwardNames(FOLDER_A, '一')
  show(FOLDER_A)
  const submitBefore = submitCount()
  setSnapshotHook(() => { show(FOLDER_B) })
  expect(await runKeyboard('undo')).toBe(false)
  expect(submitDelta(submitBefore)).toBe(0)
  expect(noteCommitCount()).toBe(0)
  setSnapshotHook(() => { lineagePageUnmounted() })
  expect(await runKeyboard('undo')).toBe(false)
  expect(submitDelta(submitBefore)).toBe(0)
  expect(noteCommitCount()).toBe(0)
  lineagePageMounted()
  // [Task 4 T5] 前两步后可见图=B（顶仍属 A）——重显 A，使本步拒绝只能来自「读顶途中 A 被移除并同键重建」
  show(FOLDER_A)
  let rebuilt: ReturnType<typeof rebuildLineageEntry> | undefined
  setSnapshotHook(() => {
    const shown = lineageRegistry.entry(FOLDER_A)!.data
    // 同名新代（真实移除＋同键新建代）；图态同形带入保持 ready——零逆写不来自「未就绪」
    rebuilt = rebuildLineageEntry(lineageRegistry, FOLDER_A, { nodes: shown.nodes, edges: shown.edges, lineTypeNames: shown.lineTypeNames, floatingNotes: shown.floatingNotes, status: 'ready' })
  })
  expect(await runKeyboard('undo')).toBe(false)
  expect(submitDelta(submitBefore)).toBe(0)
  expect(noteCommitCount()).toBe(0)
  expect(dbNames(FOLDER_A)).toEqual(namesSeeded('一'))
  // 前提核对：确为同名新代（新 entry、代际递增、旧 entry 出表、仍 ready）
  expect(rebuilt, '读顶途中确发生失活重建').toBeDefined()
  expect(rebuilt!.entry, '同名新代=新 entry（非同 entry 原位换代）').not.toBe(rebuilt!.previous)
  expect(rebuilt!.entry.data.sessionGeneration).toBeGreaterThan(rebuilt!.previous!.data.sessionGeneration)
  expect(lineageRegistry.isAlive(rebuilt!.previous!), '旧 entry 出表成孤儿').toBe(false)
  expect(rebuilt!.entry.data.status, '图态同形带入').toBe('ready')
})

it('③ 链等候时切图：真实提交前拒绝且零逆写', async () => {
  await forwardNames(FOLDER_A, '一')
  show(FOLDER_A)
  const release = { current: null as (() => void) | null }
  holdPatchNodeOnce(release)
  lineageRegistry.entry(FOLDER_A)!.lane.enqueue({ kind: 'patch-node', id: 'n-a', patch: { x: 50, y: 60 } })
  const command = runKeyboard('undo')
  await vi.waitFor(() => expect(release.current).not.toBeNull())
  show(FOLDER_B)
  release.current!()
  expect(await command).toBe(false)
  expect(reverseSubmits()).toHaveLength(0)
  expect(patchNodeCalls()).toBe(1)
  expect(dbNames(FOLDER_A)).toEqual(namesSeeded('一')) // 排队写走 IPC 桩；逆写若执行会回退种子行名
})

it('③ 已派发后切图：仅原会话合法回显，显示图与聚焦集不变', async () => {
  await forwardNames(FOLDER_A, '一')
  show(FOLDER_A)
  holdMain()
  const command = runKeyboard('undo')
  await vi.waitFor(() => expect(reverseSubmits()).toHaveLength(1))
  show(FOLDER_B)
  releaseMain()
  expect(await command).toBe(true)
  // 回显落原会话：后台 A 的行名投影回退种子前值；显示图 B 的行名与节点零波及
  expect(lineageRegistry.entry(FOLDER_A)!.data.lineTypeNames).toEqual(NAMES_DEFAULT)
  expect(lineageRegistry.entry(FOLDER_B)!.data.nodes.find((n) => n.id === 'n-b')).toMatchObject({ x: 3, y: 4 })
  expect(lineageRegistry.activeFolder()).toBe(FOLDER_B)
  expect(useLineageViewStore.getState().focusSet).toEqual([])
  expect(dbNames(FOLDER_A)).toEqual(NAMES_DEFAULT)
})

it('④ dispatch 后栈顶偏移：history-top-conflict 零有效写', async () => {
  await forwardNames(FOLDER_A, '一')
  show(FOLDER_A)
  // [批二 C19] 探针载荷换保留成员 edge-label（真协调器件——先按适配器备 A 图实边行）
  const repos = dbRepos()
  repos.lineage.upsertNode({ id: 'n-a2', paperId: null, title: 'A2 图卡', year: 2026, month: 1, slot: 1, folderId: FOLDER_A, x: 5, y: 6 })
  const probeEdge = repos.lineage.upsertEdge({ id: 'e-probe', fromNode: 'n-a', toNode: 'n-a2', label: '探针边' })
  holdMain()
  const command = runKeyboard('undo')
  await vi.waitFor(() => expect(reverseSubmits()).toHaveLength(1))
  const moved = await submitProbe({
    requestId: 900001, originInstance: 'probe-offset',
    unit: {
      unitId: 'probe-unit', domain: 'lineage', command: 'edge-label', scopeId: [FOLDER_A], sourceInstance: 'probe-offset',
      forward: { kind: 'edge-label', workspaceId: 'default', folderId: FOLDER_A, edgeId: 'e-probe', expected: lineageEdgeStateOf(probeEdge), label: '探针改名' },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    }
  })
  expect(moved.status).toBe('committed')
  releaseMain()
  expect(await command).toBe(false)
  expect(dbRepos().lineageHistory.getEdge('e-probe')!.label).toBe('探针改名') // 探针效果落库（版本已推进=conflict 源）
  expect(dbNames(FOLDER_A)).toEqual(namesSeeded('一')) // 逆写若执行会回退种子行名——top-conflict 拒绝后零写
})

it('④ dispatch 后行名行被并发改写：main 适配器拒绝零有效写', async () => {
  await forwardNames(FOLDER_A, '一')
  show(FOLDER_A)
  holdMain()
  const command = runKeyboard('undo')
  await vi.waitFor(() => expect(reverseSubmits()).toHaveLength(1))
  // dispatch 已入传输、main 尚未处理——库侧直改行名行（模拟并发结构变更；scopeId 不变）
  const corrupted = namesSeeded('改').map((n) => `${n}写`)
  dbHandle().prepare('UPDATE lineage_graph_meta SET value = ? WHERE key = ?').run(JSON.stringify(corrupted), `lineTypeNames:${FOLDER_A}`)
  releaseMain()
  expect(await command).toBe(false)
  expect(reverseSubmits()).toHaveLength(1)
  expect(reverseSubmits()[0]).toMatchObject({ expectedUnitId: snap().past[0]!.unitId })
  expect(dbNames(FOLDER_A)).toEqual(corrupted) // 条件写核对不符=拒绝——并发改写保持零回写
})

it('④ historyFault：锁定期逆写零有效写', async () => {
  await forwardNames(FOLDER_A, '一')
  show(FOLDER_A)
  const topId = snap().past[0]!.unitId
  setFaulted(true)
  expect(await runKeyboard('undo')).toBe(false)
  expect(reverseSubmits()).toEqual([{ requestId: 2, direction: 'undo', expectedUnitId: topId, originInstance: genA() }])
  expect(dbNames(FOLDER_A)).toEqual(namesSeeded('一'))
  expect(snap()).toMatchObject({ version: 1 })
})

it('W8 返工 F1② reader 回执丢失＋他域推进：重试仍原号核账，不按新顶错撤图单元', async () => {
  startReaderInB()
  seedReaderTab('q', 'tab-q')
  await createOn('q', 'tab-q') // #1：reader 新增（撤销顶）
  loseReceiptAfterCommit([2])
  await expect(runKeyboard('undo')).rejects.toThrow('receipt lost after commit')
  // 真实协调器已提交 #2（v2）：reader 单元移 future，renderer 未获终态
  expect(reverseSubmits()).toEqual([{ requestId: 2, direction: 'undo', expectedUnitId: snap().future[0]!.unitId, originInstance: 'tab-q' }])
  expect(snap()).toMatchObject({ version: 2, past: [], future: [{ domain: 'reader' }] })
  // 他域推进：真实图 B 正向位移上顶（权威顶迁移到 lineage 域；W1 栈语义：正向
  // 提交清 future——丢失回执的 reader 单元随之离开栈面，核账对象=main 账本终态）
  await forwardNames(FOLDER_B, '一')
  expect(snap()).toMatchObject({ version: 3, past: [{ domain: 'lineage' }], future: [] })
  // 重试：先向 reader 原执行体原号核账——不按新顶（lineage B）发起新命令
  expect(await runKeyboard('undo')).toBe(true)
  expect(reverseSubmits().map((entry) => entry.requestId)).toEqual([2, 2])
  expect(reverseSubmits()[1]).toMatchObject({ requestId: 2, direction: 'undo', originInstance: 'tab-q' })
  expect(annotationsCount('q')).toBe(0) // 核账送达：撤销生效
  expect(snap()).toMatchObject({ version: 3, past: [{ domain: 'lineage' }], future: [] }) // 版本与单元面不动
  expect(dbNames(FOLDER_B)).toEqual(namesSeeded('一')) // 他域新顶未被误撤
  expect(requestIds()).toEqual([1, 2, 3, 2]) // 无新号分配（核账=原号重提交）
})
