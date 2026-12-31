// @vitest-environment node
/**
 * [T6.2-D1] 来源夹剩余工作事实判定矩阵（folder-history-scope 纯判定 +
 * 协调器 readFolderHistory 门）。
 *
 * 纯判定（合成会话状态直入 inspectFolderHistory）：无工作、past/仅 future、
 * 异夹混入、来源不明（篇缺行/图夹缺行/scopeId 非唯一/未知领域）、应淘汰仍在
 * 栈（已删键/截止实例）、载荷与逆载荷错属、可信图键错属、读库异常上抛；
 * hasRecoverableRemount：双侧空 null 锚、前驱在 past/future、前驱暂为资格
 * （链）、已消费、真摘除（原批注行已删）、旧 UUID 不认新行、断锚/容量断链、
 * 只关前驱剩孤儿、首写撤回同 ID 空总评、总评真删、单元在双侧、资格命中拒绝
 * 表、无根环、lineage 资格；hasInFlight：accepted/executing 与各终态未回收；
 * publishFault 拒绝；查询无副作用与按实体去重。协调器门：失代、进程锁、读口
 * 缺失关门、合法透传。D1 判据=需求 §3.2；实现=T6.2 主端计划 §1。
 */
import { describe, expect, it } from 'vitest'
import { MAIN_GRAPH_ID } from '../../../src/shared/models/lineage'
import type { FolderContext } from '../../../src/shared/history/folder-context'
import type { Annotation } from '../../../src/shared/models/annotation'
import type { Note } from '../../../src/shared/models/note'
import type {
  TopicHistoryDomainAdapter,
  TopicHistoryEvent,
  TopicHistoryUnit
} from '../../../src/shared/history/topic-contract'
import type { TopicEntityDeps } from '../../../src/shared/history/topic-entity-deps'
import { singleKindKey } from '../../../src/shared/history/topic-entity-deps'
import { TopicHistoryStack } from '../../../src/main/services/history/topic-history-stack'
import {
  createDeferredResponse,
  type TopicRequestRecord,
  type TopicSessionState
} from '../../../src/main/services/history/topic-history-state'
import {
  FolderHistoryScopeError,
  inspectFolderHistory,
  type FolderHistoryReads
} from '../../../src/main/services/history/folder-history-scope'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'

const SOURCE: FolderContext = { workspaceId: 'ws-1', generation: 'gen-1', folderId: 'folder-a', folderEpoch: 1 }

function makeSession(overrides: Partial<TopicSessionState> = {}): TopicSessionState {
  return {
    generation: 'gen-1',
    active: true,
    version: 3,
    stack: new TopicHistoryStack(),
    requests: new Map(),
    acknowledgedRequestId: 0,
    commandQueue: Promise.resolve(),
    domainQueues: new Map(),
    listeners: new Set<(event: TopicHistoryEvent) => void>(),
    publishFault: false,
    remountGrants: new Map(),
    deletedKeys: new Set(),
    expiredInstances: new Map(),
    ...overrides
  }
}

interface ReadsControl {
  papers: Map<string, string | null>
  folders: Set<string>
  annotations: Map<string, string | null>
  notes: Map<string, string>
}

function makeReadsControl(): { control: ReadsControl; calls: Record<'paper' | 'folder' | 'annotation' | 'note', number> } {
  const control: ReadsControl = {
    papers: new Map([['p-a', 'folder-a'], ['p-b', 'folder-b']]),
    folders: new Set(['folder-a', 'folder-b', MAIN_GRAPH_ID]),
    annotations: new Map([['an-1', 'p-a']]),
    notes: new Map([['p-a', 'note-1']])
  }
  const calls = { paper: 0, folder: 0, annotation: 0, note: 0 }
  return { control, calls }
}

