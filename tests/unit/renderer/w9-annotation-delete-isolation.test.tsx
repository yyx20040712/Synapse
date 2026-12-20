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
  dbRow,
  tabInstanceId
} from '../../utils/w4-isolation-fixture'
import { bindHistoryReader } from './reader-entry-fixture'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useAnnotationPopupActions, type AnnotationPopupActions } from '../../../src/renderer/features/reader/interact/annotation-popups-actions'
import {
  annotationWriteGen,
  isAnnotationWriteLive,
  peekAnnotationDraft,
  saveAnnotationDraft
} from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import type { TopicHistorySnapshot, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'
import { peekTopicHistorySession, type TopicHistorySubmitResponseData } from '../../../src/renderer/shared/history/topic-history-client'
import { listCommentAssociationUnitIds } from '../../../src/renderer/features/reader/interact/annotation-comment-reconcile'
import { dispatchCommentSave, dispatchCommentTextReconcile } from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import { resetRetainedTopicAnnotationDeletesForTests, peekRetainedTopicAnnotationDelete } from '../../../src/renderer/shared/history/topic-annotation-delete-client'
import { readFolderPaperWrites, type FolderPaperWrites } from '../../../src/renderer/features/reader/state/folder-paper-writes'
import { useFolderPaperWrites } from '../../../src/renderer/features/reader/state/use-folder-paper-writes'
import { makeTab } from '../../utils/factories'
import { resetReaderReverseForTests } from '../../../src/renderer/features/reader/state/topic-reader-reverse'
import { runGlobalHistorySurface, resetGlobalHistorySurfaceForTests } from '../../../src/renderer/app/topic-history/global-history-surface'
import { resetGlobalHistoryCommandForTests } from '../../../src/renderer/app/topic-history/global-history-command'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'

let submitCalls: number[] = []
let submitCommands: string[] = []
let failIds: Set<number> = new Set()
const workspaceRef = { current: 'default' }
const deleteIpc = vi.fn()

let root: Root | null = null
let host: HTMLDivElement | null = null
/** [Task 8 / A] 投影探针的根（挂载后不重复渲染——读到的都是上次渲染值，更新只来自订阅） */
let probeRoot: Root | null = null
let projection: FolderPaperWrites = { state: 'saved', issues: [] }
function Probe(): null {
  projection = useFolderPaperWrites('__main__')
  return null
}
function mountProbe(): void {
  if (probeRoot === null) probeRoot = createRoot(document.createElement('div'))
  act(() => { probeRoot!.render(<Probe />) })
}
/** act 内排空：被扣住的流程其订阅更新留在 act 队列里，排空后才完成渲染 */
async function drainProbe(): Promise<void> {
  await act(async () => { for (let i = 0; i < 400; i += 1) await Promise.resolve() })
}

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
    bindReaderEntry: bindHistoryReader,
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
  act(() => { probeRoot?.unmount() })
  probeRoot = null
  delete (window as unknown as Record<string, unknown>).api
  resetRetainedTopicAnnotationDeletesForTests() // [B3] 结果未知保留面为进程级单槽
  resetReaderReverseForTests()
  resetGlobalHistorySurfaceForTests()
  resetGlobalHistoryCommandForTests()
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
    // [W11-R 回炉 B2] 取消零占号=请求号分配器未动（confirm 在 prepare 前短路）：
    // 审核 mut-cancel-r2 变异=confirm 前移到 prepare 之后（已分配请求号再取消）——
    // 本断言在变异下红（nextRequestId 推进）。
    expect(peekTopicHistorySession()?.nextRequestId ?? 1).toBe(1)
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

  it('结果未知（双传输失败）：保原号两次同号尝试、墓碑不打；未知≠明确失败——草稿不回补、prepared 保留待原号核账', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    saveAnnotationDraft(row.id, '未落库草稿', false)
    failIds = new Set([1])
    await menuDelete(row)
    expect(submitCalls).toEqual([1, 1])
    expect(coordinator.getSnapshot(generation).past).toHaveLength(0)
    expect(isAnnotationWriteLive(row.id, annotationWriteGen(row.id))).toBe(true)
    // [W9③-B3 返工] 结果未知不是写失败：不走明确失败补偿——草稿不回补（保原号
    // 待核账，不让下一次手势以新号重发普通删除），行仍呈现等待终态
    expect(peekAnnotationDraft(row.id)).toBeNull()
    expect(useReaderStore.getState().tabs[paperId]?.annotations).toHaveLength(1)
    expect(toastSpy).toHaveBeenCalled()
  })

  it('B3 已提交且回执丢失→第二次用户删除仍原号核账：零第二写零重复单元', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    // 首发：main 真实提交（删行+记栈）后响应丢失；同号重试亦丢失——结果未知
    // （丢失窗=首流程两尝试；其后网络恢复，第二次用户删除的原号核账能收到共享原终态）
    const bridge = window.apiHistoryIsolation!
    const innerSubmit = bridge.submit.bind(bridge)
    let lostResponses = 0
    window.apiHistoryIsolation = {
      ...bridge,
      submit: async (req) => {
        if (req.request.requestId === 1 && lostResponses < 2) {
          lostResponses += 1
          await innerSubmit(req) // main 侧照常记账：首到=提交，重到=共享原终态（零再执行）
          throw new Error('response lost') // 回执丢失（未达 renderer）
        }
        return innerSubmit(req)
      }
    }
    await menuDelete(row)
    expect(submitCalls).toEqual([1, 1])
    expect(repos.annotations.findById(row.id)).toBeNull() // main 侧已真实删除
    expect(coordinator.getSnapshot(generation).past).toHaveLength(1) // 恰一条删除单元
    expect(isAnnotationWriteLive(row.id, annotationWriteGen(row.id))).toBe(true) // 墓碑未打（等终态）
    expect(useReaderStore.getState().tabs[paperId]?.annotations).toHaveLength(1) // 行仍呈现（不误报失败完成）
    // 第二次用户删除：复用原号核账（同号同载荷）——共享原终态，不分配新号不二次落库
    await menuDelete(row)
    expect(submitCalls, '重试只重用原请求号').toEqual([1, 1, 1])
    expect(coordinator.getSnapshot(generation).past).toHaveLength(1) // 零重复单元
    expect(repos.annotations.listByPaper(paperId)).toHaveLength(0) // 零第二写（无重建行）
    // 共享 committed 终态→成功面照常（墓碑/移行/置 U）
    expect(isAnnotationWriteLive(row.id, annotationWriteGen(row.id))).toBe(false)
    expect(useReaderStore.getState().tabs[paperId]?.annotations).toHaveLength(0)
    expect(useReaderStore.getState().tabs[paperId]?.unfinalized).toBe(true)
  })

  it('W8 双方向：undo 重建真实新 id 回显（旧 id 消失）、redo 删除重建 id', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    await menuDelete(row)
    expect(repos.annotations.findById(row.id)).toBeNull()
    // [W11-T] W2 受控对象退役：双方向经 H=runGlobalHistorySurface（真实钮/键
    // 同一生产入场槽——重建/删除重建 id 的写回与回显语义由同一共享执行体承载）。
    // undo=重建：真实新 UUID 行回显原 tab（旧 id 不复活）
    expect(await runGlobalHistorySurface('undo')).toBe(true)
    const rebuilt = repos.annotations.listByPaper(paperId)
    expect(rebuilt).toHaveLength(1)
    expect(rebuilt[0]!.id).not.toBe(row.id)
    expect(rebuilt[0]!).toMatchObject({ comment: 'A', quoteText: 'W4 引文' })
    const storeRows = useReaderStore.getState().tabs[paperId]!.annotations
    expect(storeRows.map((item) => item.id)).toEqual([rebuilt[0]!.id])
    // redo=删除重建 id：store 与库同归零
    expect(await runGlobalHistorySurface('redo')).toBe(true)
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

  // ── [Task 8 / A] 文件夹写投影对删除的只读反馈（R21）：上面各用例的写行为义务不变，此处只追加观察点 ──
  /** 当前夹投影的问题行（篇、标题、原因、档位） */
  const writeIssues = (): string[][] =>
    readFolderPaperWrites('__main__').issues.map((issue) => [issue.paperId, issue.title, issue.message, issue.state])
  /** 投影按已打开 tab 取篇：本件其余用例只种 tabs（按篇寻址），观察点补上打开顺序 */
  const openForProjection = (): void => { useReaderStore.setState({ order: [paperId] }) }

  it('删除结果未知：按原篇原实例呈报待确认（不是已保存）；原号核账成功后回到已保存', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    openForProjection()
    mountProbe()
    expect(projection.state).toBe('saved')
    failIds = new Set([1])
    await menuDelete(row)
    // 既有事实：原号保留、不置脏、行仍呈现
    expect(submitCalls).toEqual([1, 1])
    expect(peekRetainedTopicAnnotationDelete(row.id)).not.toBeNull()
    expect(useReaderStore.getState().tabs[paperId]?.dirty).toBe(false)
    expect(readFolderPaperWrites('__main__').state).toBe('unknown')
    expect(writeIssues()).toEqual([[paperId, 'p-1', '删除结果未知——按原请求核账，请重试删除以确认', 'unknown']])
    // 订阅：未决出现后探针随之更新（没有重新渲染探针）
    expect(projection.state).toBe('unknown')
    // 用户按提示重试原动作：同号核账落定，原号释放
    failIds = new Set()
    await menuDelete(row)
    expect(submitCalls).toEqual([1, 1, 1])
    expect(peekRetainedTopicAnnotationDelete(row.id)).toBeNull()
    expect(readFolderPaperWrites('__main__').state).toBe('saved')
    expect(writeIssues()).toEqual([])
    expect(projection.state).toBe('saved')
  })

  it('删除结果未知的原号只随原篇原实例呈报：换实例或旁夹不计', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    openForProjection()
    failIds = new Set([1])
    await menuDelete(row)
    expect(readFolderPaperWrites('__main__').state).toBe('unknown')
    // 同篇关闭重开＝新实例：旧实例的原号不计
    useReaderStore.setState({ tabs: { [paperId]: makeTab(paperId, { folderId: '__main__', instanceId: 'tab-reopened', annotations: [row] }) } })
    expect(readFolderPaperWrites('__main__').state).toBe('saved')
    // 原实例移到旁夹：当前夹不计，旁夹可见
    useReaderStore.setState({ tabs: { [paperId]: makeTab(paperId, { folderId: '__other__', instanceId: tabInstanceId, annotations: [row] }) } })
    expect(readFolderPaperWrites('__main__').state).toBe('saved')
    expect(readFolderPaperWrites('__other__').state).toBe('unknown')
  })

  it('删除明确失败仍是失败，不并入待确认', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    openForProjection()
    repos.annotations.update({ ...dbRow(row.id), comment: '旁路值' })
    await menuDelete(row)
    expect(useReaderStore.getState().tabs[paperId]?.dirty).toBe(true)
    expect(peekRetainedTopicAnnotationDelete(row.id)).toBeNull()
    expect(readFolderPaperWrites('__main__').state).toBe('failed')
    expect(writeIssues()).toEqual([[paperId, 'p-1', '标注写失败', 'failed']])
  })

  it('删除提交在途为保存中（订阅送达），落定后回到已保存', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    openForProjection()
    mountProbe()
    const bridge = window.apiHistoryIsolation!
    const innerSubmit = bridge.submit.bind(bridge)
    let release: (() => void) | null = null
    window.apiHistoryIsolation = {
      ...bridge,
      submit: async (req) => {
        await new Promise<void>((resolve) => { release = resolve })
        return innerSubmit(req)
      }
    }
    // 删除流程不包进未完成的 act（订阅更新会被压到流程结束才渲染）：入口通知落在 act 之外
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const deleting = Promise.resolve(mountActions().deleteAnnotation(row))
    confirmSpy.mockRestore()
    for (let i = 0; i < 20000 && release === null; i += 1) await Promise.resolve()
    expect(release, '删除提交未到达桥').not.toBeNull()
    await drainProbe()
    expect(readFolderPaperWrites('__main__').state).toBe('saving')
    expect(projection.state).toBe('saving')
    release!()
    await act(async () => { await deleting })
    expect(submitCalls).toEqual([1])
    await drainProbe()
    expect(readFolderPaperWrites('__main__').state).toBe('saved')
    expect(projection.state).toBe('saved')
  })
})
