// @vitest-environment jsdom
/**
 * W11 片 M：64 项长载荷下的 renderer 引用归属量测（真 main 链——真实 SQLite＋
 * 真实 W1 协调器经隔离桥桩，夹具单源=w4-isolation-fixture；与片 E 同装配）。
 * 边界申报：jsdom 无法测 renderer 进程 heapUsed/RSS——本件以「对象归属量测」
 * 替代：满额截深多轮下断言①死镜像（removed 重挂镜像）逐轮摘除、②关联注册表
 * 总量不随轮线性增长、③活镜像与活关联保留（对照应活）、④迟到局部派发零重挂
 * 请求（逐轮）。真进程 RSS 属主控后续真窗档。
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
import {
  prepareTopicAnnotationCreate,
  submitPreparedTopicAnnotationCreate,
  syncSnapshot
} from '../../../src/renderer/shared/history/topic-history-client'
import type { AnnotationInput } from '../../../src/shared/models/annotation'
import type { TopicHistoryUnit } from '../../../src/shared/history/topic-contract'
import {
  dispatchCommentSave,
  resetCommentIsolationForTests
} from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import {
  dispatchCommentTextReconcile,
  listCommentAssociationUnitIds
} from '../../../src/renderer/features/reader/interact/annotation-comment-reconcile'
import {
  listNoteAssociationUnitIds,
  pruneDeadNoteAssociationMirrors,
  recordNoteUnitAssociation,
  resetNoteAssociationsForTests
} from '../../../src/renderer/features/notes/notes-topic-reconcile'

let submitCommands: string[] = []
const workspaceRef = { current: 'default' }

/** 截深不删业务行对照：每轮镜像条目的 comment 保存值（互异标记——唯一标记量测） */
const roundMarker = (round: number): string => `round-${round}-marker`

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

