// @vitest-environment jsdom
/**
 * W8/S2 错图拒绝（双向，先核归属再入写链）——计划 S2「先红后绿」①—④：① A 可见顶 B
 * （undo 尾/redo 首两向）恰一次读顶一次归属判定、requestId 增量=0、noteCommit/排队写
 * flush（drain 可观察面）/submit/写/setFolder 全零；② A 可见且顶 A 两方向各一逆写一次
 * 移栈、顶 reader 转唯一 reader 入口；③ 读顶中切图/离页/同名新代、链等候时切图零新逆
 * 写，已派发后切图仅原会话合法回显；④ dispatch 后栈顶偏移、main 适配器归属/状态拒绝、
 * historyFault 各零有效写。装配与桩=w8-lineage-scope-fixture 单源（拆件申报见其头注，
 * 断言全部在本文件，无弱化）。禁止用只测按钮禁用代替状态断言。
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  FOLDER_A, FOLDER_B, noteCommitCount, setupW8Scope, teardownW8Scope, reverseSubmits, submitCount,
  submitDelta, snapshotCount, snapshotDelta, patchNodeCalls, setFaulted, holdMain, releaseMain,
  setSnapshotHook, snap, genA, requestIds, annotationsCount, readerTabAnnotations, dbHandle,
  submitProbe, dbNode, twoNodes, show, forwardMove, createOn, seedReaderTab, holdPatchNodeOnce,
  loseReceiptAfterCommit, runKeyboard
} from './w8-lineage-scope-fixture'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { lineagePageMounted, lineagePageUnmounted } from '../../../src/renderer/features/lineage/lineage-page-presence'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'

beforeEach(setupW8Scope)
afterEach(teardownW8Scope)

it('① A 可见 undo 尾为 B：恰一次读顶一次归属判定，零占号零副作用', async () => {
  await forwardMove(FOLDER_A, 10, 20)
  await forwardMove(FOLDER_B, 30, 40)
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
  expect(twoNodes()).toMatchObject([{ x: 10, y: 20 }, { x: 30, y: 40 }])
  // requestId 增量=0：其后真实正向位移的号连续（键盘尝试未占号）
  await forwardMove(FOLDER_A, 11, 22)
  expect(reverseSubmits()).toHaveLength(0)
  expect(requestIds()).toEqual([1, 2, 3])
})

it('① A 可见 redo 首为 B：零占号零副作用，图与栈不动', async () => {
  await forwardMove(FOLDER_A, 10, 20)
  await forwardMove(FOLDER_B, 30, 40)
  show(FOLDER_B)
  expect(await useLineageStore.getState().isolationHistory('undo')).toBe(true) // B 上合法撤 B→future=[unitB]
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
  expect(twoNodes()).toMatchObject([{ x: 10, y: 20 }, { x: 3, y: 4 }]) // 合法撤 B 已回退 B；redo 若错发将回写 (30,40)
  expect(lineageRegistry.activeFolder()).toBe(FOLDER_A)
})

it('② A 可见且顶 A：两方向走既有 lane 各一逆写一次移栈', async () => {
  await forwardMove(FOLDER_B, 30, 40)
  await forwardMove(FOLDER_A, 10, 20)
  show(FOLDER_A)
  const unitIds = snap().past.map((u) => u.unitId)
  expect(await runKeyboard('undo')).toBe(true)
  expect(reverseSubmits()).toEqual([{ requestId: 3, direction: 'undo', expectedUnitId: unitIds[1], originInstance: genA() }])
  expect(twoNodes()).toMatchObject([{ x: 1, y: 2 }, { x: 30, y: 40 }])
  expect(snap()).toMatchObject({ past: [{ unitId: unitIds[0] }], future: [{ unitId: unitIds[1] }] })
  expect(await runKeyboard('redo')).toBe(true)
  expect(reverseSubmits()[1]).toEqual({ requestId: 4, direction: 'redo', expectedUnitId: unitIds[1], originInstance: genA() })
  expect(dbNode('n-a')).toMatchObject({ x: 10, y: 20 })
  expect(snap()).toMatchObject({ past: unitIds.map((unitId) => ({ unitId })), future: [] })
})

it('② 顶 reader 转唯一 reader 入口而非从图栈追下一项', async () => {
  await forwardMove(FOLDER_A, 10, 20)
  await createOn('q', 'tab-q')
  seedReaderTab('q', 'tab-q')
  show(FOLDER_A)
  expect(await runKeyboard('undo')).toBe(true)
  expect(reverseSubmits()).toHaveLength(1)
  expect(reverseSubmits()[0]).toMatchObject({ direction: 'undo', originInstance: 'tab-q' })
  expect(annotationsCount('q')).toBe(0)
  expect(readerTabAnnotations('q')).toBe(0)
  expect(dbNode('n-a')).toMatchObject({ x: 10, y: 20 })
  expect(snap().past).toHaveLength(1)
})

it('③ 读顶中切图/离页/同名新代：均无新的逆写', async () => {
  await forwardMove(FOLDER_A, 10, 20)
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
  setSnapshotHook(() => { useLineageStore.getState().discardSession(FOLDER_A) })
  expect(await runKeyboard('undo')).toBe(false)
  expect(submitDelta(submitBefore)).toBe(0)
  expect(noteCommitCount()).toBe(0)
  expect(dbNode('n-a')).toMatchObject({ x: 10, y: 20 })
})

it('③ 链等候时切图：真实提交前拒绝且零逆写', async () => {
  await forwardMove(FOLDER_A, 10, 20)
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
  expect(dbNode('n-a')).toMatchObject({ x: 10, y: 20 }) // 排队写走 IPC 桩；逆写若执行会回到 (1,2)
})

it('③ 已派发后切图：仅原会话合法回显，显示图与聚焦集不变', async () => {
  await forwardMove(FOLDER_A, 10, 20)
  show(FOLDER_A)
  holdMain()
  const command = runKeyboard('undo')
  await vi.waitFor(() => expect(reverseSubmits()).toHaveLength(1))
  show(FOLDER_B)
  releaseMain()
  expect(await command).toBe(true)
  expect(lineageRegistry.entry(FOLDER_A)!.data.nodes.find((n) => n.id === 'n-a')).toMatchObject({ x: 1, y: 2 })
  expect(lineageRegistry.entry(FOLDER_B)!.data.nodes.find((n) => n.id === 'n-b')).toMatchObject({ x: 3, y: 4 })
  expect(lineageRegistry.activeFolder()).toBe(FOLDER_B)
  expect(useLineageViewStore.getState().focusSet).toEqual([])
  expect(dbNode('n-a')).toMatchObject({ x: 1, y: 2 })
})

it('④ dispatch 后栈顶偏移：history-top-conflict 零有效写', async () => {
  await forwardMove(FOLDER_A, 10, 20)
  show(FOLDER_A)
  holdMain()
  const command = runKeyboard('undo')
  await vi.waitFor(() => expect(reverseSubmits()).toHaveLength(1))
  const moved = await submitProbe({
    requestId: 900001, originInstance: 'probe-offset',
    unit: {
      unitId: 'probe-unit', domain: 'lineage', command: 'node-move', scopeId: [FOLDER_A], sourceInstance: 'probe-offset',
      forward: { kind: 'node-move', workspaceId: 'default', folderId: FOLDER_A, nodeId: 'n-a', before: { x: 10, y: 20 }, after: { x: 99, y: 99 } },
      inverse: {
        undo: { kind: 'node-move', workspaceId: 'default', folderId: FOLDER_A, nodeId: 'n-a', before: { x: 99, y: 99 }, after: { x: 10, y: 20 } },
        redo: { kind: 'node-move', workspaceId: 'default', folderId: FOLDER_A, nodeId: 'n-a', before: { x: 10, y: 20 }, after: { x: 99, y: 99 } }
      }
    }
  })
  expect(moved.status).toBe('committed')
  releaseMain()
  expect(await command).toBe(false)
  expect(dbNode('n-a')).toMatchObject({ x: 99, y: 99 })
})

it('④ dispatch 后节点归属被改写：main 适配器拒绝零有效写', async () => {
  await forwardMove(FOLDER_A, 10, 20)
  show(FOLDER_A)
  holdMain()
  const command = runKeyboard('undo')
  await vi.waitFor(() => expect(reverseSubmits()).toHaveLength(1))
  // dispatch 已入传输、main 尚未处理——库侧直改节点归属（模拟并发结构变更；scopeId 不变）
  dbHandle().prepare('UPDATE lineage_nodes SET folder_id = ? WHERE id = ?').run(FOLDER_B, 'n-a')
  releaseMain()
  expect(await command).toBe(false)
  expect(reverseSubmits()).toHaveLength(1)
  expect(reverseSubmits()[0]).toMatchObject({ expectedUnitId: snap().past[0]!.unitId })
  expect(dbNode('n-a')).toMatchObject({ folderId: FOLDER_B, x: 10, y: 20 })
})

it('④ historyFault：锁定期逆写零有效写', async () => {
  await forwardMove(FOLDER_A, 10, 20)
  show(FOLDER_A)
  const topId = snap().past[0]!.unitId
  setFaulted(true)
  expect(await runKeyboard('undo')).toBe(false)
  expect(reverseSubmits()).toEqual([{ requestId: 2, direction: 'undo', expectedUnitId: topId, originInstance: genA() }])
  expect(dbNode('n-a')).toMatchObject({ x: 10, y: 20 })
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
  await forwardMove(FOLDER_B, 30, 40)
  expect(snap()).toMatchObject({ version: 3, past: [{ domain: 'lineage' }], future: [] })
  // 重试：先向 reader 原执行体原号核账——不按新顶（lineage B）发起新命令
  expect(await runKeyboard('undo')).toBe(true)
  expect(reverseSubmits().map((entry) => entry.requestId)).toEqual([2, 2])
  expect(reverseSubmits()[1]).toMatchObject({ requestId: 2, direction: 'undo', originInstance: 'tab-q' })
  expect(annotationsCount('q')).toBe(0) // 核账送达：撤销生效
  expect(snap()).toMatchObject({ version: 3, past: [{ domain: 'lineage' }], future: [] }) // 版本与单元面不动
  expect(dbNode('n-b')).toMatchObject({ x: 30, y: 40 }) // 他域新顶未被误撤
  expect(requestIds()).toEqual([1, 2, 3, 2]) // 无新号分配（核账=原号重提交）
})
