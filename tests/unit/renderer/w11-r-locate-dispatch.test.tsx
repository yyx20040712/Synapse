// @vitest-environment jsdom
/**
 * [W11 片 R 回炉 B1] annotation-delete 与 paper-note-save 两族的定位派发敏感用例。
 * 审核发现：w9 三件在「抑制 dispatchReaderHistoryLocate」变异下全过（不敏感），
 * R3「定位」签收缺证据；create/comment 族的通用定位覆盖=w8-reader-history-locate
 * （同变异 7 例红）。本件按审核同型变异补两族缺口感：共享执行体出口
 * （runGlobalHistory→reader port→topic-reader-reverse）成功后定位派发经
 * vi.mock anchor-locate 观察（w8-reader-history-locate 同型观察面），逐成员、
 * 逐方向断言「目标正确＋恰好一次」：
 * - delete·undo=重建实回显行锚（含新 id）；delete·redo=删前行锚（不传 id——
 *   不闪已删 rect，readerHistoryLocateTopic Q4 双向表）；
 * - note·undo/redo=篇级 anchor:null（不捏造批注锚）。
 * 真 SQLite＋真 W1 协调器沿 w4 夹具；删除走 deleteAnnotationFlow 直调（真实
 * confirm 菜单删流程，hook 面 w9③ 已证等价）；总评走 notes store 真实 blur 收口
 * 同链（persistNow）。
 */
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
const locateAnchorMock = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => 'exact' as const))
vi.mock('../../../src/renderer/features/reader/anchors/anchor-locate', () => ({ locateAnchor: locateAnchorMock }))

import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import {
  setupW4IsolationFixture, teardownW4IsolationFixture, paperId, tabInstanceId,
  repos, insertAnnotation, seedStoreRow
} from '../../utils/w4-isolation-fixture'
import { runGlobalHistory, resetGlobalHistoryCommandForTests } from '../../../src/renderer/app/topic-history/global-history-command'
import { runReaderReverseFromTop, resetReaderReverseForTests, reconcileUnresolvedReaderDispatches } from '../../../src/renderer/features/reader/state/topic-reader-reverse'
import { resetTopicFinalizeBoundaryForTests } from '../../../src/renderer/shared/history/topic-finalize-boundary'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { deleteAnnotationFlow } from '../../../src/renderer/features/reader/interact/annotation-delete-isolation'
import { resetRetainedTopicAnnotationDeletesForTests } from '../../../src/renderer/shared/history/topic-annotation-delete-client'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { resetNoteAuthorityForTests } from '../../../src/renderer/features/notes/notes-authority'
import { resetNoteTopicWriteForTests } from '../../../src/renderer/features/notes/notes-topic-write'
import { resetNoteAssociationsForTests } from '../../../src/renderer/features/notes/notes-topic-reconcile'
import { readerPageMounted, readerPageUnmounted } from '../../../src/renderer/features/reader/view/reader-page-presence'
import { takePendingOpenPaper } from '../../../src/renderer/shared/open-paper-bus'
import type { Annotation } from '../../../src/shared/models/annotation'

/** 总评原写通道桩（正向走 W1 不触 save——零降级负证）；get 读真实 SQLite。 */
const notesSave = vi.fn(async (req: { paperId: string; contentMd: string }) => ({ ok: true as const, data: repos.notes.upsert({ paperId: req.paperId, contentMd: req.contentMd }) }))
const notesGet = vi.fn(async (req: { paperId: string }) => ({ ok: true as const, data: repos.notes.findByPaper(req.paperId) }))

const readerPort = {
  captureTabsRef: () => useReaderStore.getState().tabs,
  instanceIn: (tabs: ReturnType<typeof useReaderStore.getState>['tabs'], target: string) => tabs[target]?.instanceId,
  currentInstance: (target: string) => useReaderStore.getState().tabs[target]?.instanceId,
  runFromTop: (top: Parameters<typeof runReaderReverseFromTop>[0]) => runReaderReverseFromTop(top),
  reconcileUnresolved: (direction: 'undo' | 'redo') => reconcileUnresolvedReaderDispatches(direction)
}
const runKeyboard = (direction: 'undo' | 'redo') => runGlobalHistory(direction, { reader: readerPort })

