// @vitest-environment jsdom
/**
 * W11 片 E：截深、迟到回显与关联释放。真实 SQLite＋真实 W1 协调器（含片 K
 * 容量截断）经隔离桥桩（夹具单源=w4-isolation-fixture）：
 * 1) 真实 main 截深（非传输模拟档）：首笔 create 已落库、64 笔后顶被截——迟到
 *    回显仍按当前权威行回显（不判 null），行仍在库但历史不可再撤；
 * 2) 对照：A 真已撤销→判空不复活；A 已重建（新 UUID）→旧 id 不复活；
 * 3) 权威行读失败→保未确认（failure，不伪造已撤销终态）；
 * 4) 截深后 renderer 关联死镜像清理：锚被截的 removed 重挂镜像随权威快照刷新
 *    摘除（迟到局部派发零重挂请求），活镜像与活关联保留；
 * 5) notes 关联同型清理（纯函数面）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))

import { makeApiStub } from '../../utils/api-client-mock'
import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  paperId,
  repos,
  generation,
  coordinator,
  insertAnnotation,
  seedStoreRow
} from '../../utils/w4-isolation-fixture'
// [T6.3-B 旧合约补接线] 直接构造逆向请求的信封来源 C 读取口（夹具已核 store 现值）
import { currentFixtureFolder } from '../../utils/renderer-fixture-folder'
import {
  prepareTopicAnnotationCreate,
  submitPreparedTopicAnnotationCreate,
  syncSnapshot
} from '../../../src/renderer/shared/history/topic-history-client'
import type { AnnotationInput } from '../../../src/shared/models/annotation'
import type { TopicHistorySnapshot, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'
import {
  dispatchCommentSave,
  resetCommentIsolationForTests
} from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import { dispatchCommentTextReconcile, listCommentAssociationUnitIds } from '../../../src/renderer/features/reader/interact/annotation-comment-reconcile'
import {
  listNoteAssociationUnitIds,
  pruneDeadNoteAssociationMirrors,
  recordNoteUnitAssociation,
  resetNoteAssociationsForTests
} from '../../../src/renderer/features/notes/notes-topic-reconcile'

let submitCalls: number[] = []
let submitCommands: string[] = []
const workspaceRef = { current: 'default' }

function draftInput(quote: string): AnnotationInput {
  return {
    page: 0,
    kind: 'highlight',
    color: 'yellow',
    quoteText: quote,
    prefixText: '',
    suffixText: '',
    startOffset: 0,
    endOffset: 1,
    rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }],
    comment: ''
  }
}

/** 扣住指定请求号的「已提交」响应（main 已真实提交、renderer 未收到回执）——
 *  迟到回显窗的真实构造（w9 B3 同型包装）。committed=main 侧已提交信号（后续
 *  直接 coordinator 调用必须排在其后）。 */
async function holdEchoResponse(requestId: number): Promise<{ release: () => void; committed: Promise<void> }> {
  const bridge = window.apiHistoryIsolation!
  const inner = bridge.submit.bind(bridge)
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  let releaseCommitted!: () => void
  const committed = new Promise<void>((resolve) => { releaseCommitted = resolve })
  window.apiHistoryIsolation = {
    ...bridge,
    submit: async (req: { generation: string; request: { requestId: number } }) => {
      const result = await inner(req as never)
      releaseCommitted()
      if (req.request.requestId === requestId) await gate
      return result
    }
  } as typeof bridge
  return { release, committed }
}

beforeEach(() => {
  makeApiStub({})
  submitCalls = []
  submitCommands = []
  setupW4IsolationFixture({
    workspaceRef,
    submitCalls: () => submitCalls,
    submitCommands: () => submitCommands,
    submitGate: () => null,
    failRequestIds: () => new Set()
  })
  ;(window as unknown as Record<string, unknown>).api = {
    reader: {
      listAnnotations: async () => ({ ok: true as const, data: repos.annotations.listByPaper(paperId) })
    }
  }
})

afterEach(() => {
  resetCommentIsolationForTests()
  resetNoteAssociationsForTests()
  delete (window as unknown as Record<string, unknown>).api
  teardownW4IsolationFixture()
})