beforeEach(() => {
  makeApiStub({})
  submitCommands = []
  setupW4IsolationFixture({
    workspaceRef,
    submitCalls: () => [],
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

/** 一轮「登记→局部撤销成镜像→满额挤出锚→权威刷新摘除」旅程。返回本轮
 *  comment-save 单元 id（唯一标记）。桥桩 submitCommands 记录全部提交命令。 */
async function runRound(round: number): Promise<string> {
  // ① 首笔 create 占位（作为本轮 save 单元的重挂锚）
  const anchor = await prepareTopicAnnotationCreate({
    workspaceId: 'default', paperId, originInstance: 'tab-load', annotation: draftInput(`anchor-${round}`)
  })
  if (!anchor.done) throw new Error('prepare 失败')
  const anchorOutcome = await submitPreparedTopicAnnotationCreate(anchor.prepared)
  expect(anchorOutcome.done).toBe(true)
  const anchorUnitId = anchor.prepared.unitId
  // ② comment 保存登记关联（单元在 past；前后值互异标记）
  const row = insertAnnotation(`A-${round}`)
  seedStoreRow(row)
  const saved = await dispatchCommentSave({ annotation: row, comment: roundMarker(round), isGenerationCurrent: () => true })
  expect((saved as { ok: boolean }).ok).toBe(true)
  // 上一轮终态已清空注册表——本轮 save 恰登记一条
  const associations = listCommentAssociationUnitIds()
  expect(associations).toHaveLength(1)
  const saveUnitId = associations[0]!
  expect(saveUnitId).not.toBe(anchorUnitId)
  // ③ 活镜像保留对照：权威刷新（未截深）不动活关联
  await syncSnapshot()
  expect(listCommentAssociationUnitIds()).toContain(saveUnitId)
  // ④ 局部撤销恰一次落库后和解完全抵消→removed 重挂镜像（锚=本轮 create）
  const undoneAt = '2026-02-01T00:00:00.000Z'
  repos.annotations.update({ ...row, comment: `A-${round}`, updatedAt: undoneAt })
  dispatchCommentTextReconcile({
    annotationId: row.id,
    paperId,
    direction: 'undo',
    reversedFrom: roundMarker(round),
    actualEndRow: { ...row, comment: `A-${round}`, updatedAt: undoneAt }
  })
  await new Promise((resolve) => setTimeout(resolve, 0))
  // ⑤ 满额挤出本轮锚：64 笔真实后续提交（栈恒 64——锚必然掉出有效历史）
  for (let i = 0; i < 64; i += 1) {
    const next = await prepareTopicAnnotationCreate({
      workspaceId: 'default', paperId, originInstance: 'tab-load', annotation: draftInput(`bulk-${round}-${i}`)
    })
    if (!next.done) throw new Error('prepare 失败')
    const outcome = await submitPreparedTopicAnnotationCreate(next.prepared)
    expect(outcome.done).toBe(true)
  }
  const snap = coordinator.getSnapshot(generation)
  expect(snap.past.length + snap.future.length).toBe(64)
  expect(snap.past.some((unit) => unit.unitId === anchorUnitId)).toBe(false)
  return saveUnitId
}

describe('W11 片 M 满额截深多轮的 renderer 引用归属（真 main 链）', () => {
  it('三轮满额：死镜像逐轮摘除、关联注册表不随轮增长、迟到局部派发零重挂请求', async () => {
    const seenSaveUnitIds: string[] = []
    const registrySizes: number[] = []
    for (let round = 1; round <= 3; round += 1) {
      submitCommands = []
      const saveUnitId = await runRound(round)
      seenSaveUnitIds.push(saveUnitId)
      // 满额挤出后权威刷新（显式拉取点派发死镜像清理）
      await syncSnapshot()
      const after = listCommentAssociationUnitIds()
      registrySizes.push(after.length)
      // 本轮（及此前各轮）镜像均已摘除——注册表不随轮累积
      for (const stale of seenSaveUnitIds) {
        expect(after).not.toContain(stale)
      }
      // 截深不删业务行：本轮锚行仍在库（对照 DB 权威）
      const anchorRow = repos.annotations.listByPaper(paperId).find((item) => item.quoteText === `anchor-${round}`)
      expect(anchorRow).toBeDefined()
      // 本轮自身的局部撤销和解恰派发一次（正向对照），迟到派发前清点
      expect(submitCommands).toContain('reconcile')
      submitCommands = []
      const row = repos.annotations.listByPaper(paperId).find((item) => item.comment === `A-${round}`)
      if (row !== undefined) {
        const redoneAt = '2026-02-02T00:00:00.000Z'
        repos.annotations.update({ ...row, comment: roundMarker(round), updatedAt: redoneAt })
        dispatchCommentTextReconcile({
          annotationId: row.id,
          paperId,
          direction: 'redo',
          reversedFrom: `A-${round}`,
          actualEndRow: { ...row, comment: roundMarker(round), updatedAt: redoneAt }
        })
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(submitCommands).not.toContain('reconcile')
      }
    }
    // 三轮终态：注册表总量不随轮线性增长（每轮终态=0 条）
    expect(registrySizes).toEqual([0, 0, 0])
  })

  it('未满额对照：锚在权威快照内时活镜像保留（应活仍活）', async () => {
    const row = insertAnnotation('live-A')
    seedStoreRow(row)
    const saved = await dispatchCommentSave({ annotation: row, comment: 'live-B', isGenerationCurrent: () => true })
    expect((saved as { ok: boolean }).ok).toBe(true)
    await syncSnapshot()
    expect(listCommentAssociationUnitIds()).toHaveLength(1)
    // 再刷新（无截深）——活关联不动
    await syncSnapshot()
    expect(listCommentAssociationUnitIds()).toHaveLength(1)
    const snap = coordinator.getSnapshot(generation)
    expect(snap.past.some((unit) => listCommentAssociationUnitIds().includes(unit.unitId))).toBe(true)
  })
})

describe('W11 片 M notes 关联满额清理（纯函数面，多轮）', () => {
  const noteSaveUnit = (unitId: string): TopicHistoryUnit => {
    const note = {
      id: `note-${unitId}`,
      paperId,
      contentMd: `总评-${unitId}`,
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

  function snapshotWith(units: TopicHistoryUnit[], version = units.length) {
    return {
      status: 'active' as const, generation, version,
      past: units, future: [],
      currentGeneration: generation, currentVersion: version
    }
  }

  it('四轮登记→逐轮裁剪：注册表大小=快照内单元数，被截轮次不残留', () => {
    const seen: string[] = []
    const sizes: number[] = []
    for (let round = 1; round <= 4; round += 1) {
      const live = noteSaveUnit(`note-live-r${round}`)
      const dead = noteSaveUnit(`note-dead-r${round}`)
      seen.push(dead.unitId)
      recordNoteUnitAssociation(paperId, live, round * 10)
      recordNoteUnitAssociation(paperId, dead, round * 10 + 1)
      // 权威快照只含 live（dead 已被容量截断）：dead 整条移除、live 保留
      pruneDeadNoteAssociationMirrors(snapshotWith([live]))
      const after = listNoteAssociationUnitIds()
      sizes.push(after.length)
      for (const stale of seen) expect(after).not.toContain(stale)
      expect(after).toContain(live.unitId)
      // 下一轮把本轮 live 也挤出（快照不含它）——验证逐轮不残留
      pruneDeadNoteAssociationMirrors(snapshotWith([]))
      expect(listNoteAssociationUnitIds()).toHaveLength(0)
    }
    expect(sizes).toEqual([1, 1, 1, 1])
  })
})
