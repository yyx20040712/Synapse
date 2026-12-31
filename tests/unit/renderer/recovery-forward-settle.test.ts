// @vitest-environment jsdom
/**
 * 图正向写 × 课题参与者收口。[Task 4 T3：旧文件名保留可追溯；旧恢复宿主落定步
 * （settleUnsettledWrites）与专用统计/替换提示随磁盘恢复退役，本件改用运行期实际
 * 参与者收口 settleParticipants/settleLineageEntry 与真写链、真协调器、真 SQLite。]
 * - 结构删除本人结果：收口等待已派发写落定；回滚即使末态干净，本轮仍失败，下一轮
 *   参与者收口才放行且不补发删除。
 * - 写成功后、裁决前原会话真换代（移除旧 entry 后同键重建）：旧成功不替新会话签收。
 * - 在场（挂载句柄）与离体（卸载残稿）草稿走实际收口路径；普通队列照常 drain。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  api, bypassSql, dbNode, dbNote, entryData, FOLDER, forwardSubmits, graphPayload,
  holdMain, releaseMain, seedNote, setupEdgeScope, show, snap, teardownEdgeScope
} from './w9-edge-scope-fixture'

import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import {
  noteDraftSnapshot, registerNoteDraftFlush, setNoteDraftSnapshot, unregisterNoteDraftFlush
} from '../../../src/renderer/features/lineage/lineage-note-draft'
import { runWithNoteWriteSource } from '../../../src/renderer/features/lineage/lineage-note-draft-identity'
import {
  captureParticipants, settleParticipants, type SettleOutcome
} from '../../../src/renderer/app/topic-finalize/participants'

type Kind = 'commit' | 'rollback'
const state = () => useLineageStore.getState()
const inUi = (): boolean => state().nodes.some((n) => n.id === 'n-a')
const captureAll = () => captureParticipants('default', snap().generation, true)

/** 让出微任务，直到真写链与协调器桩的异步段落定（无 React，不用 act） */
const settle = async (turns = 20): Promise<void> => {
  for (let i = 0; i < turns; i += 1) await Promise.resolve()
}

/** 发起参与者收口；replied()=它是否已返回（提交在途时必须仍为假） */
function startSettle(): { waiting: Promise<SettleOutcome>; replied: () => boolean } {
  let replied = false
  const waiting = settleParticipants(captureAll()).then((result) => {
    replied = true
    return result
  })
  return { waiting, replied: () => replied }
}

/** 发起删节点：提交停在协调器桩（holdMain），图上是乐观删除、库未变 */
async function dispatchHeldRemove(): Promise<void> {
  holdMain()
  state().removeNode('n-a')
  await settle()
  expect(forwardSubmits().map((s) => s.command)).toEqual(['remove-node'])
}

/** 放行被扣住的提交并等 body 完成。rollback=主连接只读，真实事务 rolled-back；用毕恢复可写 */
async function releaseHeld(kind: Kind, body: () => Promise<void>): Promise<void> {
  if (kind === 'rollback') bypassSql('PRAGMA query_only=ON')
  try {
    releaseMain()
    await body()
  } finally {
    if (kind === 'rollback') bypassSql('PRAGMA query_only=OFF')
  }
}

beforeEach(async () => {
  vi.clearAllMocks()
  await setupEdgeScope()
  seedNote('fn-a', '旧文')
  // 权威 keyed 读（回滚后的自动重读）：主图=真库现值
  api.lineage.graph.mockImplementation(async () => ({ ok: true as const, data: graphPayload() }))
  show()
})

afterEach(() => {
  unregisterNoteDraftFlush()
  setNoteDraftSnapshot(null)
  teardownEdgeScope()
})

