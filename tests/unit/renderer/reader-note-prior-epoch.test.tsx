// @vitest-environment jsdom
/**
 * L3b-r3 返工 1（独立审核 I-1）：前驱核实/复领期间结构换代。
 *
 * 缺陷（修复前的顺序）：写体只在入口核对接纳刻权威代际；同篇有未决原请求时，
 * 原号核实（取消桥）与已提交后的复领（提交桥）是异步窗口。结构事件在窗口内
 * 推进权威代际后，旧前驱仍先回显——把旧代行记成当前代权威行、推进因果基线与
 * savedAt——再为已过期的操作分配并提交后继请求；返回后的代际复查撤不回这些
 * 副作用。
 *
 * 交错两格（真实面板、真实工具栏保存钮、真实协调器与迁移 SQLite；世界=
 * reader-note-reconcile-world）：原请求两次未取得回执 → 续写新修订 → 空闲写的
 * 核实/复领在桥上被扣住 → 经生产结构协调入口 reconcileReaderStructure 推进
 * 权威代际（权威重读扣住未返回：放行后若有 savedAt 推进或当前代权威行，只可能
 * 来自旧前驱的回显）→ 放行 → 权威重读返回 → 下一次显式保存。
 * - 已提交后复领：原请求已提交、回执丢失；扣住的是复领。
 * - 未达后核实：原请求未达协调器；扣住的是取消核实（非提交终态一支同样有窗口）。
 *
 * 断言顺序：先业务事实（物理写、库值、业务历史、当前代权威行、历史端态、
 * savedAt、草稿），再确认水位、全局未决意图与注入命中，最后请求号序列。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

// 结构协调入口的前置读（annotations）；notes.get/save 由世界件桩到真实库
const listAnnotations = vi.fn(async () => ({ ok: true as const, data: [] }))
makeApiStub({ reader: { listAnnotations } })

import { IDLE, beginNoteWorld, createNoteWorld, endNoteWorld, notesGet, notesSave, type NoteWorld } from './reader-note-reconcile-world'
import { settleAfterClick, typeUntilIdle } from './reader-note-reconcile-assert'
import { repos } from '../../utils/w4-isolation-fixture'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { noteAuthorityAtCurrentEpoch, noteAuthorityReading, noteHistoryExpectedRow } from '../../../src/renderer/features/notes/notes-authority'
import { resetNotesAuthoritativeLoadForTests } from '../../../src/renderer/features/notes/notes-authoritative-load'
import { reconcileReaderStructure, resetReaderStructureReconcileForTests } from '../../../src/renderer/features/reader/state/reader-structure-reconcile'
import { currentReaderAuthorityEpoch } from '../../../src/renderer/shared/history/reader-history-backend'
import { beginStrictWriteRound, endWriteRound, writeFailedInRound } from '../../../src/renderer/shared/history/write-round'

let world: NoteWorld
/** 用例内扣住的调用：用例放行一次，收尾再放行一次（用例中途失败不留悬挂的权威重读或桥调用） */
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

/** 扣住世界取消桩的下一次调用（到达协调器之前）；release 后原样放行并恢复桩。 */
function holdCancel(): () => void {
  const bridge = window.apiHistoryIsolation!
  const worldCancel = bridge.cancel
  let release: (() => void) | undefined
  bridge.cancel = async (req) => {
    bridge.cancel = worldCancel
    await new Promise<void>((resolve) => {
      release = resolve
    })
    return worldCancel(req)
  }
  const releaseOnce = (): void => release?.()
  releases.push(releaseOnce)
  return releaseOnce
}

const FIRST = '总评-换代甲'
const SECOND = '总评-换代甲乙'

interface Interleave {
  id: string
  mode: string
  faults: { afterMain?: number; beforeMain?: number }
  /** 原请求两次未取得回执的注入命中计数器 */
  lostHits: 'dropped' | 'blocked'
  /** 扣住空闲写的核实/复领；返回放行句柄 */
  arm(): () => void
  /** 扣住点已到达 */
  reached(): void
  /** 原请求在库内的结果（放行前后都不变） */
  stored: { dbText: string | null; writes: number; past: number }
  /** 扣住点的请求号序列 */
  submitsAtHold: number[]
  /** 核实读到的前驱终态 */
  cancelStatuses: string[]
  /** 下一次显式保存后的请求号序列、物理写与历史条数 */
  submitsAfterSave: number[]
  writesAfterSave: number
  pastAfterSave: number
}

const interleaves: Interleave[] = [
  {
    id: 'reclaim',
    mode: '已提交后复领',
    faults: { afterMain: 2 },
    lostHits: 'dropped',
    arm: (): (() => void) => {
      world.hold(1)
      return () => world.releaseHeld()
    },
    // 复领在提交桥被扣住；取消核实已读到「已提交」
    reached: (): void => {
      expect(world.log.held).toBe(1)
      expect(world.log.cancelStatuses).toEqual(['committed'])
    },
    stored: { dbText: FIRST, writes: 1, past: 1 },
    submitsAtHold: [1, 1, 1],
    cancelStatuses: ['committed'],
    submitsAfterSave: [1, 1, 1, 2],
    writesAfterSave: 2,
    pastAfterSave: 2
  },
  {
    id: 'verify',
    mode: '未达后核实',
    faults: { beforeMain: 2 },
    lostHits: 'blocked',
    arm: holdCancel,
    // 取消核实被扣住，尚未返回
    reached: (): void => {
      expect(world.log.cancelStatuses).toEqual([])
    },
    stored: { dbText: null, writes: 0, past: 0 },
    submitsAtHold: [1, 1],
    cancelStatuses: ['cancelled'],
    submitsAfterSave: [1, 1, 2],
    writesAfterSave: 1,
    pastAfterSave: 1
  }
]

