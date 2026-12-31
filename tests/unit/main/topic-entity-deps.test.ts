/**
 * G 实体依赖键契约测试：三个生产适配器实写后的 entityDeps 登记（旧新 ID）、
 * 契约冻结与 strict 往返、类型化键的分型判定。真库=独立临时文件库，不接生产 IPC。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { createRepos, type Repos } from '../../../src/main/db/repos'
import { openDatabase, type SqliteDb } from '../../../src/main/db/connection'
import { migrate } from '../../../src/main/db/migrate'
import { makeLineageDb, seedPaper } from '../../utils/lineage-history-db'
import { freezeTopicHistoryUnit, type TopicHistoryUnit } from '../../../src/shared/history/topic-contract'
import {
  edgePairKey,
  entityDepsAllKeys,
  entityKeySetId,
  paperTagKey,
  repointAnnotationDeps,
  singleKindKey,
  topicEntityDepsSchema,
  topicEntityKeySchema
} from '../../../src/shared/history/topic-entity-deps'
import { topicHistorySnapshotSchema, topicHistoryUnitSchema } from '../../../src/shared/history/topic-isolation-surface'
import { requestOf, redoRequest, undoRequest } from './topic-history-coordinator-fixtures'
import { REAL_MAIN_FOLDER_ID, installProbeSession, probeFolderPorts } from './topic-probe-source'

let rootDir: string
let db: SqliteDb
let repos: Repos
let generation: string
let coordinator: ReturnType<typeof createTopicHistoryCoordinator>

const workspace = 'default'

beforeEach(() => {
  rootDir = mkdtempSync(join(tmpdir(), 'synapse-entity-deps-g-'))
  db = openDatabase(join(rootDir, 'deps.db'))
  migrate(db)
  seedPaper(db, 'p-1')
  repos = createRepos(db)
  // [T6.3-B] 实库来源门接线（requireCurrent 按本协调器独立取安装）
  coordinator = createTopicHistoryCoordinator({
    processEpoch: 'deps-epoch',
    domainAdapters: new Map([
      ['reader', createReaderTopicAdapter({ repos, currentWorkspaceId: () => workspace })],
      ['lineage', createLineageTopicAdapter({ repos, currentWorkspaceId: () => workspace })]
    ]),
    withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn),
    ...probeFolderPorts(repos, () => coordinator)
  })
  generation = installProbeSession(coordinator, workspace, REAL_MAIN_FOLDER_ID)
})

afterEach(() => {
  db.close()
  rmSync(rootDir, { recursive: true, force: true })
})

const annotationInput = (comment: string) => ({
  page: 0, kind: 'highlight' as const, color: 'yellow' as const, quoteText: 'q',
  prefixText: '', suffixText: '', startOffset: 0, endOffset: 1, rects: [], comment
})

/** 单元 deps 并集的规范形比较（forward∪inverse 去重后排序——判整单元按集合）。 */
function depTexts(unit: TopicHistoryUnit | undefined): string[] {
  const keys = unit?.entityDeps === undefined ? [] : entityDepsAllKeys(unit.entityDeps)
  return [...new Set(keys.map(entityKeySetId))].sort()
}

