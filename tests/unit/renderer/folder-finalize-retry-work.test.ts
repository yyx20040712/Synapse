// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { installFixtureFolder } from '../../utils/renderer-fixture-folder'
import { closeFinalizeIoWorlds, setupFinalizeIoWorld } from '../../utils/w11-t-finalize-io'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { ensureTopicHistorySession, resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { requestFolderFinalize } from '../../../src/renderer/app/topic-finalize/folder-command'
import {
  hasTopicFinalizeUnknownFlight, resetTopicFinalizeCoordinatorForTests, runTopicGlobalFinalize, topicFinalizeBusy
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

afterEach(async () => {
  await vi.waitFor(() => expect(topicFinalizeBusy()).toBe(false))
  closeFinalizeIoWorlds()
  delete window.apiHistoryIsolation
  resetLineageSessionsForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetTopicFinalizeViewForTests()
})

// 底层可直接封口；首次请求已提交但双侧为空，工具栏仍要允许核实，不能新开一轮。
it.each(['定稿回执', '确认回包'])('V08h 丢失%s：原号核实完成后不允许再发空命令', async (lost) => {
  const session = await ensureTopicHistorySession()
  const bridge = window.apiHistoryIsolation!
  const { submit, acknowledge } = bridge
  if (lost === '定稿回执') {
    bridge.submit = async (payload) => { await submit(payload); throw new Error('回执丢失') }
  } else {
    bridge.acknowledge = async (payload) => { await acknowledge(payload); throw new Error('确认丢失') }
  }
  const first = await runTopicGlobalFinalize()
  bridge.submit = submit
  bridge.acknowledge = acknowledge
  expect(first.outcome).toBe(lost === '定稿回执' ? 'unknown' : 'unconfirmed')
  expect(hasTopicFinalizeUnknownFlight()).toBe(true)
  expect(requestFolderFinalize()).toBe(true)
  await vi.waitFor(() => expect(getTopicFinalizeView().kind).toBe('success'))
  expect(hasTopicFinalizeUnknownFlight()).toBe(false)
  expect(session.projection.snapshot?.version).toBe(1)
  expect(world.submits().map(e => e.request.requestId)).toEqual([1, 1])
  expect(requestFolderFinalize()).toBe(false)
  expect(getTopicFinalizeView().kind).toBe('success')
})

it.each(['同来源', '另一夹', '原夹新序号'])('V08h 上轮定稿失败且故障已解除：%s的重试资格', async (scope) => {
  const session = await ensureTopicHistorySession()
  // 复用既有隔离负例制造一次真实拒绝。障碍解除后没有普通写或历史，只剩原失败处理义务。
  const other = lineageRegistry.ensure('elsewhere')
  other.data.savedOutsideHistory = true
  expect((await runTopicGlobalFinalize()).outcome).toBe('failed')
  other.data.savedOutsideHistory = false
  if (scope !== '同来源') installFixtureFolder('default', session.generation, 'elsewhere', 1)
  if (scope === '原夹新序号') installFixtureFolder('default', session.generation, '__main__', 2)
  expect(getTopicFinalizeView().kind).toBe('failed')
  if (scope === '同来源') {
    expect(requestFolderFinalize()).toBe(true)
    await vi.waitFor(() => expect(getTopicFinalizeView().kind).toBe('success'))
    expect(world.submits().map(e => e.request.requestId)).toEqual([1])
  }
  expect(requestFolderFinalize()).toBe(false)
  expect(topicFinalizeBusy()).toBe(false)
  expect(world.submits()).toHaveLength(scope === '同来源' ? 1 : 0)
})
