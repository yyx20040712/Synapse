// @vitest-environment jsdom
/**
 * Task 5 / BS1：本篇主动保存的离体重试资格（F-UNDOHIST-02）。
 *
 * 复用真实 AnnotationPopups、ReaderToolbarCommands、W1 协调器与内存 SQLite。
 * 分开阻断保存和原号核实：核不清期间不得新发、清稿或确认；恢复后须辨明
 * 已提交与未达，核原请求、实写次数、离体身份、历史两侧、意图和下一轮定稿。
 * 重新输入和存活重挂仍用实库行缺席制造真实拒绝。原号已结清后，后稿的明确
 * 失败可以重试，但不能代替下一笔无结果的核实。其他篇及同篇其他标注独立处理。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { chooseCloseTabDecision, requestCloseTab } from '../../../src/renderer/features/reader/state/reader-close-tab'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { beginReceiptWorld, type ReceiptWorld } from './reader-comment-receipt-world'

const COND_TOAST = '标注保存失败（conditional-write-conflict）'
const COND_REPLY = 'rejected:conditional-write-conflict'

let world: ReceiptWorld
const ids = () => world.log.submits.map((item) => item.requestId)
const saves = () => world.log.submits.filter((item) => item.command === 'annotation-comment-save')

beforeEach(() => {
  world = beginReceiptWorld()
})
afterEach(async () => {
  await world.dispose()
})

function commentSavesFor(annotationId: string): number {
  return saves().filter((hit) => hit.annotationId === annotationId).length
}

function settledReplies(annotationId: string): string[] {
  return world.log.submits
    .filter((call) =>
      call.command === 'annotation-comment-save' &&
      call.annotationId === annotationId &&
      call.transport === 'delivered' &&
      call.reply !== 'unknown')
    .map((call) => call.reason === null ? call.reply : `${call.reply}:${call.reason}`)
}

function failureOf(
  paperId: string,
  annotationId: string
): { annotationId: string; comment: string; reason: string | null } {
  const found = world.failures(paperId).find((item) => item.annotationId === annotationId)
  if (found === undefined) throw new Error(`未找到离体失败条目 ${annotationId}`)
  return found
}

/** 先确认未决期间不能关页。首次关闭只呈报，选择留下不得代替用户重试。 */
async function stayWithDraft(paper: string): Promise<void> {
  let closing!: Promise<boolean>
  const before = [...world.log.events]
  act(() => { closing = requestCloseTab(paper) })
  try {
    await world.drain()
    expect(useReaderStore.getState().tabs[paper]?.closing?.phase).toBe('error')
    expect(world.log.events).toEqual(before)
  } finally {
    await act(async () => { chooseCloseTabDecision(paper, false); expect(await closing).toBe(false) })
  }
}

async function confirmDraft(paper: string, id: string, text: string, requestId: number, submitted: boolean): Promise<void> {
  const original = saves().find((s) => s.requestId === requestId)!
  const eventsBefore = world.log.events.length
  world.recover()
  await world.saveClick()
  const last = submitted ? requestId : requestId + 1
  const expected = submitted
    ? [`cancel:${last}`, `submit:${last}`, `ack:${last}`]
    : [`cancel:${requestId}`, `ack:${requestId}`, `submit:${last}`, `ack:${last}`]
  expect(world.log.events.slice(eventsBefore)).toEqual(expected)
  expect(world.log.cancels.at(-1)?.request).toEqual(original.request)
  expect(world.log.cancels.at(-1)?.status).toBe(submitted ? 'committed' : 'cancelled')
  const hit = saves().at(-1)!
  if (submitted) expect(hit.request).toEqual(original.request)
  else expect(hit.unitId).not.toBe(original.unitId)
  expect([hit.annotationId, hit.comment, hit.reply]).toEqual([id, text, 'committed'])
  expect(world.history()).toMatchObject({ acknowledged: last, pastIds: [hit.unitId], futureIds: [] })
  expect(world.rowComment(id)).toBe(text)
  expect(world.storeComment(paper, id)).toBe(text)
  expect(world.sqlWrites(id)).toBe(1)
  expect(world.hasDraft(id)).toBe(false)
  expect(world.failures(paper)).toEqual([])
  expect(world.tab(paper).unfinalized).toBe(false)
  expect(world.unsettledIntents()).toBe(false)
  expect((await world.finalize()).outcome).toBe('success')
  expect(world.sqlWrites(id)).toBe(1)
}

