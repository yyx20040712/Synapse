// @vitest-environment jsdom
/**
 * W8/S2 错图拒绝（双向，先核归属再入写链）——计划 S2「先红后绿」①—④：① A 可见顶 B
 * （undo 尾/redo 首两向）恰一次读顶一次归属判定、requestId 增量=0、noteCommit/排队写
 * flush（drain 可观察面）/submit/写/setFolder 全零；② A 可见且顶 A 两方向各一逆写一次
 * 移栈、顶 reader 转唯一 reader 入口；③ 读顶中切图/离页/同名新代、链等候时切图零新逆
 * 写，已派发后切图仅原会话合法回显；④ dispatch 后栈顶偏移、main 适配器归属/状态拒绝、
 * historyFault 各零有效写。装配与桩=w8-lineage-scope-fixture 单源（拆件申报见其头注，
 * 断言全部在本文件，无弱化）。禁止用只测按钮禁用代替状态断言。
 * [Task 4 T5] ③「同名新代」的造态由 discardSession 改为会话失活重建（lineage-entry-rebuild 助手——
 * 弃会话入口随磁盘恢复域退役）；并先重显 A，使该步的拒绝只能来自同名新代（不与错图拒绝混同）。
 * [W12-E1②] 正向建栈由 node-move 位移换保留成员 line-type-names（forwardNames；
 * 写入代理由节点坐标换各夹色行名整组——scoping 断言等强：行名按 folder 键隔离，
 * 错域写零命中的证据面不变）。
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  FOLDER_A, FOLDER_B, noteCommitCount, setupW8Scope, teardownW8Scope, reverseSubmits, submitCount,
  submitDelta, snapshotCount, snapshotDelta, patchNodeCalls, setFaulted, holdMain, releaseMain,
  setSnapshotHook, snap, genA, requestIds, annotationsCount, readerTabAnnotations, dbHandle, dbRepos,
  submitProbe, show, forwardNames, dbNames, namesSeeded, NAMES_DEFAULT,
  createOn, seedReaderTab, holdPatchNodeOnce, loseReceiptAfterCommit, runKeyboard
} from './w8-lineage-scope-fixture'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { rebuildLineageEntry } from './lineage-entry-rebuild'
import { lineagePageMounted, lineagePageUnmounted } from '../../../src/renderer/features/lineage/lineage-page-presence'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { prepareTopicHistoryUnitReverse } from '../../../src/renderer/shared/history/topic-history-client'
import { lineageGlobalHistoryPort } from '../../../src/renderer/features/lineage/lineage-global-history-port'
import { readTopicReverseTop } from '../../../src/renderer/shared/history/topic-reverse-top'
import { lineageEdgeStateOf } from '../../../src/shared/history/lineage-edge-contract'
/** [批二 T9] runGlobalHistory 图分支三段的真实入口同径封装（store 面）：未决核账门
 *  →读顶→prepare 冻结身份→store.isolationHistoryFromTop。 */
async function undoFromTop(): Promise<boolean> {
  const reconciled = await lineageGlobalHistoryPort.reconcileUnresolved('undo')
  if (reconciled !== null) return reconciled
  const s = useLineageStore.getState()
  const identity = { folderId: s.folderId, sessionGeneration: s.sessionGeneration, invalidationEpoch: s.invalidationEpoch }
  const top = await readTopicReverseTop('undo')
  if (!top.done) return false
  const prepared = await prepareTopicHistoryUnitReverse({ workspaceId: 'default', domain: 'lineage', scopeId: identity.folderId, direction: 'undo', originInstance: String(identity.sessionGeneration), top: top.top })
  if (!prepared.done) return false
  return useLineageStore.getState().isolationHistoryFromTop(prepared.prepared, identity)
}

beforeEach(setupW8Scope)
afterEach(teardownW8Scope)

