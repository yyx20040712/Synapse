// @vitest-environment jsdom
/**
 * W11 片 E 续跑：notes removed 死镜像清理专测（与 annotation-comment-reconcile
 * 锚定测试同型——真实 SQLite＋真实 W1 协调器含容量截断，经 w4 隔离桥桩）。
 * 链路：真实 paper-note-save 正向（直连 coordinator 提交，请求号 900+ 避开
 * client 会话号）→recordNoteUnitAssociation 登记→dispatchNoteTextReconcile 真
 * 实局部撤销和解（main 'removed' 结算＋重挂资格登记）→容量挤出锚前驱→显式
 * syncSnapshot 派发清理。断言：锚被截的 removed 镜像确定性摘除（条目随之移除、
 * 迟到局部重做派发零请求）；锚仍在快照（含暂离 past 后锚尚存）与 null 锚的活
 * 镜像保留。产品逻辑零改动（全部走生产导出面）。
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
  coordinator
} from '../../utils/w4-isolation-fixture'
// [T6.3-B 旧合约补接线] 直接构造正向请求的信封来源 C 读取口（夹具已核 store 现值）
import { currentFixtureFolder } from '../../utils/renderer-fixture-folder'
import { makeTab } from '../../utils/factories'
import { syncSnapshot } from '../../../src/renderer/shared/history/topic-history-client'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import {
  dispatchNoteTextReconcile,
  listNoteAssociationUnitIds,
  recordNoteUnitAssociation,
  resetNoteAssociationsForTests
} from '../../../src/renderer/features/notes/notes-topic-reconcile'
import type { Note } from '../../../src/shared/models/note'
import type { TopicHistoryUnit } from '../../../src/shared/history/topic-contract'

let submitCalls: number[] = []
let submitCommands: string[] = []
const workspaceRef = { current: 'default' }
/** 直连 coordinator 提交的请求号（900+——避开 client 会话号分配面）。 */
let directRequestId: number

/** 真实 paper-note-save 正向（载荷与 renderer notes-topic-write 同构：
 *  contentMd+expectedRow；结算单元由 adapter 事务内实读重建）。 */
async function commitNoteSave(content: string, expectedRow: Note | null, unitId: string): Promise<void> {
  directRequestId += 1
  const response = await coordinator.submit(generation, {
    requestId: directRequestId,
    // [T6.3-B] 直接构造的正向请求补信封身份：实例=beforeEach 种子的真实 tab、
    // 来源=夹具已核 C（store 现值——不从请求反推）
    originInstance: 'tab-note',
    source: currentFixtureFolder(),
    unit: {
      unitId,
      domain: 'reader',
      scopeId: [paperId],
      command: 'paper-note-save',
      forward: { kind: 'paper-note-save', workspaceId: 'default', paperId, contentMd: content, expectedRow },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    } satisfies TopicHistoryUnit
  })
  expect(response.status).toBe('committed')
}

function noteRow(): Note {
  const row = repos.notes.findByPaper(paperId)
  if (row === null) throw new Error('总评行缺失')
  return row
}

function settledUnitId(unitId: string): TopicHistoryUnit {
  const settled = coordinator.getSnapshot(generation).past.find((unit) => unit.unitId === unitId)
  if (settled === undefined) throw new Error(`结算单元缺失：${unitId}`)
  return settled
}