describe('实际参与者收口 × 图正向写本人结果', () => {
  it.each([
    { kind: 'rollback', inDb: true, shown: true, version: 0 },
    { kind: 'commit', inDb: false, shown: false, version: 1 }
  ] as const)('结构删除 $kind：收口等待本人写结果，回滚本轮失败', async ({ kind, inDb, shown, version }) => {
    await dispatchHeldRemove()
    const { waiting, replied } = startSettle()
    await settle()
    expect(replied(), '提交在途时收口不得提前返回').toBe(false)
    let result!: SettleOutcome
    await releaseHeld(kind, async () => {
      result = await waiting
      await settle()
    })
    expect(result.ok).toBe(kind === 'commit')
    expect(result.failures.map((f) => f.kind)).toEqual(kind === 'commit' ? [] : ['lineage'])
    expect((dbNode('n-a') !== null) === inDb).toBe(true)
    expect(inUi() === shown).toBe(true)
    expect(snap().version).toBe(version)
    expect(entryData(FOLDER).forwardWrite).toBeNull()
    expect(entryData(FOLDER).needsReload).toBe(false)
    expect(entryData(FOLDER).queue).toEqual([])
    expect(entryData(FOLDER).inflight).toBeNull()
    expect(forwardSubmits()).toHaveLength(1)
  })

  it('回滚后下一轮：参与者收口正常放行，不补发删除', async () => {
    await dispatchHeldRemove()
    const first = startSettle()
    let firstResult!: SettleOutcome
    await releaseHeld('rollback', async () => {
      firstResult = await first.waiting
      await settle()
    })
    expect(firstResult.ok).toBe(false)
    const second = await settleParticipants(captureAll())
    expect(second).toMatchObject({ ok: true, failures: [] })
    expect(forwardSubmits()).toHaveLength(1)
    expect(dbNode('n-a') !== null).toBe(true)
    expect(inUi()).toBe(true)
    expect(snap().version).toBe(0)
  })

  it('等到的写成功后、裁决前原会话已换代：它的成功不替新会话放行', async () => {
    await dispatchHeldRemove()
    const generation = state().sessionGeneration
    const capture = captureAll()
    const forward = state().awaitForwardWrite()
    // 本笔成功一落定就同图真换代（移除旧 entry 后同键重建），先于参与者收口的裁决
    void forward.then(() => {
      lineageRegistry.remove(FOLDER)
      show()
    })
    let replied = false
    const settling = settleParticipants(capture).then((result) => {
      replied = true
      return result
    })
    await settle()
    expect(replied, '提交在途时收口不得提前返回').toBe(false)
    let result!: SettleOutcome
    await releaseHeld('commit', async () => {
      result = await settling
      await settle()
    })
    expect(state().sessionGeneration === generation).toBe(false)
    expect(dbNode('n-a') === null).toBe(true)
    expect(result.ok).toBe(false)
    expect(entryData(FOLDER).forwardWrite).toBeNull()
  })
})

describe('实际参与者收口 × 草稿与普通队列', () => {
  it('编辑器已卸载的单份残稿：经内部 settle 落库并清内存稿', async () => {
    setNoteDraftSnapshot({ noteId: 'fn-a', text: '残稿新文' })
    const result = await settleParticipants(captureAll())
    expect(result).toMatchObject({ ok: true, failures: [] })
    expect(dbNote('fn-a')?.content).toBe('残稿新文')
    expect(noteDraftSnapshot() === null).toBe(true)
  })

  it('编辑器在场的草稿：参与者收口等在途提交成功后才放行', async () => {
    registerNoteDraftFlush(() => {
      runWithNoteWriteSource({ source: 'user' }, () => { state().updateFloatingNote('fn-a', { content: '草稿新文' }) })
    })
    setNoteDraftSnapshot({ noteId: 'fn-a', text: '草稿新文' })
    holdMain()
    const { waiting, replied } = startSettle()
    await settle()
    expect(replied(), '草稿提交在途时收口不得提前返回').toBe(false)
    expect(forwardSubmits().map((s) => s.command)).toEqual(['floating-note-edit'])
    releaseMain()
    await expect(waiting).resolves.toMatchObject({ ok: true, failures: [] })
    expect(dbNote('fn-a')?.content).toBe('草稿新文')
    expect(noteDraftSnapshot() === null).toBe(true)
  })

  it('普通队列：参与者收口 drain 实际落库', async () => {
    seedNote('fn-b', '乙旧')
    show()
    // 未标来源的笔记写=既有队列路径（不进正向写槽）
    state().updateFloatingNote('fn-a', { content: '队列甲' })
    state().updateFloatingNote('fn-b', { content: '队列乙' })
    expect(entryData(FOLDER).queue.length).toBe(2)
    expect(entryData(FOLDER).forwardWrite).toBeNull()
    const result = await settleParticipants(captureAll())
    expect(result).toMatchObject({ ok: true, failures: [] })
    expect(entryData(FOLDER).queue).toEqual([])
    expect(dbNote('fn-a')?.content).toBe('队列甲')
    expect(dbNote('fn-b')?.content).toBe('队列乙')
  })
})
