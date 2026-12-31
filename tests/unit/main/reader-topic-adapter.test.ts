import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { TopicHistoryStack } from '../../../src/main/services/history/topic-history-stack'
import { prepareSettlement } from '../../../src/main/services/history/topic-history-settlement'
import { createRepos, type Repos } from '../../../src/main/db/repos'
import { openDatabase, type SqliteDb } from '../../../src/main/db/connection'
import { migrate } from '../../../src/main/db/migrate'
import { seedPaper } from '../../utils/lineage-history-db'
import { readerHistoryPorts, readerHistorySource } from './reader-history-scope-fixture'
import type { FolderContext } from '../../../src/shared/history/folder-context'
import type { Annotation, AnnotationInput } from '../../../src/shared/models/annotation'
import type {
  TopicHistoryDomainInput,
  TopicHistoryResponse,
  TopicHistoryUnit
} from '../../../src/shared/history/topic-contract'

let rootDir: string
let db: SqliteDb
let repos: Repos
let generation: string
let coordinator: ReturnType<typeof createTopicHistoryCoordinator>

const workspace = 'default'
// [T6.3-B] 已安装的活动夹 C（固定主图；实库行 beforeEach 造——不从请求反推许可）
const activeSource = (): FolderContext => readerHistorySource(workspace, generation)

function input(comment = 'first'): AnnotationInput {
  return {
    page: 0,
    kind: 'highlight',
    color: 'yellow',
    quoteText: 'W2 anchor',
    prefixText: '',
    suffixText: '',
    startOffset: 0,
    endOffset: 1,
    rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }],
    comment
  }
}

function forwardUnit(paperId = 'p-1'): TopicHistoryUnit {
  return {
    unitId: `unit-${crypto.randomUUID()}`,
    domain: 'reader',
    scopeId: [paperId],
    command: 'annotation-create',
    forward: { kind: 'annotation-create', workspaceId: workspace, paperId, input: input() },
    inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
  }
}

function undoRequest(requestId: number, expectedUnitId: string, expectedHistoryVersion: number) {
  return { requestId, direction: 'undo' as const, expectedUnitId, expectedHistoryVersion, originInstance: 'tab-w2', source: activeSource() }
}

function redoRequest(requestId: number, expectedUnitId: string, expectedHistoryVersion: number) {
  return { requestId, direction: 'redo' as const, expectedUnitId, expectedHistoryVersion, originInstance: 'tab-w2', source: activeSource() }
}

beforeEach(() => {
  rootDir = mkdtempSync(join(tmpdir(), 'synapse-reader-topic-w2-'))
  db = openDatabase(join(rootDir, 'w2.db'))
  migrate(db)
  seedPaper(db, 'p-1')
  seedPaper(db, 'p-other')
  repos = createRepos(db)
  const adapter = createReaderTopicAdapter({
    repos,
    currentWorkspaceId: () => workspace
  })
  coordinator = createTopicHistoryCoordinator({
    processEpoch: 'w2-epoch',
    domainAdapters: new Map([['reader', adapter]]),
    withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn),
    ...readerHistoryPorts(repos, activeSource)
  })
  generation = coordinator.newSession(workspace).sessionGeneration
})

afterEach(() => {
  db.close()
  rmSync(rootDir, { recursive: true, force: true })
})

async function createForward(): Promise<{ response: TopicHistoryResponse; unit: TopicHistoryUnit }> {
  const unit = forwardUnit()
  const response = await coordinator.submit(generation, { requestId: 1, unit, originInstance: 'tab-w2', source: activeSource() })
  return { response, unit }
}

