// @vitest-environment jsdom
/**
 * T6.3-N（F-UNDOHIST-02 尾项）：无前驱首写的 ensure-session 等待窗 × 结构换代。
 *
 * 缺陷（修复前的顺序）：写体的权威代际复查只在有未决前驱时执行；无前驱的首写
 * 经 ensureTopicHistorySession 的惰性 start()（真实 IPC 往返）等待，结构事件可
 * 在窗内推进权威代际。旧任务放行后仍按当前代会话取号并提交——迟到回执的禁结
 * 算撤不回已发生的提交、物理写与历史单元（INV-196：旧任务即使业务正文相同也
 * 不提交）。
 *
 * 交错（真实面板、真实工具栏保存钮、真实协调器与迁移 SQLite；世界=
 * reader-note-reconcile-world；start 栅栏=w4-comment-isolation-selection RR1
 * 模式、权威重读扣住=reader-note-prior-epoch 模式）：首次惰性 start() 在桥上
 * 被扣住 → 经生产结构协调入口 reconcileReaderStructure 推进权威代际（权威重读
 * 扣住未返回）→ 放行绑定 → 过期写落定：零提交、零物理写、零历史、零未决意图，
 * 已绑定会话 nextRequestId 仍为 1；草稿与待存保留、savedAt 没推进、无本轮实际
 * 写失败。权威重读返回（缺行=成功开放）后，既有显式保存以首号 1 恰一次写入、
 * 一条历史。对照格：同一 start 栅栏不推进代际，放行后首写正常提交结算——证明
 * 拦下旧任务的是代际推进而非栅栏本身。
 *
 * 断言顺序沿用 reader-note-reconcile-assert 约定：先业务事实，再确认水位与
 * 未决意图，最后请求号序列。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

// 结构协调入口的前置读（annotations）；notes.get/save 由世界件桩到真实库
const listAnnotations = vi.fn(async () => ({ ok: true as const, data: [] }))
makeApiStub({ reader: { listAnnotations } })

import {
  IDLE,
  beginNoteWorld,
  createNoteWorld,
  endNoteWorld,
  notesGet,
  notesSave,
  type NoteWorld
} from './reader-note-reconcile-world'
import { expectClosed, settleAfterClick, typeUntilIdle } from './reader-note-reconcile-assert'
import { repos } from '../../utils/w4-isolation-fixture'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { noteAuthorityReading } from '../../../src/renderer/features/notes/notes-authority'
import { resetNotesAuthoritativeLoadForTests } from '../../../src/renderer/features/notes/notes-authoritative-load'
import { reconcileReaderStructure, resetReaderStructureReconcileForTests } from '../../../src/renderer/features/reader/state/reader-structure-reconcile'
import { currentReaderAuthorityEpoch } from '../../../src/renderer/shared/history/reader-history-backend'
import { peekTopicHistorySession } from '../../../src/renderer/shared/history/topic-history-client'
import { beginStrictWriteRound, endWriteRound, writeFailedInRound } from '../../../src/renderer/shared/history/write-round'

const FIRST = '总评-首写换代'

let world: NoteWorld
/** 用例内扣住的调用：收尾统一放行（用例中途失败不留悬挂的权威重读或 start）。 */
const releases: Array<() => void> = []

beforeEach(async () => {
  await beginNoteWorld()
  resetReaderStructureReconcileForTests()
  resetNotesAuthoritativeLoadForTests()
})

afterEach(async () => {
  for (const release of releases) release()
  releases.length = 0
  await endNoteWorld()
  resetReaderStructureReconcileForTests()
  resetNotesAuthoritativeLoadForTests()
})

/** 扣住世界 notes.get 桩的下一次调用（结构协调的权威重读）；release 时读库返回真实行。 */
function holdAuthorityRead(paperId: string): () => void {
  let release: (() => void) | undefined
  notesGet.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve({ ok: true as const, data: repos.notes.findByPaper(paperId) })
      })
  )
  const releaseOnce = (): void => release?.()
  releases.push(releaseOnce)
  return releaseOnce
}

/** 扣住首次惰性 start()（w4-selection RR1 栅栏模式）；release 后原样放行真实 start。 */
function holdStart(): { release: () => void; spy: MockInstance } {
  const bridge = window.apiHistoryIsolation!
  const originalStart = bridge.start.bind(bridge)
  let release: (() => void) | undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const spy = vi.spyOn(bridge, 'start').mockImplementation(async () => {
    await gate
    return originalStart()
  })
  const releaseOnce = (): void => release?.()
  releases.push(releaseOnce)
  return { release: releaseOnce, spy }
}