describe('G 生产适配器实写后的 entityDeps', () => {
  it('W2 create 登记 paper+实际 annotation id；重建后两端改指新 UUID', async () => {
    const forward: TopicHistoryUnit = {
      unitId: 'u-create', domain: 'reader', scopeId: ['p-1'], command: 'annotation-create',
      forward: { kind: 'annotation-create', workspaceId: workspace, paperId: 'p-1', input: annotationInput('first') },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    }
    const created = await coordinator.submit(generation, requestOf(1, forward))
    expect(created.status).toBe('committed')
    const firstId = (created.settledUnit?.forward as { annotation: { id: string } }).annotation.id
    expect(depTexts(created.settledUnit)).toEqual(
      [singleKindKey('paper', 'p-1'), singleKindKey('annotation', firstId)].map(entityKeySetId).sort()
    )
    const undone = await coordinator.submit(generation, undoRequest(2, 'u-create', 1))
    expect(undone.status).toBe('committed')
    const redone = await coordinator.submit(generation, redoRequest(3, 'u-create', 2))
    expect(redone.status).toBe('committed')
    const secondId = (redone.settledUnit?.forward as { annotation: { id: string } }).annotation.id
    expect(secondId).not.toBe(firstId)
    // 重建后两端（forward 与 inverse 并集）都改指新 UUID
    expect(depTexts(redone.settledUnit)).toEqual(
      [singleKindKey('paper', 'p-1'), singleKindKey('annotation', secondId)].map(entityKeySetId).sort()
    )
  })

  it('W4 comment-save 登记 paper+annotation+comment（同 annotationId）', async () => {
    const before = repos.annotations.insert('p-1', annotationInput('before-text'))
    const after = { ...before, comment: 'after-text' }
    const response = await coordinator.submit(generation, requestOf(1, {
      unitId: 'u-comment', domain: 'reader', scopeId: ['p-1'], command: 'annotation-comment-save',
      forward: { kind: 'annotation-comment-save', workspaceId: workspace, paperId: 'p-1', annotationId: before.id, before, after },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    }))
    expect(response.status).toBe('committed')
    expect(depTexts(response.settledUnit)).toEqual(
      [
        singleKindKey('paper', 'p-1'),
        singleKindKey('annotation', before.id),
        singleKindKey('comment', before.id)
      ].map(entityKeySetId).sort()
    )
  })

  it('W9⑦ slot-reroute 登记 graph+node＋条件 paper 键（paperId 非空成员才有——两节点其一非空其一 null）', async () => {
    const lineage = makeLineageDb()
    try {
      seedPaper(lineage.db, 'p-1')
      const node = lineage.repos.lineage.upsertNode({ id: 'n-paper', paperId: 'p-1', title: '有Paper卡', year: 2026, month: 1, slot: 0, x: null, y: null })
      const themeNode = lineage.repos.lineage.upsertNode({ id: 'n-theme', paperId: null, title: '主题节点', year: 2026, month: 1, slot: 1, x: null, y: null, folderId: node.folderId })
      // [T6.3-B] 本例独立库同接实库来源门（读口按该库活取；按本协调器独立取安装）
      const scoped = createTopicHistoryCoordinator({
        processEpoch: 'deps-lineage',
        domainAdapters: new Map([['lineage', createLineageTopicAdapter({ repos: lineage.repos, currentWorkspaceId: () => workspace })]]),
        withTransaction: <T>(fn: () => T): T => lineage.repos.withTransaction(fn),
        ...probeFolderPorts(lineage.repos, () => scoped)
      })
      const gen = installProbeSession(scoped, workspace, REAL_MAIN_FOLDER_ID)
      // deps 面=slotRerouteEntityKeys（lineage-topic-slot-reroute.ts）：graph＋涉及
      // node＋条件 paper（paperId 非空才加）——expectedViaEdges 空=零 edge/pair 键
      const intent = {
        kind: 'slot-reroute' as const, workspaceId: workspace, folderId: node.folderId,
        dragId: 'drag-deps-1', nodeId: node.id,
        frame: { year: 2026, month: 1 },
        landing: { width: 528, slot: 1 }, expectedSlots: [ { nodeId: node.id, slot: 0, slotWidth: null }, { nodeId: themeNode.id, slot: 1, slotWidth: null } ],
        order: [themeNode.id, node.id],
        expectedViaEdges: []
      }
      const moved = await scoped.submit(gen, requestOf(1, {
        unitId: 'u-slot-deps', domain: 'lineage', scopeId: [node.folderId], command: 'slot-reroute',
        forward: intent, inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
      }))
      expect(moved.status).toBe('committed')
      expect(depTexts(moved.settledUnit)).toEqual(
        [
          singleKindKey('graph', node.folderId),
          singleKindKey('node', node.id),
          singleKindKey('node', themeNode.id),
          singleKindKey('paper', 'p-1')
        ].map(entityKeySetId).sort()
      )
    } finally {
      lineage.db.close()
    }
  })
})