describe('L3b 返工 1：前驱核实/复领期间结构换代', () => {
  it.each(interleaves)(
    '$mode 被扣住时权威代际推进：不回显旧前驱、不推进 savedAt、不另发后继请求，草稿保留',
    async (c) => {
      const paperId = `p-prior-epoch-${c.id}`
      world = createNoteWorld({ faults: c.faults })
      // 原请求两次未取得回执：原件保留，本篇此后的写先处理它
      await typeUntilIdle(world, paperId, FIRST)
      await world.pass(IDLE + 1)
      expect(world.log.noteSubmits).toEqual([1, 1])
      expect(world.log[c.lostHits]).toBe(2)
      const lost = world.sample(paperId)
      expect({ dbText: lost.dbText, writes: lost.writes, past: lost.past, pending: lost.pending }).toEqual({ ...c.stored, pending: true })
      world.recover()
      // 严格轮起点在原请求失败之后取：此后本篇若记实际写失败即属本轮
      const round = beginStrictWriteRound([{ workspaceId: 'default', paperId, instanceId: `tab-${paperId}` }])
      const epochAtAcceptance = currentReaderAuthorityEpoch()
      const release = c.arm()
      releases.push(release)
      world.type(SECOND)
      await world.pass(IDLE + 1)
      c.reached()
      expect(world.log.noteSubmits).toEqual(c.submitsAtHold)
      expect(useNotesStore.getState().noteByPaper[paperId]?.saving).toBe(true)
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
      // 放行核实/复领
      release()
      await world.pass(0)
      const mid = world.sample(paperId)
      const draft = useNotesStore.getState().noteByPaper[paperId]
      endWriteRound(round)
      expect({
        // 库值、物理写与业务历史：后继修订没有被提交
        dbText: mid.dbText,
        writes: mid.writes,
        past: mid.past,
        // 当前代权威行与历史端态：旧前驱没有回显（权威重读此刻尚未返回）
        authorityRow: noteAuthorityAtCurrentEpoch(paperId)?.contentMd ?? null,
        undoExpected: noteHistoryExpectedRow(paperId, 'undo')?.contentMd ?? null,
        // savedAt 未推进；草稿保留且不显示已保存
        savedAt: draft?.savedAt,
        draft: draft?.contentMd,
        pending: draft?.pending,
        saving: draft?.saving,
        display: mid.display,
        // 过期不是写失败：本轮没有伪记
        failedThisRound: writeFailedInRound(round, paperId)
      }).toEqual({
        dbText: c.stored.dbText,
        writes: c.stored.writes,
        past: c.stored.past,
        authorityRow: null,
        undoExpected: null,
        savedAt: null,
        draft: SECOND,
        pending: true,
        saving: false,
        display: '未保存',
        failedThisRound: false
      })
      // 确认水位与全局未决意图：原请求的账由核实/复领了结；注入命中
      expect({ ack: mid.ack, maxSent: mid.maxSent, rendererUnsettled: mid.rendererUnsettled }).toEqual({
        ack: 1,
        maxSent: 1,
        rendererUnsettled: false
      })
      expect(world.log[c.lostHits]).toBe(2)
      expect(world.log.cancelStatuses).toEqual(c.cancelStatuses)
      // 请求号序列：没有另发后继业务请求
      expect(world.log.noteSubmits).toEqual(c.submitsAtHold)
      // 权威重读返回：基线=库内原请求的行；草稿保留为待写
      await act(async () => {
        land()
        await reconciling
      })
      await world.pass(0)
      const landed = world.sample(paperId)
      const conflicted = useNotesStore.getState().noteByPaper[paperId]
      expect({ dbText: landed.dbText, writes: landed.writes, past: landed.past }).toEqual(c.stored)
      expect({ draft: conflicted?.contentMd, pending: conflicted?.pending, savedAt: conflicted?.savedAt }).toEqual({
        draft: SECOND,
        pending: true,
        savedAt: repos.notes.findByPaper(paperId)?.updatedAt ?? null
      })
      // 下一次独立操作（显式保存）以新代际重新起步：恰一次实际写、一条历史
      world.saveClick()
      await settleAfterClick(world)
      const saved = world.sample(paperId)
      expect([saved.writeState, saved.display]).toEqual(['saved', ''])
      expect({ pending: saved.pending, failed: saved.failed, dbText: saved.dbText, writes: saved.writes, past: saved.past }).toEqual({
        pending: false,
        failed: false,
        dbText: SECOND,
        writes: c.writesAfterSave,
        past: c.pastAfterSave
      })
      expect(saved.ack).toBe(saved.maxSent)
      expect(notesSave).not.toHaveBeenCalled()
      expect(world.log.noteSubmits).toEqual(c.submitsAfterSave)
      const outcome = await world.finalize()
      expect(outcome.outcome).toBe('success')
      expect(world.sample(paperId).past).toBe(0)
    }
  )
})