function makeReads(overrides: Partial<FolderHistoryReads> = {}): { reads: FolderHistoryReads; control: ReadsControl; calls: Record<'paper' | 'folder' | 'annotation' | 'note', number> } {
  const { control, calls } = makeReadsControl()
  const reads: FolderHistoryReads = {
    folderIdOfPaper: (paperId) => {
      calls.paper += 1
      return control.papers.get(paperId) ?? null
    },
    findFolder: (folderId) => {
      calls.folder += 1
      return control.folders.has(folderId) ? { id: folderId, name: folderId, position: 0, paperCount: 0 } : null
    },
    findAnnotation: (annotationId) => {
      calls.annotation += 1
      const paperId = control.annotations.get(annotationId)
      return paperId === undefined ? null : ({ id: annotationId, paperId } as Annotation)
    },
    findNoteByPaper: (paperId) => {
      calls.note += 1
      const id = control.notes.get(paperId)
      return id === undefined ? null : ({ id, paperId, contentMd: '', createdAt: '', updatedAt: '' } as Note)
    }
  }
  return { reads: { ...reads, ...overrides }, control, calls }
}

/** 真实生产 reader 载荷行（annotationSchema 全形——正控不用空壳对象） */
function realAnnotation(id: string, paperId = 'p-a', comment = 'A'): Annotation {
  return {
    id, paperId, page: 0, kind: 'highlight', color: 'yellow', quoteText: '引文', prefixText: '',
    suffixText: '', startOffset: 0, endOffset: 1, rects: [], comment,
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z'
  }
}

function commentChange(annotationId: string, paperId: string, before: Annotation, after: Annotation) {
  return { kind: 'annotation-comment-save', workspaceId: 'ws-1', paperId, annotationId, before, after }
}

function readerUnit(unitId: string, paperId = 'p-a', deps?: TopicEntityDeps, overrides: Partial<TopicHistoryUnit> = {}): TopicHistoryUnit {
  return {
    unitId,
    domain: 'reader',
    scopeId: [paperId],
    command: 'annotation-comment-save',
    forward: commentChange('an-x', paperId, realAnnotation('an-x', paperId, 'A'), realAnnotation('an-x', paperId, 'B')),
    inverse: {
      undo: commentChange('an-x', paperId, realAnnotation('an-x', paperId, 'B'), realAnnotation('an-x', paperId, 'A')),
      redo: commentChange('an-x', paperId, realAnnotation('an-x', paperId, 'A'), realAnnotation('an-x', paperId, 'B'))
    },
    ...(deps === undefined ? {} : { entityDeps: deps }),
    ...overrides
  }
}

function lineageUnit(unitId: string, folderId = 'folder-a', deps?: TopicEntityDeps, overrides: Partial<TopicHistoryUnit> = {}): TopicHistoryUnit {
  return {
    unitId,
    domain: 'lineage',
    scopeId: [folderId],
    command: 'edge-create',
    forward: { kind: 'edge-create', workspaceId: 'ws-1', folderId, edge: {} },
    inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } },
    ...(deps === undefined ? {} : { entityDeps: deps }),
    ...overrides
  }
}

function grantFor(unit: TopicHistoryUnit, predecessorUnitId: string | null): [string, { anchor: { side: 'past'; predecessorUnitId: string | null }; unit: TopicHistoryUnit }] {
  return [unit.unitId, { anchor: { side: 'past', predecessorUnitId }, unit }]
}

function requestRecord(status: TopicRequestRecord['status']): TopicRequestRecord {
  return {
    request: { requestId: 1, direction: 'undo', expectedUnitId: 'u-x', expectedHistoryVersion: 1, source: SOURCE, originInstance: 'tab-a' },
    status,
    response: createDeferredResponse()
  }
}

const depsFor = (annotationId: string): TopicEntityDeps => ({
  forward: [singleKindKey('paper', 'p-a'), singleKindKey('annotation', annotationId), singleKindKey('comment', annotationId)],
  inverse: [singleKindKey('paper', 'p-a'), singleKindKey('annotation', annotationId), singleKindKey('comment', annotationId)]
})