describe('G 契约冻结、strict 往返与类型化分型', () => {
  const depsUnit: TopicHistoryUnit = {
    unitId: 'u-frozen', domain: 'reader', scopeId: ['p-1'], command: 'annotation-create',
    entityDeps: {
      forward: [singleKindKey('paper', 'p-1'), singleKindKey('annotation', 'a-1'), edgePairKey('n1', 'n2'), paperTagKey('p-1', 't-1')],
      inverse: [singleKindKey('comment', 'a-1')]
    },
    sourceInstance: 'tab-inst-1',
    forward: { kind: 'annotation-create' },
    inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
  }

  it('freezeTopicHistoryUnit 递归冻结 entityDeps；改写抛错', () => {
    const frozen = freezeTopicHistoryUnit(depsUnit)
    expect(Object.isFrozen(frozen)).toBe(true)
    expect(Object.isFrozen(frozen.entityDeps)).toBe(true)
    expect(Object.isFrozen(frozen.entityDeps?.forward)).toBe(true)
    expect(Object.isFrozen(frozen.entityDeps?.forward[0])).toBe(true)
    expect(() => (frozen.entityDeps as unknown as { forward: string[] }).forward.push('pollute')).toThrow()
  })

  it('strict schema 往返保留 deps 与来源实例身份；缺省字段既有单元照常通过', () => {
    expect(topicHistoryUnitSchema.parse(depsUnit).entityDeps).toEqual(depsUnit.entityDeps)
    expect(topicHistoryUnitSchema.parse(depsUnit).sourceInstance).toBe('tab-inst-1')
    const snapshot = topicHistorySnapshotSchema.parse({
      status: 'active', generation: 'gen:1', version: 1, past: [depsUnit], future: [],
      currentGeneration: 'gen:1', currentVersion: 1
    })
    expect(snapshot.past[0]?.entityDeps).toEqual(depsUnit.entityDeps)
    const bare = { ...depsUnit, entityDeps: undefined, sourceInstance: undefined }
    expect(topicHistoryUnitSchema.parse(bare).entityDeps).toBeUndefined()
  })

  it('strict schema 拒绝未知键型、未知附加字段与畸形来源实例', () => {
    expect(topicEntityKeySchema.safeParse({ kind: 'mystery', id: 'x' }).success).toBe(false)
    expect(topicEntityKeySchema.safeParse({ kind: 'paper', id: 'x', extra: 1 }).success).toBe(false)
    expect(topicEntityDepsSchema.safeParse({ forward: [], inverse: [], side: 'extra' }).success).toBe(false)
    expect(topicEntityKeySchema.safeParse({ kind: 'edge-pair', fromNode: 'a' }).success).toBe(false)
    expect(topicHistoryUnitSchema.safeParse({ ...depsUnit, entityDeps: { forward: [{ kind: 'mystery', id: 'x' }], inverse: [] } }).success).toBe(false)
    expect(topicHistoryUnitSchema.safeParse({ ...depsUnit, sourceInstance: '' }).success).toBe(false)
  })

  it('类型化键分型：相同裸 id 不同 kind 键不相交；repoint 只改指 annotation/comment', () => {
    expect(entityKeySetId(singleKindKey('paper', 'x'))).not.toBe(entityKeySetId(singleKindKey('folder', 'x')))
    expect(entityKeySetId(edgePairKey('a', 'b'))).not.toBe(entityKeySetId(edgePairKey('b', 'a')))
    const repointed = repointAnnotationDeps(depsUnit.entityDeps ?? { forward: [], inverse: [] }, 'a-1', 'a-2')
    expect(entityDepsAllKeys(repointed).map(entityKeySetId).sort()).toEqual(
      [singleKindKey('paper', 'p-1'), singleKindKey('annotation', 'a-2'), edgePairKey('n1', 'n2'), paperTagKey('p-1', 't-1'), singleKindKey('comment', 'a-2')].map(entityKeySetId).sort()
    )
  })
})
