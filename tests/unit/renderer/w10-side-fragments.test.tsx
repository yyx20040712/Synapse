// @vitest-environment jsdom
/**
 * W10-F 已挂载片段（LineageSideFragments）目标重读：真实 SQLite＋真实 reader 写链
 * （桥桩=w4-isolation-fixture，读桩/新增口单源=w10-projection-fixture；保存/删除=
 * 真实 dispatchCommentSave/deleteAnnotationFlow，B8/W8 反向=真实 undo 入口）。
 * 红证=片段节仍旧（规划探针 projections-before-all.log:7-36 八业务红同源）。验：
 * ID/quote/comment/页号/文档序/双击实际锚与 DB 独立实读一致、W9 重建新 UUID、
 * B8/W8 数组替换触发、重读零业务记录（两次取样）、换篇/他篇/未落库输入零跨键、
 * 无监听零读、在飞二次失效读号、离场在途写/关旧 tab 回显无处落仍按冻结篇补失效。 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))

import { makeTab } from '../../utils/factories'
import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  paperId,
  tabInstanceId,
  db,
  repos,
  insertAnnotation,
  dbRow,
  seedStoreRow,
  type W4SubmitGate
} from '../../utils/w4-isolation-fixture'
import { bindHistoryReader } from './reader-entry-fixture'
import {
  createViaReaderService,
  installFragmentReadApi,
  uninstallFragmentReadApi,
  listCalls,
  paperReads,
  pastCommands,
  historyVersion,
  resetFragmentProjectionFixture,
  setHoldPlan,
  writeOk,
  type ReadHold
} from '../../utils/w10-projection-fixture'
import { seedPaper } from '../../utils/lineage-history-db'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { pushUndo } from '../../../src/renderer/features/reader/state/annotation-undo'
import { dispatchCommentSave } from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import { deleteAnnotationFlow } from '../../../src/renderer/features/reader/interact/annotation-delete-isolation'
import { LineageSideFragments } from '../../../src/renderer/features/lineage/LineageSideFragments'
import { resetPaperFragmentInvalidationForTests } from '../../../src/renderer/shared/paper-fragment-invalidation'
// [W11-T] W2 受控对象退役：undo 经 H=runGlobalHistorySurface（真实钮/键同一生产入场槽）。
import { runGlobalHistorySurface, resetGlobalHistorySurfaceForTests } from '../../../src/renderer/app/topic-history/global-history-surface'
import { resetGlobalHistoryCommandForTests } from '../../../src/renderer/app/topic-history/global-history-command'
import { resetReaderReverseForTests } from '../../../src/renderer/features/reader/state/topic-reader-reverse'
import type { Annotation } from '../../../src/shared/models/annotation'

let submitCalls: number[] = []
let submitGate: W4SubmitGate | null = null
let failRequestIds: Set<number> = new Set()
let host: HTMLElement
let root: Root
const dblClick = vi.fn()

const mountAt = async (id: string): Promise<void> => {
  await act(async () => { root.render(<LineageSideFragments paperId={id} onFragmentDblClick={dblClick} />) })
}
const settle = async (): Promise<void> => {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}
const rows = (): Array<{ id: string; text: string }> =>
  Array.from(host.querySelectorAll('li[data-fragment-id]')).map((e) => ({
    id: e.getAttribute('data-fragment-id') ?? '',
    text: e.textContent ?? ''
  }))
const dblclickRow = async (id: string): Promise<void> => {
  const btn = host.querySelector(`li[data-fragment-id="${id}"] button`)
  await act(async () => { btn?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })) })
}
async function menuDelete(row: Annotation): Promise<void> {
  const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
  await act(async () => {
    await deleteAnnotationFlow({ annotation: row, busy: false, setBusy: () => undefined, closeEditing: () => undefined, closeMenu: () => undefined, onChanged: () => undefined })
  })
  confirmSpy.mockRestore()
}
/** 冻结后真库改锚（与冻结载荷逐项可区分——w9② 同型） */
function reanchor(row: Annotation): Annotation {
  return { ...row, page: 5, quoteText: '改锚引文', startOffset: 3, endOffset: 8, rects: [{ page: 5, x: 0.4, y: 0.5, w: 0.2, h: 0.02 }], updatedAt: new Date().toISOString() }
}
function seedB(): Annotation {
  seedPaper(db, 'p-2')
  return repos.annotations.insert('p-2', {
    page: 0, kind: 'highlight', color: 'yellow', quoteText: '乙篇引文', prefixText: '', suffixText: '', startOffset: 0, endOffset: 1, rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment: ''
  })
}
const armGate = (requestId: number): void => { submitGate = { requestId, release: () => undefined, armed: false } }