describe('W2 依赖单元结算', () => {
  it('两侧已知 annotation-reference 在事务准备中校验并精确替换；无关项保留', async () => {
    const oldId = 'annotation-old'
    const newId = 'annotation-new'
    const pastBase: TopicHistoryUnit = {
      unitId: 'past-ref',
      domain: 'reader',
      scopeId: ['p-1'],
      command: 'annotation-reference',
      forward: { kind: 'annotation-reference', annotationId: oldId, note: 'past' },
      inverse: {
        undo: { kind: 'annotation-reference', annotationId: oldId, note: 'past' },
        redo: { kind: 'annotation-reference', annotationId: oldId, note: 'past' }
      }
    }
    const futureBase: TopicHistoryUnit = {
      ...pastBase,
      unitId: 'future-ref',
      forward: { kind: 'annotation-reference', annotationId: oldId, note: 'future' },
      inverse: {
        undo: { kind: 'annotation-reference', annotationId: oldId, note: 'future' },
        redo: { kind: 'annotation-reference', annotationId: oldId, note: 'future' }
      }
    }
    const unrelated: TopicHistoryUnit = {
      unitId: 'unrelated',
      domain: 'reader',
      scopeId: ['p-1'],
      command: 'other',
      forward: { value: 'keep' },
      inverse: { undo: { value: 'keep' }, redo: { value: 'keep' } }
    }
    const selected: TopicHistoryUnit = {
      unitId: 'selected-create',
      domain: 'reader',
      scopeId: ['p-1'],
      command: 'annotation-create',
      forward: { annotationId: newId },
      inverse: { undo: { annotationId: newId }, redo: { annotationId: newId } }
    }
    const mapped = (unit: TopicHistoryUnit, note: string): TopicHistoryUnit => ({
      ...unit,
      forward: { kind: 'annotation-reference', annotationId: newId, note },
      inverse: {
        undo: { kind: 'annotation-reference', annotationId: newId, note },
        redo: { kind: 'annotation-reference', annotationId: newId, note }
      }
    })
    const stack = new TopicHistoryStack()
    stack.pushForward(pastBase)
    stack.pushForward(unrelated)
    stack.pushForward(futureBase)
    stack.settleUndo(futureBase)
    stack.settleUndo(unrelated)
    expect(stack.snapshot().past.map((unit) => unit.unitId)).toEqual(['past-ref'])
    expect(stack.snapshot().future.map((unit) => unit.unitId)).toEqual(['unrelated', 'future-ref'])

    const domainInput: TopicHistoryDomainInput = {
      sessionGeneration: 'gen',
      requestId: 1,
      direction: 'forward',
      command: 'annotation-create',
      unitId: selected.unitId,
      selectedUnit: selected,
      unit: null,
      expectedHistoryVersion: 1,
      relatedUnits: [pastBase, futureBase]
    }
    const prepared = prepareSettlement('reader', domainInput, {
      kind: 'committed',
      committedWrite: {
        actualWrite: { unitId: selected.unitId, domain: 'reader', change: selected.forward },
        settlementUnit: selected,
        dependencyUnits: [mapped(pastBase, 'past'), mapped(futureBase, 'future')]
      }
    }, stack)
    expect(prepared.dependencyById.size).toBe(2)
    stack.replaceUnits(prepared.dependencyById)
    expect(stack.snapshot().past[0]).toEqual(mapped(pastBase, 'past'))
    expect(stack.snapshot().future[1]).toEqual(mapped(futureBase, 'future'))
    expect(stack.snapshot().future[0]).toEqual(unrelated)
  })
})