describe('W11 片 E 截深与迟到回显（真实 main 截断）', () => {
  it('首笔已落库、64 笔后顶被截：迟到回显按当前权威行回显，行在库且不可再撤', async () => {
    const prepared = await prepareTopicAnnotationCreate({
      workspaceId: 'default', paperId, originInstance: 'tab-cap', annotation: draftInput('first-visible')
    })
    if (!prepared.done) throw new Error('prepare 失败')
    const echoGate = await holdEchoResponse(prepared.prepared.request.request.requestId)
    const pending = submitPreparedTopicAnnotationCreate(prepared.prepared)
    await echoGate.committed
    // 64 笔真实后续提交（main 容量裁决把首笔挤出有效历史）
    for (let i = 0; i < 64; i += 1) {
      const next = await prepareTopicAnnotationCreate({
        workspaceId: 'default', paperId, originInstance: 'tab-cap', annotation: draftInput(`bulk-${i}`)
      })
      if (!next.done) throw new Error('prepare 失败')
      const outcome = await submitPreparedTopicAnnotationCreate(next.prepared)
      expect(outcome.done).toBe(true)
    }
    await syncSnapshot()
    const snap = coordinator.getSnapshot(generation)
    expect(snap.past.length + snap.future.length).toBe(64)
    expect(snap.past.some((unit) => unit.unitId === prepared.prepared.unitId)).toBe(false)
    echoGate.release()
    const outcome = await pending
    expect(outcome.done).toBe(true)
    if (!outcome.done) return
    // 截深不删业务行：65 行都在；迟到回显=当前权威行（不判 null）
    expect(repos.annotations.listByPaper(paperId)).toHaveLength(65)
    expect(outcome.annotation).not.toBeNull()
    const firstRow = repos.annotations.listByPaper(paperId).find((row) => row.quoteText === 'first-visible')
    expect(firstRow).toBeDefined()
    expect(outcome.annotation?.id).toBe(firstRow!.id)
    expect(outcome.annotation?.quoteText).toBe('first-visible')
  })

  it('对照：迟到窗内 A 真已撤销（行已删）——判空不复活', async () => {
    const prepared = await prepareTopicAnnotationCreate({
      workspaceId: 'default', paperId, originInstance: 'tab-cap', annotation: draftInput('undone-row')
    })
    if (!prepared.done) throw new Error('prepare 失败')
    const echoGate = await holdEchoResponse(prepared.prepared.request.request.requestId)
    const pending = submitPreparedTopicAnnotationCreate(prepared.prepared)
    await echoGate.committed
    const undone = await coordinator.submit(generation, {
      requestId: 200,
      direction: 'undo',
      expectedUnitId: prepared.prepared.unitId,
      expectedHistoryVersion: 1,
      // [T6.3-B] 直接构造的逆向请求补信封来源 C（实例=原正向冻结实例不改签）
      originInstance: 'tab-cap',
      source: currentFixtureFolder()
    })
    expect(undone.status, `undo reason=${undone.reason ?? 'n/a'}`).toBe('committed')
    expect(repos.annotations.listByPaper(paperId)).toHaveLength(0)
    await syncSnapshot()
    echoGate.release()
    const outcome = await pending
    expect(outcome.done).toBe(true)
    if (!outcome.done) return
    expect(outcome.annotation).toBeNull()
  })

  it('对照：A 已重建（新 UUID）——迟到回显不复活旧 id 也不认领新行', async () => {
    const prepared = await prepareTopicAnnotationCreate({
      workspaceId: 'default', paperId, originInstance: 'tab-cap', annotation: draftInput('rebuilt-base')
    })
    if (!prepared.done) throw new Error('prepare 失败')
    const echoGate = await holdEchoResponse(prepared.prepared.request.request.requestId)
    const pending = submitPreparedTopicAnnotationCreate(prepared.prepared)
    await echoGate.committed
    const undone = await coordinator.submit(generation, {
      requestId: 200,
      direction: 'undo',
      expectedUnitId: prepared.prepared.unitId,
      expectedHistoryVersion: 1,
      // [T6.3-B] 直接构造的逆向请求补信封来源 C（实例=原正向冻结实例不改签）
      originInstance: 'tab-cap',
      source: currentFixtureFolder()
    })
    expect(undone.status, `undo reason=${undone.reason ?? 'n/a'}`).toBe('committed')
    const rebuilt = repos.annotations.insert(paperId, draftInput('rebuilt-new'))
    await syncSnapshot()
    echoGate.release()
    const outcome = await pending
    expect(outcome.done).toBe(true)
    if (!outcome.done) return
    expect(outcome.annotation).toBeNull()
    expect(repos.annotations.findById(rebuilt.id)).not.toBeNull()
  })

  it('权威行读失败：保未确认（failure，不伪造已撤销判空）', async () => {
    const prepared = await prepareTopicAnnotationCreate({
      workspaceId: 'default', paperId, originInstance: 'tab-cap', annotation: draftInput('unreadable-row')
    })
    if (!prepared.done) throw new Error('prepare 失败')
    const echoGate = await holdEchoResponse(prepared.prepared.request.request.requestId)
    const pending = submitPreparedTopicAnnotationCreate(prepared.prepared)
    await echoGate.committed
    // 挤出有效历史（截深窗）后权威行读面故障
    for (let i = 0; i < 64; i += 1) {
      const next = await prepareTopicAnnotationCreate({
        workspaceId: 'default', paperId, originInstance: 'tab-cap', annotation: draftInput(`bulk2-${i}`)
      })
      if (!next.done) throw new Error('prepare 失败')
      await submitPreparedTopicAnnotationCreate(next.prepared)
    }
    await syncSnapshot()
    ;(window as unknown as Record<string, unknown>).api = {
      reader: { listAnnotations: async () => { throw new Error('读失败') } }
    }
    echoGate.release()
    const outcome = await pending
    expect(outcome.done).toBe(false)
    if (outcome.done) return
    expect(outcome.reason).toBe('unavailable')
    expect(outcome.detail).toBe('echo-authority-row-unreadable')
  })
})