beforeEach(() => {
  submitCalls = []
  submitGate = null
  failRequestIds = new Set()
  dblClick.mockReset()
  setupW4IsolationFixture({
    bindReaderEntry: bindHistoryReader,
    workspaceRef: { current: 'default' },
    submitCalls: () => submitCalls,
    submitCommands: () => [],
    submitGate: () => submitGate,
    failRequestIds: () => failRequestIds
  })
  installFragmentReadApi()
  resetFragmentProjectionFixture()
  resetPaperFragmentInvalidationForTests()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  setHoldPlan([])
  await act(async () => { await root.unmount() })
  host.remove()
  uninstallFragmentReadApi()
  resetReaderReverseForTests()
  resetGlobalHistorySurfaceForTests()
  resetGlobalHistoryCommandForTests()
  teardownW4IsolationFixture()
})

describe('W10-F 侧板片段目标重读', () => {
  it('同篇真实新增后原分节显示新条目：ID/引文/评论/页号/文档序/双击实际锚', async () => {
    const existing = repos.annotations.insert(paperId, {
      page: 5, kind: 'note', color: 'green', quoteText: '页六引文', prefixText: '', suffixText: '', startOffset: 0, endOffset: 4, rects: [{ page: 5, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment: '已有评论'
    })
    useReaderStore.setState({ tabs: { [paperId]: makeTab(paperId, { folderId: '__main__', instanceId: tabInstanceId, annotations: [existing] }) }, activeId: paperId })
    await mountAt(paperId)
    expect(rows()).toHaveLength(1)
    const readsAtReady = paperReads(paperId)
    const later = await createViaReaderService(paperId, { page: 2, quoteText: '乙引文', comment: '乙评论', startOffset: 5, endOffset: 8 })
    const earlier = await createViaReaderService(paperId, { page: 0, quoteText: '甲引文', comment: '甲评论' })
    await settle()
    expect(paperReads(paperId)).toBe(readsAtReady + 2)
    expect(rows().map((r) => r.id)).toEqual([earlier.id, later.id, existing.id])
    expect(rows()[0]?.text).toContain('甲引文')
    expect(rows()[0]?.text).toContain('甲评论')
    expect(rows()[1]?.text).toContain('p.3')
    expect(rows()[2]?.text).toContain('p.6')
    await dblclickRow(later.id)
    expect(dblClick).toHaveBeenCalledTimes(1)
    expect(dblClick.mock.calls[0]?.[0]).toMatchObject({ id: later.id, page: 2, quoteText: '乙引文', comment: '乙评论', startOffset: 5, endOffset: 8 })
  })

  it('同篇改正文且变锚（真实隔离写链）后分节跟随落库行；重读零业务记录', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    await mountAt(paperId)
    expect(rows()[0]?.text).toContain('W4 引文')
    const unitsBefore = pastCommands()
    const versionBefore = historyVersion()
    armGate(1)
    const flight = dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true })
    await vi.waitFor(() => expect(submitGate?.armed).toBe(true))
    repos.annotations.update(reanchor(row))
    submitGate?.release()
    expect(writeOk(await flight)).toBe(true)
    expect(dbRow(row.id)).toMatchObject({ comment: 'B', page: 5, quoteText: '改锚引文' })
    expect(useReaderStore.getState().tabs[paperId]?.annotations[0]).toMatchObject({ comment: 'B', page: 5, quoteText: '改锚引文' })
    const unitsAfterWrite = pastCommands()
    expect(unitsAfterWrite).toBe(unitsBefore + 1)
    expect(submitCalls).toHaveLength(1)
    await settle()
    expect(rows()[0]?.id).toBe(row.id)
    expect(rows()[0]?.text).toContain('B')
    expect(rows()[0]?.text).toContain('改锚引文')
    expect(rows()[0]?.text).toContain('p.6')
    await dblclickRow(row.id)
    expect(dblClick.mock.calls[0]?.[0]).toMatchObject({ id: row.id, page: 5, quoteText: '改锚引文', rects: [{ page: 5, x: 0.4, y: 0.5, w: 0.2, h: 0.02 }] })
    expect(pastCommands()).toBe(unitsAfterWrite)
    expect(historyVersion()).toBe(versionBefore + 1)
  })

  it('真实删除后条目移除；W8 undo 重建新 UUID 侧板用新 ID（旧 ID 不复活）', async () => {
    const row = insertAnnotation('甲评论')
    seedStoreRow(row)
    await mountAt(paperId)
    expect(rows()[0]?.text).toContain('甲评论')
    await menuDelete(row)
    await settle()
    expect(rows()).toHaveLength(0)
    expect(repos.annotations.findById(row.id)).toBeNull()
    await act(async () => { expect(await runGlobalHistorySurface('undo')).toBe(true) })
    const rebuilt = repos.annotations.listByPaper(paperId)
    expect(rebuilt).toHaveLength(1)
    expect(rebuilt[0]!.id).not.toBe(row.id)
    await settle()
    expect(rows().map((r) => r.id)).toEqual([rebuilt[0]!.id])
    await dblclickRow(rebuilt[0]!.id)
    expect(dblClick).toHaveBeenCalledTimes(1)
    expect(dblClick.mock.calls[0]?.[0]).toMatchObject({ id: rebuilt[0]!.id, comment: '甲评论', quoteText: 'W4 引文' })
  })

  it('B8 反向直接替换数组同样触发：create 单元 undo 后条目移除', async () => {
    useReaderStore.setState({ tabs: { [paperId]: makeTab(paperId, { folderId: '__main__', instanceId: tabInstanceId, annotations: [] }) }, activeId: paperId })
    const row = await createViaReaderService(paperId, { quoteText: 'B8引文', comment: 'B8评论' })
    pushUndo(paperId, { kind: 'create', annotation: row })
    await mountAt(paperId)
    expect(rows()[0]?.text).toContain('B8引文')
    await act(async () => { expect(await useReaderStore.getState().undo()).toBe(true) })
    expect(repos.annotations.listByPaper(paperId)).toHaveLength(0)
    await settle()
    expect(rows()).toHaveLength(0)
  })

  it('换篇迟到不跨键：A 旧读扣住→写 A→切 B→放旧成功与旧失败，B 不变', async () => {
    const rowA = insertAnnotation('甲引文')
    seedStoreRow(rowA)
    seedB()
    const successHold: ReadHold = { fail: false, release: () => undefined }
    setHoldPlan([successHold])
    await mountAt(paperId)
    await act(async () => { expect(await dispatchCommentSave({ annotation: rowA, comment: 'A 新字', isGenerationCurrent: () => true })).toMatchObject({ ok: true }) })
    await settle()
    expect(rows()[0]?.text ?? '').toContain('A 新字')
    await mountAt('p-2')
    expect(rows()[0]?.text).toContain('乙篇引文')
    successHold.release()
    await settle()
    expect(rows()[0]?.text).toContain('乙篇引文')
    const failHold: ReadHold = { fail: true, release: () => undefined }
    setHoldPlan([failHold])
    await mountAt(paperId)
    await mountAt('p-2')
    failHold.release()
    await settle()
    expect(rows()[0]?.text).toContain('乙篇引文')
    expect(host.querySelector('[data-testid="lineage-side-fragments-error"]')).toBeNull()
  })

  it('负控不跨键：他篇真实写链、未落库输入与视图态变化均零重读零变化', async () => {
    const rowA = insertAnnotation('甲引文')
    seedStoreRow(rowA)
    const rowB = seedB()
    useReaderStore.setState((s) => ({ tabs: { ...s.tabs, 'p-2': makeTab('p-2', { folderId: '__main__', instanceId: 'tab-p2', annotations: [rowB] }) } }))
    await mountAt(paperId)
    expect(rows()[0]?.text).toContain('甲引文')
    const readsBefore = paperReads(paperId)
    await act(async () => { expect(await dispatchCommentSave({ annotation: rowB, comment: '乙新字', isGenerationCurrent: () => true })).toMatchObject({ ok: true }) })
    await act(async () => {
      const r = useReaderStore.getState()
      r.setZoom(1.5)
      r.setPage(2)
      r.setResearchTab('ai')
      r.setResearchOpen(false)
      r.markTabDirty(paperId)
    })
    await settle()
    expect(paperReads(paperId)).toBe(readsBefore)
    expect(rows()[0]?.text).toContain('甲引文')
    expect(useReaderStore.getState().tabs['p-2']?.annotations[0]?.comment).toBe('乙新字')
  })

  it('无监听零派发读；卸载零迟到 DOM 写；重开首拉重新取数', async () => {
    useReaderStore.setState({ tabs: { [paperId]: makeTab(paperId, { folderId: '__main__', instanceId: tabInstanceId, annotations: [] }) }, activeId: paperId })
    const callsBefore = listCalls()
    const row = await createViaReaderService(paperId, { quoteText: '无监听引文' })
    await settle()
    expect(listCalls()).toBe(callsBefore)
    const failHold: ReadHold = { fail: true, release: () => undefined }
    setHoldPlan([failHold])
    useReaderStore.setState({ tabs: { [paperId]: makeTab(paperId, { folderId: '__main__', instanceId: tabInstanceId, annotations: [row] }) }, activeId: paperId })
    await mountAt(paperId)
    await act(async () => { await root.unmount() })
    expect(host.childElementCount).toBe(0)
    failHold.release()
    await settle()
    expect(host.childElementCount).toBe(0)
    root = createRoot(host)
    await mountAt(paperId)
    expect(rows()[0]?.text).toContain('无监听引文')
  })

  it('在飞遇二次失效推进读号：旧成功不发布，DOM 尾随至最新', async () => {
    const row = insertAnnotation('原')
    seedStoreRow(row)
    await mountAt(paperId)
    expect(rows()[0]?.text).toContain('原')
    const hold1: ReadHold = { fail: false, release: () => undefined }
    setHoldPlan([hold1])
    await act(async () => { expect(await dispatchCommentSave({ annotation: row, comment: 'C1', isGenerationCurrent: () => true })).toMatchObject({ ok: true }) })
    await act(async () => { expect(await dispatchCommentSave({ annotation: row, comment: 'C2', isGenerationCurrent: () => true })).toMatchObject({ ok: true }) })
    await settle()
    expect(rows()[0]?.text).toContain('C2')
    hold1.release()
    await settle()
    expect(rows()[0]?.text).toContain('C2')
    expect(dbRow(row.id).comment).toBe('C2')
  })

  it('特殊格：离场在途写/删除（关旧 tab 回显无处落）提交后侧板仍按冻结篇刷新', async () => {
    const row = insertAnnotation('原')
    seedStoreRow(row)
    await mountAt(paperId)
    expect(rows()[0]?.text).toContain('原')
    armGate(1)
    const flight = dispatchCommentSave({ annotation: row, comment: '离场新字', isGenerationCurrent: () => true })
    await vi.waitFor(() => expect(submitGate?.armed).toBe(true))
    useReaderStore.setState({ tabs: {}, activeId: null })
    submitGate?.release()
    expect(writeOk(await flight)).toBe(true)
    expect(dbRow(row.id).comment).toBe('离场新字')
    await settle()
    expect(rows()[0]?.text ?? '').toContain('离场新字')
    // 删除段按生产时序先重开 tab（新实例持库现值）——无实例身份 fail-closed 零意图
    useReaderStore.setState({
      tabs: { [paperId]: makeTab(paperId, { folderId: '__main__', instanceId: 'tab-w4-late', annotations: [dbRow(row.id)] }) }, activeId: paperId
    })
    armGate(2)
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const flow = deleteAnnotationFlow({ annotation: row, busy: false, setBusy: () => undefined, closeEditing: () => undefined, closeMenu: () => undefined, onChanged: () => undefined })
    await vi.waitFor(() => expect(submitGate?.armed).toBe(true))
    useReaderStore.setState({ tabs: {}, activeId: null })
    submitGate?.release()
    await act(async () => { await flow })
    confirmSpy.mockRestore()
    expect(repos.annotations.findById(row.id)).toBeNull()
    await settle()
    expect(rows()).toHaveLength(0)
  })
})