/** 原未知已核清。让后续的明确失败重试再次失联，保留原来「明确失败不掩盖未知」的反证。 */
async function loseNextRetry(paper: string, id: string, count: number): Promise<void> {
  expect(world.unsettledIntents()).toBe(false)
  expect(world.history().acknowledged).toBe(count - 1)
  expect(failureOf(paper, id).reason).toBe(COND_TOAST)
  world.setFaults({ beforeMain: 2, cancelDown: 1, annotationId: id })
  await world.saveClick()
  expect(ids().slice(-2)).toEqual([count, count])
  expect(saves().at(-1)?.request).toEqual(saves().at(-2)?.request)
  expect(saves().slice(-2).map((s) => s.transport)).toEqual(['before-main-drop', 'before-main-drop'])
  expect(world.history().acknowledged).toBe(count - 1)
  expect(world.sqlWrites(id)).toBe(0)
  expect(world.tab(paper).unfinalized).toBe(true)
}

describe('主动保存离体重试资格', () => {
  it.each(['beforeMain', 'afterMain'] as const)(
    '双传无结果 %s 离体后主动保存不新增重试、不清标记、不丢稿、历史与实写不多',
    async (where) => {
      const p = `p-bs1-unknown-${where}`
      const x = world.insertAnnotation(p, 'x基线')
      const y = world.insertAnnotation(p, 'y基线')
      world.seedTabs([{ paperId: p, annotations: [x, y], instanceId: `rx-${where}` }], p)
      world.setFaults({ [where]: 2, cancelDown: 2, annotationId: x.id })
      world.edit(x)
      world.type('draft')
      await world.idle()
      expect(world.savedFlagText()).toBe('标注保存结果待确认')
      world.edit(y)
      await world.until(() => world.log.cancels.length === 1)
      await world.drain(160)
      await world.until(() => world.failures(p).length === 1)

      expect(failureOf(p, x.id).comment).toBe('draft')
      const before = {
        attempts: ids(),
        saves: saves().length,
        sqlX: world.sqlWrites(x.id),
        sqlAll: world.sqlWrites(),
        row: world.rowComment(x.id),
        store: world.storeComment(p, x.id),
        draft: world.hasDraft(x.id),
        draftComment: world.draft(x.id)?.comment ?? null,
        failures: world.failures(p),
        tab: world.tab(p),
        history: world.history(),
        intent: world.unsettledIntents()
      }
      expect(before.attempts).toEqual([1, 1])
      expect(saves()[1]!.request).toEqual(saves()[0]!.request)
      expect(world.log.cancels[0]!.request).toEqual(saves()[0]!.request)
      expect(world.log.cancels[0]!.transport).toBe('cancel-down')
      expect(before.sqlX).toBe(where === 'beforeMain' ? 0 : 1)
      expect(before.row).toBe(where === 'beforeMain' ? 'x基线' : 'draft')
      expect(before.history.pastIds).toHaveLength(before.sqlX)
      expect(before.draft).toBe(true)
      expect(before.draftComment).toBe('draft')
      expect(before.tab.unfinalized).toBe(true)
      expect(before.history.acknowledged).toBe(0)
      expect(before.intent).toBe(true)

      world.setFaults({ beforeMain: 0, afterMain: 0, annotationId: x.id })
      await world.saveClick()

      const after = {
        attempts: ids(),
        saves: saves().length,
        sqlX: world.sqlWrites(x.id),
        sqlAll: world.sqlWrites(),
        row: world.rowComment(x.id),
        store: world.storeComment(p, x.id),
        draft: world.hasDraft(x.id),
        draftComment: world.draft(x.id)?.comment ?? null,
        failures: world.failures(p),
        tab: world.tab(p),
        history: world.history(),
        intent: world.unsettledIntents()
      }
      expect(after.attempts).toEqual(before.attempts)
      expect(after.saves).toBe(before.saves)
      expect(after.sqlX).toBe(before.sqlX)
      expect(after.sqlAll).toBe(before.sqlAll)
      expect(after.row).toBe(before.row)
      expect(after.store).toBe(before.store)
      expect(after.draft).toBe(true)
      expect(after.draftComment).toBe('draft')
      expect(after.failures).toEqual(before.failures)
      expect(after.tab).toEqual(before.tab)
      expect(after.history).toEqual(before.history)
      expect(after.history.acknowledged).toBe(0)
      expect(after.intent).toBe(true)
      expect(world.hasPendingDrafts()).toBe(true)
      expect(world.log.cancels.map((r) => r.transport)).toEqual(['cancel-down', 'cancel-down'])
      expect(world.log.cancels[1]!.request).toEqual(saves()[0]!.request)
      await stayWithDraft(p)
      expect(world.draft(x.id)?.comment).toBe('draft')
      expect(world.history()).toEqual(before.history)
      await confirmDraft(p, x.id, 'draft', 1, where === 'afterMain')
    }
  )

  it('未知后重新输入遇普通明确失败不获得主动保存重试资格', async () => {
    const p = 'p-bs1-unknown-reinput'
    const x = world.insertAnnotation(p, 'x基线')
    const y = world.insertAnnotation(p, 'y基线')
    world.seedTabs([{ paperId: p, annotations: [x, y], instanceId: 'inst-reinput' }], p)

    world.setFaults({ beforeMain: 2, annotationId: x.id })
    world.edit(x)
    world.type('初稿')
    await world.idle()
    expect(world.savedFlagText()).toBe('标注保存结果待确认')
    expect(commentSavesFor(x.id)).toBe(2)
    expect(settledReplies(x.id)).toEqual([])

    world.setFaults({ beforeMain: 0, afterMain: 0, annotationId: x.id })
    expect(world.removeRow(x.id)).toBe(true)
    world.type('次稿')
    await world.idle()
    await world.until(() => settledReplies(x.id).length === 1)
    await world.drain(200)
    expect(settledReplies(x.id)).toEqual([COND_REPLY])

    world.edit(y)
    await world.until(() => settledReplies(x.id).length === 2)
    await world.drain(200)
    await world.until(() => world.failures(p).length === 1)
    expect(settledReplies(x.id)).toEqual([COND_REPLY, COND_REPLY])
    expect(failureOf(p, x.id).comment).toBe('次稿')
    expect(world.log.cancels.map((r) => [r.requestId, r.status])).toEqual([[1, 'cancelled']])
    expect(ids()).toEqual([1, 1, 2, 3])

    world.restoreRow(x)
    await loseNextRetry(p, x.id, 4)
    const savesBefore = saves().length
    const attemptsBefore = ids()
    const sqlBefore = world.sqlWrites(x.id)
    const historyBefore = world.history()
    const failuresBefore = world.failures(p)
    const tabBefore = world.tab(p)
    expect(world.unsettledIntents()).toBe(true)

    await world.saveClick()

    expect(saves().length).toBe(savesBefore)
    expect(ids()).toEqual(attemptsBefore)
    expect(world.sqlWrites(x.id)).toBe(sqlBefore)
    expect(world.hasDraft(x.id)).toBe(true)
    expect(world.draft(x.id)?.comment).toBe('次稿')
    expect(world.failures(p)).toEqual(failuresBefore)
    expect(world.tab(p)).toEqual(tabBefore)
    expect(world.history()).toEqual(historyBefore)
    expect(world.unsettledIntents()).toBe(true)
    expect(world.rowComment(x.id)).toBe('x基线')
    expect(world.storeComment(p, x.id)).toBe('x基线')
    expect(world.log.cancels.at(-1)).toMatchObject({ requestId: 4, transport: 'cancel-down' })
    await confirmDraft(p, x.id, '次稿', 4, false)
  })

  it('未知后存活重挂遇普通明确失败不获得主动保存重试资格', async () => {
    const p = 'p-bs1-unknown-remount'
    const x = world.insertAnnotation(p, 'x基线')
    const y = world.insertAnnotation(p, 'y基线')
    world.seedTabs([{ paperId: p, annotations: [x, y], instanceId: 'inst-remount' }], p)

    world.setFaults({ beforeMain: 2, cancelDown: 1, annotationId: x.id })
    world.edit(x)
    world.type('草稿')
    await world.idle()
    expect(world.savedFlagText()).toBe('标注保存结果待确认')
    world.edit(y)
    await world.until(() => world.log.cancels.length === 1)
    await world.drain(200)
    await world.until(() => world.failures(p).length === 1)

    world.edit(x)
    expect(world.textareaValue()).toBe('草稿')
    world.setFaults({ beforeMain: 0, afterMain: 0, annotationId: x.id })
    expect(world.removeRow(x.id)).toBe(true)
    world.edit(y)
    await world.until(() => settledReplies(x.id).length === 1)
    await world.drain(200)
    await world.until(() => world.failures(p).length === 1)
    expect(settledReplies(x.id)).toEqual([COND_REPLY])
    expect(failureOf(p, x.id).comment).toBe('草稿')
    expect(world.log.cancels.map((r) => [r.requestId, r.status])).toEqual([[1, 'error'], [1, 'cancelled']])
    expect(ids()).toEqual([1, 1, 2])

    world.restoreRow(x)
    await loseNextRetry(p, x.id, 3)
    const savesBefore = saves().length
    const attemptsBefore = ids()
    const sqlBefore = world.sqlWrites(x.id)
    const historyBefore = world.history()
    const failuresBefore = world.failures(p)
    const tabBefore = world.tab(p)
    expect(world.unsettledIntents()).toBe(true)

    await world.saveClick()

    expect(saves().length).toBe(savesBefore)
    expect(ids()).toEqual(attemptsBefore)
    expect(world.sqlWrites(x.id)).toBe(sqlBefore)
    expect(world.hasDraft(x.id)).toBe(true)
    expect(world.draft(x.id)?.comment).toBe('草稿')
    expect(world.failures(p)).toEqual(failuresBefore)
    expect(world.tab(p)).toEqual(tabBefore)
    expect(world.history()).toEqual(historyBefore)
    expect(world.unsettledIntents()).toBe(true)
    expect(world.rowComment(x.id)).toBe('x基线')
    expect(world.storeComment(p, x.id)).toBe('x基线')
    expect(world.log.cancels.at(-1)).toMatchObject({ requestId: 3, transport: 'cancel-down' })
    await confirmDraft(p, x.id, '草稿', 3, false)
  })

  it('同页确定失败与未知分别处理：确定失败重试一次，未知稿与 U 保留，别篇不受影响', async () => {
    const A = 'p-bs1-mixed-a'
    const B = 'p-bs1-mixed-b'
    const x = world.insertAnnotation(A, 'x基线')
    const z = world.insertAnnotation(A, 'z基线')
    const b = world.insertAnnotation(B, 'b基线')
    world.seedTabs([
      { paperId: A, annotations: [x, z], instanceId: 'inst-mixed-a' },
      { paperId: B, annotations: [b], instanceId: 'inst-mixed-b' }
    ], A)

    expect(world.removeRow(z.id)).toBe(true)
    world.edit(z)
    world.type('z稿')
    await world.idle()
    await world.until(() => settledReplies(z.id).length === 1)
    await world.drain(200)
    world.edit(x)
    await world.until(() => settledReplies(z.id).length === 2)
    await world.drain(200)
    await world.until(() => world.failures(A).length === 1)
    expect(settledReplies(z.id)).toEqual([COND_REPLY, COND_REPLY])

    world.setFaults({ beforeMain: 2, cancelDown: 2, annotationId: x.id })
    world.type('x稿')
    await world.idle()
    expect(world.savedFlagText()).toBe('标注保存结果待确认')
    world.edit(null)
    await world.until(() => world.log.cancels.length === 1)
    await world.drain(200)
    await world.until(() => world.failures(A).length === 2)
    expect(settledReplies(x.id)).toEqual([])

    world.setFaults({ beforeMain: 0, afterMain: 0, annotationId: x.id })
    world.activate(B)
    expect(world.removeRow(b.id)).toBe(true)
    world.edit(b)
    world.type('b稿')
    await world.idle()
    await world.until(() => settledReplies(b.id).length === 1)
    await world.drain(200)
    world.edit(null)
    await world.until(() => settledReplies(b.id).length === 2)
    await world.drain(200)
    await world.until(() => world.failures(B).length === 1)
    expect(settledReplies(b.id)).toEqual([COND_REPLY, COND_REPLY])

    world.restoreRow(z)
    world.restoreRow(b)
    world.activate(A)

    const zFailureBefore = failureOf(A, z.id)
    const xFailureBefore = failureOf(A, x.id)
    const failuresBBefore = world.failures(B)
    expect(zFailureBefore.comment).toBe('z稿')
    expect(zFailureBefore.reason).toBe(COND_TOAST)
    expect(xFailureBefore.comment).toBe('x稿')
    expect(failuresBBefore).toHaveLength(1)
    expect(failuresBBefore[0]?.comment).toBe('b稿')

    const savesBefore = saves().length
    const savesXBefore = commentSavesFor(x.id)
    const savesZBefore = commentSavesFor(z.id)
    const savesBBefore = commentSavesFor(b.id)
    const sqlXBefore = world.sqlWrites(x.id)
    const sqlZBefore = world.sqlWrites(z.id)
    const sqlBBefore = world.sqlWrites(b.id)
    const historyBefore = world.history()
    const tabABefore = world.tab(A)
    const tabBBefore = world.tab(B)
    expect(world.hasDraft(x.id)).toBe(true)
    expect(world.hasDraft(z.id)).toBe(true)
    expect(world.hasDraft(b.id)).toBe(true)
    expect(tabABefore.unfinalized).toBe(true)
    expect(world.unsettledIntents()).toBe(true)

    await world.saveClick()

    const newSaves = saves().slice(savesBefore)
    expect(newSaves).toHaveLength(1)
    expect(newSaves[0]?.annotationId).toBe(z.id)
    expect(newSaves[0]?.comment).toBe('z稿')
    expect(commentSavesFor(x.id)).toBe(savesXBefore)
    expect(commentSavesFor(z.id)).toBe(savesZBefore + 1)
    expect(commentSavesFor(b.id)).toBe(savesBBefore)
    expect(settledReplies(z.id)).toEqual([COND_REPLY, COND_REPLY, 'committed'])
    expect(settledReplies(x.id)).toEqual([])
    expect(settledReplies(b.id)).toEqual([COND_REPLY, COND_REPLY])
    expect(world.rowComment(z.id)).toBe('z稿')
    expect(world.storeComment(A, z.id)).toBe('z稿')
    expect(world.hasDraft(z.id)).toBe(false)
    expect(world.draft(z.id)).toBeNull()
    expect(world.sqlWrites(z.id) - sqlZBefore).toBe(1)
    expect(world.hasDraft(x.id)).toBe(true)
    expect(world.draft(x.id)?.comment).toBe('x稿')
    expect(world.failures(A)).toEqual([xFailureBefore])
    expect(world.rowComment(x.id)).toBe('x基线')
    expect(world.storeComment(A, x.id)).toBe('x基线')
    expect(world.sqlWrites(x.id)).toBe(sqlXBefore)
    expect(world.tab(A).unfinalized).toBe(true)
    expect(world.tab(A).editRevision).toBe(tabABefore.editRevision)
    const historyAfter = world.history()
    expect(historyAfter.version).toBe(historyBefore.version + 1)
    expect(historyAfter.pastIds).toHaveLength(historyBefore.pastIds.length + 1)
    expect(historyAfter.futureIds).toEqual(historyBefore.futureIds)
    expect(world.unsettledIntents()).toBe(true)

    expect(world.hasDraft(b.id)).toBe(true)
    expect(world.draft(b.id)?.comment).toBe('b稿')
    expect(world.failures(B)).toEqual(failuresBBefore)
    expect(world.rowComment(b.id)).toBe('b基线')
    expect(world.storeComment(B, b.id)).toBe('b基线')
    expect(world.sqlWrites(b.id)).toBe(sqlBBefore)
    expect(world.tab(B)).toEqual(tabBBefore)
    expect(world.log.cancels.map((r) => [r.annotationId, r.requestId, r.transport])).toEqual([
      [x.id, 3, 'cancel-down'], [x.id, 3, 'cancel-down']
    ])
    expect(historyAfter.acknowledged).toBe(2)

    world.recover()
    await world.saveClick()
    const original = saves().find((s) => s.annotationId === x.id)!
    const fresh = saves().at(-1)!
    expect(world.log.cancels.at(-1)?.request).toEqual(original.request)
    expect(world.log.cancels.at(-1)?.status).toBe('cancelled')
    expect(fresh).toMatchObject({ annotationId: x.id, comment: 'x稿', requestId: 7, reply: 'committed' })
    expect(fresh.unitId).not.toBe(original.unitId)
    expect(world.history().acknowledged).toBe(7)
    expect(world.history().pastIds).toEqual([...historyAfter.pastIds, fresh.unitId])
    expect(world.unsettledIntents()).toBe(false)
    expect(world.tab(A).unfinalized).toBe(false)
    expect(world.rowComment(x.id)).toBe('x稿')
    expect([world.sqlWrites(x.id), world.sqlWrites(z.id), world.sqlWrites(b.id)]).toEqual([1, 1, 0])
    expect(world.failures(A)).toEqual([])
    expect(world.failures(B)).toEqual(failuresBBefore)
    expect(world.draft(b.id)?.comment).toBe('b稿')
    expect(world.tab(B)).toEqual(tabBBefore)
  })
})
