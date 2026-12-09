// @vitest-environment jsdom
/**
 * W10-N 已挂载全文笔记（总评侧板）目标重读：真实 SQLite＋真实 notes 宿主写链
 * （W9 隔离档经 W1 协调器桥桩，夹具单源=w4-isolation-fixture）。断言：
 * - 同篇真实写链已提交回显后，原挂载分节经失效重读显示新正文（红证=DOM 仍旧字）；
 * - 侧板重读零业务记录：submit 恰业务一条，重读前后 past/version 取样零增量、
 *   零 api.notes.save 降级；
 * - W9 非空 no_change 同值实读行不发失效（「有 Note」≠实写：侧板零重读、零第二
 *   单元）；无目标监听时零派发读；
 * - 在飞遇二次失效推进本地读号：旧成功不发布（迟放的旧读不改 DOM）；
 * - 换篇旧失败不串、A→B→A 不复用第一次 A、卸载零迟到 DOM 写、重开首拉；
 * - 用户草稿 D 不进侧板（侧板只见已存 S），D 保 pending。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))

import { makeApiStub } from '../../utils/api-client-mock'
import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  paperId,
  tabInstanceId,
  db,
  repos,
  generation,
  coordinator
} from '../../utils/w4-isolation-fixture'
import { seedPaper } from '../../utils/lineage-history-db'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { resetNoteAuthorityForTests } from '../../../src/renderer/features/notes/notes-authority'
import { resetNoteTopicWriteForTests } from '../../../src/renderer/features/notes/notes-topic-write'
import { resetNoteAssociationsForTests } from '../../../src/renderer/features/notes/notes-topic-reconcile'
import { resetPaperNoteInvalidationForTests } from '../../../src/renderer/shared/paper-note-invalidation'
import { configureReaderHistoryBackend } from '../../../src/renderer/shared/history/reader-history-backend'
import { LineageSideManualNote } from '../../../src/renderer/features/lineage/LineageSideManualNote'
import { makeTab } from '../../utils/factories'

/** 读桩计划：每次 api.notes.get 消费一项（FIFO）——hold 期挂起，release 后以
 *  「调用时刻实读行」应答（fail=true 改抛传输失败）；未被消费的项零挂起。 */
interface ReadHold {
  fail: boolean
  release(): void
}
let holdPlan: ReadHold[] = []
let submitCommands: string[] = []
const notesGet = vi.fn(async (req: { paperId: string }) => {
  const data = repos.notes.findByPaper(req.paperId)
  const plan = holdPlan.shift()
  if (plan !== undefined) {
    await new Promise<void>((resolve) => { plan.release = resolve })
    if (plan.fail) throw new Error('旧读传输失败')
  }
  return { ok: true as const, data }
})
const notesSave = vi.fn(async (req: { paperId: string; contentMd: string; expected?: unknown }) => {
  if (req.expected !== undefined) throw new Error('隔离档降级 api.notes.save 即红')
  return { ok: true as const, data: repos.notes.upsert({ paperId: req.paperId, contentMd: req.contentMd }) }
})

let host: HTMLElement
let root: Root
const body = (): string => host.querySelector('[data-testid="lineage-side-manual-note"] p')?.textContent ?? ''
const mountAt = async (id: string): Promise<void> => {
  await act(async () => { root.render(<LineageSideManualNote paperId={id} />) })
}
/** 排干在飞微任务读链（纯微任务链——一个宏任务边界足够）。 */
const settle = async (): Promise<void> => {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}
const pastCommands = (): string[] => coordinator.getSnapshot(generation).past.map((item) => item.command)
const store = (): ReturnType<typeof useNotesStore.getState> => useNotesStore.getState()
const aReads = (): number => notesGet.mock.calls.filter(([req]) => (req as { paperId: string }).paperId === paperId).length

beforeEach(() => {
  holdPlan = []
  submitCommands = []
  notesGet.mockClear()
  notesSave.mockClear()
  setupW4IsolationFixture({
    workspaceRef: { current: 'default' },
    submitCalls: () => [],
    submitCommands: () => submitCommands,
    submitGate: () => null,
    failRequestIds: () => new Set<number>()
  })
  makeApiStub({ notes: { get: notesGet, save: notesSave } })
  useReaderStore.setState({ tabs: { [paperId]: makeTab(paperId, { instanceId: tabInstanceId, annotations: [] }) }, activeId: paperId })
  useNotesStore.getState().resetEditStateForTests()
  resetNoteAuthorityForTests()
  resetNoteTopicWriteForTests()
  resetNoteAssociationsForTests()
  resetPaperNoteInvalidationForTests()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  holdPlan = []
  await act(async () => root.unmount())
  host.remove()
  teardownW4IsolationFixture()
})

