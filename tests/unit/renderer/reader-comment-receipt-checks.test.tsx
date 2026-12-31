// @vitest-environment jsdom
/** F-UNDOHIST-02：在真实协调器前后截断传输。先核原号，不用正文相等推断结果。 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { coordinator, generation } from '../../utils/w4-isolation-fixture'
import { beginReceiptWorld, type ReceiptWorld } from './reader-comment-receipt-world'
import { dispatchCommentSave } from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import { finalizeTab } from '../../../src/renderer/features/reader/state/reader-save-coordinator'
import { allocateTopicHistoryRequestId, ensureTopicHistorySession } from '../../../src/renderer/shared/history/topic-history-client'
import type { Annotation } from '../../../src/shared/models/annotation'

const paper = 'p-verify-receipt'
let world: ReceiptWorld
let x: Annotation

beforeEach(() => {
  world = beginReceiptWorld()
  x = world.insertAnnotation(paper, '甲')
  world.seedTabs([{ paperId: paper, annotations: [x], instanceId: 'source' }], paper)
})
afterEach(async () => { await world.dispose() })

async function lose(fault: 'afterMain' | 'beforeMain' = 'afterMain', id = 1): Promise<void> {
  world.setFaults({ [fault]: 2, annotationId: x.id })
  world.edit(x)
  world.type('乙')
  await world.idle()
  expect(world.log.events).toEqual([`submit:${id}`, `submit:${id}`])
  expect(world.history().acknowledged).toBe(0)
  expect(world.unsettledIntents()).toBe(true)
}

async function saveAgain(): Promise<boolean> {
  let ok = false
  await act(async () => { ok = await finalizeTab(paper) })
  return ok
}

function stillUnconfirmed(): void {
  expect(world.tab(paper).unfinalized).toBe(true)
  expect(world.textareaValue()).toBe('乙')
  expect(world.storeComment(paper, x.id)).toBe('甲')
  expect(world.unsettledIntents()).toBe(true)
  expect(world.history().acknowledged).toBe(0)
  expect(world.log.acks).toEqual([])
}

describe('批注原件复核：可信终态与水位', () => {
  it.each(['来源实例', '版本', '单元号', '请求号', '正文'] as const)('复领回执的%s不符，不先释放或确认原号', async (field) => {
    await lose()
    const bridge = window.apiHistoryIsolation!
    const submit = bridge.submit.bind(bridge)
    let hits = 0
    bridge.submit = async (request) => {
      const response = await submit(request)
      if (!response.ok || response.data.settledUnit === undefined || request.request.requestId !== 1) return response
      hits += 1
      const data = structuredClone(response.data)
      const unit = data.settledUnit!
      if (field === '来源实例') unit.sourceInstance = 'wrong-source'
      if (field === '版本') data.committedVersion = 42
      if (field === '单元号') unit.unitId = 'other-unit'
      if (field === '请求号') data.requestId = 2
      if (field === '正文') (unit.forward as { after: Annotation }).after.comment = '丙'
      return { ok: true, data }
    }
    try {
      await world.saveClick()
      expect(hits).toBe(1)
      expect(world.log.events).toEqual(['submit:1', 'submit:1', 'cancel:1', 'submit:1'])
      stillUnconfirmed()
      expect(coordinator.queryRequest(generation, 1).status).toBe('committed')
    } finally { bridge.submit = submit }
    await world.saveClick()
    expect(world.history().acknowledged).toBe(1)
    expect(world.history().pastIds).toEqual([world.log.submits[0]!.unitId])
    expect(world.sqlWrites(x.id)).toBe(1)
    expect(world.unsettledIntents()).toBe(false)
    expect(world.tab(paper).unfinalized).toBe(false)
  })

  it.each(['断线', '执行中'] as const)('取消核实遇到%s：不补写，下一次操作才继续', async (cause) => {
    await lose('beforeMain')
    const bridge = window.apiHistoryIsolation!
    const cancel = bridge.cancel.bind(bridge)
    let hits = 0
    bridge.cancel = async ({ generation, request }) => {
      hits += 1
      if (cause === '断线') throw new Error('receipt-unavailable')
      return { ok: true, data: {
        generation, currentGeneration: generation, currentVersion: 0,
        requestId: request.requestId, status: 'result_unknown'
      } }
    }
    try {
      await world.saveClick()
      expect(hits).toBe(1)
      expect(world.log.submits.map((s) => s.requestId)).toEqual([1, 1])
      expect(world.sqlWrites(x.id)).toBe(0)
      stillUnconfirmed()
    } finally { bridge.cancel = cancel }
    await world.saveClick()
    expect(world.log.cancels[0]?.status).toBe('cancelled')
    expect(world.sqlWrites(x.id)).toBe(1)
    expect(world.history().acknowledged).toBe(2)
    expect(world.unsettledIntents()).toBe(false)
  })

  it('原请求没有变化：用权威行补界面，不建业务单元', async () => {
    expect(world.removeRow(x.id)).toBe(true)
    world.restoreRow({ ...x, comment: '乙' })
    await lose()
    expect(coordinator.queryRequest(generation, 1).status).toBe('no_change')
    expect(world.storeComment(paper, x.id)).toBe('甲')
    await world.saveClick()
    expect(world.log.events).toEqual(['submit:1', 'submit:1', 'cancel:1', 'ack:1'])
    expect(world.storeComment(paper, x.id)).toBe('乙')
    expect(world.history()).toMatchObject({ version: 0, acknowledged: 1, pastIds: [] })
    expect(world.sqlWrites(x.id)).toBe(0)
    expect(world.tab(paper).unfinalized).toBe(false)
    expect(world.unsettledIntents()).toBe(false)
  })

  it('原请求没有变化但目标已缺席：不能把旧行写回或签保存', async () => {
    expect(world.removeRow(x.id)).toBe(true)
    world.restoreRow({ ...x, comment: '乙' })
    await lose()
    expect(world.removeRow(x.id)).toBe(true)
    await world.saveClick()
    expect(world.log.cancels.map((c) => c.status)).toEqual(['no_change'])
    expect(world.log.submits.map((s) => s.requestId)).toEqual([1, 1])
    expect(world.rowComment(x.id)).toBeNull()
    expect(world.sqlWrites(x.id)).toBe(0)
    expect(world.storeComment(paper, x.id)).toBe('甲')
    expect(world.tab(paper).unfinalized).toBe(true)
    expect(world.textareaValue()).toBe('乙')
  })

  it('仅确认消息丢失：下一次本篇收口补确认，不新写或重领', async () => {
    await lose()
    const bridge = window.apiHistoryIsolation!
    const ack = bridge.acknowledge.bind(bridge)
    const lost: number[] = []
    bridge.acknowledge = async ({ requestId }) => {
      lost.push(requestId)
      throw new Error('ack-not-delivered')
    }
    try {
      await world.saveClick()
      expect(lost).toEqual([1])
      expect(world.history().acknowledged).toBe(0)
      expect(world.unsettledIntents()).toBe(false)
    } finally { bridge.acknowledge = ack }
    expect(await saveAgain()).toBe(true)
    expect(world.log.events).toEqual(['submit:1', 'submit:1', 'cancel:1', 'submit:1', 'ack:1'])
    expect(world.sqlWrites(x.id)).toBe(1)
    expect(world.history().acknowledged).toBe(1)
    expect((await world.finalize()).outcome).toBe('success')
  })

  it('前面另有未决号：本篇只核自己的号码，不能越过缺口', async () => {
    await act(async () => { expect(allocateTopicHistoryRequestId(await ensureTopicHistorySession())).toBe(1) })
    await lose('afterMain', 2)
    await world.saveClick()
    expect(world.log.events).toEqual(['submit:2', 'submit:2', 'cancel:2', 'submit:2'])
    expect(world.sqlWrites(x.id)).toBe(1)
    expect(world.tab(paper).unfinalized).toBe(false)
    expect(world.unsettledIntents()).toBe(true)
    expect(world.history().acknowledged).toBe(0)
    expect(coordinator.queryRequest(generation, 1).status).toBe('unknown')
    expect((await world.finalize()).outcome).toBe('failed')
    expect(world.history().pastIds).toHaveLength(1)
  })

  it('已占号后判废，取消也断线：下次收口只补核销，不执行已放弃的写', async () => {
    world.setFaults({ cancelDown: 1 })
    await act(async () => {
      await dispatchCommentSave({ annotation: x, comment: '废稿', isGenerationCurrent: () => false })
    })
    expect(world.log.events).toEqual(['cancel:1'])
    expect(world.unsettledIntents()).toBe(true)
    expect(await saveAgain()).toBe(true)
    expect(world.log.events).toEqual(['cancel:1', 'cancel:1', 'ack:1'])
    expect(world.log.cancels[1]!.request).toEqual(world.log.cancels[0]!.request)
    expect(world.history().acknowledged).toBe(1)
    expect(world.unsettledIntents()).toBe(false)
    expect(world.storeComment(paper, x.id)).toBe('甲')
    expect(world.sqlWrites(x.id)).toBe(0)
    expect(world.toastMessages()).toEqual([])
  })
})
