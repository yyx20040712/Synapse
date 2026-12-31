// @vitest-environment jsdom
/**
 * [W11 片 F/E 遗留接线] 全局定稿成功封口路径即时清总评关联
 * （clearNoteAssociationsBeforeBoundary——E 片交付的关联边界函数此前零生产
 * 调用零测试；本件锁「接线后」的三个判据）：
 * - 封口前关联清：committedVersion < sealedVersion 的登记条目随定稿成功整条移除；
 * - 边界后新提交保留：边界后登记（committedVersion ≥ 封口版本）的条目跨再次
 *   封口保留（接线不得过度清理）；
 * - 错代不清：封口边界 generation 与当前会话不一致时零清理（函数级守卫）。
 * 判红面=第一例（接线缺失时封口前关联仍保留）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { makeApiStub } from '../../utils/api-client-mock'
makeApiStub({})

import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { configureReaderHistoryBackend, setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import { ensureTopicHistorySession, resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { resetTopicFinalizeIntentsForTests } from '../../../src/renderer/shared/history/topic-finalize-intent-registry'
import { resetTopicFinalizeCoordinatorForTests, runTopicGlobalFinalize } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { resetTopicFinalizeViewForTests } from '../../../src/renderer/app/topic-finalize/result-store'
// [T6.4] 来源夹定稿起步读已核活动夹（currentRendererHistorySource）：本件按本档
// 桥的课题与会话代显式安装主图夹，定稿来源与会话同代同课题；随用例拆装复位。
import { installFixtureFolder, resetFixtureFolder } from '../../utils/renderer-fixture-folder'
import { topicHistoryResponseSchema, topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import type { TopicHistoryRequest } from '../../../src/shared/history/topic-contract'
import {
  clearNoteAssociationsBeforeBoundary,
  listNoteAssociationUnitIds,
  recordNoteUnitAssociation,
  resetNoteAssociationsForTests
} from '../../../src/renderer/features/notes/notes-topic-reconcile'

const generation = 'w11-f-note-boundary:1'
let bridgeVersion = 0
let submittedRequests: Array<{ generation: string; request: TopicHistoryRequest }> = []

function snapshotOf(version: number) {
  return topicHistorySnapshotSchema.parse({
    status: 'active', generation, version, past: [], future: [],
    currentGeneration: generation, currentVersion: version
  })
}

function installBridge(): void {
  bridgeVersion = 0
  submittedRequests = []
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: 'default', acknowledgedRequestId: 0, snapshot: snapshotOf(bridgeVersion) } }),
    submit: async (req: { generation: string; request: TopicHistoryRequest }) => {
      submittedRequests.push(req)
      bridgeVersion += 1
      return {
        ok: true as const,
        data: topicHistoryResponseSchema.parse({
          generation, requestId: req.request.requestId, status: 'committed', committedVersion: bridgeVersion,
          currentGeneration: generation, currentVersion: bridgeVersion
        })
      }
    },
    snapshot: async () => ({ ok: true as const, data: snapshotOf(bridgeVersion) }),
    acknowledge: async () => ({ ok: true as const, data: { ok: true } }),
    cancel: async () => ({ ok: true as const, data: { generation, requestId: 1, status: 'cancelled' as const, currentGeneration: generation, currentVersion: 0 } })
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
}

/** 总评正向单元形状（仅 command+forward 需过 readerNoteSaveChangeSchema——登记面判读）。 */
function noteUnit(unitId: string, contentMd: string): Parameters<typeof recordNoteUnitAssociation>[1] {
  return {
    unitId,
    domain: 'reader',
    scopeId: ['p-note-b'],
    command: 'paper-note-save',
    forward: {
      kind: 'paper-note-save',
      workspaceId: 'default',
      paperId: 'p-note-b',
      before: null,
      after: { id: 'note-p-note-b', paperId: 'p-note-b', contentMd, createdAt: 't', updatedAt: 't' }
    },
    inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
  } as unknown as Parameters<typeof recordNoteUnitAssociation>[1]
}

beforeEach(() => {
  resetTabLanes()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  useNotesStore.getState().resetEditStateForTests()
  resetLineageSessionsForTests()
  resetNoteAssociationsForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetTopicFinalizeViewForTests()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  installBridge()
  installFixtureFolder('default', generation)
})

afterEach(() => {
  resetLineageSessionsForTests()
  resetNoteAssociationsForTests()
  resetFixtureFolder()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetTopicFinalizeViewForTests()
  configureReaderHistoryBackend('off')
  delete window.apiHistoryIsolation
})

describe('W11 片 F：全局定稿封口即时清总评关联（E 片遗留接线）', () => {
  it('封口前关联清：定稿成功后 committedVersion<sealedVersion 的登记条目整条移除', async () => {
    // 先绑定会话再登记（绑定时的权威清扫发生在登记前——隔离出「封口即时清理」
    // 本身；定稿路径内无显式拉取点，bind/sync 清扫不在封口与断言之间运行）
    await ensureTopicHistorySession()
    recordNoteUnitAssociation('p-note-b', noteUnit('note-u-old', '封口前旧正文'), 0)
    expect(listNoteAssociationUnitIds()).toEqual(['note-u-old'])
    const outcome = await runTopicGlobalFinalize()
    expect(outcome.outcome).toBe('success')
    expect(listNoteAssociationUnitIds(), '封口边界前的旧关联随成功封口清除').toEqual([])
  })

  it('边界后新提交保留：committedVersion≥封口版本的登记跨再次封口保留', async () => {
    await ensureTopicHistorySession()
    const first = await runTopicGlobalFinalize()
    expect(first.outcome).toBe('success')
    // 首封口 sealedVersion=1；此后新提交回执版本=2（≥边界——登记入口放行）
    recordNoteUnitAssociation('p-note-b', noteUnit('note-u-new', '封口后新正文'), 2)
    expect(listNoteAssociationUnitIds()).toEqual(['note-u-new'])
    // 再次封口（sealedVersion=2）：边界后新提交保留——接线不得过度清理
    const second = await runTopicGlobalFinalize()
    expect(second.outcome).toBe('success')
    expect(listNoteAssociationUnitIds(), '边界后新提交的关联保留').toEqual(['note-u-new'])
  })

  it('错代不清：封口边界 generation 与当前会话不一致时零清理（函数级守卫）', () => {
    recordNoteUnitAssociation('p-note-b', noteUnit('note-u-keep', '错代保护正文'), 0)
    clearNoteAssociationsBeforeBoundary({ generation: 'w11-other-gen', sealedVersion: 99 })
    expect(listNoteAssociationUnitIds(), '异代边界不清当前登记').toEqual(['note-u-keep'])
  })
})