describe('W10-N 侧板全文笔记目标重读', () => {
  it('同篇真实写链提交后原分节显示新正文（W9 隔离档；红证=DOM 仍旧字）', async () => {
    repos.notes.upsert({ paperId, contentMd: '原总评' })
    await store().load(paperId)
    await mountAt(paperId)
    expect(body()).toBe('原总评')
    const readsAtReady = notesGet.mock.calls.length
    await act(async () => {
      store().edit(paperId, { contentMd: '新总评' })
      expect(await store().persistNow(paperId)).toBe(true)
    })
    expect(repos.notes.findByPaper(paperId)?.contentMd).toBe('新总评')
    await settle()
    expect(body()).toBe('新总评')
    expect(notesGet.mock.calls.length).toBeGreaterThan(readsAtReady)
  })

  it('侧板重读零业务记录：submit 恰业务一条，重读前后 past/version 取样零增量', async () => {
    repos.notes.upsert({ paperId, contentMd: '原总评' })
    await store().load(paperId)
    await mountAt(paperId)
    const unitsBefore = pastCommands().length
    const versionBefore = coordinator.getSnapshot(generation).version
    await act(async () => {
      store().edit(paperId, { contentMd: '新总评' })
      await store().persistNow(paperId)
    })
    const unitsAfterSettle = pastCommands().length
    expect(unitsAfterSettle).toBe(unitsBefore + 1)
    expect(submitCommands).toEqual(['paper-note-save'])
    expect(notesSave).not.toHaveBeenCalled()
    await settle()
    expect(body()).toBe('新总评')
    expect(pastCommands().length).toBe(unitsAfterSettle)
    expect(coordinator.getSnapshot(generation).version).toBe(versionBefore + 1)
  })

  it('W9 非空 no_change 同值实读行不发失效：侧板零重读、零第二单元', async () => {
    await store().load(paperId)
    await act(async () => {
      store().edit(paperId, { contentMd: 'A' })
      await store().persistNow(paperId)
    })
    expect(notesGet.mock.calls.length).toBe(1)
    await mountAt(paperId)
    expect(body()).toBe('A')
    const readsAtReady = notesGet.mock.calls.length
    await act(async () => {
      store().edit(paperId, { contentMd: 'A' })
      await store().persistNow(paperId)
    })
    await settle()
    expect(notesGet.mock.calls.length).toBe(readsAtReady + 1)
    expect(body()).toBe('A')
    expect(pastCommands()).toEqual(['paper-note-save'])
    expect(store().noteByPaper[paperId]).toMatchObject({ pending: false, contentMd: 'A' })
  })

  it('在飞遇二次失效推进本地读号：旧成功不发布，DOM 尾随至最新', async () => {
    repos.notes.upsert({ paperId, contentMd: '原' })
    await store().load(paperId)
    await mountAt(paperId)
    expect(body()).toBe('原')
    const hold: ReadHold = { fail: false, release: () => undefined }
    holdPlan = [hold]
    await act(async () => {
      store().edit(paperId, { contentMd: 'C1' })
      await store().persistNow(paperId)
    })
    await act(async () => {
      store().edit(paperId, { contentMd: 'C2' })
      await store().persistNow(paperId)
    })
    await settle()
    expect(body()).toBe('C2')
    hold.release?.()
    await settle()
    expect(body()).toBe('C2')
    expect(repos.notes.findByPaper(paperId)?.contentMd).toBe('C2')
  })

  it('换篇旧失败不串：旧篇迟到失败不写新篇 DOM', async () => {
    repos.notes.upsert({ paperId, contentMd: 'A 文' })
    seedPaper(db, 'p-2')
    repos.notes.upsert({ paperId: 'p-2', contentMd: 'B 文' })
    const hold: ReadHold = { fail: true, release: () => undefined }
    holdPlan = [hold]
    await mountAt(paperId)
    await mountAt('p-2')
    expect(body()).toBe('B 文')
    hold.release?.()
    await settle()
    expect(body()).toBe('B 文')
    expect(host.querySelector('[data-testid="lineage-side-note-error"]')).toBeNull()
  })

  it('A→B→A 不复用第一次 A：回到 A 重读当前库值', async () => {
    repos.notes.upsert({ paperId, contentMd: 'A1' })
    seedPaper(db, 'p-2')
    repos.notes.upsert({ paperId: 'p-2', contentMd: 'B 文' })
    await mountAt(paperId)
    expect(body()).toBe('A1')
    await mountAt('p-2')
    expect(body()).toBe('B 文')
    repos.notes.upsert({ paperId, contentMd: 'A2' })
    await mountAt(paperId)
    expect(body()).toBe('A2')
    expect(aReads()).toBe(2)
  })

  it('卸载零迟到 DOM 写；重开首拉重新取数', async () => {
    repos.notes.upsert({ paperId, contentMd: 'S' })
    const hold: ReadHold = { fail: true, release: () => undefined }
    holdPlan = [hold]
    await mountAt(paperId)
    await act(async () => root.unmount())
    expect(host.childElementCount).toBe(0)
    hold.release?.()
    await settle()
    expect(host.childElementCount).toBe(0)
    root = createRoot(host)
    await mountAt(paperId)
    expect(body()).toBe('S')
    expect(notesGet.mock.calls.length).toBe(2)
  })

  it('用户草稿 D 不进侧板：重读后显示已存 S，D 保 pending', async () => {
    repos.notes.upsert({ paperId, contentMd: '旧正文' })
    await store().load(paperId)
    await mountAt(paperId)
    expect(body()).toBe('旧正文')
    await act(async () => {
      store().edit(paperId, { contentMd: '新存稿' })
      await store().persistNow(paperId)
      store().edit(paperId, { contentMd: 'D 草稿' })
    })
    await settle()
    expect(body()).toBe('新存稿')
    expect(store().noteByPaper[paperId]).toMatchObject({ contentMd: 'D 草稿', pending: true })
  })

  it('off 档原路径有效：api.notes.save 提交回显后 DOM 更新', async () => {
    configureReaderHistoryBackend('off')
    repos.notes.upsert({ paperId, contentMd: '原总评' })
    await store().load(paperId)
    await mountAt(paperId)
    expect(body()).toBe('原总评')
    await act(async () => {
      store().edit(paperId, { contentMd: 'off 新字' })
      expect(await store().persistNow(paperId)).toBe(true)
    })
    await settle()
    expect(body()).toBe('off 新字')
    expect(notesSave).toHaveBeenCalledTimes(1)
    expect(pastCommands()).toEqual([])
  })
})