describe('inspectFolderHistory 归属判定（hasHistory 与冲突）', () => {
  it('空会话无工作：三标志全假、version 回显、零读口触达', () => {
    const { reads, calls } = makeReads()
    const facts = inspectFolderHistory(makeSession(), SOURCE, reads)
    expect(facts).toEqual({ version: 3, hasHistory: false, hasRecoverableRemount: false, hasInFlight: false })
    expect(calls).toEqual({ paper: 0, folder: 0, annotation: 0, note: 0 })
  })

  it('past 与仅 future 都算历史（hasHistory）', () => {
    const past = makeSession()
    past.stack.pushForward(readerUnit('u-1'))
    expect(inspectFolderHistory(past, SOURCE, makeReads().reads).hasHistory).toBe(true)
    const futureOnly = makeSession()
    futureOnly.stack.pushForward(readerUnit('u-1'))
    futureOnly.stack.settleUndo(futureOnly.stack.top('undo')!)
    expect(futureOnly.stack.snapshot().future).toHaveLength(1)
    expect(inspectFolderHistory(futureOnly, SOURCE, makeReads().reads).hasHistory).toBe(true)
  })

  it('异夹混入：reader 篇实夹、lineage 图夹不等于来源即冲突', () => {
    const foreignPaper = makeSession()
    foreignPaper.stack.pushForward(readerUnit('u-1', 'p-b'))
    expect(() => inspectFolderHistory(foreignPaper, SOURCE, makeReads().reads)).toThrow(FolderHistoryScopeError)
    const foreignGraph = makeSession()
    foreignGraph.stack.pushForward(lineageUnit('g-1', 'folder-b'))
    expect(() => inspectFolderHistory(foreignGraph, SOURCE, makeReads().reads)).toThrow(FolderHistoryScopeError)
  })

  it('来源不明：篇缺行、图夹缺行、scopeId 非唯一、未知领域各冲突', () => {
    const missingPaper = makeSession()
    missingPaper.stack.pushForward(readerUnit('u-1', 'p-gone'))
    expect(() => inspectFolderHistory(missingPaper, SOURCE, makeReads().reads)).toThrow(FolderHistoryScopeError)
    const missingFolder = makeSession()
    missingFolder.stack.pushForward(lineageUnit('g-1', 'folder-gone'))
    expect(() => inspectFolderHistory(missingFolder, SOURCE, makeReads().reads)).toThrow(FolderHistoryScopeError)
    const emptyScope = makeSession()
    emptyScope.stack.pushForward(readerUnit('u-1', 'p-a', undefined, { scopeId: [] }))
    expect(() => inspectFolderHistory(emptyScope, SOURCE, makeReads().reads)).toThrow(FolderHistoryScopeError)
    const ghostDomain = makeSession()
    ghostDomain.stack.pushForward(readerUnit('u-1', 'p-a', undefined, { domain: 'ghost' as never }))
    expect(() => inspectFolderHistory(ghostDomain, SOURCE, makeReads().reads)).toThrow(FolderHistoryScopeError)
  })

  it('应已淘汰却仍在栈：命中已删键或截止实例即冲突', () => {
    const deps = depsFor('an-1')
    const deleted = makeSession({ deletedKeys: new Set([JSON.stringify(['annotation', 'an-1'])]) })
    deleted.stack.pushForward(readerUnit('u-1', 'p-a', deps))
    expect(() => inspectFolderHistory(deleted, SOURCE, makeReads().reads)).toThrow(FolderHistoryScopeError)
    const expired = makeSession({ expiredInstances: new Map([['reader', new Set(['tab-1'])]]) })
    expired.stack.pushForward(readerUnit('u-1', 'p-a', deps, { sourceInstance: 'tab-1' }))
    expect(() => inspectFolderHistory(expired, SOURCE, makeReads().reads)).toThrow(FolderHistoryScopeError)
  })

  it('载荷与逆载荷错属：paperId/workspaceId 与来源或 scopeId 不符即冲突', () => {
    const wrongPaper = makeSession()
    wrongPaper.stack.pushForward(readerUnit('u-1', 'p-a', undefined, {
      forward: { kind: 'annotation-comment-save', workspaceId: 'ws-1', paperId: 'p-b', annotationId: 'an-x', before: {}, after: {} }
    }))
    expect(() => inspectFolderHistory(wrongPaper, SOURCE, makeReads().reads)).toThrow(FolderHistoryScopeError)
    const wrongWorkspace = makeSession()
    wrongWorkspace.stack.pushForward(readerUnit('u-1', 'p-a', undefined, {
      inverse: { undo: { kind: 'annotation-comment-save', workspaceId: 'ws-other', paperId: 'p-a', annotationId: 'an-x', before: {}, after: {} }, redo: { kind: 'pending' } }
    }))
    expect(() => inspectFolderHistory(wrongWorkspace, SOURCE, makeReads().reads)).toThrow(FolderHistoryScopeError)
    const wrongLineagePayload = makeSession()
    wrongLineagePayload.stack.pushForward(lineageUnit('g-1', 'folder-a', {
      forward: [singleKindKey('graph', 'folder-b')],
      inverse: [singleKindKey('graph', 'folder-a')]
    }))
    expect(() => inspectFolderHistory(wrongLineagePayload, SOURCE, makeReads().reads)).toThrow(FolderHistoryScopeError)
    const wrongLineageWorkspace = makeSession()
    wrongLineageWorkspace.stack.pushForward(lineageUnit('g-1', 'folder-a', undefined, {
      forward: { kind: 'edge-create', workspaceId: 'ws-2', folderId: 'folder-a', edge: {} }
    }))
    expect(() => inspectFolderHistory(wrongLineageWorkspace, SOURCE, makeReads().reads)).toThrow(FolderHistoryScopeError)
  })

  it('读库异常原样上抛（不当无工作、不当缺失）', () => {
    const fault = new Error('目录读口故障')
    const { reads } = makeReads({ folderIdOfPaper: () => { throw fault } })
    const session = makeSession()
    session.stack.pushForward(readerUnit('u-1'))
    expect(() => inspectFolderHistory(session, SOURCE, reads)).toThrow(fault)
  })
})