describe('W11 片 E 关联死镜像清理（真实截深驱动）', () => {
  it('锚被截的 removed 重挂镜像随快照刷新摘除；迟到局部派发零重挂请求', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    // 首笔 create（占 past[0]，作为后续 save 单元的重挂锚）
    const anchorPrepare = await prepareTopicAnnotationCreate({
      workspaceId: 'default', paperId, originInstance: 'tab-cap', annotation: draftInput('anchor-row')
    })
    if (!anchorPrepare.done) throw new Error('prepare 失败')
    expect((await submitPreparedTopicAnnotationCreate(anchorPrepare.prepared)).done).toBe(true)
    const anchorUnitId = anchorPrepare.prepared.unitId
    // comment 保存登记关联（unit 在 past，anchor=create 单元）
    const saved = await dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true })
    expect((saved as { ok: boolean }).ok).toBe(true)
    expect(listCommentAssociationUnitIds()).toHaveLength(1)
    // 局部撤销 B→A：恰一次落库后和解完全抵消→removed 重挂镜像（锚=首笔 create）
    repos.annotations.update({ ...row, comment: 'A', updatedAt: '2026-02-01T00:00:00.000Z' })
    dispatchCommentTextReconcile({
      annotationId: row.id,
      paperId,
      direction: 'undo',
      reversedFrom: 'B',
      actualEndRow: { ...row, comment: 'A', updatedAt: '2026-02-01T00:00:00.000Z' }
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(listCommentAssociationUnitIds()).toHaveLength(1)
    // 64 笔新提交把锚（最老身份）挤出有效历史
    for (let i = 0; i < 64; i += 1) {
      const next = await prepareTopicAnnotationCreate({
        workspaceId: 'default', paperId, originInstance: 'tab-cap', annotation: draftInput(`bulk3-${i}`)
      })
      if (!next.done) throw new Error('prepare 失败')
      await submitPreparedTopicAnnotationCreate(next.prepared)
    }
    const snap = coordinator.getSnapshot(generation)
    expect(snap.past.length + snap.future.length).toBe(64)
    expect(snap.past.some((unit) => unit.unitId === anchorUnitId)).toBe(false)
    // 权威快照刷新（syncSnapshot 内派发清理）：死镜像摘除
    await syncSnapshot()
    expect(listCommentAssociationUnitIds()).toHaveLength(0)
    // 迟到局部重做派发：关联已清，零重挂/零和解请求
    submitCommands = []
    dispatchCommentTextReconcile({
      annotationId: row.id,
      paperId,
      direction: 'redo',
      reversedFrom: 'B',
      actualEndRow: { ...row, comment: 'B', updatedAt: '2026-02-02T00:00:00.000Z' }
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(submitCommands).not.toContain('reconcile')
  })

  it('活镜像保留：锚仍在权威快照（未截深）时清理不动活关联', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    const saved = await dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true })
    expect((saved as { ok: boolean }).ok).toBe(true)
    await syncSnapshot()
    expect(listCommentAssociationUnitIds()).toHaveLength(1)
    const snap = coordinator.getSnapshot(generation)
    expect(snap.past.length).toBe(1)
    // 再刷新（无截深）——活关联不动
    await syncSnapshot()
    expect(listCommentAssociationUnitIds()).toHaveLength(1)
  })
})

describe('W11 片 E notes 关联清理（纯函数面）', () => {
  const noteSaveUnit = (unitId: string): TopicHistoryUnit => {
    const note = {
      id: `note-${unitId}`,
      paperId,
      contentMd: '总评正文',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z'
    }
    return {
      unitId,
      domain: 'reader',
      scopeId: [paperId],
      command: 'paper-note-save',
      forward: { kind: 'paper-note-save', workspaceId: 'default', paperId, before: null, after: note },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    }
  }

  function snapshotWith(units: TopicHistoryUnit[], version = units.length): TopicHistorySnapshot {
    return {
      status: 'active', generation, version,
      past: units, future: [],
      currentGeneration: generation, currentVersion: version
    }
  }

  it('单元在权威快照：活关联保留；单元缺席（截深/清除）：整条移除', () => {
    const live = noteSaveUnit('note-live')
    const dead = noteSaveUnit('note-dead')
    recordNoteUnitAssociation(paperId, live, 1)
    recordNoteUnitAssociation(paperId, dead, 2)
    // 权威快照只含 live：dead 被移除、live 保留
    pruneDeadNoteAssociationMirrors(snapshotWith([live]))
    expect(listNoteAssociationUnitIds()).toEqual(['note-live'])
    // live 缺席快照（截深/边界清除）：整条移除
    pruneDeadNoteAssociationMirrors(snapshotWith([dead]))
    expect(listNoteAssociationUnitIds()).toEqual([])
  })
})