/** 等待 dispatch 的 void 异步链收敛（submit→observe→ack→then 应用镜像）。 */
async function settleDispatch(): Promise<void> {
  for (let turn = 0; turn < 6; turn += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

const reconcileCommands = (): number => submitCommands.filter((cmd) => cmd === 'reconcile').length

beforeEach(() => {
  makeApiStub({})
  submitCalls = []
  submitCommands = []
  directRequestId = 900
  setupW4IsolationFixture({
    workspaceRef,
    submitCalls: () => submitCalls,
    submitCommands: () => submitCommands,
    submitGate: () => null,
    failRequestIds: () => new Set()
  })
  // [T6.3-B] 局部和解经生产口取本篇 tab 实例为 originInstance——直连正向声明的
  // 'tab-note' 须有真实 tab 在装（原实例真实匹配，不虚构身份）
  useReaderStore.setState({
    tabs: { [paperId]: makeTab(paperId, { instanceId: 'tab-note' }) },
    order: [paperId],
    activeId: paperId
  })
})

afterEach(() => {
  resetNoteAssociationsForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  teardownW4IsolationFixture()
})

describe('W11 片 E 续跑：notes removed 死镜像清理', () => {
  it('锚被容量截掉：removed 镜像确定性摘除、条目移除、迟到重做派发零请求；锚尚存时活镜像保留', async () => {
    // 两笔真实保存（note-1=null→A、note-2=A→B）；note-2 的重挂锚=note-1
    await commitNoteSave('A', null, 'note-1')
    await commitNoteSave('B', noteRow(), 'note-2')
    recordNoteUnitAssociation(paperId, settledUnitId('note-2'), 2)
    expect(listNoteAssociationUnitIds()).toEqual(['note-2'])
    // 局部撤销 B→A（恰一次落库的载荷）：真实和解完全抵消 note-2→removed 镜像（锚=note-1）
    // [T6.3-B] 和解前提=逆写已按严格整行落库（dispatchNoteTextReconcile 入参契约；
    // main verifyReconcileEndRow 按实库行指纹核端态）——先按 repo 面落库逆写值再派发
    const rowB = noteRow()
    repos.notes.upsert({ paperId, contentMd: 'A' })
    dispatchNoteTextReconcile({
      paperId,
      direction: 'undo',
      reversedFrom: 'B',
      actualEndRow: { ...rowB, contentMd: 'A', updatedAt: '2026-02-01T00:00:00.000Z' }
    })
    await settleDispatch()
    expect(reconcileCommands()).toBe(1)
    expect(coordinator.getSnapshot(generation).past.some((unit) => unit.unitId === 'note-2')).toBe(false)
    // removed 镜像在场：单元已不在栈而条目保留（镜像存在性由此行为锚定）
    await syncSnapshot()
    expect(listNoteAssociationUnitIds()).toEqual(['note-2'])
    // 锚尚存=活镜像：再次显式拉取不清理
    await syncSnapshot()
    expect(listNoteAssociationUnitIds()).toEqual(['note-2'])
    // 64 笔真实后续保存把锚（最老身份）挤出有效历史
    let current = noteRow()
    for (let i = 0; i < 64; i += 1) {
      current = { ...current, contentMd: `bulk-${i}`, updatedAt: `2026-03-01T00:00:${String(i % 60).padStart(2, '0')}.000Z` }
      await commitNoteSave(`bulk-${i}`, { ...noteRow(), updatedAt: '2026-03-01T00:00:00.000Z' }, `note-bulk-${i}`)
    }
    const snap = coordinator.getSnapshot(generation)
    expect(snap.past.length + snap.future.length).toBe(64)
    expect(snap.past.some((unit) => unit.unitId === 'note-1')).toBe(false)
    // 显式权威拉取派发清理：锚死→摘 removed→条目（无镜像且单元缺席）移除
    await syncSnapshot()
    expect(listNoteAssociationUnitIds()).toEqual([])
    // 迟到局部重做派发：关联已清，零和解/零重挂请求
    const submitsBefore = submitCalls.length
    dispatchNoteTextReconcile({
      paperId,
      direction: 'redo',
      reversedFrom: 'B',
      actualEndRow: { ...rowB, updatedAt: '2026-02-02T00:00:00.000Z' }
    })
    await settleDispatch()
    expect(reconcileCommands()).toBe(1)
    expect(submitCalls.length).toBe(submitsBefore)
  })

  it('null 锚活镜像保留：首写完全抵消后锚恒可插回栈首，容量截深不清理', async () => {
    // 首写（past[0]，removed 时锚=null）
    await commitNoteSave('A', null, 'note-first')
    recordNoteUnitAssociation(paperId, settledUnitId('note-first'), 1)
    // 局部撤销 A→空（首写前值=同 ID 空行指纹）：完全抵消，锚=null
    // [T6.3-B] 和解前提=逆写已按严格整行落库（dispatchNoteTextReconcile 入参契约；
    // main verifyReconcileEndRow 按实库行指纹核端态）——先按 repo 面落库逆写值再派发
    const rowA = noteRow()
    repos.notes.upsert({ paperId, contentMd: '' })
    dispatchNoteTextReconcile({
      paperId,
      direction: 'undo',
      reversedFrom: 'A',
      actualEndRow: { ...rowA, contentMd: '', updatedAt: '2026-02-01T00:00:00.000Z' }
    })
    await settleDispatch()
    expect(reconcileCommands()).toBe(1)
    expect(listNoteAssociationUnitIds()).toEqual(['note-first'])
    // 容量截深（64 笔新保存把栈填满再截最老——但 null 锚不受截断影响）
    for (let i = 0; i < 64; i += 1) {
      await commitNoteSave(`bulk2-${i}`, noteRow(), `note-bulk2-${i}`)
    }
    const snap = coordinator.getSnapshot(generation)
    expect(snap.past.length + snap.future.length).toBe(64)
    expect(snap.past.some((unit) => unit.unitId === 'note-first')).toBe(false)
    await syncSnapshot()
    // null 锚恒可插回栈首=资格活：镜像与条目保留
    expect(listNoteAssociationUnitIds()).toEqual(['note-first'])
  })
})
