// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import {
  bypassSql, dbNode, dbEdge, FOLDER, forwardSubmits, holdMain, releaseMain, requestIds, runKeyboard,
  seedEdgeExact, seedFrameNode, seedFramePaper, setupEdgeScope, show, snap, storeNodes, teardownEdgeScope
} from './w9-edge-scope-fixture'

const ids = ['n-a', 'n-b', 'n-c']
const state = useLineageStore.getState
const auto = [[0, null], [1, null], [2, null]]
const manual = [[0, 528], [1, 528], [4, 528]]
const dbGrid = () => ids.map((id) => {
  const n = dbNode(id)!
  return [n.slot, n.slotWidth ?? null]
})
const displayed = () => storeNodes().map((n) => [n.slot, n.slotWidth ?? null])
const scene = {
  frames: [{ x: 36, y: 60, w: 560, h: 152 }], contentH: 260,
  cards: ids.map((id, i) => ({ id, x: 50 + 200 * i, y: 100, w: 128, h: 72 })),
  labels: [{ x: 50, y: 52, w: 65, h: 20 }], yearHeads: [{ x: 20, y: 8, w: 80, h: 24 }]
}
function land(slot: number, dragId = 'ui02', node = 'n-c', order = ids, width = 528) {
  const target = { folderId: FOLDER, generation: state().sessionGeneration, dragId, landing: { width, slot, scene } }
  return state().reorderMonthSlots(target, order, node)
}

beforeEach(async () => {
  await setupEdgeScope()
  seedFramePaper('pc')
  seedFrameNode('n-c', 'pc', '丙', 2)
  show()
})
afterEach(teardownEdgeScope)

it('同序换位按真实右槽接纳，撤销恢复自动布局，重做恢复两个空位，整行回显不抹去星标', async () => {
  useLineageStore.setState({ nodes: storeNodes().map((n) => n.id === 'n-a' ? { ...n, isStarred: true } : n) })
  expect(land(4)).toBe(true)
  expect(displayed()).toEqual(manual)
  await state().save()
  expect(dbGrid()).toEqual(manual)
  expect(snap()).toMatchObject({ version: 1, past: [{ command: 'slot-reroute' }] })
  expect(storeNodes()[0]!.isStarred).toBe(true)
  expect(await runKeyboard('undo')).toBe(true)
  expect(dbGrid()).toEqual(auto)
  expect(displayed()).toEqual(auto)
  expect(await runKeyboard('redo')).toBe(true)
  expect(dbGrid()).toEqual(manual)
  expect(displayed()).toEqual(manual)
  expect(storeNodes()[0]!.isStarred).toBe(true)
})

it('旧版删除遗留的序号空缺不是手调空槽；同格不固化、不清线，也不占历史', async () => {
  bypassSql('UPDATE lineage_nodes SET slot = slot + 5')
  seedEdgeExact('e-ok', 'n-a', 'n-b', '同月', [{ x: 214, y: 136 }])
  show()
  const stamp = dbNode('n-c')!.updatedAt
  land(2)
  await state().save()
  expect(dbGrid()).toEqual([[5, null], [6, null], [7, null]])
  expect(dbNode('n-c')!.updatedAt).toBe(stamp)
  expect(dbEdge('e-ok')!.via).toEqual([{ x: 214, y: 136 }])
  expect(snap()).toMatchObject({ version: 0, past: [] })
  land(4, 'real')
  await state().save()
  expect(dbGrid()).toEqual(manual)
  expect(await runKeyboard('undo')).toBe(true)
  expect(dbGrid()).toEqual([[5, null], [6, null], [7, null]])
})

it('手调后同格及越过下一行的请求不写；换到前一个空格只更新被拖卡', async () => {
  land(4)
  await state().save()
  const stamps = ids.map((id) => dbNode(id)!.updatedAt)
  land(4, 'same')
  land(8, 'too-far')
  land(3, 'wrong-grid', 'n-c', ids, 728)
  await state().save()
  expect(dbGrid()).toEqual(manual)
  expect(ids.map((id) => dbNode(id)!.updatedAt)).toEqual(stamps)
  expect(snap()).toMatchObject({ version: 1 })
  land(3, 'left')
  await state().save()
  expect(dbGrid()).toEqual([[0, 528], [1, 528], [3, 528]])
  expect(ids.slice(0, 2).map((id) => dbNode(id)!.updatedAt)).toEqual(stamps.slice(0, 2))
  expect(snap()).toMatchObject({ version: 2 })
})

it('已有空格截断让位，撤销逐项还原真实格号，不按人数压紧', async () => {
  land(4)
  await state().save()
  land(1, 'push', 'n-c', ['n-a', 'n-c', 'n-b'])
  await state().save()
  expect(dbGrid()).toEqual([[0, 528], [2, 528], [1, 528]])
  expect(await runKeyboard('undo')).toBe(true)
  expect(dbGrid()).toEqual(manual)
  expect(await runKeyboard('undo')).toBe(true)
  expect(dbGrid()).toEqual(auto)
})

it('冻结后仅宽度变化也拒绝整笔，保留库内已有数据，栈与版本不动', async () => {
  land(4)
  await state().save()
  expect(dbGrid()).toEqual(manual)
  holdMain()
  land(3, 'stale')
  await vi.waitFor(() => expect(requestIds()).toHaveLength(2))
  bypassSql('UPDATE lineage_nodes SET slot_width = ?', [628])
  releaseMain()
  await state().save()
  expect(forwardSubmits()).toHaveLength(2)
  expect(dbGrid()).toEqual([[0, 628], [1, 628], [4, 628]])
  expect(snap()).toMatchObject({ version: 1 })
})

it('端点未动但丙填入甲乙线经过的空槽：只修复受阻部分，保留同月另一条线，单步撤重', async () => {
  const crossing = [{ x: 114, y: 280 }, { x: 400, y: 280 }, { x: 400, y: 200 }, { x: 314, y: 200 }]
  const safe = [{ x: 214, y: 136 }, { x: 214, y: 36 }, { x: 514, y: 36 }]
  seedEdgeExact('cross', 'n-a', 'n-b', '穿过右槽', crossing,
    { fromAnchor: { side: 'bottom', slot: 1 }, toAnchor: { side: 'bottom', slot: 1 } })
  seedEdgeExact('safe', 'n-a', 'n-c', '原有手调', safe,
    { fromAnchor: { side: 'right', slot: 1 }, toAnchor: { side: 'top', slot: 1 } })
  show()
  land(4)
  await state().save()
  const after = dbEdge('cross')!.via
  expect(after).not.toEqual(crossing)
  expect(after ?? []).toContainEqual(crossing[0])
  expect(dbEdge('safe')!.via ?? []).toContainEqual(safe[0])
  expect(dbGrid()).toEqual(manual)
  expect(snap()).toMatchObject({ version: 1 })
  expect(await runKeyboard('undo')).toBe(true)
  expect(dbGrid()).toEqual(auto)
  expect(dbEdge('cross')!.via).toEqual(crossing)
  expect(dbEdge('safe')!.via).toEqual(safe)
  expect(await runKeyboard('redo')).toBe(true)
  expect(dbGrid()).toEqual(manual)
  expect(dbEdge('cross')!.via).toEqual(after)
})
