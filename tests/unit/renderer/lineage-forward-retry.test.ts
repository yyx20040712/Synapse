// @vitest-environment jsdom
/**
 * G1 正向写显式重试合约。桥桩只包一层故障注入，内层仍是真实 topic client、
 * 主协调器和 SQLite。unknown 重试原 requestId 与原 unit；rollback 重试分配新
 * requestId，但保留实体身份和 expected。任何路径都不靠重演用户手势补交付。
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  setupEdgeScope, teardownEdgeScope, dbEdge, dbNote, storeNotes, seedNote,
  bypassSql, snap, forwardSubmits, requestIds, holdMain, releaseMain,
  api, failNextSubmit, graphPayload, runKeyboard, show
} from './w9-edge-scope-fixture'
import { lineageFolderReconcile } from '../../../src/renderer/features/lineage/lineage-folder-reconcile'
import { setNoteDraftSnapshot } from '../../../src/renderer/features/lineage/lineage-note-draft'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { runWithNoteWriteSource } from '../../../src/renderer/features/lineage/lineage-note-draft-identity'
import type { TopicHistorySubmitRequest } from '../../../src/shared/history/topic-isolation-surface'

type ForwardRequest = Extract<TopicHistorySubmitRequest['request'], { unit: unknown }>
const DRAW = { dashed: false, color: '#c07a2a', label: '初始名', fromAnchor: { side: 'left', slot: 0 }, toAnchor: { side: 'right', slot: 1 } } as const
let submitted: ForwardRequest[] = []
let loseReceipt = false

beforeEach(async () => {
  await setupEdgeScope()
  seedNote('fn-a', '甲旧')
  seedNote('fn-b', '乙旧')
  show()
  submitted = []
  loseReceipt = false
  const bridge = window.apiHistoryIsolation!
  const originalSubmit = bridge.submit
  bridge.submit = async (req) => {
    const forward = 'unit' in req.request
    if (forward) submitted.push(structuredClone(req.request) as ForwardRequest)
    const result = await originalSubmit(req)
    if (forward && loseReceipt) {
      loseReceipt = false
      throw new Error('receipt lost')
    }
    return result
  }
})

afterEach(() => {
  setNoteDraftSnapshot(null)
  api.lineage.graph.mockReset()
  teardownEdgeScope()
})

const state = () => useLineageStore.getState()
const save = (): Promise<void> => state().save()
const editNote = (id: string, content: string): void => {
  runWithNoteWriteSource({ source: 'user' }, () => state().updateFloatingNote(id, { content }))
}

it.each(['forward', 'undo'])('结构失效后原号首次送达：%s 成功必须读到真实终态而非提交前的旧图', async (direction) => {
  api.lineage.graph.mockImplementation(async () => ({ ok: true, data: graphPayload() }))
  if (direction === 'undo') {
    editNote('fn-a', '甲终稿')
    expect(await state().awaitForwardWrite()).toBe(true)
  }
  failNextSubmit()
  if (direction === 'undo') expect(await runKeyboard('undo')).toBe(false)
  else {
    editNote('fn-a', '甲终稿')
    expect(await state().awaitForwardWrite()).toBe(false)
  }
  const before = direction === 'undo' ? '甲终稿' : '甲旧'
  const after = direction === 'undo' ? '甲旧' : '甲终稿'
  expect(dbNote('fn-a')?.content).toBe(before)
  lineageFolderReconcile.onStructureChanged()
  if (direction === 'undo') {
    await vi.waitFor(() => expect(state().needsReload).toBe(false))
    expect(await runKeyboard('undo')).toBe(true)
  } else {
    state().retrySave()
    expect(await state().awaitForwardWrite()).toBe(true)
  }
  expect(requestIds()).toEqual(direction === 'undo' ? [1, 2, 2] : [1, 1])
  expect(dbNote('fn-a')?.content).toBe(after)
  expect(storeNotes().find((n) => n.id === 'fn-a')?.content).toBe(after)
  expect(state().needsReload).toBe(false)
})

it('前置和解失败保留未派发正文，重试成功才取首号', async () => {
  api.lineage.graph.mockRejectedValueOnce(new Error('图读取失败'))
  useLineageStore.setState({ needsReload: true })
  editNote('fn-a', '甲终稿')
  expect(await state().awaitForwardWrite()).toBe(false)
  expect(state().forwardWrite?.kind).toBe('unsent')
  expect(requestIds()).toEqual([])
  expect(dbNote('fn-a')?.content).toBe('甲旧')
  api.lineage.graph.mockImplementation(async () => ({ ok: true, data: graphPayload() }))
  state().retrySave()
  expect(await state().awaitForwardWrite()).toBe(true)
  expect(requestIds()).toEqual([1])
  expect(dbNote('fn-a')?.content).toBe('甲终稿')
  expect(storeNotes().find((n) => n.id === 'fn-a')?.content).toBe('甲终稿')
})

it('未送达后 retrySave 双击单飞：原 requestId、原 unit 与载荷只补交一次', async () => {
  failNextSubmit()
  const drawn = state().drawEdge('n-a', 'n-b', DRAW)
  await save()
  expect(dbEdge(drawn.ok ? drawn.id : '')).toBeNull()
  expect(submitted).toHaveLength(1)
  const original = submitted[0]!
  holdMain()
  state().retrySave()
  state().retrySave() // 双击不得再建一个交付任务
  await vi.waitFor(() => expect(submitted).toHaveLength(2))
  releaseMain()
  await save()
  expect(submitted).toHaveLength(2)
  expect(submitted[1]).toEqual(original)
  await expect(state().awaitForwardWrite()).resolves.toBe(true)
  expect(dbEdge(drawn.ok ? drawn.id : '')).toMatchObject({ fromNode: 'n-a', toNode: 'n-b', label: '初始名' })
  expect(snap()).toMatchObject({ version: 1, past: [{ command: 'edge-draw' }] })
  expect(state().unfinalized).toBe(true)
})

it('main 已提交但回执丢失：retrySave 原号核账，DB 与历史不重复，U 保持', async () => {
  loseReceipt = true
  const drawn = state().drawEdge('n-a', 'n-b', DRAW)
  await save()
  const id = drawn.ok ? drawn.id : ''
  expect(dbEdge(id), '前提：主事务确已提交').not.toBeNull()
  expect(snap()).toMatchObject({ version: 1, past: [{ command: 'edge-draw' }] })
  const original = submitted[0]!
  state().retrySave()
  await save()
  expect(submitted, '丢回执也必须显式重试核账').toHaveLength(2)
  expect(submitted[1]).toEqual(original)
  await expect(state().awaitForwardWrite()).resolves.toBe(true)
  expect(dbEdge(id)).toMatchObject({ fromNode: 'n-a', toNode: 'n-b', label: '初始名' })
  expect(snap()).toMatchObject({ version: 1, past: [{ command: 'edge-draw' }] })
  expect(state().unfinalized).toBe(true)
})

it('unknown 在场时重画同边只是 busy 拒绝：不得隐式代发原意图或另造边', async () => {
  failNextSubmit()
  const first = state().drawEdge('n-a', 'n-b', DRAW)
  await save()
  const repeated = state().drawEdge('n-a', 'n-b', DRAW)
  expect(repeated, '重画不是重试出口').toMatchObject({ ok: false, reason: 'busy' })
  await save()
  expect(submitted).toHaveLength(1)
  expect(requestIds()).toEqual([1])
  expect(dbEdge(first.ok ? first.id : '')).toBeNull()
  expect(dbEdge(repeated.ok ? repeated.id : '')).toBeNull()
  expect(snap()).toMatchObject({ version: 0, past: [] })
})

it('已有正文 rollback：retrySave 换新 requestId，保留 noteId、expected 与正文载荷', async () => {
  bypassSql('PRAGMA query_only = ON')
  try {
    editNote('fn-a', '甲新')
    await save()
  } finally {
    bypassSql('PRAGMA query_only = OFF')
  }
  expect(dbNote('fn-a')).toMatchObject({ content: '甲旧' })
  expect(storeNotes().find((n) => n.id === 'fn-a')).toMatchObject({ content: '甲新' })
  expect(submitted).toHaveLength(1)
  const original = submitted[0]!
  state().retrySave()
  await save()
  expect(submitted, '回滚后显式重试应产生新请求').toHaveLength(2)
  const retried = submitted[1]!
  expect(retried.requestId).toBeGreaterThan(original.requestId)
  expect(retried.unit.command).toBe('floating-note-edit')
  expect(retried.unit.forward, '原 noteId、expected 和新正文完整保留').toEqual(original.unit.forward)
  await expect(state().awaitForwardWrite()).resolves.toBe(true)
  expect(dbNote('fn-a')).toMatchObject({ content: '甲新' })
  expect(snap()).toMatchObject({ version: 1, past: [{ command: 'floating-note-edit' }] })
  expect(state().unfinalized).toBe(true)
})

it('甲 unknown 后同图乙零提交零覆盖；显式重试只交付甲', async () => {
  failNextSubmit()
  editNote('fn-a', '甲新')
  await save()
  const failure = state().lastWriteError
  const original = submitted[0]!
  editNote('fn-b', '乙新')
  await save()
  expect(submitted, '前错未解决时乙不得抵 main').toHaveLength(1)
  expect(dbNote('fn-b')).toMatchObject({ content: '乙旧' })
  expect(storeNotes().find((n) => n.id === 'fn-b')).toMatchObject({ content: '乙旧' })
  expect(state().lastWriteError, '乙不得盖掉甲的失败').toBe(failure)
  expect(state().forwardWrite).toMatchObject({ kind: 'unknown', action: 'text', noteId: 'fn-a' })
  state().retrySave()
  await save()
  expect(submitted).toHaveLength(2)
  expect(submitted[1]).toEqual(original)
  expect(dbNote('fn-a')).toMatchObject({ content: '甲新' })
  expect(dbNote('fn-b')).toMatchObject({ content: '乙旧' })
  expect(forwardSubmits().map((s) => s.command)).toEqual(['floating-note-edit', 'floating-note-edit'])
})

it('失败后的空 drain 不把 unknown 覆盖成 clean，也不产生任何写', async () => {
  failNextSubmit()
  editNote('fn-a', '甲新')
  await save()
  const failure = state().lastWriteError
  await save()
  expect(state().lastWriteError, '空队列成功不得擦掉原失败').toBe(failure)
  expect(state().saveStatus).toBe('error')
  expect(state().forwardWrite).toMatchObject({ kind: 'unknown', noteId: 'fn-a' })
  expect(submitted).toHaveLength(1)
  expect(dbNote('fn-a')).toMatchObject({ content: '甲旧' })
  expect(state().unfinalized).toBe(true)
})