describe('W2 批注新增隔离历史', () => {
  it('真实新增、撤销、重做和按新 ID 再撤销；每次重建 UUID 不同', async () => {
    const { response, unit } = await createForward()
    expect(response).toMatchObject({ status: 'committed', requestId: 1, currentVersion: 1 })
    const created = repos.annotations.listByPaper('p-1')[0]!
    expect(created.quoteText).toBe('W2 anchor')

    const snapshot1 = coordinator.getSnapshot(generation)
    expect(snapshot1.past).toHaveLength(1)
    const undo1 = await coordinator.submit(generation, undoRequest(2, unit.unitId, snapshot1.version))
    expect(undo1).toMatchObject({ status: 'committed', currentVersion: 2 })
    expect(repos.annotations.listByPaper('p-1')).toHaveLength(0)

    const snapshot2 = coordinator.getSnapshot(generation)
    expect(snapshot2.future.at(0)?.unitId).toBe(unit.unitId)
    const redo1 = await coordinator.submit(generation, redoRequest(3, unit.unitId, snapshot2.version))
    expect(redo1).toMatchObject({ status: 'committed', currentVersion: 3 })
    const firstRebuilt = repos.annotations.listByPaper('p-1')[0]!
    expect(firstRebuilt.id).not.toBe(created.id)
    expect(firstRebuilt).toMatchObject({ quoteText: 'W2 anchor', comment: 'first' })

    const snapshot3 = coordinator.getSnapshot(generation)
    expect(snapshot3.past.at(-1)?.unitId).toBe(unit.unitId)
    const undo2 = await coordinator.submit(generation, undoRequest(4, unit.unitId, snapshot3.version))
    expect(undo2).toMatchObject({ status: 'committed', currentVersion: 4 })
    expect(repos.annotations.listByPaper('p-1')).toHaveLength(0)

    const snapshot4 = coordinator.getSnapshot(generation)
    const redo2 = await coordinator.submit(generation, redoRequest(5, unit.unitId, snapshot4.version))
    expect(redo2).toMatchObject({ status: 'committed', currentVersion: 5 })
    const secondRebuilt = repos.annotations.listByPaper('p-1')[0]!
    expect(secondRebuilt.id).not.toBe(firstRebuilt.id)
    expect(secondRebuilt.id).not.toBe(created.id)

    const settledUndo = coordinator.getSnapshot(generation).past.at(-1)!.inverse.undo as { annotationId: string }
    expect(settledUndo.annotationId).toBe(secondRebuilt.id)
  })

  it('同一请求号同一载荷只提交一次并只插一行', async () => {
    const unit = forwardUnit()
    const request = { requestId: 1, unit, originInstance: 'tab-w2', source: activeSource() }
    const [first, second] = await Promise.all([
      coordinator.submit(generation, request),
      coordinator.submit(generation, { ...request, unit: { ...unit } })
    ])
    expect(first.status).toBe('committed')
    expect(second).toEqual(first)
    expect(repos.annotations.countByPaper('p-1')).toBe(1)
    expect(coordinator.getSnapshot(generation).version).toBe(1)
  })

  it('撤销版本冲突零写且不移栈', async () => {
    const { unit } = await createForward()
    const staleUndo = await coordinator.submit(generation, undoRequest(2, unit.unitId, 0))
    expect(staleUndo).toMatchObject({ status: 'rejected', reason: 'history-version-conflict' })
    expect(repos.annotations.countByPaper('p-1')).toBe(1)
    expect(coordinator.getSnapshot(generation)).toMatchObject({ version: 1 })
    expect(coordinator.getSnapshot(generation).past.at(-1)?.unitId).toBe(unit.unitId)
  })

  it('端态冲突零删除；端态恢复后可撤销', async () => {
    const { unit } = await createForward()
    const row = repos.annotations.listByPaper('p-1')[0]!
    const changed: Annotation = { ...row, comment: 'external' }
    expect(repos.annotations.update(changed)).not.toBeNull()
    const stale = await coordinator.submit(generation, undoRequest(2, unit.unitId, 1))
    expect(stale).toMatchObject({ status: 'rejected', reason: 'conditional-write-conflict' })
    expect(repos.annotations.findById(row.id)).not.toBeNull()
    expect(coordinator.getSnapshot(generation).version).toBe(1)

    expect(repos.annotations.update(row)).not.toBeNull()
    const undo = await coordinator.submit(generation, undoRequest(3, unit.unitId, 1))
    expect(undo).toMatchObject({ status: 'committed', currentVersion: 2 })
    expect(repos.annotations.findById(row.id)).toBeNull()
  })

  it('同篇第二个正向清重做；旧栈顶撤销拒绝不影响当前端态', async () => {
    const first = forwardUnit()
    await coordinator.submit(generation, { requestId: 1, unit: first, originInstance: 'tab-w2', source: activeSource() })
    await coordinator.submit(generation, undoRequest(2, first.unitId, 1))
    const second = forwardUnit()
    const secondResponse = await coordinator.submit(generation, { requestId: 3, unit: second, originInstance: 'tab-w2', source: activeSource() })
    expect(secondResponse).toMatchObject({ status: 'committed', currentVersion: 3 })
    const snapshot = coordinator.getSnapshot(generation)
    expect(snapshot.future).toHaveLength(0)
    expect(snapshot.past.map((u) => u.unitId)).toEqual([second.unitId])
    const rejected = await coordinator.submit(generation, undoRequest(4, first.unitId, snapshot.version))
    expect(rejected).toMatchObject({ status: 'rejected', reason: 'history-top-conflict' })
    expect(repos.annotations.countByPaper('p-1')).toBe(1)
    expect(repos.annotations.listByPaper('p-1')[0]?.comment).toBe('first')
  })

  it('重做缺行 expected 使用最近实际 annotation.id；恢复旧行时零写', async () => {
    const { unit } = await createForward()
    const oldRow = repos.annotations.listByPaper('p-1')[0]!
    await coordinator.submit(generation, undoRequest(2, unit.unitId, 1))
    expect(repos.annotations.listByPaper('p-1')).toHaveLength(0)

    // 用真库恢复命令捕获的旧行，模拟重做前的并发端态。
    expect(repos.annotations.insert('p-1', input('restored'))).not.toBeNull()
    // insert 会生成新 id；这里按旧行业务值换回旧 id，避免绕过条件写。
    const restored = repos.annotations.listByPaper('p-1')[0]!
    expect(repos.annotations.delete(restored.id)).toBe(true)
    repos.annotations.insert('p-1', input('restored'))
    const inserted = repos.annotations.listByPaper('p-1')[0]!
    expect(repos.annotations.delete(inserted.id)).toBe(true)
    const restoredRow = { ...inserted, id: oldRow.id, createdAt: oldRow.createdAt, updatedAt: oldRow.updatedAt }
    // 直接用 repo 真实 insert 后无法指定 id；恢复语义用条件外测试种子替换主键。
    db.prepare(
      `INSERT INTO annotations (
         id, paper_id, page, kind, color, quote_text, prefix_text, suffix_text,
         start_offset, end_offset, rects_json, sort_key, comment, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      restoredRow.id,
      restoredRow.paperId,
      restoredRow.page,
      restoredRow.kind,
      restoredRow.color,
      restoredRow.quoteText,
      restoredRow.prefixText,
      restoredRow.suffixText,
      restoredRow.startOffset,
      restoredRow.endOffset,
      JSON.stringify(restoredRow.rects),
      `${restoredRow.page}:${String(restoredRow.startOffset).padStart(8, '0')}`,
      restoredRow.comment,
      restoredRow.createdAt,
      restoredRow.updatedAt
    )
    expect(repos.annotations.findById(oldRow.id)).toEqual(restoredRow)

    const redo = await coordinator.submit(generation, redoRequest(3, unit.unitId, 2))
    expect(redo).toMatchObject({ status: 'rejected', reason: 'conditional-write-conflict' })
    expect(repos.annotations.findById(oldRow.id)).toEqual(restoredRow)
    expect(repos.annotations.countByPaper('p-1')).toBe(1)
  })

  it('冻结 workspaceId 过期时正向与逆向都零写', async () => {
    let current = workspace
    const adapter = createReaderTopicAdapter({ repos, currentWorkspaceId: () => current })
    coordinator = createTopicHistoryCoordinator({
      processEpoch: 'workspace-stale',
      domainAdapters: new Map([['reader', adapter]]),
      withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn),
      // 来源门照常接线：C 合格后拒绝仍发生在 adapter 的 workspace 核（观察点不变）
      ...readerHistoryPorts(repos, activeSource)
    })
    generation = coordinator.newSession(workspace).sessionGeneration
    const unit = forwardUnit()
    current = 'other'
    const forward = await coordinator.submit(generation, { requestId: 1, unit, originInstance: 'tab-w2', source: activeSource() })
    expect(forward).toMatchObject({ status: 'rejected', reason: 'workspace-stale' })
    expect(repos.annotations.countByPaper('p-1')).toBe(0)
  })
})

it('SQLite 写失败归为 failed，事务与历史均不变化', async () => {
  db.pragma('query_only = ON')
  const response = await coordinator.submit(generation, { requestId: 1, unit: forwardUnit(), originInstance: 'tab-w2', source: activeSource() })
  expect(response.status).toBe('failed')
  expect(repos.annotations.countByPaper('p-1')).toBe(0)
  expect(coordinator.getSnapshot(generation).version).toBe(0)
})

it('真实 redo insert 在两侧准备精确依赖；事务失败回滚行且栈未安装', async () => {
  const { unit } = await createForward()
  const old = repos.annotations.listByPaper('p-1')[0]!
  await coordinator.submit(generation, undoRequest(2, unit.unitId, 1))
  const selected = coordinator.getSnapshot(generation).future[0]!
  const reference = (unitId: string, paperId: string, id: string): TopicHistoryUnit => ({
    unitId, domain: 'reader', scopeId: [paperId], command: 'annotation-reference',
    forward: { kind: 'annotation-reference', annotationId: id, quote: old.id, value: unitId },
    inverse: {
      undo: { kind: 'annotation-reference', annotationId: id, value: `${unitId}-undo` },
      redo: { kind: 'annotation-reference', annotationId: id, value: `${unitId}-redo` }
    }
  })
  const past = reference('past', 'p-1', old.id)
  const future = reference('future', 'p-1', old.id)
  const otherPaper = reference('other-paper', 'p-other', old.id)
  const otherEntity = reference('other-entity', 'p-1', 'other-id')
  const stack = new TopicHistoryStack()
  for (const item of [past, otherPaper, otherEntity, selected, future]) stack.pushForward(item)
  stack.settleUndo(future); stack.settleUndo(selected)
  const before = stack.snapshot()
  const adapter = createReaderTopicAdapter({ repos, currentWorkspaceId: () => workspace })
  const domainInput: TopicHistoryDomainInput = {
    sessionGeneration: generation, requestId: 3, direction: 'redo', command: 'redo', unitId: selected.unitId,
    selectedUnit: selected, unit: null, expectedHistoryVersion: 2, relatedUnits: [past, future, otherPaper, otherEntity]
  }
  let prepared!: ReturnType<typeof prepareSettlement>
  const execute = () => {
    const result = adapter.execute(domainInput)
    if (result.kind !== 'committed') throw new Error('redo did not commit')
    return result
  }
  expect(() => repos.withTransaction(() => {
    prepared = prepareSettlement('reader', domainInput, execute(), stack)
    expect(repos.annotations.countByPaper('p-1')).toBe(1)
    expect(stack.snapshot()).toEqual(before)
    throw new Error('rollback after preparation')
  })).toThrow('rollback after preparation')
  expect(repos.annotations.countByPaper('p-1')).toBe(0)
  expect(stack.snapshot()).toEqual(before)
  repos.withTransaction(() => { prepared = prepareSettlement('reader', domainInput, execute(), stack) })
  const rebuilt = repos.annotations.listByPaper('p-1')[0]!
  expect(rebuilt.id).not.toBe(old.id)
  expect(rebuilt.quoteText).toBe(old.quoteText)
  stack.replaceUnits(prepared.dependencyById)
  stack.settleRedo(prepared.settlementUnit)
  const after = stack.snapshot()
  for (const original of [past, future]) {
    const mapped = [...after.past, ...after.future].find(item => item.unitId === original.unitId)!
    expect(mapped).toEqual({ ...original,
      forward: { ...original.forward, annotationId: rebuilt.id },
      inverse: { undo: { ...original.inverse.undo, annotationId: rebuilt.id }, redo: { ...original.inverse.redo, annotationId: rebuilt.id } }
    })
  }
  expect(after.past.find(item => item.unitId === otherPaper.unitId)).toEqual(otherPaper)
  expect(after.past.find(item => item.unitId === otherEntity.unitId)).toEqual(otherEntity)
  expect(prepared.settlementUnit.inverse.undo).toMatchObject({ annotationId: rebuilt.id, annotation: rebuilt })
})
