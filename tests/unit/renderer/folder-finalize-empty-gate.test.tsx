// @vitest-environment jsdom
/**
 * T6.4 空图显式定稿。没有打开篇、草稿或旧历史来代替定稿本身挡住结构写。
 * 用真实协调器提交，测试桥只控制交付。快照走 App → 设置 → 数据与网络；移动从
 * 行菜单共用的命令入口起测。两个结构写都止于 IPC 桩，不打开文件或移动用户数据。
 */
import { act } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clickImport, resetGateCommonEnv, settle, stubApi, teardownGateHost } from './w7-snapshot-gate-fixture'
import { makeApiStub } from '../../utils/api-client-mock'
import { deferred } from '../../utils/reader-note-raw-gates'
import { seedPaper } from '../../utils/lineage-history-db'
import { setupFinalizeIoWorld, closeFinalizeIoWorlds } from '../../utils/w11-t-finalize-io'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { movePaperToFolder } from '../../../src/renderer/features/library/paper-move'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import { ensureTopicHistorySession, resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { resetTopicFinalizeIntentsForTests } from '../../../src/renderer/shared/history/topic-finalize-intent-registry'
import {
  hasTopicFinalizeUnknownFlight, resetTopicFinalizeCoordinatorForTests, runTopicGlobalFinalize, topicFinalizeBusy
} from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { resetTopicFinalizeViewForTests } from '../../../src/renderer/app/topic-finalize/result-store'
import { structuralWriteBlocked } from '../../../src/renderer/app/structural-write-gate'

const move = vi.fn()
makeApiStub({ papers: { moveFolder: move } })
const emptyPaper = 'paper-no-tab'
const target = 'folder-destination'
let generation: string

function reset(): void {
  resetTabLanes()
  resetLineageSessionsForTests()
  resetReaderHistoryBackendForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetTopicFinalizeViewForTests()
  useNotesStore.getState().resetEditStateForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
}

beforeEach(async () => {
  reset()
  const world = setupFinalizeIoWorld()
  seedPaper(world.db(), emptyPaper)
  world.db().prepare('INSERT INTO collections (id, name, position) VALUES (?, ?, ?)').run(target, '目标夹', 1)
  const session = await ensureTopicHistorySession()
  generation = session.generation
  resetGateCommonEnv(generation)
  move.mockReset().mockResolvedValue({ ok: true, data: { ok: true } })
  expect(structuralWriteBlocked(), '空图未发令时仍可发起结构写').toBe(false)
})

afterEach(async () => {
  await teardownGateHost()
  closeFinalizeIoWorlds()
  delete window.apiHistoryIsolation
  reset()
})

const actions = ['移动', '导入快照'] as const
const states = ['等待确认', '丢失定稿回执', '丢失确认回包'] as const

for (const action of actions) {
  it.each(states)(`空图定稿%s：${action}不得越过未决状态，核实后不自动补做`, async (state) => {
    const bridge = window.apiHistoryIsolation!
    const { acknowledge, submit } = bridge
    let committed = false
    let confirming = false
    const gate = deferred()
    bridge.submit = async (payload) => {
      const reply = await submit(payload)
      committed = reply.ok && reply.data.status === 'committed' && reply.data.committedVersion === 1 &&
        reply.data.requestId === 1 && reply.data.generation === generation && 'finalize' in payload.request
      if (state === '丢失定稿回执') throw new Error('定稿回执未交付')
      return reply
    }
    bridge.acknowledge = async (payload) => {
      confirming = true
      if (state === '等待确认') await gate.promise
      const result = await acknowledge(payload)
      if (state === '丢失确认回包') throw new Error('确认回包未交付')
      return result
    }
    const pending = runTopicGlobalFinalize()
    const count = () => [move.mock.calls.length, stubApi.snapshot.importFromFile.mock.calls.length]
    let atEntry
    try {
      if (state === '等待确认') await settle(80)
      else expect((await pending).outcome).toBe(state === '丢失定稿回执' ? 'unknown' : 'unconfirmed')
      const info = await bridge.start()
      if (!info.ok) throw new Error(info.error.message)
      const { snapshot, acknowledgedRequestId } = info.data
      expect([committed, confirming, acknowledgedRequestId]).toEqual([
        true, state !== '丢失定稿回执', state === '丢失确认回包' ? 1 : 0
      ])
      expect([snapshot.version, snapshot.past.length, snapshot.future.length]).toEqual([1, 0, 0])
      const busy = state === '等待确认'
      expect([topicFinalizeBusy(), hasTopicFinalizeUnknownFlight()]).toEqual([busy, !busy])
      expect(count()).toEqual([0, 0])
      if (action === '移动') await movePaperToFolder(emptyPaper, target)
      else await clickImport()
      atEntry = { calls: count(), busy: topicFinalizeBusy(), unresolved: hasTopicFinalizeUnknownFlight() }
    } finally {
      bridge.submit = submit
      bridge.acknowledge = acknowledge
      await act(async () => { gate.release(); await pending })
    }
    const waiting = state === '等待确认'
    const confirmed = waiting ? await pending : await act(async () => runTopicGlobalFinalize())
    expect(confirmed).toMatchObject({ outcome: 'success', sealedHistoryVersion: 1, finalizeRequestId: 1 })
    await settle()
    expect({ atEntry, after: count(), blocked: structuralWriteBlocked() }, `${action}：${state}`).toEqual({
      atEntry: { calls: [0, 0], busy: waiting, unresolved: !waiting }, after: [0, 0], blocked: false
    })
  })
}
