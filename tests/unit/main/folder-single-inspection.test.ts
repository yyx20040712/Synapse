// @vitest-environment node
/**
 * [T6.4 去重] 同一同步段内同一实体只实读一次（工单 F-FOLDERFLOW-01）。
 *
 * 三处核实此前对同一实体各读两次库：同夹带篇重选先读来源夹、目标核再读同一夹；
 * 普通总评/标注条件写先 findById 判存在、范围口再 folderIdOf 查归属；写前整栈
 * 归属核与随后的指定项归属核各建一份读口记忆。本件用读口实读次数锁定去重结果，
 * 并保留去重不得削弱的判定：目标篇归属、缺篇优先与原因码、无范围装配只核存在、
 * 同 ID 不同载荷仍核、跨等待或事务的再次准入重新实读并识别移夹。
 */
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { MAIN_GRAPH_ID } from '../../../src/shared/models/lineage'
import type { FolderContext } from '../../../src/shared/history/folder-context'
import type { Annotation } from '../../../src/shared/models/annotation'
import type { TopicHistoryRequest, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'
import { createImportGate } from '../../../src/main/import-gate'
import { createServices } from '../../../src/main/services'
import { createNotesService } from '../../../src/main/services/notes.service'
import { TopicHistoryStack } from '../../../src/main/services/history/topic-history-stack'
import type { TopicSessionState } from '../../../src/main/services/history/topic-history-state'
import {
  FolderHistoryScopeError,
  assertStackOwnership,
  type FolderHistoryReads
} from '../../../src/main/services/history/folder-history-scope'
import {
  settlementSourceRejectionReason,
  writeGateRejectionReason
} from '../../../src/main/services/history/topic-history-write-source'
import { reconcileGateRejectionReason } from '../../../src/main/services/history/topic-reconcile-gate'
import { makeWorkHarness } from './folder-history-work-harness'

describe('同夹带篇重选：来源夹只实读一次，目标篇归属仍核', () => {
  it('selectScope 同夹不重读目标夹；异夹各读一次；来源消失先拒且不读目标', async () => {
    const h = makeWorkHarness()
    onTestFinished(() => { h.db.close() })
    h.attach()
    const folderA = h.makeFolder('A')
    const folderB = h.makeFolder('B')
    h.insertPaper('p-a', folderA.id)
    h.insertPaper('p-b', folderB.id)
    const c1 = await h.select(await h.resolve('甲'), folderA.id)
    const read = vi.spyOn(h.repos.folders, 'findById')
    const folderReads = () => read.mock.calls.map(([id]) => id)
    // 同夹带篇：来源夹已在交换前实读在场，目标核不重读同一夹
    await expect(h.select(c1, folderA.id, 'p-a')).resolves.toEqual(c1)
    expect(folderReads()).toEqual([folderA.id])
    // 目标篇归属仍核：篇属旁夹即拒，范围与序号不动
    read.mockClear()
    await expect(h.select(c1, folderA.id, 'p-b')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(folderReads()).toEqual([folderA.id])
    // 异夹带篇：来源与目标各实读一次
    read.mockClear()
    const c2 = await h.select(c1, folderB.id, 'p-b')
    expect(c2).toMatchObject({ folderId: folderB.id, folderEpoch: 2 })
    expect(folderReads()).toEqual([folderA.id, folderB.id])
    // 来源夹消失：拒于来源核，目标夹不再读；另走 resolve 结构回退（空夹可删）
    const empty = h.makeFolder('空夹')
    const c3 = await h.select(c2, empty.id)
    h.repos.folders.remove(empty.id)
    read.mockClear()
    await expect(h.select(c3, folderA.id, 'p-a')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(folderReads()).toEqual([empty.id])
    read.mockRestore()
    await expect(h.resolve('甲')).resolves.toMatchObject({ folderId: MAIN_GRAPH_ID, folderEpoch: 4 })
  })
})

describe('普通总评/标注条件写：一次篇归属实读同判缺篇与异夹', () => {
  it('生产装配下一次 folderIdOf、零 findById；缺篇优先原因码不变；无范围装配仍只核存在', async () => {
    const h = makeWorkHarness()
    onTestFinished(() => { h.db.close() })
    h.attach()
    const other = h.makeFolder('乙').id
    h.insertPaper('a', MAIN_GRAPH_ID)
    h.insertPaper('b', other)
    const services = createServices({
      repos: h.repos, activeFolderScope: h.scope, currentWorkspaceId: () => '甲',
      fileStore: {} as never, importGate: createImportGate(),
      contactEmail: () => '', http: { fetchJson: async () => null, fetchText: async () => '' },
      aiSensorRootDir: 'sensor', zcodeBaseDir: 'code', templateDir: 'templates'
    })
    const findById = vi.spyOn(h.repos.papers, 'findById')
    const folderIdOf = vi.spyOn(h.repos.papers, 'folderIdOf')
    const paperReads = () => [findById.mock.calls.length, folderIdOf.mock.calls.length]
    const note = (paperId: string) => ({
      paperId, contentMd: '正文', expected: { workspaceId: '甲', paperId, row: null }
    })
    // 缺篇优先：范围尚未安装仍报 HISTORY_PAPER_MISSING（不是范围的 NOT_FOUND）
    await expect(services.notes.save(note('ghost'))).rejects.toMatchObject({
      code: 'CONFLICT', reason: 'HISTORY_PAPER_MISSING'
    })
    expect(paperReads()).toEqual([0, 1])
    findById.mockClear()
    folderIdOf.mockClear()
    // 现存旁夹篇：原 NOT_FOUND；切入该夹后总评与标注照常写
    const main = await h.resolve('甲')
    await expect(services.notes.save(note('b'))).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(paperReads()).toEqual([0, 1])
    findById.mockClear()
    folderIdOf.mockClear()
    await h.select(main, other)
    await expect(services.notes.save(note('b'))).resolves.toMatchObject({ contentMd: '正文' })
    await services.reader.saveAnnotation({
      paperId: 'b', annotation: h.annotationInput('批注'),
      expected: { workspaceId: '甲', paperId: 'b', annotationId: 'a-new', row: null }
    })
    expect(paperReads()).toEqual([0, 2])
    expect(h.repos.notes.findByPaper('b')?.contentMd).toBe('正文')
    // 无范围装配（历史适配器与无 scope 夹具）：只核存在——findById 一次、不读归属
    const bare = createNotesService({ repos: h.repos, currentWorkspaceId: () => '甲' })
    findById.mockClear()
    folderIdOf.mockClear()
    await expect(bare.save(note('ghost'))).rejects.toMatchObject({
      code: 'CONFLICT', reason: 'HISTORY_PAPER_MISSING'
    })
    expect(paperReads()).toEqual([1, 0])
    findById.mockRestore()
    folderIdOf.mockRestore()
  })
})

const SOURCE: FolderContext = { workspaceId: 'ws-1', generation: 'gen-1', folderId: 'folder-a', folderEpoch: 1 }

function makeSession(): TopicSessionState {
  return {
    generation: 'gen-1',
    active: true,
    version: 2,
    stack: new TopicHistoryStack(),
    requests: new Map(),
    acknowledgedRequestId: 0,
    commandQueue: Promise.resolve(),
    domainQueues: new Map(),
    listeners: new Set(),
    publishFault: false,
    remountGrants: new Map(),
    deletedKeys: new Set(),
    expiredInstances: new Map()
  }
}

/** 读口计数：篇实夹可改，模拟等待或事务期间的归属变化 */
function makeReads() {
  const papers = new Map<string, string | null>([['p-a', 'folder-a'], ['p-b', 'folder-b']])
  const calls = { paper: 0, folder: 0 }
  const reads: FolderHistoryReads = {
    folderIdOfPaper: (paperId) => {
      calls.paper += 1
      return papers.get(paperId) ?? null
    },
    findFolder: (folderId) => {
      calls.folder += 1
      return { id: folderId, name: folderId, position: 0, paperCount: 0 }
    },
    findAnnotation: () => null,
    findNoteByPaper: () => null
  }
  return { reads, papers, calls }
}

function annotation(id: string, paperId: string, comment: string): Annotation {
  return {
    id, paperId, page: 0, kind: 'highlight', color: 'yellow', quoteText: '引文', prefixText: '',
    suffixText: '', startOffset: 0, endOffset: 1, rects: [], comment,
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z'
  }
}

function commentChange(paperId: string, before: Annotation, after: Annotation) {
  return { kind: 'annotation-comment-save', workspaceId: 'ws-1', paperId, annotationId: before.id, before, after }
}

function readerUnit(unitId: string, paperId = 'p-a'): TopicHistoryUnit {
  const before = annotation('an-x', paperId, 'A')
  return {
    unitId,
    domain: 'reader',
    scopeId: [paperId],
    command: 'annotation-comment-save',
    forward: commentChange(paperId, before, annotation('an-x', paperId, 'B')),
    inverse: {
      undo: commentChange(paperId, annotation('an-x', paperId, 'B'), before),
      redo: commentChange(paperId, before, annotation('an-x', paperId, 'B'))
    }
  }
}

function lineageUnit(unitId: string, folderId = 'folder-a'): TopicHistoryUnit {
  return {
    unitId,
    domain: 'lineage',
    scopeId: [folderId],
    command: 'edge-create',
    forward: { kind: 'edge-create', workspaceId: 'ws-1', folderId, edge: {} },
    inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
  }
}

const undoRequest = (expectedUnitId: string): TopicHistoryRequest => ({
  requestId: 1, direction: 'undo', expectedUnitId, expectedHistoryVersion: 2, originInstance: 'tab-a', source: SOURCE
})

describe('写前整栈归属核与指定项归属核共用一次读口记忆', () => {
  it('正逆向：同篇同夹只实读一次，同 ID 不同载荷仍核；再次准入与结算面再核重新实读', () => {
    const session = makeSession()
    session.stack.pushForward(readerUnit('u-1'))
    session.stack.pushForward(readerUnit('u-2'))
    const top = session.stack.top('undo')!
    const declared = readerUnit('u-3')
    const { reads, papers, calls } = makeReads()
    const ports = { requireCurrent: () => undefined, folderHistoryReads: reads }
    const save: TopicHistoryRequest = { requestId: 2, originInstance: 'tab-a', source: SOURCE, unit: declared }
    // 逆向实顶已在整栈核内实读；正向声明单元尚未入栈、其篇已在栈内——每次核各读一次
    expect(writeGateRejectionReason(ports, session, undoRequest('u-2'), top)).toBeNull()
    expect(calls).toEqual({ paper: 1, folder: 0 })
    expect(writeGateRejectionReason(ports, session, save, declared)).toBeNull()
    expect(calls).toEqual({ paper: 2, folder: 0 })
    // 同 ID 不同载荷仍核：scopeId 同篇、载荷篇不符——不因已读记忆放行
    const forged: TopicHistoryUnit = {
      ...top, forward: commentChange('p-b', annotation('an-x', 'p-b', 'B'), annotation('an-x', 'p-b', 'A'))
    }
    expect(writeGateRejectionReason(ports, session, undoRequest('u-2'), forged)).toBe('source-scope-conflict')
    expect(calls).toEqual({ paper: 3, folder: 0 })
    // 图夹实顶同理
    session.stack.pushForward(lineageUnit('g-1'))
    calls.paper = 0
    calls.folder = 0
    expect(writeGateRejectionReason(ports, session, undoRequest('g-1'), session.stack.top('undo')!)).toBeNull()
    expect(calls).toEqual({ paper: 1, folder: 1 })
    // 直接调用：前三参不变；返回的同记忆核可核指定项，同 ID 不同载荷仍拒
    calls.paper = 0
    calls.folder = 0
    const check = assertStackOwnership(session, SOURCE, reads)
    check([top])
    expect(calls).toEqual({ paper: 1, folder: 1 })
    expect(() => check([forged])).toThrow(FolderHistoryScopeError)
    expect(calls).toEqual({ paper: 1, folder: 1 })
    // admit 放行后与最外事务内是新一次核：等待期间移夹照常识别，不沿用上一轮记忆
    papers.set('p-a', 'folder-b')
    calls.paper = 0
    calls.folder = 0
    expect(writeGateRejectionReason(ports, session, undoRequest('u-2'), top)).toBe('source-scope-conflict')
    expect(calls).toEqual({ paper: 1, folder: 0 })
    // 事务内 execute 后的结算面再核自带记忆
    expect(settlementSourceRejectionReason(ports, SOURCE, {
      direction: 'undo', settlementUnit: top, dependencyById: new Map()
    })).toBe('source-scope-conflict')
    expect(calls).toEqual({ paper: 2, folder: 0 })
  })

  it('和解同源门：原件已在整栈核内实读，指定项核不重读；再次核识别移夹', () => {
    const session = makeSession()
    session.stack.pushForward(readerUnit('u-1'))
    const { reads, papers, calls } = makeReads()
    const request: TopicHistoryRequest = {
      requestId: 1, originInstance: 'tab-a', source: SOURCE,
      reconcile: {
        kind: 'text-local-reconcile', workspaceId: 'ws-1', paperId: 'p-a', annotationId: 'an-x',
        relatedUnitId: 'u-1', source: 'local-undo',
        actualEndRow: annotation('an-x', 'p-a', 'A'), expectedHistoryVersion: 2
      }
    }
    const gate = () => reconcileGateRejectionReason({
      requireCurrent: () => undefined, folderHistoryReads: reads, session, request
    })
    expect(gate()).toBeNull()
    expect(calls.paper).toBe(1)
    papers.set('p-a', 'folder-b')
    expect(gate()).toBe('source-scope-conflict')
    expect(calls.paper).toBe(2)
  })
})
