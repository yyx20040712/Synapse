// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it } from 'vitest'
import { makeTab } from '../../utils/factories'
import { installFixtureFolder } from '../../utils/renderer-fixture-folder'
import { closeFinalizeIoWorlds, setupFinalizeIoWorld } from '../../utils/w11-t-finalize-io'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { ensureTopicHistorySession, resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import {
  hasTopicFinalizeUnknownFlight, isCurrentFinalized, resetTopicFinalizeCoordinatorForTests, runTopicGlobalFinalize
} from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { getTopicFinalizeView, resetTopicFinalizeViewForTests } from '../../../src/renderer/app/topic-finalize/result-store'

let world: ReturnType<typeof setupFinalizeIoWorld>

beforeEach(() => {
  resetLineageSessionsForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetTopicFinalizeViewForTests()
  world = setupFinalizeIoWorld()
})

afterEach(() => {
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  closeFinalizeIoWorlds()
  resetLineageSessionsForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetTopicFinalizeViewForTests()
  delete window.apiHistoryIsolation
})

it('旁夹只读标签和图上的旧标记不拦当前夹定稿，也不能被它清掉', async () => {
  const tab = makeTab('other', { folderId: 'elsewhere', instanceId: 'old', unfinalized: true })
  useReaderStore.setState({ tabs: { other: tab }, order: ['other'], activeId: null })
  const entry = lineageRegistry.ensure('elsewhere')
  entry.data.unfinalized = true
  const session = await ensureTopicHistorySession()
  const result = await runTopicGlobalFinalize()
  expect(result.outcome).toBe('success')
  expect([useReaderStore.getState().tabs.other?.unfinalized, entry.data.unfinalized]).toEqual([true, true])
  expect(isCurrentFinalized()).toBe(true)
  installFixtureFolder('default', session.generation, 'elsewhere', 1)
  expect(isCurrentFinalized()).toBe(false)
  expect(getTopicFinalizeView().kind).toBe('idle')
})

it('旁夹图已有实际未定稿修改时，不发令、不清标记', async () => {
  const entry = lineageRegistry.ensure('elsewhere')
  entry.data.savedOutsideHistory = true
  entry.data.unfinalized = true
  const outcome = await runTopicGlobalFinalize()
  expect([outcome.outcome, world.submits().length, entry.data.unfinalized]).toEqual(['failed', 0, true])
})

it('异号回执不推进本地确认，重试只核原定稿号', async () => {
  const session = await ensureTopicHistorySession()
  const bridge = window.apiHistoryIsolation!
  const send = bridge.submit
  bridge.submit = async (payload) => {
    const result = await send(payload)
    if (!result.ok) return result
    return { ok: true, data: { ...result.data, requestId: payload.request.requestId + 1 } }
  }
  const first = await runTopicGlobalFinalize()
  expect([first.outcome, hasTopicFinalizeUnknownFlight(), session.projection.localAcknowledgedRequestId])
    .toEqual(['unknown', true, 0])
  bridge.submit = send
  expect(await runTopicGlobalFinalize()).toMatchObject({ outcome: 'success', finalizeRequestId: 1, sealedHistoryVersion: 1 })
  expect(world.submits().map(e => e.request.requestId)).toEqual([1, 1])
})