/** 真实菜单删（deleteAnnotationFlow 直调——confirm 页内桩；w9③ hook 面已证等价）。 */
async function menuDelete(row: Annotation): Promise<void> {
  const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
  await deleteAnnotationFlow({ annotation: row, busy: false, setBusy: () => undefined, closeEditing: () => undefined, closeMenu: () => undefined, onChanged: () => undefined })
  confirmSpy.mockRestore()
}

beforeEach(() => {
  locateAnchorMock.mockClear()
  makeApiStub({ notes: { get: notesGet, save: notesSave } })
  setupW4IsolationFixture({
    workspaceRef: { current: 'default' },
    submitCalls: () => [],
    submitCommands: () => [],
    submitGate: () => null,
    failRequestIds: () => new Set()
  })
  useReaderStore.setState({ tabs: { [paperId]: makeTab(paperId, { instanceId: tabInstanceId, annotations: [] }) }, activeId: paperId })
  useNotesStore.getState().resetEditStateForTests()
  resetNoteAuthorityForTests()
  resetNoteTopicWriteForTests()
  resetNoteAssociationsForTests()
  resetTopicFinalizeBoundaryForTests()
  resetReaderReverseForTests()
  resetGlobalHistoryCommandForTests()
  takePendingOpenPaper()
})

afterEach(() => {
  readerPageUnmounted()
  resetRetainedTopicAnnotationDeletesForTests()
  resetReaderReverseForTests()
  resetGlobalHistoryCommandForTests()
  resetTabLanes()
  teardownW4IsolationFixture()
})

const locateCalls = (): Array<{ paperId: string; anchor: Record<string, unknown> | null; annotationId?: string }> =>
  locateAnchorMock.mock.calls.map((call) => call[0] as { paperId: string; anchor: Record<string, unknown> | null; annotationId?: string })

it('delete·undo（真实菜单删→撤=重建）：重建实回显行锚恰一次（含新 id、零闩锁）', async () => {
  const row = insertAnnotation('A')
  seedStoreRow(row)
  await menuDelete(row)
  expect(repos.annotations.findById(row.id)).toBeNull()
  readerPageMounted()
  expect(await runKeyboard('undo')).toBe(true)
  const rebuilt = useReaderStore.getState().tabs[paperId]!.annotations[0]!
  expect(rebuilt.id).not.toBe(row.id)
  // 目标=重建实回显行锚（Q4 双向表：upsert 传现 id）；恰好一次
  expect(locateCalls()).toEqual([
    { paperId, anchor: { quoteText: rebuilt.quoteText, prefixText: rebuilt.prefixText, suffixText: rebuilt.suffixText, anchorPage: rebuilt.page, startOffset: rebuilt.startOffset, annotationId: rebuilt.id }, annotationId: rebuilt.id }
  ])
  expect(takePendingOpenPaper()).toBeNull() // reader 已挂直达：零闩锁
})

it('delete·redo（撤删后重做=再删）：删前行锚恰一次（不传 id——不闪已删 rect）', async () => {
  const row = insertAnnotation('A')
  seedStoreRow(row)
  await menuDelete(row)
  readerPageMounted()
  expect(await runKeyboard('undo')).toBe(true)
  const rebuilt = useReaderStore.getState().tabs[paperId]!.annotations[0]!
  locateAnchorMock.mockClear()
  expect(await runKeyboard('redo')).toBe(true)
  expect(useReaderStore.getState().tabs[paperId]!.annotations).toHaveLength(0)
  // 目标=本方向删前行锚（remove：annotationId 不传）；恰好一次
  expect(locateCalls()).toEqual([
    { paperId, anchor: { quoteText: rebuilt.quoteText, prefixText: rebuilt.prefixText, suffixText: rebuilt.suffixText, anchorPage: rebuilt.page, startOffset: rebuilt.startOffset } }
  ])
})

it('note·undo/redo（真实保存→撤/重）：篇级 anchor:null 各恰一次（不捏造批注锚）', async () => {
  await useNotesStore.getState().load(paperId)
  useNotesStore.getState().edit(paperId, { contentMd: 'R-locate-note' })
  expect(await useNotesStore.getState().persistNow(paperId)).toBe(true)
  expect(notesSave).not.toHaveBeenCalled() // 正向走 W1（零降级）
  readerPageMounted()
  expect(await runKeyboard('undo')).toBe(true)
  expect(locateCalls()).toEqual([{ paperId, anchor: null }])
  locateAnchorMock.mockClear()
  expect(await runKeyboard('redo')).toBe(true)
  expect(locateCalls()).toEqual([{ paperId, anchor: null }])
})
