// @vitest-environment jsdom
/**
 * W4 隔离档批注 comment 写域件——返工与复审回归组（真实 SQLite + 真实 W1 协调器
 * 经隔离桥桩，夹具单源=tests/utils/w4-isolation-fixture.ts；由 w4-comment-
 * isolation.test.ts 按测试组拆分而来，用例不删）。
 * 断言：受控全局撤销/重做按结算载荷更新原 tab（R1/R2）；修订终态权威记录（R3）；
 * 删除作废与换代判废的取消终态登记（R5/R6）；零写结算（裁决）；零写移除只认显
 * 式证据——仅关联单元按前值抵消移除，其余 past 单元一律保留（修正裁决 + 复审
 * RR2 锚：A→B→A→C 不误删首项）；取消终态并入连续确认水位（复审 RR1 锚——经真
 * 实 renderer 确认路径断言 acknowledge IPC）；放弃的排队保存零凭据（复审 RR3 锚）；
 * 已派发保存收到真实失败终态后放弃——凭据位零重建、零错误呈现，高亮可继续（复审
 * REV6-1 锚）；同号双次提交边界——已观察实际终态后放弃零 cancel，两次传输失败
 * 的结果未知恰一次 cancel 并连续确认完成（复审 REV7-1 锚三变体）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))

import { makeTab } from '../../utils/factories'
import { toastSpy } from '../../utils/api-client-mock'
import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  paperId,
  tabInstanceId,
  generation,
  coordinator,
  repos,
  db,
  insertAnnotation,
  seedStoreRow,
  dbRow,
  type W4SubmitGate
} from '../../utils/w4-isolation-fixture'
import { bindHistoryReader } from './reader-entry-fixture'
// [W11-T] W2 受控对象退役：逆向经 H=runGlobalHistorySurface（真实钮/键的同一
// 生产入场槽；§4 前言「在同一命令层直接测该生产入口」口径）。
import { runGlobalHistorySurface, resetGlobalHistorySurfaceForTests } from '../../../src/renderer/app/topic-history/global-history-surface'
import { resetGlobalHistoryCommandForTests } from '../../../src/renderer/app/topic-history/global-history-command'
import { resetReaderReverseForTests } from '../../../src/renderer/features/reader/state/topic-reader-reverse'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { enqueueTabTask, laneDepth } from '../../../src/renderer/shared/tab-write-lane'
import {
  abandonCommentCloseout,
  dispatchCommentSave,
  dispatchCommentTextReconcile,
  waitForPaperCommentCloseouts
} from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import { discardAnnotationDraft } from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import {
  prepareTopicAnnotationCreate,
  submitPreparedTopicAnnotationCreate
} from '../../../src/renderer/shared/history/topic-history-client'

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
    bindReaderEntry: bindHistoryReader,
    workspaceRef,
    submitCalls: () => submitCalls,
    submitCommands: () => submitCommands,
    submitGate: () => submitGate,
    failRequestIds: () => failRequestIds
  })
})

afterEach(() => {
  resetReaderReverseForTests()
  resetGlobalHistorySurfaceForTests()
  resetGlobalHistoryCommandForTests()
  teardownW4IsolationFixture()
})

describe('W4 返工与复审回归', () => {
  it('返工 R1：全局文字撤销/重做按结算行更新原 tab 并返回成功（可从实际顶连续推进）', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    await dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true })
    expect(dbRow(row.id).comment).toBe('B')
    const undoResult = await runGlobalHistorySurface('undo')
    expect(undoResult).toBe(true)
    expect(dbRow(row.id).comment).toBe('A')
    expect(useReaderStore.getState().tabs[paperId]?.annotations[0]?.comment).toBe('A')
    expect(coordinator.getSnapshot(generation)).toMatchObject({ version: 2 })
    expect(coordinator.getSnapshot(generation).past).toHaveLength(0)
    const redoResult = await runGlobalHistorySurface('redo')
    expect(redoResult).toBe(true)
    expect(dbRow(row.id).comment).toBe('B')
    expect(useReaderStore.getState().tabs[paperId]?.annotations[0]?.comment).toBe('B')
    expect(coordinator.getSnapshot(generation)).toMatchObject({ version: 3 })
    // 从实际顶继续推进：再撤文字回 A
    expect(await runGlobalHistorySurface('undo')).toBe(true)
    expect(dbRow(row.id).comment).toBe('A')
    expect(coordinator.getSnapshot(generation)).toMatchObject({ version: 4 })
  })

  it('返工 R2：重建批注新 UUID 后文字单元按重映射载荷可重做', async () => {
    // ① 真实批注新增（W2 正向客户端；[W11-T] 身份种子=同一原 tab 实例——
    // H 命令入口按 sourceInstance 核对起步 tab，指名入口时代的不一致种子不迁移）
    const prepared = await prepareTopicAnnotationCreate({
      workspaceId: 'default',
      paperId,
      originInstance: tabInstanceId,
      annotation: {
        page: 0, kind: 'highlight', color: 'yellow', quoteText: '重建锚文本',
        prefixText: '', suffixText: '', startOffset: 0, endOffset: 1,
        rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment: ''
      }
    })
    if (!prepared.done) throw new Error('create 准备失败')
    const created = await submitPreparedTopicAnnotationCreate(prepared.prepared)
    expect(created.done).toBe(true)
    const firstRow = repos.annotations.listByPaper(paperId)[0]!
    useReaderStore.setState({
      tabs: { [paperId]: makeTab(paperId, { folderId: '__main__', instanceId: tabInstanceId, annotations: [firstRow] }) },
      activeId: paperId
    })
    // ② 文字保存 A→B
    await dispatchCommentSave({ annotation: firstRow, comment: 'B', isGenerationCurrent: () => true })
    expect(dbRow(firstRow.id).comment).toBe('B')
    // ③ 撤文字、撤创建、重做创建（新 UUID）
    expect(await runGlobalHistorySurface('undo')).toBe(true)
    expect(await runGlobalHistorySurface('undo')).toBe(true)
    expect(repos.annotations.listByPaper(paperId)).toHaveLength(0)
    expect(await runGlobalHistorySurface('redo')).toBe(true)
    const rebuilt = repos.annotations.listByPaper(paperId)
    expect(rebuilt).toHaveLength(1)
    const rebuiltRow = rebuilt[0]!
    expect(rebuiltRow.id).not.toBe(firstRow.id)
    // ④ 重做文字：重映射后在新行执行（修复前 rejected）
    expect(await runGlobalHistorySurface('redo')).toBe(true)
    expect(dbRow(rebuiltRow.id).comment).toBe('B')
    expect(useReaderStore.getState().tabs[paperId]?.annotations[0]?.comment).toBe('B')
    expect(coordinator.getSnapshot(generation).past.map((item) => item.command)).toEqual(['annotation-create', 'annotation-comment-save'])
  })

  it('返工 R3：文字修订终态权威记录——失败保留不放行，成功替代修订放行', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    // 先失败后点击顺序：明确失败后等待面不放行（修复前句柄释放即返回 ok）
    workspaceRef.current = 'stale-workspace'
    const failed = await dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true }) as { ok: boolean }
    expect(failed.ok).toBe(false)
    workspaceRef.current = 'default'
    expect(await waitForPaperCommentCloseouts({ workspaceId: 'default', paperId, tabInstanceId })).toBe('failed')
    // 失败后成功补写：同注解成功替代修订放行
    const recovered = await dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true }) as { ok: boolean }
    expect(recovered.ok).toBe(true)
    expect(await waitForPaperCommentCloseouts({ workspaceId: 'default', paperId, tabInstanceId })).toBe('ok')
  })

  it('返工 R5：删除作废后排队保存零 IPC 零写，已分配请求登记已取消终态', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    // 篇链阻塞：意图任务排队未起步（真实删除窗口）
    let releaseLane!: () => void
    void enqueueTabTask(paperId, () => new Promise<void>((resolve) => { releaseLane = resolve }))
    const flight = dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true })
    await vi.waitFor(() => expect(laneDepth(paperId)).toBe(2))
    // 真实删除入口的作废语义（discardAnnotationDraft——代际自增）
    discardAnnotationDraft(row.id)
    releaseLane()
    expect((await flight as { ok: boolean }).ok).toBe(false)
    // 零 IPC、零写、零单元
    expect(submitCalls).toEqual([])
    expect(dbRow(row.id).comment).toBe('A')
    expect(coordinator.getSnapshot(generation)).toMatchObject({ version: 0 })
    expect(coordinator.getSnapshot(generation).past).toHaveLength(0)
    // 已分配请求 #1 有终态：确认水位可越过（修复前永久缺号）
    expect(coordinator.acknowledgeThrough(generation, 1)).toBe(true)
    abandonCommentCloseout(row.id)
  })

  it('返工 R6：快照换代判废同样登记已取消终态，后续确认水位连续', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    const stale = await dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => false }) as { ok: boolean }
    expect(stale.ok).toBe(false)
    expect(submitCalls).toEqual([])
    expect(coordinator.getSnapshot(generation)).toMatchObject({ version: 0 })
    expect(coordinator.acknowledgeThrough(generation, 1)).toBe(true)
    const next = await dispatchCommentSave({ annotation: row, comment: 'C', isGenerationCurrent: () => true }) as { ok: boolean }
    expect(next.ok).toBe(true)
    expect(coordinator.acknowledgeThrough(generation, 2)).toBe(true)
    expect(dbRow(row.id).comment).toBe('C')
  })

  it('返工 裁决：撤销目标端态已实现（局部逆写已落而单元未和解）时零写结算并移栈', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    await dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true })
    // 局部撤销的 SQLite 逆写已落库（A），和解未及派发——past=[U1]、DB=A：
    // 全局撤销 U1 的写目标 A 已等于实际端态 → 零写结算并移栈（不再拒绝卡顶）
    repos.annotations.update({ ...row, comment: 'A', updatedAt: '2026-01-02T00:00:00.000Z' })
    const updatedAtBefore = dbRow(row.id).updatedAt
    expect(await runGlobalHistorySurface('undo')).toBe(true)
    expect(dbRow(row.id).comment).toBe('A')
    expect(dbRow(row.id).updatedAt).toBe(updatedAtBefore)
    expect(coordinator.getSnapshot(generation)).toMatchObject({ version: 2 })
    expect(coordinator.getSnapshot(generation).past).toHaveLength(0)
    expect(coordinator.getSnapshot(generation).future).toHaveLength(1)
    // 已结算项与陈旧项可区分：future 保留 U1 原载荷，重做真实写回 B
    expect(await runGlobalHistorySurface('redo')).toBe(true)
    expect(dbRow(row.id).comment).toBe('B')
    expect(dbRow(row.id).updatedAt).not.toBe(updatedAtBefore)
    expect(coordinator.getSnapshot(generation)).toMatchObject({ version: 3 })
    expect(coordinator.getSnapshot(generation).past).toHaveLength(1)
  })

  it('返工 裁决：重做目标端态已实现（局部重做逆写已落而单元未重挂）时零写结算并移栈', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    await dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true })
    expect(await runGlobalHistorySurface('undo')).toBe(true)
    // 局部重做的 SQLite 逆写已落库（B），和解未及派发——future=[U1]、DB=B：
    // 全局重做 U1 的写目标 B 已等于实际端态 → 零写结算并移栈
    repos.annotations.update({ ...row, comment: 'B', updatedAt: '2026-01-03T00:00:00.000Z' })
    const updatedAtBefore = dbRow(row.id).updatedAt
    expect(await runGlobalHistorySurface('redo')).toBe(true)
    expect(dbRow(row.id).comment).toBe('B')
    expect(dbRow(row.id).updatedAt).toBe(updatedAtBefore)
    expect(coordinator.getSnapshot(generation)).toMatchObject({ version: 3 })
    expect(coordinator.getSnapshot(generation).past).toHaveLength(1)
    expect(coordinator.getSnapshot(generation).future).toHaveLength(0)
  })

  it('修正裁决：零写移除只认显式证据——局部撤回只移除关联单元，端态同值巧合的其余单元保留', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    await dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true })
    await dispatchCommentSave({ annotation: row, comment: 'C', isGenerationCurrent: () => true })
    await dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true })
    await dispatchCommentSave({ annotation: row, comment: 'C', isGenerationCurrent: () => true })
    // past=[U1(A→B), U2(B→C), U3(C→B), U4(B→C)]，DB=C
    expect(coordinator.getSnapshot(generation).past).toHaveLength(4)
    // 局部撤销 C→B（恰一次 SQLite 逆写）→ 和解：仅移除关联单元 U4；U1/U2/U3
    // 一律保留——U2 前值 B 与实际端态同值属巧合，不以端态巧合移除任何其他单元
    repos.annotations.update({ ...row, comment: 'B', updatedAt: '2026-01-05T00:00:00.000Z' })
    dispatchCommentTextReconcile({
      annotationId: row.id,
      paperId,
      direction: 'undo',
      reversedFrom: 'C',
      actualEndRow: dbRow(row.id)
    })
    await expect.poll(() => coordinator.getSnapshot(generation).past.length, { timeout: 2000 }).toBe(3)
    expect(coordinator.getSnapshot(generation).past.map((item) => {
      const forward = item.forward as { before: { comment: string }; after: { comment: string } }
      return { before: forward.before.comment, after: forward.after.comment }
    })).toEqual([
      { before: 'A', after: 'B' },
      { before: 'B', after: 'C' },
      { before: 'C', after: 'B' }
    ])
    expect(dbRow(row.id).comment).toBe('B')
    // 后续全局撤销从真实顶连续推进（U3 撤销写回 C——真实写而非零写）
    expect(await runGlobalHistorySurface('undo')).toBe(true)
    expect(dbRow(row.id).comment).toBe('C')
    expect(coordinator.getSnapshot(generation).past).toHaveLength(2)
  })

  it('复审 RR2 锚：A→B→A→C 局部撤回 C→A 不误删首项 A→B（历史可继续撤销至清空）', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    await dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true })
    await dispatchCommentSave({ annotation: row, comment: 'A', isGenerationCurrent: () => true })
    await dispatchCommentSave({ annotation: row, comment: 'C', isGenerationCurrent: () => true })
    expect(coordinator.getSnapshot(generation).past).toHaveLength(3)
    const [first, second] = coordinator.getSnapshot(generation).past
    // 局部撤销 C→A：和解只移除关联末项；首项 A→B 的前值与端态同值属巧合，保留
    repos.annotations.update({ ...row, comment: 'A', updatedAt: '2026-01-05T00:00:00.000Z' })
    dispatchCommentTextReconcile({
      annotationId: row.id,
      paperId,
      direction: 'undo',
      reversedFrom: 'C',
      actualEndRow: dbRow(row.id)
    })
    await expect.poll(() => coordinator.getSnapshot(generation).past.length, { timeout: 2000 }).toBe(2)
    expect(coordinator.getSnapshot(generation).past.map((item) => item.unitId)).toEqual([first!.unitId, second!.unitId])
    // 历史未丢：全局撤销依次 B→A 项（写回 B）、A→B 项（写回 A），最后清空
    expect(await runGlobalHistorySurface('undo')).toBe(true)
    expect(dbRow(row.id).comment).toBe('B')
    expect(await runGlobalHistorySurface('undo')).toBe(true)
    expect(dbRow(row.id).comment).toBe('A')
    expect(coordinator.getSnapshot(generation).past).toHaveLength(0)
  })

  it('复审 RR1 锚：取消终态并入连续确认水位——取消 #1 后 #2 提交，确认经真实 renderer 路径推进', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    const acknowledge = vi.spyOn(window.apiHistoryIsolation!, 'acknowledge')
    // #1 换代判废：已分配请求按冻结载荷登记已取消终态（零业务写）
    expect(await dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => false })).toMatchObject({ ok: false })
    expect(submitCalls).toEqual([])
    // #2 真实提交：取消终态已观察入投影，连续水位跨过 #1 推进到 #2
    expect(await dispatchCommentSave({ annotation: row, comment: 'C' })).toMatchObject({ ok: true })
    expect(dbRow(row.id).comment).toBe('C')
    expect(acknowledge).toHaveBeenCalledWith({ generation, requestId: 1 })
    expect(acknowledge).toHaveBeenCalledWith({ generation, requestId: 2 })
  })

  it('复审 RR3 锚：放弃的排队保存不重建失败凭据（零业务提交且高亮可继续）', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    let releaseLane!: () => void
    void enqueueTabTask(paperId, () => new Promise<void>((resolve) => { releaseLane = resolve }))
    const flight = dispatchCommentSave({ annotation: row, comment: 'B' })
    await vi.waitFor(() => expect(laneDepth(paperId)).toBe(2))
    // 真实删除窗口：作废草稿并显式放弃（清除既有凭据位）
    discardAnnotationDraft(row.id)
    abandonCommentCloseout(row.id)
    releaseLane()
    expect(await flight).toMatchObject({ ok: false })
    // 取消路径零业务提交，且不把已放弃任务重记为失败凭据——同篇高亮可继续
    expect(submitCalls).toEqual([])
    expect(await waitForPaperCommentCloseouts({ workspaceId: 'default', paperId, tabInstanceId })).toBe('ok')
  })

  it('复审 REV6-1 锚：已派发保存收到真实失败终态后放弃——不重建失败凭据、不呈现错误，高亮可继续', async () => {
    const row = insertAnnotation('A')
    seedStoreRow(row)
    // 真实 SQLite UPDATE 失败（触发器中止事务——协调器返回失败终态回执），
    // 不换 workspace、不毁标注：失败发生在保存已进入 IPC 之后（区别于 RR3 锚
    // 的派发前取消路径）
    db.exec("CREATE TRIGGER w4_rev6_fail_annotation_update BEFORE UPDATE ON annotations BEGIN SELECT RAISE(ABORT, 'rev6 write rejection'); END")
    submitGate = { requestId: 1, release: () => undefined, armed: false }
    const save = dispatchCommentSave({ annotation: row, comment: 'B' })
    await vi.waitFor(() => expect(submitGate?.armed).toBe(true))
    // 进入 IPC 后删除放弃：草稿出表+写代际自增+显式放弃清凭据位
    discardAnnotationDraft(row.id)
    abandonCommentCloseout(row.id)
    submitGate.release()
    expect(await save).toMatchObject({ ok: false })
    // 已到达 main 的命令（submit=[1]）照常登记确认，零业务提交；放弃后凭据位
    // 零重建、零错误呈现（修复前此处重建 failed 凭据并 toast，同篇高亮被阻挡）
    expect({ row: dbRow(row.id).comment, version: coordinator.getSnapshot(generation).version, submits: submitCalls }).toEqual({ row: 'A', version: 0, submits: [1] })
    expect(toastSpy).not.toHaveBeenCalled()
    expect(useReaderStore.getState().tabs[paperId]?.dirty ?? false).toBe(false)
    expect(await waitForPaperCommentCloseouts({ workspaceId: 'default', paperId, tabInstanceId })).toBe('ok')
  })

  // 复审 REV7-1 锚（三变体参数化）：同号双次提交边界——
  // replay-terminal：首传丢失→同号重试真实返回实际终态（已观察登记确认）→放弃→零 cancel；
  // both-undelivered：两次传输都失败、命令未到达 main（结果未知）→恰一次 cancel 登记已取消终态；
  // both-responses-lost：两次真实提交均丢响应（结果未知）→恰一次 cancel 按实际终态观察推进确认水位。
  it.each(['replay-terminal', 'both-undelivered', 'both-responses-lost'] as const)(
    '复审 REV7-1 锚：同号双次提交边界（%s）——已观察实际终态放弃零 cancel，结果未知恰一次 cancel 后连续确认完成',
    async (kind) => {
      const row = insertAnnotation('A')
      seedStoreRow(row)
      const bridge = window.apiHistoryIsolation!
      const submit = bridge.submit
      const cancel = vi.spyOn(bridge, 'cancel')
      const acknowledge = vi.spyOn(bridge, 'acknowledge')
      const attempts: number[] = []
      let release!: () => void
      const gate = new Promise<void>((resolve) => { release = resolve })
      vi.spyOn(bridge, 'submit').mockImplementation(async (req) => {
        attempts.push(req.request.requestId)
        if (req.request.requestId !== 1) return submit(req)
        if (attempts.length === 1) {
          if (kind === 'both-responses-lost') await submit(req)
          throw new Error('first attempt lost')
        }
        await gate
        if (kind === 'replay-terminal') return submit(req)
        if (kind === 'both-responses-lost') await submit(req)
        throw new Error('second attempt lost')
      })
      const save = dispatchCommentSave({ annotation: row, comment: 'B' })
      // 重试（第二次同号提交）在途窗口内删除放弃，再放行
      await vi.waitFor(() => expect(attempts).toEqual([1, 1]))
      discardAnnotationDraft(row.id)
      abandonCommentCloseout(row.id)
      release()
      expect(await save).toMatchObject({ ok: false })
      // replay-terminal/both-responses-lost 的真实提交已执行（写落库），回显零应用
      const committed = kind !== 'both-undelivered'
      expect(dbRow(row.id).comment).toBe(committed ? 'B' : 'A')
      expect(coordinator.getSnapshot(generation).version).toBe(committed ? 1 : 0)
      expect(useReaderStore.getState().tabs[paperId]?.annotations[0]?.comment).toBe('A')
      expect(await waitForPaperCommentCloseouts({ workspaceId: 'default', paperId, tabInstanceId })).toBe('ok')
      expect(toastSpy).not.toHaveBeenCalled()
      // 后续同篇保存不被阻挡：请求 #2 连续确认完成（放弃任务确认水位不缺口）
      const next = insertAnnotation('X')
      seedStoreRow(next)
      expect(await dispatchCommentSave({ annotation: next, comment: 'Y' })).toMatchObject({ ok: true })
      expect(attempts).toEqual([1, 1, 2])
      expect(acknowledge).toHaveBeenCalledWith({ generation, requestId: 1 })
      expect(acknowledge).toHaveBeenCalledWith({ generation, requestId: 2 })
      // 已观察实际终态（replay-terminal）→零 cancel；结果未知→恰一次 cancel
      expect(cancel).toHaveBeenCalledTimes(kind === 'replay-terminal' ? 0 : 1)
    }
  )
})