describe('inspectFolderHistory 重挂资格判定（hasRecoverableRemount）', () => {
  it('双侧空 + null 锚资格：只有可恢复重挂也算工作', () => {
    const { reads } = makeReads()
    const session = makeSession()
    const unit = readerUnit('u-1', 'p-a', depsFor('an-1'))
    session.remountGrants.set(...grantFor(unit, null))
    const facts = inspectFolderHistory(session, SOURCE, reads)
    expect(facts).toMatchObject({ hasHistory: false, hasRecoverableRemount: true })
  })

  it('前驱在 past 或在 future 都是恢复路径；已消费（资格表空）不算', () => {
    const { reads } = makeReads()
    const onPast = makeSession()
    onPast.stack.pushForward(readerUnit('u-pred'))
    onPast.remountGrants.set(...grantFor(readerUnit('u-1', 'p-a', depsFor('an-1')), 'u-pred'))
    expect(inspectFolderHistory(onPast, SOURCE, reads).hasRecoverableRemount).toBe(true)
    const onFuture = makeSession()
    onFuture.stack.pushForward(readerUnit('u-pred'))
    onFuture.stack.settleUndo(onFuture.stack.top('undo')!)
    onFuture.remountGrants.set(...grantFor(readerUnit('u-1', 'p-a', depsFor('an-1')), 'u-pred'))
    expect(inspectFolderHistory(onFuture, SOURCE, reads).hasRecoverableRemount).toBe(true)
    const consumed = makeSession()
    consumed.remountGrants.set(...grantFor(readerUnit('u-1', 'p-a', depsFor('an-1')), null))
    consumed.remountGrants.delete('u-1')
    expect(inspectFolderHistory(consumed, SOURCE, reads).hasRecoverableRemount).toBe(false)
  })

  it('前驱暂为资格：沿仍有效资格链到 null 根=可恢复', () => {
    const { reads } = makeReads()
    const session = makeSession()
    session.remountGrants.set(...grantFor(readerUnit('u-root', 'p-a', depsFor('an-1')), null))
    session.remountGrants.set(...grantFor(readerUnit('u-next', 'p-a', depsFor('an-1')), 'u-root'))
    expect(inspectFolderHistory(session, SOURCE, reads).hasRecoverableRemount).toBe(true)
  })

  it('真摘除：原批注行已删（按原 ID 实读）资格不算；重建新行不当旧目标；错属冲突', () => {
    const deletedTarget = makeReads()
    deletedTarget.control.annotations.delete('an-1')
    const session = makeSession()
    session.remountGrants.set(...grantFor(readerUnit('u-1', 'p-a', depsFor('an-1')), null))
    expect(inspectFolderHistory(session, SOURCE, deletedTarget.reads).hasRecoverableRemount).toBe(false)
    // 旧 UUID 已删、同篇重建新行：只查原 ID，不把新行当旧目标
    const rebuilt = makeReads()
    rebuilt.control.annotations.delete('an-1')
    rebuilt.control.annotations.set('an-new', 'p-a')
    const facts = inspectFolderHistory(session, SOURCE, rebuilt.reads)
    expect(facts.hasRecoverableRemount).toBe(false)
    expect(rebuilt.calls.annotation).toBe(1)
    // 行在但归属与原篇不符=原件身份不明：明确冲突（不当无资格、不当可恢复）
    const movedRow = makeReads()
    movedRow.control.annotations.set('an-1', 'p-b')
    expect(() => inspectFolderHistory(session, SOURCE, movedRow.reads)).toThrow(FolderHistoryScopeError)
  })

  it('仅可恢复资格核来源夹：异夹资格与篇缺行明确冲突；已删资格不因残留拦夹', () => {
    // 可恢复资格混入异夹（paper 实夹=folder-b）：与栈单元混入同判 CONFLICT
    const foreign = makeSession()
    foreign.remountGrants.set(...grantFor(readerUnit('u-1', 'p-b', depsFor('an-1')), null))
    expect(() => inspectFolderHistory(foreign, SOURCE, makeReads().reads)).toThrow(FolderHistoryScopeError)
    // 可恢复资格的篇缺行：来源不明 CONFLICT
    const missingPaper = makeSession()
    missingPaper.remountGrants.set(...grantFor(readerUnit('u-1', 'p-gone', depsFor('an-1')), null))
    expect(() => inspectFolderHistory(missingPaper, SOURCE, makeReads().reads)).toThrow(FolderHistoryScopeError)
    // 已证删除资格（目标行已删）跳过来源夹核：paper 残留异夹也不拦（判无资格）
    const deadForeign = makeReads()
    deadForeign.control.annotations.delete('an-1')
    deadForeign.control.papers.set('p-b', 'folder-b')
    const deadSession = makeSession()
    deadSession.remountGrants.set(...grantFor(readerUnit('u-1', 'p-b', depsFor('an-1')), null))
    expect(inspectFolderHistory(deadSession, SOURCE, deadForeign.reads).hasRecoverableRemount).toBe(false)
  })

  it('资格原件身份不明：无可信依赖键或无可识别目标=冲突', () => {
    const noDeps = makeSession()
    noDeps.remountGrants.set(...grantFor(readerUnit('u-1', 'p-a'), null))
    expect(() => inspectFolderHistory(noDeps, SOURCE, makeReads().reads)).toThrow(FolderHistoryScopeError)
    const noTargetKey = makeSession()
    noTargetKey.remountGrants.set(...grantFor(readerUnit('u-1', 'p-a', {
      forward: [singleKindKey('paper', 'p-a')],
      inverse: [singleKindKey('paper', 'p-a')]
    }), null))
    expect(() => inspectFolderHistory(noTargetKey, SOURCE, makeReads().reads)).toThrow(FolderHistoryScopeError)
  })

  it('断锚/容量断链：前驱不在两侧又非有效资格整链不算；只关前驱剩孤儿同理', () => {
    const { reads } = makeReads()
    const broken = makeSession()
    broken.remountGrants.set(...grantFor(readerUnit('u-1', 'p-a', depsFor('an-1')), 'u-gone'))
    expect(inspectFolderHistory(broken, SOURCE, reads).hasRecoverableRemount).toBe(false)
    // 链 u-root→u-next：u-root 目标行已删（真关命中），u-next 成孤儿同样不算
    const orphan = makeReads()
    orphan.control.annotations.delete('an-1')
    const orphanSession = makeSession()
    orphanSession.remountGrants.set(...grantFor(readerUnit('u-root', 'p-a', depsFor('an-1')), null))
    orphanSession.remountGrants.set(...grantFor(readerUnit('u-next', 'p-a', depsFor('an-1')), 'u-root'))
    expect(inspectFolderHistory(orphanSession, SOURCE, orphan.reads).hasRecoverableRemount).toBe(false)
  })

  it('首写撤回同 ID 空总评仍在算资格；总评真删或换 ID 不算', () => {
    const alive = makeReads()
    alive.control.notes.set('p-a', 'note-1')
    const noteDeps: TopicEntityDeps = {
      forward: [singleKindKey('paper', 'p-a'), singleKindKey('note', 'note-1')],
      inverse: [singleKindKey('paper', 'p-a'), singleKindKey('note', 'note-1')]
    }
    const session = makeSession()
    session.remountGrants.set(...grantFor(readerUnit('u-note', 'p-a', noteDeps), null))
    expect(inspectFolderHistory(session, SOURCE, alive.reads).hasRecoverableRemount).toBe(true)
    const removedNote = makeReads()
    removedNote.control.notes.delete('p-a')
    expect(inspectFolderHistory(session, SOURCE, removedNote.reads).hasRecoverableRemount).toBe(false)
    const replacedNote = makeReads()
    replacedNote.control.notes.set('p-a', 'note-new')
    expect(inspectFolderHistory(session, SOURCE, replacedNote.reads).hasRecoverableRemount).toBe(false)
  })

  it('状态异常明确冲突：键不一致、双侧重复、无根环（不假称无资格或有工作）', () => {
    const { reads } = makeReads()
    const mismatchedKey = makeSession()
    mismatchedKey.remountGrants.set('u-other', { anchor: { side: 'past', predecessorUnitId: null }, unit: readerUnit('u-1', 'p-a', depsFor('an-1')) })
    expect(() => inspectFolderHistory(mismatchedKey, SOURCE, reads)).toThrow(FolderHistoryScopeError)
    const inStack = makeSession()
    inStack.stack.pushForward(readerUnit('u-1', 'p-a', depsFor('an-1')))
    inStack.remountGrants.set(...grantFor(inStack.stack.top('undo')!, null))
    expect(() => inspectFolderHistory(inStack, SOURCE, reads)).toThrow(FolderHistoryScopeError)
    const cycle = makeSession()
    cycle.remountGrants.set(...grantFor(readerUnit('u-a', 'p-a', depsFor('an-1')), 'u-b'))
    cycle.remountGrants.set(...grantFor(readerUnit('u-b', 'p-a', depsFor('an-1')), 'u-a'))
    expect(() => inspectFolderHistory(cycle, SOURCE, reads)).toThrow(FolderHistoryScopeError)
  })

  it('截止/已删依赖资格判无资格；非 reader 文本资格（图无重挂机制）冲突', () => {
    const { reads } = makeReads()
    const hitDeleted = makeSession({ deletedKeys: new Set([JSON.stringify(['annotation', 'an-1'])]) })
    hitDeleted.remountGrants.set(...grantFor(readerUnit('u-1', 'p-a', depsFor('an-1')), null))
    expect(inspectFolderHistory(hitDeleted, SOURCE, reads).hasRecoverableRemount).toBe(false)
    const hitExpired = makeSession({ expiredInstances: new Map([['reader', new Set(['tab-1'])]]) })
    hitExpired.remountGrants.set(...grantFor(readerUnit('u-1', 'p-a', depsFor('an-1'), { sourceInstance: 'tab-1' }), null))
    expect(inspectFolderHistory(hitExpired, SOURCE, reads).hasRecoverableRemount).toBe(false)
    // 图无重挂机制：lineage 域资格=状态异常，明确冲突
    const graphSession = makeSession()
    const graphDeps: TopicEntityDeps = {
      forward: [singleKindKey('graph', 'folder-a'), singleKindKey('edge', 'e-1')],
      inverse: [singleKindKey('graph', 'folder-a'), singleKindKey('edge', 'e-1')]
    }
    graphSession.remountGrants.set(...grantFor(lineageUnit('g-1', 'folder-a', graphDeps), null))
    expect(() => inspectFolderHistory(graphSession, SOURCE, reads)).toThrow(FolderHistoryScopeError)
  })
})

