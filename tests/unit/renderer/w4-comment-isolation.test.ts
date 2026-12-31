// @vitest-environment jsdom
/**
 * W4 隔离档批注 comment 写域件——核心写路径组（真实 SQLite + 真实 W1 协调器经
 * 隔离桥桩，夹具单源=tests/utils/w4-isolation-fixture.ts）。
 * 断言：A→B、B→C 相邻自动保存各恰一条单元；重复失焦零写零单元；意图任务排在
 * 在途写之后并以事务内实读行为 expected 补写（撤销回实读行）；旧写失败后冻结值
 * 落库（失败零单元）；丢回执同号核账只结算一次；快照换代判废零写；收口句柄复
 * 用（重复收口单次冻结）；篇级等待表失败拦截高亮；局部撤销和解移栈/重挂；常规
 * 档 blur 不接新面；卸载入口宿主收口；不同篇无因果；总评写零 W1 单元。
 * 返工/复审组见 w4-comment-isolation-rework.test.ts，SelectionLayer 组见
 * w4-comment-isolation-selection.test.ts（本文件超 500 行按测试组拆分的产物）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))

import { makeTab } from '../../utils/factories'
import { makeApiStub, toastSpy } from '../../utils/api-client-mock'
import { seedPaper } from '../../utils/lineage-history-db'
import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  paperId,
  tabInstanceId,
  db,
  repos,
  generation,
  coordinator,
  insertAnnotation,
  seedStoreRow,
  dbRow,
  type W4SubmitGate
} from '../../utils/w4-isolation-fixture'
// [T6.3-B 旧合约补接线] 直接构造逆向请求的信封来源 C 读取口（夹具已核 store 现值）
import { currentFixtureFolder } from '../../utils/renderer-fixture-folder'
import { topicHistoryResponseSchema } from '../../../src/shared/history/topic-isolation-surface'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { currentReaderAuthorityEpoch } from '../../../src/renderer/shared/history/reader-history-backend'
import { installNoteTopicBridgeFromAssembly, resetNoteTopicBridgeForTests } from '../../../src/renderer/features/reader/state/note-topic-bridge-assembly'
import {
  dispatchCommentSave,
  dispatchCommentTextReconcile,
  waitForPaperCommentCloseouts
} from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import type { RawWriteStartTicket } from '../../../src/renderer/shared/history/text-history-command-context'
import { TextController } from '../../../src/renderer/features/reader/state/reader-text-controller'
import { useAnnotationDraft } from '../../../src/renderer/features/reader/interact/use-annotation-draft'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { Annotation } from '../../../src/shared/models/annotation'

let submitCalls: number[] = []
let submitCommands: string[] = []
let submitGate: W4SubmitGate | null = null
let failRequestIds: Set<number> = new Set()
const workspaceRef = { current: 'default' }

beforeEach(() => {
  submitCalls = []
  submitCommands = []
  submitGate = null
  failRequestIds = new Set()
  setupW4IsolationFixture({
    workspaceRef,
    submitCalls: () => submitCalls,
    submitCommands: () => submitCommands,
    submitGate: () => submitGate,
    failRequestIds: () => failRequestIds
  })
})

afterEach(() => {
  teardownW4IsolationFixture()
})

describe('W4 隔离批注 comment 写', () => {
  it('A→B、B→C 相邻自动保存各恰一条单元，回执推进 store 与版本', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    const first = await dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true }) as { ok: boolean }
    expect(first.ok).toBe(true)
    expect(dbRow(row.id).comment).toBe('B')
    expect(useReaderStore.getState().tabs[paperId]?.annotations[0]?.comment).toBe('B')
    expect(coordinator.getSnapshot(generation).version).toBe(1)
    const second = await dispatchCommentSave({ annotation: row, comment: 'C', isGenerationCurrent: () => true }) as { ok: boolean }
    expect(second.ok).toBe(true)
    expect(dbRow(row.id).comment).toBe('C')
    const snapshot = coordinator.getSnapshot(generation)
    expect(snapshot.version).toBe(2)
    expect(snapshot.past).toHaveLength(2)
    expect(submitCalls).toEqual([1, 2])
  })

  it('重复失焦零写：同值再保存走 main noop，零单元零版本零行更新', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    await dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true })
    const updatedAtAfterFirst = dbRow(row.id).updatedAt
    const repeat = await dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true }) as { ok: boolean }
    expect(repeat.ok).toBe(true)
    expect(dbRow(row.id).comment).toBe('B')
    expect(dbRow(row.id).updatedAt).toBe(updatedAtAfterFirst)
    const snapshot = coordinator.getSnapshot(generation)
    expect(snapshot.version).toBe(1)
    expect(snapshot.past).toHaveLength(1)
    expect(submitCalls).toEqual([1, 2])
  })

  it('意图任务排在在途写之后：旧写落后一修订时以事务内实读行为 expected 补写，撤销回实读行', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    submitGate = { requestId: 1, release: () => undefined, armed: false }
    const firstFlight = dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true })
    const secondFlight = dispatchCommentSave({ annotation: row, comment: 'C', isGenerationCurrent: () => true })
    await vi.waitFor(() => expect(submitGate?.armed).toBe(true))
    submitGate.release()
    expect((await firstFlight as { ok: boolean }).ok).toBe(true)
    expect((await secondFlight as { ok: boolean }).ok).toBe(true)
    expect(dbRow(row.id).comment).toBe('C')
    const snapshot = coordinator.getSnapshot(generation)
    expect(snapshot.past).toHaveLength(2)
    const secondUnit = snapshot.past[1]!
    const forward = secondUnit.forward as { before: Annotation; after: Annotation }
    // 补写结算 before=事务内实读行 B（不是捕获刻 store 的 A）
    expect(forward.before.comment).toBe('B')
    expect(forward.after.comment).toBe('C')
    // 撤销补写 C 回实读行 B
    const undo = topicHistoryResponseSchema.parse(
      await coordinator.submit(generation, {
        requestId: 3,
        direction: 'undo',
        expectedUnitId: secondUnit.unitId,
        expectedHistoryVersion: 2,
        // [T6.3-B] 直接构造的逆向请求补信封身份：实例=原正向冻结 tab 实例、
        // 来源=夹具已核 C（store 现值——不从请求反推）
        originInstance: tabInstanceId,
        source: currentFixtureFolder()
      })
    )
    expect(undo.status).toBe('committed')
    expect(dbRow(row.id).comment).toBe('B')
  })

  it('旧写失败后冻结值落库：失败零单元零写，补写恰一条单元', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    const firstFlight = dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true })
    // 旧写失败（课题装配缺失——fail-closed 零写）；失败呈现走既有 toast+dirty
    workspaceRef.current = 'stale-workspace'
    const first = await firstFlight as { ok: boolean }
    expect(first.ok).toBe(false)
    workspaceRef.current = 'default'
    expect(dbRow(row.id).comment).toBe('A')
    expect(coordinator.getSnapshot(generation).past).toHaveLength(0)
    expect(useReaderStore.getState().tabs[paperId]?.dirty).toBe(true)
    expect(toastSpy).toHaveBeenCalled()
    const second = await dispatchCommentSave({ annotation: row, comment: 'C', isGenerationCurrent: () => true }) as { ok: boolean }
    expect(second.ok).toBe(true)
    expect(dbRow(row.id).comment).toBe('C')
    expect(useReaderStore.getState().tabs[paperId]?.dirty).toBe(false)
    expect(coordinator.getSnapshot(generation).past).toHaveLength(1)
    expect(coordinator.getSnapshot(generation).version).toBe(1)
  })

  it('丢回执：同号同载荷核账重试只结算一次', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    failRequestIds.add(1)
    const result = await dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true }) as { ok: boolean }
    expect(result.ok).toBe(true)
    expect(dbRow(row.id).comment).toBe('B')
    // 同号两次提交（首发丢回执+核账重试），协调器只结算一条单元
    expect(submitCalls).toEqual([1, 1])
    expect(coordinator.getSnapshot(generation)).toMatchObject({ version: 1 })
    expect(coordinator.getSnapshot(generation).past).toHaveLength(1)
  })

  it('快照换代：旧意图判废零写（不提交、不误清）', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    const result = await dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => false }) as { ok: boolean }
    expect(result.ok).toBe(false)
    expect(submitCalls).toEqual([])
    expect(dbRow(row.id).comment).toBe('A')
    expect(coordinator.getSnapshot(generation).past).toHaveLength(0)
  })

  it('重复 blur 复用同一收口句柄：单次冻结单次提交，双写面共享终态', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    submitGate = { requestId: 1, release: () => undefined, armed: false }
    const first = dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true })
    const second = dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true })
    expect(second).toBe(first as unknown)
    await vi.waitFor(() => expect(submitGate?.armed).toBe(true))
    submitGate.release()
    await first
    expect(submitCalls).toEqual([1])
    expect(coordinator.getSnapshot(generation).past).toHaveLength(1)
  })

  it('篇级等待表：前序明确失败拦截高亮等待；成功与空表放行', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    expect(await waitForPaperCommentCloseouts({ workspaceId: 'default', paperId, tabInstanceId })).toBe('ok')
    // 挂起中的前序明确失败：等待面与意图任务并发（旧写在途→失败）
    submitGate = { requestId: 1, release: () => undefined, armed: false }
    const failedFlight = dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true })
    const waitPromise = waitForPaperCommentCloseouts({ workspaceId: 'default', paperId, tabInstanceId })
    await vi.waitFor(() => expect(submitGate?.armed).toBe(true))
    workspaceRef.current = 'stale-workspace'
    submitGate.release()
    expect((await failedFlight as { ok: boolean }).ok).toBe(false)
    expect(await waitPromise).toBe('failed')
    workspaceRef.current = 'default'
    // 另一 tab 实例不受影响
    expect(await waitForPaperCommentCloseouts({ workspaceId: 'default', paperId, tabInstanceId: 'tab-other' })).toBe('ok')
    const committed = await dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true }) as { ok: boolean }
    expect(committed.ok).toBe(true)
    expect(await waitForPaperCommentCloseouts({ workspaceId: 'default', paperId, tabInstanceId })).toBe('ok')
  })

  it('局部撤销和解：完全抵消移栈、同值失焦零写；局部重做原位重挂', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    await dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true })
    expect(coordinator.getSnapshot(generation).past).toHaveLength(1)
    // 局部 Ctrl+Z：恰一次 SQLite 逆写落库 A，随后派发和解
    repos.annotations.update({ ...row, comment: 'A', updatedAt: '2026-01-02T00:00:00.000Z' })
    dispatchCommentTextReconcile({
      annotationId: row.id,
      paperId,
      direction: 'undo',
      reversedFrom: 'B',
      actualEndRow: dbRow(row.id)
    })
    await expect.poll(() => coordinator.getSnapshot(generation).past.length, { timeout: 2000 }).toBe(0)
    expect(coordinator.getSnapshot(generation).version).toBe(2)
    // 同值失焦零写（无关联单元可和解、无在途句柄）
    expect(await waitForPaperCommentCloseouts({ workspaceId: 'default', paperId, tabInstanceId })).toBe('ok')
    // 局部重做：逆写落库 B → 重挂（原载荷原位）
    repos.annotations.update({ ...row, comment: 'B', updatedAt: '2026-01-03T00:00:00.000Z' })
    dispatchCommentTextReconcile({
      annotationId: row.id,
      paperId,
      direction: 'redo',
      reversedFrom: 'B',
      actualEndRow: dbRow(row.id)
    })
    await expect.poll(() => coordinator.getSnapshot(generation).past.length, { timeout: 2000 }).toBe(1)
    expect(coordinator.getSnapshot(generation).version).toBe(3)
    expect(dbRow(row.id).comment).toBe('B')
    // 重挂后全局撤销可用（写回 A）
    const undo = topicHistoryResponseSchema.parse(
      await coordinator.submit(generation, {
        requestId: submitCalls.length + 10,
        direction: 'undo',
        expectedUnitId: coordinator.getSnapshot(generation).past[0]!.unitId,
        expectedHistoryVersion: 3,
        // [T6.3-B] 直接构造的逆向请求补信封身份：实例=原正向冻结 tab 实例、
        // 来源=夹具已核 C（store 现值——不从请求反推）
        originInstance: tabInstanceId,
        source: currentFixtureFolder()
      })
    )
    expect(undo.status).toBe('committed')
    expect(dbRow(row.id).comment).toBe('A')
  })

  it('常规档不接新面：无 blurIntent 端口的控制器 blur 仍走 writeNow 持久通道', async () => {
    const persist = vi.fn(async (_value: string, _context?: unknown, _flag?: boolean | RawWriteStartTicket) => true)
    const controller = new TextController(
      { paperId, kind: 'annotation-comment', annotationId: 'anno-plain' },
      'A',
      { persist, persistRaw: persist, historyWriteRaw: persist, onChange: () => undefined }
    )
    controller.edit('B')
    controller.blur()
    await vi.waitFor(() => expect(persist).toHaveBeenCalledTimes(1))
    expect(persist.mock.calls[0]?.[0]).toBe('B')
  })

  it('隔离档控制器 blur：意图端口接管（writeNow 不并发），账面由 settle 推进且定时器零重发', async () => {
    vi.useFakeTimers()
    try {
      const persist = vi.fn(async (_value: string, _context?: unknown, _flag?: boolean | RawWriteStartTicket) => true)
      let intentValue: string | null = null
      const controller = new TextController(
        { paperId, kind: 'annotation-comment', annotationId: 'anno-iso' },
        'A',
        {
          persist,
          persistRaw: persist,
          historyWriteRaw: persist,
          onChange: () => undefined,
          blurIntent: (value) => {
            intentValue = value
            controller.holdBlurIntent(value, Promise.resolve({ ok: true, row: null }))
            return true
          }
        }
      )
      controller.edit('B')
      controller.blur()
      expect(intentValue).toBe('B')
      expect(persist).not.toHaveBeenCalled()
      // 意图在途：1.5s 空闲计时零重发（等值抑制）
      vi.advanceTimersByTime(1600)
      expect(persist).not.toHaveBeenCalled()
      controller.settleBlurIntent('B', true)
      expect(controller.persistedValue()).toBe('B')
      expect(controller.view().saveState).toBe('saved')
      // 兑现后的空闲写：已落库零写
      vi.advanceTimersByTime(1600)
      expect(persist).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('IME 定案：组词整组一项入栈，失焦意图携带终值零重发', async () => {
    vi.useFakeTimers()
    try {
      const persist = vi.fn(async (_value: string, _context?: unknown, _flag?: boolean | RawWriteStartTicket) => true)
      const intentValues: string[] = []
      const controller = new TextController(
        { paperId, kind: 'annotation-comment', annotationId: 'anno-ime' },
        'A',
        {
          persist,
          persistRaw: persist,
          historyWriteRaw: persist,
          onChange: () => undefined,
          blurIntent: (value) => {
            intentValues.push(value)
            controller.holdBlurIntent(value, Promise.resolve({ ok: true, row: null }))
            return true
          }
        }
      )
      controller.compositionStart()
      controller.edit('组词中')
      controller.edit('定稿文本')
      controller.compositionEnd()
      // 组词整组一项：A→定稿文本恰一个本地单元（组词期片段不并入历史）
      expect(controller.view().canUndo).toBe(true)
      controller.blur()
      expect(intentValues).toEqual(['定稿文本'])
      expect(persist).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1600)
      expect(persist).not.toHaveBeenCalled()
      controller.settleBlurIntent('定稿文本', true)
      expect(controller.persistedValue()).toBe('定稿文本')
      expect(controller.view().saveState).toBe('saved')
    } finally {
      vi.useRealTimers()
    }
  })

  it('不同篇 C 先完成：C 与 A 无因果、各自按领域队列运行，A 侧在途不阻塞 C 落库', async () => {
    seedPaper(db, 'p-2')
    const rowA = insertAnnotation('A')
    const rowC = repos.annotations.insert('p-2', {
      page: 0, kind: 'highlight', color: 'yellow', quoteText: '另篇引文', prefixText: '', suffixText: '',
      startOffset: 0, endOffset: 1, rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment: ''
    })
    useReaderStore.setState({
      tabs: {
        [paperId]: makeTab(paperId, { instanceId: tabInstanceId, annotations: [rowA] }),
        'p-2': makeTab('p-2', { instanceId: 'tab-p2', annotations: [rowC] })
      },
      activeId: paperId
    })
    submitGate = { requestId: 1, release: () => undefined, armed: false }
    const flightA = dispatchCommentSave({ annotation: rowA, comment: 'B', isGenerationCurrent: () => true })
    const flightC = dispatchCommentSave({ annotation: rowC, comment: 'C 已落', isGenerationCurrent: () => true })
    await vi.waitFor(() => expect(submitGate?.armed).toBe(true))
    // A 侧意图在途（stub 门未放行），C 侧写不被阻塞
    expect((await flightC as { ok: boolean }).ok).toBe(true)
    expect(dbRow(rowC.id).comment).toBe('C 已落')
    submitGate.release()
    expect((await flightA as { ok: boolean }).ok).toBe(true)
    expect(dbRow(rowA.id).comment).toBe('B')
    // C 先提交（stub 调用序=门先于协调器；提交序按协调器到达序）：past[0]=C 单元
    expect(coordinator.getSnapshot(generation).past).toHaveLength(2)
    expect(coordinator.getSnapshot(generation).past[0]?.scopeId[0]).toBe('p-2')
    expect(coordinator.getSnapshot(generation).past[1]?.scopeId[0]).toBe(paperId)
    expect(submitCalls).toEqual([1, 2])
  })

  it('卸载入口：带目标身份的宿主经同一收口边界立存未落库值并登记等待表', async () => {
    ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
    const row = insertAnnotation('A')
    seedStoreRow(row)
    let host: HTMLDivElement | null = null
    let root: Root | null = null
    const HookHost = (props: { annotation: Annotation }) => {
      const draft = useAnnotationDraft(
        { paperId: props.annotation.paperId, kind: 'annotation-comment', annotationId: props.annotation.id },
        props.annotation.comment,
        {
          onAutosave: async () => true,
          onAutosaveRaw: async () => ({ ok: true, row: null }),
          onBlurIntent: (args) => dispatchCommentSave({
            annotation: props.annotation,
            comment: args.value,
            isGenerationCurrent: args.isGenerationCurrent,
            settle: args.settle
          }),
          isolationCloseoutOnUnmount: true
        }
      )
      return createElement('input', {
        value: draft.comment,
        onChange: (e: { target: { value: string } }) => draft.applyEdit(e.target.value)
      })
    }
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => {
      root!.render(createElement(HookHost, { annotation: row }))
    })
    const input = host.querySelector('input')!
    const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    await act(async () => {
      valueSetter?.call(input, 'B')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    // 未保存卸载：宿主收口经同一收口边界落库（等待表随行登记/释放）
    expect(await waitForPaperCommentCloseouts({ workspaceId: 'default', paperId, tabInstanceId })).toBe('ok')
    await act(async () => {
      root!.unmount()
    })
    await vi.waitFor(() => expect(dbRow(row.id).comment).toBe('B'))
    expect(coordinator.getSnapshot(generation).past).toHaveLength(1)
    expect(await waitForPaperCommentCloseouts({ workspaceId: 'default', paperId, tabInstanceId })).toBe('ok')
  })

  it('总评写缺 tab 实例身份 fail-closed：双路零写；完整实例正控恰一 topic 提交', async () => {
    // [W9①→W12-E2 02b] off/常规选档删除——总评普通写唯一路由=writeNoteViaTopic
    // （真入口每实际保存恰一项由 w9-paper-note-isolation 承载）。本条改锁 fail-closed
    // 负锚：无 tab 实例身份=无受控写身份（桥卸载）→派发失败零 submit 零旧写；
    // 正控=完整实例（seedStoreRow）→提交恰一 paper-note-save、旧口零降级。
    resetNoteTopicBridgeForTests()
    try {
      const notesSave = vi.fn(async () => ({ ok: true as const, data: { id: 'n-1', paperId, contentMd: '笔记', createdAt: 'c', updatedAt: 'u' } }))
      makeApiStub({ notes: { save: notesSave } })
      const { createNotesPersistence } = await import('../../../src/renderer/features/notes/notes.persistence')
      const persistence = createNotesPersistence({
        readPayload: () => ({ contentMd: '笔记' }),
        captureCtx: () => ({ seqAtDispatch: 1, authorityEpochAtDispatch: currentReaderAuthorityEpoch() }),
        onDispatch: () => undefined,
        onSettled: () => undefined,
        onFailed: () => undefined,
        onSettledContent: () => undefined
      })
      await expect(persistence.dispatch(paperId)).resolves.toMatchObject({ ok: false, row: null })
      expect(notesSave).not.toHaveBeenCalled()
      expect(submitCalls).toEqual([])
      expect(coordinator.getSnapshot(generation).past).toHaveLength(0)
      // 正控：完整实例（桥重装＋seedStoreRow）→topic 提交恰一，落库经真实执行体
      installNoteTopicBridgeFromAssembly()
      seedStoreRow(insertAnnotation(''))
      await expect(persistence.dispatch(paperId)).resolves.toMatchObject({ ok: true })
      expect(submitCommands).toEqual(['paper-note-save'])
      expect(notesSave).not.toHaveBeenCalled()
      expect(coordinator.getSnapshot(generation).past).toHaveLength(1)
    } finally {
      // 桥随 beforeEach 夹具重装——本格自净兜底（防同件后续格顺序依赖）
      installNoteTopicBridgeFromAssembly()
    }
  })
})