describe('T6.3-N：无前驱首写的 ensure-session 等待窗 × 结构换代', () => {
  it('等待窗内权威代际推进：过期落定零提交，nextRequestId 仍 1；权威读完成后显式重试首号 1 恰一次写入', async () => {
    const paperId = 'p-first-epoch'
    world = createNoteWorld({})
    const { release: releaseStart, spy: startSpy } = holdStart()
    // 首写派发：写体进入无前驱分支，惰性 start() 被栅栏扣住（会话尚未绑定）
    await typeUntilIdle(world, paperId, FIRST)
    // 严格轮起点在派发之前取：此后本篇若记实际写失败即属本轮
    const round = beginStrictWriteRound([{ workspaceId: 'default', paperId, instanceId: `tab-${paperId}` }])
    await world.pass(IDLE + 1)
    expect(startSpy).toHaveBeenCalledTimes(1)
    expect(peekTopicHistorySession()).toBeNull()
    expect(useNotesStore.getState().noteByPaper[paperId]?.saving).toBe(true)
    const epochAtAcceptance = currentReaderAuthorityEpoch()
    // 结构事件：生产协调入口推进权威代际；权威重读扣住未返回
    const land = holdAuthorityRead(paperId)
    let reconciling: Promise<void> = Promise.resolve()
    act(() => {
      reconciling = reconcileReaderStructure()
    })
    await world.pass(0)
    expect(listAnnotations).toHaveBeenCalledTimes(1)
    expect(currentReaderAuthorityEpoch()).toBe(epochAtAcceptance + 1)
    expect(noteAuthorityReading(paperId)).toBe(true)
    // 放行绑定：过期写按统一复查落定
    releaseStart()
    await world.pass(0)
    const mid = world.sample(paperId)
    const draft = useNotesStore.getState().noteByPaper[paperId]
    endWriteRound(round)
    expect({
      // 已绑定会话未取号：首号仍是 1
      nextRequestId: peekTopicHistorySession()?.nextRequestId ?? null,
      // 零提交、零物理写、零历史、零未决意图
      submits: world.log.noteSubmits.length,
      writes: mid.writes,
      past: mid.past,
      rendererUnsettled: mid.rendererUnsettled,
      // 草稿与待存保留、savedAt 没推进
      draft: draft?.contentMd,
      pending: draft?.pending,
      saving: draft?.saving,
      savedAt: draft?.savedAt,
      // 过期不是写失败：本轮没有伪记
      failedThisRound: writeFailedInRound(round, paperId)
    }).toEqual({
      nextRequestId: 1,
      submits: 0,
      writes: 0,
      past: 0,
      rendererUnsettled: false,
      draft: FIRST,
      pending: true,
      saving: false,
      savedAt: null,
      failedThisRound: false
    })
    // 权威重读返回：缺行=成功开放；草稿保留为待写
    await act(async () => {
      land()
      await reconciling
    })
    await world.pass(0)
    const landed = world.sample(paperId)
    expect({ dbText: landed.dbText, writes: landed.writes, past: landed.past }).toEqual({ dbText: null, writes: 0, past: 0 })
    // 下一次独立操作（显式保存）以新代际重新起步：首号 1 恰一次提交、恰一次
    // 实际写、一条历史
    world.saveClick()
    await settleAfterClick(world)
    const saved = world.sample(paperId)
    expect(world.log.noteSubmits).toEqual([1])
    expect([saved.writeState, saved.display]).toEqual(['saved', ''])
    expect({ pending: saved.pending, failed: saved.failed, dbText: saved.dbText, writes: saved.writes, past: saved.past }).toEqual({
      pending: false,
      failed: false,
      dbText: FIRST,
      writes: 1,
      past: 1
    })
    expect(saved.ack).toBe(saved.maxSent)
    expect(notesSave).not.toHaveBeenCalled()
    expect(peekTopicHistorySession()?.nextRequestId).toBe(2)
    const outcome = await world.finalize()
    expect(outcome.outcome).toBe('success')
    expect(world.sample(paperId).past).toBe(0)
  })

  it('同代对照：start 栅栏只扣等待，放行后首写正常提交结算', async () => {
    const paperId = 'p-first-epoch-control'
    world = createNoteWorld({})
    const { release: releaseStart, spy: startSpy } = holdStart()
    await typeUntilIdle(world, paperId, FIRST)
    await world.pass(IDLE + 1)
    expect(startSpy).toHaveBeenCalledTimes(1)
    expect(peekTopicHistorySession()).toBeNull()
    expect(useNotesStore.getState().noteByPaper[paperId]?.saving).toBe(true)
    // 不推进代际：放行后首写按首号 1 正常落定
    releaseStart()
    await world.pass(0)
    expect(world.log.noteSubmits).toEqual([1])
    expect(peekTopicHistorySession()?.nextRequestId).toBe(2)
    // 终态闭环（断言助手单源）：显示、库值、物理写、业务历史、确认水位与定稿
    await settleAfterClick(world)
    await expectClosed(world, paperId, FIRST)
  })
})