describe('inspectFolderHistory 在途、故障与无副作用', () => {
  it('非终态记录=在途；各终态未回收不算在途', () => {
    for (const [status, expected] of [
      ['accepted', true], ['executing', true], ['committed', false], ['no_change', false],
      ['rejected', false], ['failed', false], ['cancelled', false]
    ] as const) {
      const { reads } = makeReads()
      const session = makeSession({ requests: new Map([[7, requestRecord(status)]]) })
      expect(inspectFolderHistory(session, SOURCE, reads).hasInFlight).toBe(expected)
    }
  })

  it('publishFault 拒绝：不猜无工作', () => {
    const { reads } = makeReads()
    const session = makeSession({ publishFault: true })
    expect(() => inspectFolderHistory(session, SOURCE, reads)).toThrow(FolderHistoryScopeError)
  })

  it('查询无副作用且按实体去重读口', () => {
    const { reads, calls } = makeReads()
    const session = makeSession()
    session.stack.pushForward(readerUnit('u-1', 'p-a'))
    session.stack.pushForward(readerUnit('u-2', 'p-a'))
    session.stack.pushForward(lineageUnit('g-1'))
    session.stack.pushForward(lineageUnit('g-2'))
    session.remountGrants.set(...grantFor(readerUnit('u-3', 'p-a', depsFor('an-1')), null))
    session.remountGrants.set(...grantFor(readerUnit('u-4', 'p-a', depsFor('an-1')), 'u-3'))
    session.requests.set(1, requestRecord('committed'))
    const before = {
      snapshot: JSON.stringify(session.stack.snapshot()),
      requests: session.requests.size,
      grants: session.remountGrants.size,
      deletedKeys: session.deletedKeys.size,
      expired: session.expiredInstances.size,
      version: session.version,
      acknowledged: session.acknowledgedRequestId
    }
    const first = inspectFolderHistory(session, SOURCE, reads)
    expect(first.hasHistory).toBe(true)
    expect(first.hasRecoverableRemount).toBe(true)
    const after = {
      snapshot: JSON.stringify(session.stack.snapshot()),
      requests: session.requests.size,
      grants: session.remountGrants.size,
      deletedKeys: session.deletedKeys.size,
      expired: session.expiredInstances.size,
      version: session.version,
      acknowledged: session.acknowledgedRequestId
    }
    expect(after).toEqual(before)
    // 同篇/同夹/同批注只实读一次（单次调用内去重；跨调用不缓存，重查重算）
    expect(calls.paper).toBe(1)
    expect(calls.folder).toBe(1)
    expect(calls.annotation).toBe(1)
    expect(calls.note).toBe(0)
    const second = inspectFolderHistory(session, SOURCE, reads)
    expect(second).toEqual(first)
  })
})

