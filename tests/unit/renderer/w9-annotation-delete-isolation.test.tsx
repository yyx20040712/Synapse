// @vitest-environment jsdom
/**
 * W9③ 独立删除隔离回执验证（矩阵③行 renderer 面；真实 SQLite＋真实 W1 协调器
 * 经隔离桥桩，夹具单源=tests/utils/w4-isolation-fixture.ts；弹层动作用 Probe 组件
 * 取真实 hook 面——annotation-late-echo 先例）：
 * 1) 真实菜单删（hook deleteAnnotation）隔离档：恰一条 reader/annotation-delete W1
 *    单元（冻结整行载荷）、B8 操作栈零入项、常规 IPC 零调用、墓碑/移行/置 U 原样；
 * 2) confirm 取消：零占号零提交零写；
 * 3) 明确失败（改键后删=conditional-write-conflict）：草稿回补留页可重试、dirty、
 *    零单元零墓碑；
 * 4) 结果未知（双传输失败）：保原号两次同号尝试、墓碑不打、草稿回填；
 * 5) W8 双方向：undo 重建（真实新 id 回显、旧 id 消失）、redo 删除重建 id；
 * 6) 旧文本目标删除后失效：关联表清空、迟到局部回执零派发（旧 UUID 不重挂）。
 */
import { toastSpy, makeApiStub } from '../../utils/api-client-mock'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))

import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  paperId,
  repos,
  generation,
  coordinator,
  insertAnnotation,
  seedStoreRow,
  dbRow
} from '../../utils/w4-isolation-fixture'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useAnnotationPopupActions, type AnnotationPopupActions } from '../../../src/renderer/features/reader/interact/annotation-popups-actions'
import {
  annotationWriteGen,
  isAnnotationWriteLive,
  peekAnnotationDraft,
  saveAnnotationDraft
} from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import type { TopicHistorySnapshot, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'
import type { TopicHistorySubmitResponseData } from '../../../src/renderer/shared/history/topic-history-client'
import { listCommentAssociationUnitIds } from '../../../src/renderer/features/reader/interact/annotation-comment-reconcile'
import { dispatchCommentSave, dispatchCommentTextReconcile } from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import { resetReaderReverseForTests } from '../../../src/renderer/features/reader/state/topic-reader-reverse'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'

let submitCalls: number[] = []
let submitCommands: string[] = []
let failIds: Set<number> = new Set()
const workspaceRef = { current: 'default' }
const deleteIpc = vi.fn()

let root: Root | null = null
let host: HTMLDivElement | null = null

function mountActions(): AnnotationPopupActions {
  let actions: AnnotationPopupActions | null = null
  function Probe(): null {
    actions = useAnnotationPopupActions({
      busy: false,
      setBusy: () => undefined,
      closeEditing: () => undefined,
      closeMenu: () => undefined,
      onChanged: () => undefined
    })
    return null
  }
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root!.render(<Probe />)
  })
  return actions!
}

beforeEach(() => {
  makeApiStub({})
  submitCalls = []
  submitCommands = []
  failIds = new Set()
  deleteIpc.mockReset()
  setupW4IsolationFixture({
    workspaceRef,
    submitCalls: () => submitCalls,
    submitCommands: () => submitCommands,
    submitGate: () => null,
    failRequestIds: () => new Set(failIds)
  })
  ;(window as unknown as Record<string, unknown>).api = {
    reader: {
      deleteAnnotation: deleteIpc,
      listAnnotations: async () => ({ ok: true as const, data: repos.annotations.listByPaper(paperId) })
    }
  }
  resetReaderReverseForTests()
})

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).api
  resetReaderReverseForTests()
  resetTabLanes()
  teardownW4IsolationFixture()
})

/** 真实 hook 面删注（confirm 桩只恢复自身——不清共享 toast spy 历史） */
async function menuDelete(row: ReturnType<typeof insertAnnotation>, confirmResult = true): Promise<void> {
  const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(confirmResult)
  const actions = mountActions()
  await act(async () => {
    await actions.deleteAnnotation(row)
  })
  confirmSpy.mockRestore()
}

