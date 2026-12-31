// @vitest-environment jsdom
/**
 * Task 5 A（A1）：真正挂载的总评失败误标为批注、未决与恢复重试（V04）。
 *
 * 世界复用 createNoteWorld（真实 ReaderNotesPanel＋ReaderToolbarCommands＋真实
 * 协调器＋迁移 SQLite）；TabBar 挂在独立 root，真关闭经真实 scopeBoundary 服务
 * 与已绑定会话提交。输入一律经真实 textarea 事件（不直接写 notes.store）。
 *
 * 观测口径与错误分支检测：
 * - 挂载总评失败且传输丢回执：原件保留（tabNoteAwaitingVerify），库内已有一次
 *   事务提交（writes=1）——旧实现把挂载句柄失败一律 markTabDirty 并报「标注写
 *   失败」，故断 closing.error/对话框/假 dirty 即命中；恢复后重试若仍带假脏，
 *   closeFlushError 会持续报标注失败而无法进入 confirm。
 * - 明确回滚（abortInsert）：零写、原件已了结（非未决），断「笔记保存失败」原
 *   失败文案与零假脏；恢复后重试可换号写入一次并真关。
 * - 正常在途：originals.has 也为真，但句柄等待落定后成功，不得当未决报错。
 * - 无挂载句柄（面板卸载后）：总评失败归因仍区分未决与失败，恢复后由关页重试
 *   经 notes 收口核实原号，不换号复查同一修订。
 * - 保护：无归因/抛错句柄、混合批注失败与既有真脏不被总评归因改动清除。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  beginNoteWorld, createNoteWorld, endNoteWorld, type NoteWorld
} from './reader-note-reconcile-world'
import { typeUntilIdle } from './reader-note-reconcile-assert'
import { TabBar } from '../../../src/renderer/features/reader/view/TabBar'
import { closeTabErrorText } from '../../../src/renderer/features/reader/view/CloseTabDialogHost'
import { tabNoteAwaitingVerify } from '../../../src/renderer/features/reader/state/reader-close-tab'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import {
  registerDraftFlush, unregisterDraftFlush
} from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import type { TextFlushOptions } from '../../../src/renderer/features/reader/state/reader-text-controller'
import {
  resetTopicScopeBoundaryForTests
} from '../../../src/renderer/shared/history/topic-scope-boundary'
import { ensureTopicHistorySession } from '../../../src/renderer/shared/history/topic-history-client'
import { createTopicScopeBoundaryService } from '../../../src/main/services/history/topic-scope-boundary'
import { topicScopeBoundaryResSchema } from '../../../src/shared/history/topic-scope-boundary'
import { coordinator, generation } from '../../utils/w4-isolation-fixture'

let world: NoteWorld
let tabRoot: Root | null = null
let tabHost: HTMLDivElement | null = null
let boundaryCalls: Array<{ scopeId: string; closedInstance: string; generation: string }> = []
const registeredHandles: string[] = []

beforeEach(async () => {
  await beginNoteWorld()
  resetTopicScopeBoundaryForTests()
  boundaryCalls = []
})

afterEach(async () => {
  act(() => { tabRoot?.unmount() })
  tabHost?.remove()
  tabRoot = null
  tabHost = null
  for (const id of registeredHandles.splice(0)) unregisterDraftFlush(id)
  resetTopicScopeBoundaryForTests()
  await endNoteWorld()
})

function bindRealBoundary(): void {
  const service = createTopicScopeBoundaryService({
    isGenerationActive: (gen) => coordinator.getSnapshot(gen).status === 'active',
    currentWorkspaceId: () => 'default',
    isHistoryFaulted: () => false,
    evict: (gen, cause) => coordinator.evict(gen, cause),
    markHistoryFault: () => undefined
  })
  const bridge = window.apiHistoryIsolation as NonNullable<typeof window.apiHistoryIsolation>
  bridge.scopeBoundary = async (req) => {
    boundaryCalls.push({
      scopeId: req.scopeId,
      closedInstance: req.closedInstance,
      generation: req.sessionGeneration
    })
    return { ok: true as const, data: topicScopeBoundaryResSchema.parse(service.apply(req)) }
  }
}

async function boot(input: { faults?: { afterMain?: number; beforeMain?: number; papers?: string[] | null }; abortInsert?: boolean } = {}): Promise<void> {
  world = createNoteWorld(input)
  bindRealBoundary()
  await ensureTopicHistorySession()
}

async function settle(): Promise<void> {
  await world.pass(0)
  await world.pass(0)
}

function mountTabBar(): void {
  tabHost = document.createElement('div')
  document.body.appendChild(tabHost)
  tabRoot = createRoot(tabHost)
  act(() => { tabRoot!.render(<TabBar />) })
}

function tabItem(paperId: string): HTMLElement {
  const item = tabHost?.querySelector<HTMLElement>(`[data-tab-id="${paperId}"]`)
  if (item === null || item === undefined) throw new Error('tab 不在场')
  return item
}

function closeButton(paperId: string): HTMLButtonElement {
  const button = tabItem(paperId).querySelector<HTMLButtonElement>('.rdr-tab-close')
  if (button === null) throw new Error('关闭叉不在场')
  return button
}

function noteTextarea(): HTMLTextAreaElement {
  const el = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="笔记正文"]')
  if (el === null) throw new Error('笔记正文不在场')
  return el
}

function dialogText(): string {
  return document.querySelector('[role="dialog"]')?.textContent ?? ''
}

function dialogButton(selector: string): HTMLButtonElement {
  const el = document.querySelector<HTMLButtonElement>(selector)
  if (el === null) throw new Error(`对话框按钮不在场: ${selector}`)
  return el
}

/** 重试后进入的确认相：只锚稳定 testid 与错误态退场，不锚 R08 迁移前后的文案/按钮名 */
function expectConfirmDialog(): void {
  const text = dialogText()
  expect(text).not.toBe('')
  expect(text).not.toContain('笔记保存结果待确认')
  expect(text).not.toContain('有修改未能落库')
  expect(dialogButton('[data-testid="close-tab-confirm-yes"]').disabled).toBe(false)
}

