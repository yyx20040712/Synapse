// @vitest-environment jsdom
import { act } from 'react'
import { expect, it } from 'vitest'
import { runTopicGlobalFinalize, type TopicFinalizeOutcome } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { deferred } from '../../utils/reader-note-raw-gates'
import { beginReceiptWorld } from './reader-comment-receipt-world'

// W11-T：甲的回执还在途中，乙已保存。甲卸载时暂存的正文不是乙的失败稿。
it('定稿等甲篇的在途失焦保存，不将暂存的甲稿判作乙篇失败', async () => {
  const w = beginReceiptWorld()
  const gate = deferred()
  try {
    const a = w.insertAnnotation('a', '甲')
    const b = w.insertAnnotation('b', '乙')
    w.seedTabs([
      { paperId: 'a', instanceId: 'a-1', annotations: [a] },
      { paperId: 'b', instanceId: 'b-1', annotations: [b] }
    ], 'a')
    const bridge = window.apiHistoryIsolation!
    const submit = bridge.submit
    bridge.submit = async (req) => {
      const result = await submit(req)
      if (req.request.requestId === 1) await gate.promise
      return result
    }
    w.edit(a)
    w.type('甲稿')
    w.edit(null)
    await w.drain()
    expect([w.rowComment(a.id), w.draft(a.id)?.comment]).toEqual(['甲稿', '甲稿'])
    w.activate('b')
    w.edit(b)
    w.type('乙稿')
    w.edit(null)
    await w.drain()
    expect([w.rowComment(b.id), w.hasDraft(b.id), w.hasDraft(a.id)]).toEqual(['乙稿', false, true])
    let pending!: Promise<TopicFinalizeOutcome>
    act(() => { pending = runTopicGlobalFinalize() })
    await w.drain()
    expect(w.log.submits.map(x => x.requestId)).toEqual([1, 2])
    gate.release()
    await w.drain()
    const outcome = await pending
    expect([w.hasPendingDrafts(), w.sqlWrites(a.id), w.sqlWrites(b.id)]).toEqual([false, 1, 1])
    expect(outcome, 'message' in outcome ? outcome.message : outcome.outcome)
      .toMatchObject({ outcome: 'success', finalizeRequestId: 3, sealedHistoryVersion: 3 })
    expect(w.log.submits.map(x => x.requestId)).toEqual([1, 2, 3])
  } finally {
    gate.release()
    await w.dispose()
  }
})