describe('W9③ 独立删除隔离回执', () => {
  it('真实菜单删：恰一条 W1 删除单元、B8 零入项、常规 IPC 零调用、墓碑/置 U', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    saveAnnotationDraft(row.id, '挂载草稿', false)
    await menuDelete(row)
    // W1：恰一条 reader/annotation-delete（冻结整行=store 现值）；常规 IPC 零调用
    expect(submitCalls).toHaveLength(1)
    expect(submitCommands).toEqual(['annotation-delete'])
    expect(deleteIpc).not.toHaveBeenCalled()
    const unit = coordinator.getSnapshot(generation).past[0]!
    expect(unit.forward).toMatchObject({ kind: 'annotation-delete', annotationId: row.id, annotation: { comment: 'A', quoteText: 'W4 引文' } })
    // B8 操作栈零入项（只停 push delete 项）
    const { stackDepth } = await import('../../../src/renderer/features/reader/state/annotation-undo')
    expect(stackDepth(paperId)).toBe(0)
    // 墓碑/移行/置 U：写全判废、store 零行、dirty 清、unfinalized 置位
    expect(isAnnotationWriteLive(row.id, annotationWriteGen(row.id))).toBe(false)
    expect(useReaderStore.getState().tabs[paperId]?.annotations).toHaveLength(0)
    expect(useReaderStore.getState().tabs[paperId]?.unfinalized).toBe(true)
    expect(useReaderStore.getState().tabs[paperId]?.dirty).toBe(false)
    expect(repos.annotations.findById(row.id)).toBeNull()
  })

  it('confirm 取消：零占号零提交零写零墓碑', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    await menuDelete(row, false)
    expect(submitCalls).toHaveLength(0)
    expect(useReaderStore.getState().tabs[paperId]?.annotations).toHaveLength(1)
    expect(repos.annotations.findById(row.id)).not.toBeNull()
    expect(coordinator.getSnapshot(generation).past).toHaveLength(0)
  })

  it('明确失败（改键后删）：草稿回补留页可重试、dirty、零单元零墓碑', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    saveAnnotationDraft(row.id, '未落库草稿', false)
    // 冻结后真库旁路改值：主侧严格整行指纹拒绝
    repos.annotations.update({ ...dbRow(row.id), comment: '旁路值' })
    await menuDelete(row)
    expect(submitCalls).toHaveLength(1)
    expect(coordinator.getSnapshot(generation).past).toHaveLength(0)
    // 草稿回补（仅墓碑未打路径——恢复面不丢）、dirty、失败呈现
    expect(peekAnnotationDraft(row.id)).toMatchObject({ comment: '未落库草稿' })
    expect(isAnnotationWriteLive(row.id, annotationWriteGen(row.id))).toBe(true)
    expect(useReaderStore.getState().tabs[paperId]?.dirty).toBe(true)
    expect(useReaderStore.getState().tabs[paperId]?.annotations).toHaveLength(1)
    expect(toastSpy).toHaveBeenCalled()
  })

  it('结果未知（双传输失败）：保原号两次同号尝试、墓碑不打、草稿回填', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    saveAnnotationDraft(row.id, '未落库草稿', false)
    failIds = new Set([1])
    await menuDelete(row)
    expect(submitCalls).toEqual([1, 1])
    expect(coordinator.getSnapshot(generation).past).toHaveLength(0)
    expect(isAnnotationWriteLive(row.id, annotationWriteGen(row.id))).toBe(true)
    expect(peekAnnotationDraft(row.id)).toMatchObject({ comment: '未落库草稿' })
    expect(useReaderStore.getState().tabs[paperId]?.annotations).toHaveLength(1)
    expect(toastSpy).toHaveBeenCalled()
  })

  it('W8 双方向：undo 重建真实新 id 回显（旧 id 消失）、redo 删除重建 id', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    await menuDelete(row)
    expect(repos.annotations.findById(row.id)).toBeNull()
    const commands = (window as unknown as { __synapseW2TopicHistory?: { undo(p: string): Promise<boolean>; redo(p: string): Promise<boolean> } }).__synapseW2TopicHistory
    expect(commands).toBeDefined()
    // undo=重建：真实新 UUID 行回显原 tab（旧 id 不复活）
    expect(await commands!.undo(paperId)).toBe(true)
    const rebuilt = repos.annotations.listByPaper(paperId)
    expect(rebuilt).toHaveLength(1)
    expect(rebuilt[0]!.id).not.toBe(row.id)
    expect(rebuilt[0]!).toMatchObject({ comment: 'A', quoteText: 'W4 引文' })
    const storeRows = useReaderStore.getState().tabs[paperId]!.annotations
    expect(storeRows.map((item) => item.id)).toEqual([rebuilt[0]!.id])
    // redo=删除重建 id：store 与库同归零
    expect(await commands!.redo(paperId)).toBe(true)
    expect(useReaderStore.getState().tabs[paperId]!.annotations).toHaveLength(0)
    expect(repos.annotations.listByPaper(paperId)).toHaveLength(0)
  })

  it('旧文本目标删除后失效：关联表清空、迟到局部回执零派发（旧 UUID 不重挂）', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    // 先立一条 comment 保存（登记关联单元）
    const saved = await dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true })
    expect((saved as { ok: boolean }).ok).toBe(true)
    expect(listCommentAssociationUnitIds()).toHaveLength(1)
    await menuDelete(row)
    // 删除成功=旧目标失效：关联/重挂资格随旧 id 清除
    expect(listCommentAssociationUnitIds()).toHaveLength(0)
    submitCalls = []
    submitCommands = []
    dispatchCommentTextReconcile({
      annotationId: row.id,
      paperId,
      direction: 'redo',
      reversedFrom: 'B',
      actualEndRow: repos.annotations.findById(row.id) ?? row
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(submitCommands).not.toContain('reconcile')
    expect(submitCalls).toHaveLength(0)
    expect(coordinator.getSnapshot(generation).past).toHaveLength(2)
  })

  it('撤删回执滞后重删：晚到重建回执按当前权威行判读，已重删实体判 none 不复活', async () => {
    const { annotationDeleteReverseApply } = await import('../../../src/renderer/shared/history/topic-annotation-delete-reverse')
    const rebuilt = repos.annotations.insert(paperId, {
      page: 0, kind: 'highlight', color: 'yellow', quoteText: '重建回显行', prefixText: '', suffixText: '',
      startOffset: 0, endOffset: 1, rects: [], comment: 'A'
    })
    // 撤删已提交（committedVersion=3）；同号核账回执迟到时快照已被重删推进（v4）
    const unit: TopicHistoryUnit = {
      unitId: 'd-late',
      domain: 'reader',
      scopeId: [paperId],
      command: 'annotation-delete',
      forward: { kind: 'annotation-delete', workspaceId: 'default', paperId, annotationId: rebuilt.id, annotation: rebuilt },
      inverse: {
        undo: { kind: 'annotation-create', workspaceId: 'default', paperId, input: { page: 0, kind: 'highlight', color: 'yellow', quoteText: '重建回显行', prefixText: '', suffixText: '', startOffset: 0, endOffset: 1, rects: [], comment: 'A' }, annotation: rebuilt },
        redo: { kind: 'annotation-delete', workspaceId: 'default', paperId, annotationId: rebuilt.id, annotation: rebuilt }
      }
    }
    const response = (status: 'committed', committedVersion: number, currentVersion: number): TopicHistorySubmitResponseData => ({
      generation, requestId: 9, status, currentGeneration: generation, currentVersion, committedVersion
    })
    const snapshotOf = (version: number): TopicHistorySnapshot => ({
      status: 'active', generation, version, past: [], future: [], currentGeneration: generation, currentVersion: version
    })
    // 无滞后窗（快照=提交版本）：重建回显行 upsert（真实新 id 承载）
    const timely = await annotationDeleteReverseApply({ unit, response: response('committed', 3, 3), direction: 'undo', snapshot: snapshotOf(3), generation })
    expect(timely).toEqual({ type: 'upsert', annotation: rebuilt })
    // 滞后窗＋重建行已被重删（权威行缺席）：判 none 不复活
    repos.annotations.delete(rebuilt.id)
    const lagged = await annotationDeleteReverseApply({ unit, response: response('committed', 3, 4), direction: 'undo', snapshot: snapshotOf(4), generation })
    expect(lagged).toEqual({ type: 'none' })
  })
})