it('① A 可见 undo 尾为 B：恰一次读顶一次归属判定，零占号零副作用', async () => {
  await forwardNames(FOLDER_A, '一')
  await forwardNames(FOLDER_B, '一')
  show(FOLDER_A)
  const switchSeq = lineageRegistry.switchSeq()
  const snapshotBefore = snapshotCount()
  const submitBefore = submitCount()
  const idsBefore = snap().past.map((u) => u.unitId)
  // 排队写在场：任何链入队（drain）都必然触发 patchNode——可观察的零 drain 证据
  useLineageStore.setState({ queue: [{ kind: 'patch-node', id: 'n-a', patch: { x: 50, y: 60 } }] })
  expect(await runKeyboard('undo')).toBe(false)
  expect(submitDelta(submitBefore)).toBe(0)
  expect(snapshotDelta(snapshotBefore)).toBe(1)
  expect(noteCommitCount()).toBe(0)
  expect(patchNodeCalls()).toBe(0)
  expect(useLineageStore.getState().saveStatus).toBe('clean')
  expect(lineageRegistry.activeFolder()).toBe(FOLDER_A)
  expect(lineageRegistry.switchSeq()).toBe(switchSeq)
  expect(snap()).toMatchObject({ version: 2, past: idsBefore.map((unitId) => ({ unitId })), future: [] })
  expect([dbNames(FOLDER_A), dbNames(FOLDER_B)]).toEqual([namesSeeded('一'), namesSeeded('一')])
  // requestId 增量=0：其后真实正向建栈的号连续（键盘尝试未占号）
  await forwardNames(FOLDER_A, '二')
  expect(reverseSubmits()).toHaveLength(0)
  expect(requestIds()).toEqual([1, 2, 3])
})

it('① A 可见 redo 首为 B：零占号零副作用，图与栈不动', async () => {
  await forwardNames(FOLDER_A, '一')
  await forwardNames(FOLDER_B, '一')
  show(FOLDER_B)
  expect(await undoFromTop()).toBe(true) // B 上合法撤 B→future=[unitB]
  show(FOLDER_A)
  const before = snap()
  expect(before.past).toHaveLength(1)
  expect(before.future).toHaveLength(1)
  const reverseBefore = reverseSubmits().length
  const commitBefore = noteCommitCount()
  expect(await runKeyboard('redo')).toBe(false)
  expect(reverseSubmits()).toHaveLength(reverseBefore)
  expect(noteCommitCount()).toBe(commitBefore)
  expect(patchNodeCalls()).toBe(0)
  expect(snap()).toMatchObject({ version: before.version, past: before.past, future: before.future })
  expect(dbNames(FOLDER_B)).toEqual(NAMES_DEFAULT) // 合法撤 B 已回退 B；redo 若错发将回写 B 的种子行名
  expect(dbNames(FOLDER_A)).toEqual(namesSeeded('一'))
  expect(lineageRegistry.activeFolder()).toBe(FOLDER_A)
})

it('② A 可见且顶 A：两方向走既有 lane 各一逆写一次移栈', async () => {
  await forwardNames(FOLDER_B, '一')
  await forwardNames(FOLDER_A, '一')
  show(FOLDER_A)
  const unitIds = snap().past.map((u) => u.unitId)
  expect(await runKeyboard('undo')).toBe(true)
  expect(reverseSubmits()).toEqual([{ requestId: 3, direction: 'undo', expectedUnitId: unitIds[1], originInstance: genA() }])
  expect([dbNames(FOLDER_A), dbNames(FOLDER_B)]).toEqual([NAMES_DEFAULT, namesSeeded('一')])
  expect(snap()).toMatchObject({ past: [{ unitId: unitIds[0] }], future: [{ unitId: unitIds[1] }] })
  expect(await runKeyboard('redo')).toBe(true)
  expect(reverseSubmits()[1]).toEqual({ requestId: 4, direction: 'redo', expectedUnitId: unitIds[1], originInstance: genA() })
  expect(dbNames(FOLDER_A)).toEqual(namesSeeded('一'))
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
