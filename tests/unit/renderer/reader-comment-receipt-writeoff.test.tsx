// @vitest-environment jsdom
/** F-UNDOHIST-02：判废取消的未决请求只属于原会话，重试不能丢掉刚产生的待确认号。 */
import { act } from 'react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import { beginReceiptWorld, type ReceiptWorld } from './reader-comment-receipt-world'
import { coordinator } from '../../utils/w4-isolation-fixture'
import { dispatchCommentSave } from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import { finalizeTab } from '../../../src/renderer/features/reader/state/reader-save-coordinator'
import { allocateTopicHistoryRequestId, ensureTopicHistorySession, resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'

let w: ReceiptWorld
beforeEach(() => { w = beginReceiptWorld() })
afterEach(async () => { await w.dispose() })

async function loseCancellation(paper: string): Promise<void> {
  const x = w.insertAnnotation(paper, '原文')
  w.seedTabs([{ paperId: paper, annotations: [x], instanceId: 'old' }], paper)
  w.setFaults({ cancelDown: 1 })
  await act(async () => { await dispatchCommentSave({ annotation: x, comment: '已作废', isGenerationCurrent: () => false }) })
  expect(w.log.events).toEqual(['cancel:1'])
  expect(w.unsettledIntents()).toBe(true)
  expect(w.sqlWrites()).toBe(0)
}

async function save(paper: string): Promise<boolean> {
  let ok = false
  await act(async () => { ok = await finalizeTab(paper) })
  return ok
}

it('补核销时取消已登记但确认通信失败：下一次只补确认，不再取消或发写', async () => {
  const p = 'lost-cancel-and-ack'
  await loseCancellation(p)
  const bridge = window.apiHistoryIsolation!
  const ack = bridge.acknowledge.bind(bridge)
  const hits: number[] = []
  bridge.acknowledge = async ({ requestId }) => {
    hits.push(requestId)
    throw new Error('ack unavailable')
  }
  try { await save(p) } finally { bridge.acknowledge = ack }
  expect(hits).toEqual([1])
  expect(w.log.cancels[1]?.status).toBe('cancelled')
  expect(w.history().acknowledged).toBe(0)
  expect(await save(p)).toBe(true)
  expect(w.log.events).toEqual(['cancel:1', 'cancel:1', 'ack:1'])
  expect(w.history().acknowledged).toBe(1)
  expect(w.unsettledIntents()).toBe(false)
  expect(w.sqlWrites()).toBe(0)
})

it('原会话有未核销号，切换后同篇重新打开：不向新会话发送旧取消或释放新号', async () => {
  const p = 'lost-cancel-and-session'
  await loseCancellation(p)
  const next = coordinator.newSession('default').sessionGeneration
  window.apiHistoryIsolation!.start = async () => ({ ok: true, data: {
    workspaceId: 'default', acknowledgedRequestId: 0,
    snapshot: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(next))
  } })
  resetTopicHistoryClientForTests()
  await act(async () => { expect(allocateTopicHistoryRequestId(await ensureTopicHistorySession())).toBe(1) })
  w.seedTabs([{ paperId: p, annotations: [], instanceId: 'new' }], p)
  expect(await save(p)).toBe(true)
  expect(w.log.events).toEqual(['cancel:1'])
  expect(w.unsettledIntents()).toBe(true)
  expect(coordinator.getAcknowledgedRequestId(next)).toBe(0)
  expect(w.sqlWrites()).toBe(0)
})
