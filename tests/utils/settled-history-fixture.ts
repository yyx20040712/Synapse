import { expect, vi } from 'vitest'
import type { Repos } from '../../src/main/db/repos'
import { createLineageTopicAdapter } from '../../src/main/services/history/lineage-topic-adapter'
import { createReaderTopicAdapter } from '../../src/main/services/history/reader-topic-adapter'
import { createTopicHistoryCoordinator } from '../../src/main/services/history/topic-history-coordinator'
import { TopicHistoryStack } from '../../src/main/services/history/topic-history-stack'
import type { TopicHistoryUnit } from '../../src/shared/history/topic-contract'
import { topicHistoryRequestSchema } from '../../src/shared/history/topic-isolation-surface'
import { fixtureFolderPorts, fixtureSource } from './history-folder-fixture'

type Coordinator = ReturnType<typeof createTopicHistoryCoordinator>

/** V02b：在同一测试库的另一夹单独结算，不借目标会话跨夹写。 */
export function createPeerHistory(repos: Repos, workspaceId: string, folderId: string) {
  const deps = { repos, currentWorkspaceId: () => workspaceId }
  const peer = createTopicHistoryCoordinator({
    ...fixtureFolderPorts(repos, () => source),
    domainAdapters: new Map([
      ['lineage', createLineageTopicAdapter(deps)],
      ['reader', createReaderTopicAdapter(deps)]
    ]),
    withTransaction: <T>(fn: () => T) => repos.withTransaction(fn)
  })
  const generation = peer.newSession(workspaceId).sessionGeneration
  const source = fixtureSource(workspaceId, generation, folderId)
  const snapshot = () => peer.getSnapshot(generation)
  let requestId = 0

  async function forward(unit: TopicHistoryUnit, originInstance: string) {
    const request = topicHistoryRequestSchema.parse({ requestId: ++requestId, source, originInstance, unit })
    const response = await peer.submit(generation, request)
    expect(response).toMatchObject({ status: 'committed', settledUnit: { unitId: unit.unitId, sourceInstance: originInstance } })
    expect(response.settledUnit?.entityDeps).toBeDefined()
    return response.settledUnit!
  }

  async function undo() {
    const before = snapshot()
    const top = before.past.at(-1)
    if (!top?.sourceInstance) throw new Error('旁夹缺可撤销的原实例')
    const request = topicHistoryRequestSchema.parse({
      requestId: ++requestId, source, originInstance: top.sourceInstance, direction: 'undo',
      expectedHistoryVersion: before.version, expectedUnitId: top.unitId
    })
    expect((await peer.submit(generation, request)).status).toBe('committed')
    expect(snapshot().future[0]?.unitId).toBe(top.unitId)
  }

  return { forward, undo, snapshot, lastRequestId: () => requestId }
}

/** 只构造存量反例。同步捕获目标栈后立即恢复观察点，不替换读顶、派发或清除逻辑。 */
export function insertPeerHistory(
  target: Coordinator, generation: string, peer: ReturnType<typeof createPeerHistory>, afterId?: string | null
): void {
  const before = target.getSnapshot(generation)
  const other = peer.snapshot()
  expect(before.status).toBe('active')
  expect(other.generation).not.toBe(generation)
  expect(other.past.length + other.future.length).toBeGreaterThan(0)
  const ledger = () => ({
    ack: target.getAcknowledgedRequestId(generation),
    requests: Array.from({ length: Math.max(before.version, peer.lastRequestId()) + 1 },
      (_, i) => target.queryRequest(generation, i + 1))
  })
  const original = ledger()
  const capture = vi.spyOn(TopicHistoryStack.prototype, 'snapshot')
  let stack: TopicHistoryStack
  try {
    target.getSnapshot(generation)
    const [instance] = capture.mock.contexts
    if (capture.mock.contexts.length !== 1 || !(instance instanceof TopicHistoryStack)) {
      throw new Error('未能唯一定位目标会话的历史栈')
    }
    stack = instance
  } finally {
    capture.mockRestore()
  }

  let previous = afterId === undefined ? before.past.at(-1)?.unitId ?? null : afterId
  const index = previous === null ? 0 : before.past.findIndex(u => u.unitId === previous) + 1
  for (const unit of other.past) {
    expect(stack.insertPastAfter(previous, unit)).toBe(true)
    previous = unit.unitId
  }
  // settleUndo 只能前插；从尾到头逐个移动，保留两侧已有记录和旁夹原顺序。
  for (const unit of [...other.future].reverse()) {
    expect(stack.insertPastAfter(stack.top('undo')?.unitId ?? null, unit)).toBe(true)
    stack.settleUndo(unit)
  }
  expect(target.getSnapshot(generation)).toEqual({
    ...before,
    past: [...before.past.slice(0, index), ...other.past, ...before.past.slice(index)],
    future: [...other.future, ...before.future]
  })
  expect(ledger()).toEqual(original)
}