async function click(el: HTMLElement): Promise<void> {
  await act(async () => { el.click() })
  await settle()
}

async function pressDeleteWithoutBlur(paperId: string): Promise<void> {
  act(() => {
    tabItem(paperId).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true })
    )
  })
  await settle()
}

function registerHandle(id: string, flush: (options?: TextFlushOptions) => Promise<unknown>): void {
  registerDraftFlush(id, flush)
  registeredHandles.push(id)
}

describe('Task 5 A1 总评失败归因与关页恢复', () => {
  it('挂载总评丢回执未决（Delete 不失焦）：独立未决文案、零假脏；恢复重试核实后按 U 真关一次', async () => {
    const paperId = 'p-close-note-unresolved'
    const instanceId = `tab-${paperId}`
    const content = '总评-未决原件'
    await boot({ faults: { afterMain: 2 } })
    await typeUntilIdle(world, paperId, content)
    await world.pass(1)
    await settle()
    const lost = world.sample(paperId)
    expect([lost.dbText, lost.writes, lost.past, lost.pending, lost.failed, lost.rendererUnsettled]).toEqual([
      content, 1, 1, true, true, true
    ])
    expect(world.log.dropped).toBe(2)
    expect(tabNoteAwaitingVerify(paperId)).toBe(true)

    mountTabBar()
    expect(document.activeElement).toBe(noteTextarea())
    // 传输仍未恢复：正文焦点未失，Delete 关页仍进入核实验证失败分支
    world.faults.afterMain = 2
    await pressDeleteWithoutBlur(paperId)
    const closing = useReaderStore.getState().tabs[paperId]?.closing
    expect(closing?.phase).toBe('error')
    expect(closing?.error).toBe('笔记保存结果待确认')
    const tab = useReaderStore.getState().tabs[paperId]
    expect(tab?.dirty).not.toBe(true)
    expect(tab?.unfinalized).toBe(true)
    expect(tab?.editRevision).toBe(1)
    const text = dialogText()
    expect(text).toContain('笔记保存结果待确认')
    expect(text).toMatch(/核实|核对/)
    expect(text).not.toContain('有修改未能落库')
    expect(text).not.toContain('标注写失败')
    expect(text).not.toContain('修改已自动保存')
    expect(text).not.toContain('当前文件未被标记为已保存')
    expect(dialogButton('[data-testid="close-tab-retry"]').textContent).toContain('重试')
    const held = world.sample(paperId)
    expect([held.pending, held.failed, held.draft, held.dbText, held.writes]).toEqual([
      true, true, content, content, 1
    ])
    expect(tabNoteAwaitingVerify(paperId)).toBe(true)
    expect(held.rendererUnsettled).toBe(true)
    expect(world.log.cancelStatuses).toEqual(['committed'])
    expect(world.log.dropped).toBe(4)
    expect(boundaryCalls).toEqual([])

    world.recover()
    await click(dialogButton('[data-testid="close-tab-retry"]'))
    const confirming = useReaderStore.getState().tabs[paperId]
    expect(confirming?.closing?.phase).toBe('confirm')
    expectConfirmDialog()
    expect(confirming?.dirty).not.toBe(true)
    expect(confirming?.unfinalized).toBe(true)
    expect(confirming?.editRevision).toBe(1)
    const verified = world.sample(paperId)
    expect([
      verified.dbText, verified.draft, verified.writes, verified.past, verified.future,
      verified.pending, verified.failed, verified.writeState, verified.display, verified.rendererUnsettled
    ]).toEqual([content, content, 1, 1, 0, false, false, 'saved', '', false])
    expect(verified.ack).toBe(verified.maxSent)
    expect(verified.residualDrafts).toBe(false)
    expect(tabNoteAwaitingVerify(paperId)).toBe(false)
    expect(world.log.cancelStatuses).toEqual(['committed', 'committed'])
    expect(world.log.noteSubmits).toEqual([1, 1, 1, 1, 1])
    expect(world.log.dropped).toBe(4)
    expect(world.log.otherSubmits).not.toContainEqual(expect.stringMatching(/^finalize-/))
    expect(boundaryCalls).toEqual([])

    await click(dialogButton('[data-testid="close-tab-confirm-yes"]'))
    expect(useReaderStore.getState().tabs[paperId]).toBeUndefined()
    expect(useReaderStore.getState().order).toEqual([])
    expect(boundaryCalls).toEqual([{ scopeId: paperId, closedInstance: instanceId, generation }])
  })

  it('明确回滚（实际失焦后点叉）：保留原失败文案、不入未决、不置假脏；恢复重试换号写一次后真关', async () => {
    const paperId = 'p-close-note-abort'
    const instanceId = `tab-${paperId}`
    const content = '总评-明确失败'
    await boot({ abortInsert: true })
    world.open(paperId, instanceId)
    await world.pass(0)
    mountTabBar()
    world.type(content)
    expect(useReaderStore.getState().tabs[paperId]?.unfinalized).toBe(true)
    // 实际失焦触发 blur 立即写：事务插入后中止=明确失败零写，原件不保留
    await act(async () => { noteTextarea().blur() })
    await settle()
    const failedBlur = world.sample(paperId)
    expect([failedBlur.dbText, failedBlur.writes, failedBlur.abortHits, failedBlur.pending, failedBlur.failed]).toEqual([
      null, 0, 1, true, true
    ])
    expect(failedBlur.rendererUnsettled).toBe(false)
    expect(tabNoteAwaitingVerify(paperId)).toBe(false)
    expect(world.log.noteSubmits).toEqual([1])

    await click(closeButton(paperId))
    const closing = useReaderStore.getState().tabs[paperId]?.closing
    expect(closing?.phase).toBe('error')
    expect(closing?.error).toBe('笔记保存失败')
    expect(useReaderStore.getState().tabs[paperId]?.dirty).not.toBe(true)
    const text = dialogText()
    expect(text).toContain('有修改未能落库：笔记保存失败。请重试保存后再关闭。')
    expect(text).toContain(closeTabErrorText('笔记保存失败'))
    expect(text).not.toContain('笔记保存结果待确认')
    const failedClose = world.sample(paperId)
    expect([failedClose.dbText, failedClose.writes, failedClose.abortHits, failedClose.pending, failedClose.failed]).toEqual([
      null, 0, 2, true, true
    ])
    expect(tabNoteAwaitingVerify(paperId)).toBe(false)
    expect(world.log.noteSubmits).toEqual([1, 2])
    expect(world.log.cancelStatuses).toEqual([])
    expect(boundaryCalls).toEqual([])

    world.recover()
    await click(dialogButton('[data-testid="close-tab-retry"]'))
    const confirming = useReaderStore.getState().tabs[paperId]
    expect(confirming?.closing?.phase).toBe('confirm')
    expectConfirmDialog()
    expect(confirming?.dirty).not.toBe(true)
    expect(confirming?.unfinalized).toBe(true)
    expect(confirming?.editRevision).toBe(1)
    const saved = world.sample(paperId)
    expect([
      saved.dbText, saved.draft, saved.writes, saved.abortHits, saved.past, saved.future,
      saved.pending, saved.failed, saved.writeState, saved.display, saved.rendererUnsettled
    ]).toEqual([content, content, 1, 2, 1, 0, false, false, 'saved', '', false])
    expect(saved.ack).toBe(saved.maxSent)
    expect(tabNoteAwaitingVerify(paperId)).toBe(false)
    expect(world.log.noteSubmits).toEqual([1, 2, 3])
    expect(world.log.cancelStatuses).toEqual([])
    expect(world.log.dropped).toBe(0)
    expect(boundaryCalls).toEqual([])

    await click(dialogButton('[data-testid="close-tab-confirm-yes"]'))
    expect(useReaderStore.getState().tabs[paperId]).toBeUndefined()
    expect(boundaryCalls).toEqual([{ scopeId: paperId, closedInstance: instanceId, generation }])
  })

  it('关闭等待期间重新聚焦总评，失败弹窗接管焦点不代替用户重试', async () => {
    const paperId = 'p-close-refocus'
    await boot({ abortInsert: true })
    world.open(paperId, `tab-${paperId}`)
    await world.pass(0)
    mountTabBar()
    world.type('关闭前的原稿')
    // 点叉之前，正文的普通失焦照常立存。关闭时再次尝试保存。
    act(() => closeButton(paperId).focus())
    await settle()
    expect(world.sample(paperId).abortHits).toBe(1)
    world.hold(1)
    await click(closeButton(paperId))
    expect(useReaderStore.getState().tabs[paperId]?.closing?.phase).toBe('flushing')
    act(() => noteTextarea().focus())
    expect(document.activeElement === noteTextarea()).toBe(true)
    world.releaseHeld()
    await settle()
    expect(dialogText()).toContain(closeTabErrorText('笔记保存失败'))
    expect(document.activeElement?.getAttribute('role')).toBe('dialog')
    const held = world.sample(paperId)
    expect(held.draft).toBe('关闭前的原稿')
    expect([held.abortHits, held.writes, held.pending, held.failed]).toEqual([2, 0, true, true])
    expect(world.log.noteSubmits).toEqual([1, 2])
    expect(boundaryCalls).toEqual([])

    world.recover()
    await click(dialogButton('[data-testid="close-tab-retry"]'))
    expectConfirmDialog()
    expect(world.log.noteSubmits).toEqual([1, 2, 3])
    expect(world.sample(paperId).dbText).toBe('关闭前的原稿')
    await click(dialogButton('[data-testid="close-tab-confirm-yes"]'))
    expect(boundaryCalls).toEqual([{ scopeId: paperId, closedInstance: `tab-${paperId}`, generation }])
  })

  it('正常在途（originals 暂真）：关页等待在途落定后按 U 进入确认，不误报未决', async () => {
    const paperId = 'p-close-note-inflight'
    const instanceId = `tab-${paperId}`
    const content = '总评-正常在途'
    await boot()
    await typeUntilIdle(world, paperId, content)
    world.hold(1)
    await world.pass(1)
    expect(world.log.held).toBe(1)
    expect(tabNoteAwaitingVerify(paperId)).toBe(true)
    mountTabBar()

    await click(closeButton(paperId))
    expect(useReaderStore.getState().tabs[paperId]?.closing?.phase).toBe('flushing')
    expect(useReaderStore.getState().tabs[paperId]?.dirty).not.toBe(true)
    expect(dialogText()).toBe('')

    world.releaseHeld()
    await settle()
    const closing = useReaderStore.getState().tabs[paperId]?.closing
    expect(closing?.phase).toBe('confirm')
    expectConfirmDialog()
    expect(useReaderStore.getState().tabs[paperId]?.dirty).not.toBe(true)
    const saved = world.sample(paperId)
    expect([
      saved.dbText, saved.writes, saved.past, saved.pending, saved.failed, saved.rendererUnsettled
    ]).toEqual([content, 1, 1, false, false, false])
    expect(tabNoteAwaitingVerify(paperId)).toBe(false)
    expect(world.log.noteSubmits).toEqual([1])
    expect(world.log.cancelStatuses).toEqual([])
    expect(boundaryCalls).toEqual([])

    await click(dialogButton('[data-testid="close-tab-confirm-yes"]'))
    expect(useReaderStore.getState().tabs[paperId]).toBeUndefined()
    expect(boundaryCalls).toEqual([{ scopeId: paperId, closedInstance: instanceId, generation }])
  })

  it('无挂载句柄（面板卸载后）丢回执未决：关页重试经 notes 收口核原号，不换号、恢复后真关', async () => {
    const paperId = 'p-close-note-detached'
    const instanceId = `tab-${paperId}`
    const content = '总评-离体未决'
    await boot({ faults: { afterMain: 20 } })
    world.open(paperId, instanceId)
    await world.pass(0)
    mountTabBar()
    world.type(content)
    world.closePanel()
    await settle()
    const unmounted = world.sample(paperId)
    expect([unmounted.dbText, unmounted.writes, unmounted.pending, unmounted.failed, unmounted.rendererUnsettled]).toEqual([
      content, 1, true, true, true
    ])
    expect(tabNoteAwaitingVerify(paperId)).toBe(true)
    expect(unmounted.distinctSent).toBe(1)

    await click(closeButton(paperId))
    const closing = useReaderStore.getState().tabs[paperId]?.closing
    expect(closing?.phase).toBe('error')
    expect(closing?.error).toBe('笔记保存结果待确认')
    expect(useReaderStore.getState().tabs[paperId]?.dirty).not.toBe(true)
    const text = dialogText()
    expect(text).toContain('笔记保存结果待确认')
    expect(text).toMatch(/核实|核对/)
    expect(text).not.toContain('有修改未能落库')
    expect(text).not.toContain('标注写失败')
    const note = useNotesStore.getState().noteByPaper[paperId]
    expect([note?.contentMd, note?.pending, note?.saveFailed]).toEqual([content, true, true])
    expect(tabNoteAwaitingVerify(paperId)).toBe(true)
    expect(world.sample(paperId).rendererUnsettled).toBe(true)
    expect(world.log.cancelStatuses.length).toBeGreaterThan(0)
    expect(world.log.cancelStatuses.every((status) => status === 'committed')).toBe(true)
    expect(boundaryCalls).toEqual([])

    world.recover()
    await click(dialogButton('[data-testid="close-tab-retry"]'))
    const confirming = useReaderStore.getState().tabs[paperId]
    expect(confirming?.closing?.phase).toBe('confirm')
    expectConfirmDialog()
    expect(confirming?.dirty).not.toBe(true)
    expect(confirming?.unfinalized).toBe(true)
    const verified = world.sample(paperId)
    expect([
      verified.dbText, verified.writes, verified.past, verified.future,
      verified.pending, verified.failed, verified.rendererUnsettled
    ]).toEqual([content, 1, 1, 0, false, false, false])
    expect(verified.ack).toBe(verified.maxSent)
    expect(verified.residualDrafts).toBe(false)
    expect(tabNoteAwaitingVerify(paperId)).toBe(false)
    expect(world.log.noteSubmits.every((id) => id === 1)).toBe(true)
    expect(world.log.cancelStatuses.every((status) => status === 'committed')).toBe(true)
    expect(boundaryCalls).toEqual([])

    await click(dialogButton('[data-testid="close-tab-confirm-yes"]'))
    expect(useReaderStore.getState().tabs[paperId]).toBeUndefined()
    expect(boundaryCalls).toEqual([{ scopeId: paperId, closedInstance: instanceId, generation }])
  })

  it.each(['failed', 'throw'] as const)(
    '无归因挂载句柄失败（%s）：仍置标注脏并报标注写失败',
    async (mode) => {
      const paperId = `p-close-note-unattributed-${mode}`
      await boot()
      world.open(paperId, `tab-${paperId}`)
      await world.pass(0)
      mountTabBar()
      const handleId = `unattributed-${mode}`
      registerHandle(handleId, async () => {
        if (mode === 'throw') throw new Error('handle boom')
        return 'failed'
      })
      await click(closeButton(paperId))
      const closing = useReaderStore.getState().tabs[paperId]?.closing
      expect(closing?.phase).toBe('error')
      expect(closing?.error).toBe('标注写失败')
      expect(useReaderStore.getState().tabs[paperId]?.dirty).toBe(true)
      expect(dialogText()).toContain(closeTabErrorText('标注写失败'))
      expect(useReaderStore.getState().tabs[paperId]).toBeDefined()
      expect(boundaryCalls).toEqual([])
    }
  )

  it('混合失败（真实总评回滚＋批注目标失败）：保留标注保护并置标注脏', async () => {
    const mixedPaper = 'p-close-note-mixed'
    await boot({ abortInsert: true })
    world.open(mixedPaper, `tab-${mixedPaper}`)
    await world.pass(0)
    mountTabBar()
    world.type('总评-混合失败')
    registerHandle('mixed-anno', async (options) => {
      options?.reportFailure?.({ paperId: mixedPaper, kind: 'annotation-comment', annotationId: 'anno-mix' })
      return 'failed'
    })
    await click(closeButton(mixedPaper))
    const mixedClosing = useReaderStore.getState().tabs[mixedPaper]?.closing
    expect(mixedClosing?.phase).toBe('error')
    expect(mixedClosing?.error).toBe('标注写失败')
    expect(useReaderStore.getState().tabs[mixedPaper]?.dirty).toBe(true)
    expect(dialogText()).toContain(closeTabErrorText('标注写失败'))
    expect(world.sample(mixedPaper).abortHits).toBe(1)
    expect(boundaryCalls).toEqual([])
  })

  it('既有真脏在总评失败后保留，不被归因修正清除', async () => {
    const paperId = 'p-close-note-real-dirty'
    await boot({ abortInsert: true })
    world.open(paperId, `tab-${paperId}`)
    await world.pass(0)
    mountTabBar()
    act(() => { useReaderStore.getState().markTabDirty(paperId) })
    world.type('总评-真脏在')
    await click(closeButton(paperId))
    const closing = useReaderStore.getState().tabs[paperId]?.closing
    expect(closing?.phase).toBe('error')
    expect(closing?.error).not.toBe('笔记保存结果待确认')
    expect(useReaderStore.getState().tabs[paperId]?.dirty).toBe(true)
    expect(useReaderStore.getState().tabs[paperId]).toBeDefined()
    expect(boundaryCalls).toEqual([])
  })
})