describe('协调器 readFolderHistory 门', () => {
  const noopAdapter: TopicHistoryDomainAdapter = {
    admit: async () => undefined,
    execute: () => ({ kind: 'noop', reason: 'unchanged' })
  }

  function makeCoordinator(input: { reads?: FolderHistoryReads; faulted?: () => boolean } = {}) {
    return createTopicHistoryCoordinator({
      processEpoch: 'd1-scope-epoch',
      domainAdapters: new Map([['reader', noopAdapter], ['lineage', noopAdapter]]),
      withTransaction: <T>(fn: () => T): T => fn(),
      ...(input.faulted === undefined ? {} : { isHistoryFaulted: input.faulted }),
      ...(input.reads === undefined ? {} : { folderHistoryReads: input.reads })
    })
  }

  it('合法透传：本代事实原样返回；失代与读口缺失关门', () => {
    const { reads } = makeReads()
    const coordinator = makeCoordinator({ reads })
    const generation = coordinator.newSession('ws-1').sessionGeneration
    const facts = coordinator.readFolderHistory({ ...SOURCE, generation })
    expect(facts).toEqual({ version: 0, hasHistory: false, hasRecoverableRemount: false, hasInFlight: false })
    expect(() => coordinator.readFolderHistory({ ...SOURCE, generation: 'gen-other' })).toThrow(FolderHistoryScopeError)
    const bare = makeCoordinator()
    const bareGeneration = bare.newSession('ws-1').sessionGeneration
    expect(() => bare.readFolderHistory({ ...SOURCE, generation: bareGeneration })).toThrow(FolderHistoryScopeError)
  })

  it('历史进程锁置位一律拒绝（不猜无工作）', () => {
    const { reads } = makeReads()
    const coordinator = makeCoordinator({ reads, faulted: () => true })
    const generation = coordinator.newSession('ws-1').sessionGeneration
    expect(() => coordinator.readFolderHistory({ ...SOURCE, generation })).toThrow(FolderHistoryScopeError)
  })
})
