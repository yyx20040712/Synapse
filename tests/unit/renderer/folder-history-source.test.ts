// @vitest-environment jsdom
/**
 * [T6.3-B] 渲染端历史意图接纳身份合约：非定稿 history 请求必须携带顶层
 * `source`（意图同步接纳刻从活动夹唯一状态源读取并冻结的已核上下文）与真实
 * originInstance。
 *
 * 断言口径（对照 shared/history/topic-contract 与 topic-isolation-surface 的
 * strict 信封）：来源缺失在分配请求号之前拒绝（零意图零占号、零提交，不得
 * 默认主图或借历史版本代请求号）；意图冻结后活动夹换装，提交仍用冻结原值
 * 而非调用时新值；同原件复用与局部和解版本冲突重试保持原冻结值（不改签）；
 * start/连续确认/取号连续性（新号不跳号）不受影响。读口装配=library.store
 * 模块装配的同步只读 getter（恒读 store 现值，无第二份副本）。
 */
import { vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import type { Annotation } from '../../../src/shared/models/annotation'
import type { FolderContext } from '../../../src/shared/history/folder-context'
import type { TopicHistoryRequest } from '../../../src/shared/history/topic-contract'
import type {
  TopicHistoryIsolationApi,
  TopicHistorySnapshotResponse,
  TopicHistoryStartResponse,
  TopicHistorySubmitResponse
} from '../../../src/shared/history/topic-isolation-surface'
import type { FrozenTopicEdgeIntent } from '../../../src/renderer/features/lineage/lineage-topic-edge-intent'
import { currentRendererHistorySource } from '../../../src/renderer/shared/history/renderer-history-source'
import {
  configureReaderHistoryBackend,
  currentReaderAuthorityEpoch,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import {
  ensureTopicHistorySession,
  prepareTopicAnnotationCreate,
  prepareTopicHistoryReverseFromTop,
  prepareTopicHistoryUnitReverse,
  resetTopicHistoryClientForTests,
  submitPreparedTopicHistoryUnitReverse
} from '../../../src/renderer/shared/history/topic-history-client'
import { prepareTopicAnnotationCommentSave, submitTopicTextLocalReconcile } from '../../../src/renderer/shared/history/topic-comment-client'
import { prepareTopicAnnotationDelete as prepareAnnotationDelete } from '../../../src/renderer/shared/history/topic-annotation-delete-client'
import {
  installNoteTopicBridge,
  resetNoteTopicPortsForTests
} from '../../../src/renderer/shared/history/note-topic-ports'
import { writeNoteViaTopic } from '../../../src/renderer/features/notes/notes-topic-request'
import {
  prepareForward,
  submitForward
} from '../../../src/renderer/features/lineage/lineage-forward-request'
import { freezeTopicEdgeIntent } from '../../../src/renderer/features/lineage/lineage-topic-edge-intent'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'

const generation = 'gen-src:1'
const workspaceId = 'ws-1'
/** 同夹两代序号（甲→乙→甲后 epoch+1，旧值不可复用）。 */
const C1: FolderContext = { workspaceId, generation, folderId: 'folder-a', folderEpoch: 0 }
const C2: FolderContext = { workspaceId, generation, folderId: 'folder-a', folderEpoch: 1 }

interface WireSubmit {
  generation: string
  request: TopicHistoryRequest
}
const wire = { submits: [] as WireSubmit[] }
let submitFaults: Array<'transport'> = []
let submitResponses: TopicHistorySubmitResponse[] = []
let cancelResponses: TopicHistorySubmitResponse[] = []
let snapshotVersion = 0
/** 会话 start 回包前的同步钩子（测试在等待窗内换装活动夹——验证冻结原值）。 */
let onStart: (() => void) | null = null

function annotation(comment: string): Annotation {
  return {
    id: `annotation-${comment}`,
    paperId: 'p-1',
    page: 0,
    kind: 'highlight',
    color: 'yellow',
    quoteText: 'quote',
    prefixText: '',
    suffixText: '',
    startOffset: 0,
    endOffset: 1,
    rects: [],
    comment,
    createdAt: '2026-11-29T00:00:00.000Z',
    updatedAt: '2026-11-29T00:00:00.000Z'
  }
}

function snapshot(version: number): TopicHistorySnapshotResponse {
  return {
    status: 'active',
    generation,
    version,
    past: [],
    future: [],
    currentGeneration: generation,
    currentVersion: version
  }
}

function respond(requestId: number, extra: Partial<TopicHistorySubmitResponse> = {}): { ok: true; data: TopicHistorySubmitResponse } {
  return {
    ok: true,
    data: {
      generation,
      requestId,
      status: 'committed',
      committedVersion: 1,
      currentGeneration: generation,
      currentVersion: 1,
      ...extra
    }
  }
}

/** 正向成员的结算回显：settledUnit=请求声明单元（IPC 形状逐字段重建——契约
 *  单元的 readonly scopeId 不直接回传，schema infer 面要求可变数组）。 */
function echoSettledUnit(request: TopicHistoryRequest): TopicHistorySubmitResponse['settledUnit'] {
  if (!('unit' in request)) return undefined
  return {
    unitId: request.unit.unitId,
    domain: request.unit.domain,
    scopeId: [...request.unit.scopeId],
    command: request.unit.command,
    forward: { ...request.unit.forward },
    inverse: { undo: { ...request.unit.inverse.undo }, redo: { ...request.unit.inverse.redo } }
  }
}

const ECHO_TS = '2026-12-18T00:00:00.000Z'

/** paper-note-save 回执的结算行：unitId 同请求单元，forward=可信变更（before=null）。 */
function noteSaveEcho(request: TopicHistoryRequest): TopicHistorySubmitResponse['settledUnit'] {
  if (!('unit' in request) || request.unit.command !== 'paper-note-save') return echoSettledUnit(request)
  const content = (request.unit.forward as { contentMd: string }).contentMd
  return {
    unitId: request.unit.unitId,
    domain: 'reader',
    scopeId: ['p-1'],
    command: 'paper-note-save',
    forward: {
      kind: 'paper-note-save', workspaceId, paperId: 'p-1', before: null,
      after: { id: `note-${request.unit.unitId.slice(0, 8)}`, paperId: 'p-1', contentMd: content, createdAt: ECHO_TS, updatedAt: ECHO_TS }
    },
    inverse: { undo: {}, redo: {} }
  }
}

function installHistoryApi(): void {
  const api: TopicHistoryIsolationApi = {
    async start(): Promise<{ ok: true; data: TopicHistoryStartResponse }> {
      onStart?.()
      return { ok: true, data: { workspaceId, acknowledgedRequestId: 0, snapshot: snapshot(0) } }
    },
    async submit(request): Promise<{ ok: true; data: TopicHistorySubmitResponse }> {
      wire.submits.push({ generation: request.generation, request: request.request })
      if (submitFaults.shift() === 'transport') throw new Error('transport lost')
      const queued = submitResponses.shift()
      if (queued !== undefined) return respond(request.request.requestId, queued)
      return respond(request.request.requestId, { settledUnit: noteSaveEcho(request.request) })
    },
    async snapshot(): Promise<{ ok: true; data: TopicHistorySnapshotResponse }> {
      return { ok: true, data: snapshot(snapshotVersion) }
    },
    async acknowledge() {
      return { ok: true as const, data: { ok: true } }
    },
    async cancel(): Promise<{ ok: true; data: TopicHistorySubmitResponse }> {
      const queued = cancelResponses.shift()
      if (queued !== undefined) return { ok: true, data: queued }
      return { ok: true, data: { generation, requestId: 1, status: 'cancelled', currentGeneration: generation, currentVersion: 1 } }
    }
  }
  window.apiHistoryIsolation = api
}

/** 活动夹唯一状态源的测试驱动：安装走唯一公布通道，清除直改 store。 */
function setActiveFolder(ctx: FolderContext | null): void {
  if (ctx === null) useLibraryStore.setState({ ctx: null })
  else useLibraryStore.getState().installActiveContext(ctx)
}

function resetWire(): void {
  wire.submits.length = 0
  submitFaults = []
  submitResponses = []
  cancelResponses = []
  snapshotVersion = 0
  onStart = null
}

makeApiStub({ notes: { get: async () => ({ ok: true as const, data: null }) } })

beforeEach(() => {
  vi.clearAllMocks()
  resetWire()
  resetReaderHistoryBackendForTests()
  resetTopicHistoryClientForTests()
  resetNoteTopicPortsForTests()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId(workspaceId)
  installHistoryApi()
  useLibraryStore.setState({ ctx: null, ctxState: 'idle', ctxError: null, pendingFolderId: null })
})

afterEach(() => {
  resetTopicHistoryClientForTests()
  resetReaderHistoryBackendForTests()
  resetNoteTopicPortsForTests()
  delete window.apiHistoryIsolation
})

describe('活动夹读口（library.store 单源装配）', () => {
  it('未核实读取=null；安装走唯一公布通道，换装后读新值（无第二份副本）', () => {
    expect(currentRendererHistorySource()).toBeNull()
    setActiveFolder(C1)
    expect(currentRendererHistorySource()).toEqual(C1)
    setActiveFolder(C2)
    expect(currentRendererHistorySource()).toEqual(C2)
    useLibraryStore.setState({ ctx: null })
    expect(currentRendererHistorySource()).toBeNull()
  })
})

describe('reader 正向与逆向信封身份', () => {
  it('annotation-create：顶层携带接纳刻冻结上下文与原 tab 实例', async () => {
    setActiveFolder(C1)
    const prepared = await prepareTopicAnnotationCreate({
      workspaceId, paperId: 'p-1', annotation: annotation('draft'), originInstance: 'tab-1'
    })
    expect(prepared.done).toBe(true)
    if (!prepared.done) return
    expect(prepared.prepared.request.request).toMatchObject({ originInstance: 'tab-1', source: C1 })
    expect(wire.submits).toHaveLength(0)
  })

  it('来源缺失=取号前拒绝（零提交），核实后新号不跳号', async () => {
    const missing = await prepareTopicAnnotationCreate({
      workspaceId, paperId: 'p-1', annotation: annotation('draft'), originInstance: 'tab-1'
    })
    expect(missing.done).toBe(false)
    if (missing.done) return
    expect(missing.detail).toBe('history-source-missing')
    expect(wire.submits).toHaveLength(0)
    setActiveFolder(C1)
    const next = await prepareTopicAnnotationCreate({
      workspaceId, paperId: 'p-1', annotation: annotation('draft'), originInstance: 'tab-1'
    })
    expect(next.done).toBe(true)
    if (!next.done) return
    expect(next.prepared.request.request).toMatchObject({ requestId: 1, source: C1 })
  })

  it('逆向 FromTop：冻结原顶 id/版本 + 原实例 + 顶层上下文', async () => {
    setActiveFolder(C1)
    const session = await ensureTopicHistorySession()
    const selected = {
      unitId: 'u-1', domain: 'reader' as const, scopeId: ['p-1'], command: 'annotation-create',
      forward: { kind: 'annotation-create' }, inverse: { undo: {}, redo: {} }
    }
    const prepared = await prepareTopicHistoryReverseFromTop({
      workspaceId, originInstance: 'tab-1',
      top: { session, generation, version: 3, selected, direction: 'undo' }
    })
    expect(prepared.done).toBe(true)
    if (!prepared.done) return
    expect(prepared.prepared.request.request).toMatchObject({
      direction: 'undo', expectedUnitId: 'u-1', expectedHistoryVersion: 3,
      originInstance: 'tab-1', source: C1
    })
  })

  it('unit 逆向：prepare 冻结原值，换装后提交仍用原值；同原件重发不改签', async () => {
    setActiveFolder(C1)
    const session = await ensureTopicHistorySession()
    const selected = {
      unitId: 'u-2', domain: 'reader' as const, scopeId: ['p-1'], command: 'annotation-create',
      forward: { kind: 'annotation-create' }, inverse: { undo: {}, redo: {} }
    }
    const prepared = await prepareTopicHistoryUnitReverse({
      workspaceId, domain: 'reader', scopeId: 'p-1', direction: 'undo',
      originInstance: 'tab-1', top: { session, generation, version: 4, selected, direction: 'undo' }
    })
    expect(prepared.done).toBe(true)
    if (!prepared.done) return
    expect(prepared.prepared.source).toEqual(C1)
    // prepare 之后真实换装（同夹序号+1）：提交必须用 prepare 冻结值，不是提交时新值
    setActiveFolder(C2)
    const first = await submitPreparedTopicHistoryUnitReverse(prepared.prepared)
    const second = await submitPreparedTopicHistoryUnitReverse(prepared.prepared)
    expect(first.done).toBe(true)
    expect(second.done).toBe(true)
    expect(wire.submits).toHaveLength(2)
    expect(wire.submits[0]?.request).toMatchObject({ requestId: 1, source: C1, originInstance: 'tab-1' })
    expect(wire.submits[1]?.request).toBe(wire.submits[0]?.request)
  })

  it('comment-save 与 annotation-delete：顶层携带冻结上下文', async () => {
    setActiveFolder(C1)
    const comment = await prepareTopicAnnotationCommentSave({
      workspaceId, paperId: 'p-1', annotationId: 'a-1',
      before: annotation('before'), after: annotation('after'), originInstance: 'tab-1'
    })
    expect(comment.done).toBe(true)
    if (comment.done) expect(comment.prepared.request.request).toMatchObject({ originInstance: 'tab-1', source: C1 })
    const del = await prepareAnnotationDelete({
      workspaceId, paperId: 'p-1', annotationId: 'a-1', row: annotation('before'), originInstance: 'tab-1'
    })
    expect(del.done).toBe(true)
    if (del.done) expect(del.prepared.request.request).toMatchObject({ originInstance: 'tab-1', source: C1 })
  })
})

describe('局部文本和解信封身份', () => {
  it('和解携带顶层上下文 + 原实例；版本冲突重试新号不改签', async () => {
    setActiveFolder(C1)
    installNoteTopicBridge({ tabInstanceIdOf: () => 'tab-1' })
    snapshotVersion = 5
    submitResponses = [
      { generation, requestId: 1, status: 'rejected', reason: 'history-version-conflict', currentGeneration: generation, currentVersion: 5 },
      { generation, requestId: 2, status: 'committed', currentGeneration: generation, currentVersion: 6, reconcile: { outcome: 'unchanged' } }
    ]
    const outcome = await submitTopicTextLocalReconcile({
      workspaceId, paperId: 'p-1', annotationId: 'a-1', relatedUnitId: 'u-1',
      source: 'local-undo', actualEndRow: annotation('end')
    })
    expect(outcome.done).toBe(true)
    expect(wire.submits).toHaveLength(2)
    expect(wire.submits.map((entry) => entry.request.requestId)).toEqual([1, 2])
    for (const entry of wire.submits) {
      expect(entry.request).toMatchObject({ originInstance: 'tab-1', source: C1 })
    }
    expect(wire.submits[0]?.request).toMatchObject({ reconcile: { expectedHistoryVersion: 0 } })
    expect(wire.submits[1]?.request).toMatchObject({ reconcile: { expectedHistoryVersion: 5 } })
  })

  it('来源缺失=取号前拒绝（零提交），核实后首号起步', async () => {
    installNoteTopicBridge({ tabInstanceIdOf: () => 'tab-1' })
    const missing = await submitTopicTextLocalReconcile({
      workspaceId, paperId: 'p-1', annotationId: 'a-1', relatedUnitId: 'u-1',
      source: 'local-undo', actualEndRow: annotation('end')
    })
    expect(missing.done).toBe(false)
    if (missing.done) return
    expect(missing.detail).toBe('history-source-missing')
    expect(wire.submits).toHaveLength(0)
    setActiveFolder(C1)
    const next = await submitTopicTextLocalReconcile({
      workspaceId, paperId: 'p-1', annotationId: 'a-1', relatedUnitId: 'u-1',
      source: 'local-undo', actualEndRow: annotation('end')
    })
    expect(next.done).toBe(true)
    expect(wire.submits).toHaveLength(1)
    expect(wire.submits[0]?.request.requestId).toBe(1)
    expect(wire.submits[0]?.request).toMatchObject({ originInstance: 'tab-1', source: C1 })
  })
})

describe('总评正向写信封身份（writeNoteViaTopic）', () => {
  const write = () => writeNoteViaTopic({
    workspaceId, paperId: 'p-1', content: '总评-一', revision: 1,
    authorityEpochAtDispatch: currentReaderAuthorityEpoch(),
    expectedRow: () => null, echo: () => undefined
  })

  it('无前驱：来源缺失在会话启动前拒绝，零意图零提交', async () => {
    installNoteTopicBridge({ tabInstanceIdOf: () => 'tab-1' })
    await expect(write()).rejects.toThrow('总评隔离写缺少已核实活动夹来源')
    expect(wire.submits).toHaveLength(0)
    setActiveFolder(C1)
    const row = await write()
    expect(row?.contentMd).toBe('总评-一')
    expect(wire.submits).toHaveLength(1)
    expect(wire.submits[0]?.request).toMatchObject({ requestId: 1, originInstance: 'tab-1', source: C1 })
  })

  it('入口冻结：会话启动等待窗内活动夹换装，提交仍用接纳刻原值', async () => {
    setActiveFolder(C1)
    installNoteTopicBridge({ tabInstanceIdOf: () => 'tab-1' })
    // start 回包前真实换装（同夹序号+1）——请求不得改用调用链后段的新值
    onStart = () => setActiveFolder(C2)
    const row = await write()
    expect(useLibraryStore.getState().ctx).toEqual(C2)
    expect(row?.contentMd).toBe('总评-一')
    expect(wire.submits).toHaveLength(1)
    expect(wire.submits[0]?.request).toMatchObject({ requestId: 1, originInstance: 'tab-1', source: C1 })
  })

  it('同原件复领：传输丢失保留原件，复领提交原冻结请求（活动夹已换仍不改签）', async () => {
    setActiveFolder(C1)
    installNoteTopicBridge({ tabInstanceIdOf: () => 'tab-1' })
    submitFaults = ['transport', 'transport']
    await expect(write()).rejects.toThrow('总评隔离写传输失败')
    expect(wire.submits).toHaveLength(2)
    expect(wire.submits[0]?.request).toMatchObject({ requestId: 1, source: C1 })
    // 活动夹已换装（序号+1），复领必须仍用原号原件的冻结身份
    setActiveFolder(C2)
    cancelResponses = [{ generation, requestId: 1, status: 'committed', committedVersion: 1, currentGeneration: generation, currentVersion: 1 }]
    const row = await write()
    expect(row?.contentMd).toBe('总评-一')
    expect(wire.submits).toHaveLength(3)
    expect(wire.submits[2]?.request.requestId).toBe(1)
    expect(wire.submits[2]?.request).toBe(wire.submits[0]?.request)
    expect(wire.submits[2]?.request).toMatchObject({ originInstance: 'tab-1', source: C1 })
  })
})

describe('图正向信封身份（lineage）', () => {
  type ActiveFolderShape = FolderContext
  const drawIntent = (source: ActiveFolderShape | null): FrozenTopicEdgeIntent => ({
    payload: {
      kind: 'edge-draw', workspaceId, folderId: 'folder-a', edgeId: 'e-new',
      fromNode: 'n1', toNode: 'n2', label: '', dashed: false, color: '#000',
      fromAnchor: null, toAnchor: null
    },
    epochAtFreeze: 2, generation: 7, folderId: 'folder-a', session: null, source
  })

  it('意图接纳刻冻结：freeze 即携带；换装后提交仍用冻结原值+图会话实例', async () => {
    setActiveFolder(C1)
    const gesture = {
      command: 'draw' as const, edgeId: 'e-new', from: 'n1', to: 'n2',
      payload: { dashed: false, color: '#000', label: '', fromAnchor: null, toAnchor: null }
    }
    const fakeSession = { folderId: 'folder-a', sessionGeneration: 7, invalidationEpoch: 2 } as Parameters<typeof freezeTopicEdgeIntent>[1]
    const intent = freezeTopicEdgeIntent(gesture, fakeSession)
    expect(intent.source).toEqual(C1)
    const prepared = await prepareForward(intent)
    expect(prepared.done).toBe(true)
    if (!prepared.done) return
    // freeze 之后真实换装：提交必须用意图冻结值，不是提交时新值
    setActiveFolder(C2)
    const outcome = await submitForward(prepared.prepared)
    expect(outcome.done).toBe(true)
    expect(wire.submits).toHaveLength(1)
    expect(wire.submits[0]?.request).toMatchObject({ requestId: 1, originInstance: '7', source: C1 })
    expect(wire.submits[0]?.request).toMatchObject({ unit: { domain: 'lineage', scopeId: ['folder-a'] } })
  })

  it('来源缺失=取号前拒绝（零提交），核实后新号不跳号', async () => {
    const prepared = await prepareForward(drawIntent(null))
    expect(prepared.done).toBe(true)
    if (!prepared.done) return
    const missing = await submitForward(prepared.prepared)
    expect(missing.done).toBe(false)
    if (missing.done) return
    expect(missing.detail).toBe('history-source-missing')
    expect(wire.submits).toHaveLength(0)
    setActiveFolder(C1)
    const next = await prepareForward(drawIntent(C1))
    expect(next.done).toBe(true)
    if (!next.done) return
    const outcome = await submitForward(next.prepared)
    expect(outcome.done).toBe(true)
    expect(wire.submits).toHaveLength(1)
    expect(wire.submits[0]?.request).toMatchObject({ requestId: 1, source: C1 })
  })
})
