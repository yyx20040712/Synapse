// @vitest-environment node
/**
 * [T6.3-B] 严格来源协议面：非定稿正向/逆向/两种 text-local-reconcile 在请求
 * 顶层必填严格 source: FolderContext（不在 reconcile 载荷内），和解补必填
 * originInstance；start/H/ack/边界不扩，定稿只带来源和期望版本。覆盖严格解析（缺来源/混形拒绝）、
 * canonical 等值区分来源与 cloneRequest 深拷贝。
 */
import { describe, expect, it } from 'vitest'
import {
  topicHistoryAckReqSchema,
  topicHistoryCancelReqSchema,
  topicHistoryStartReqSchema,
  topicHistorySubmitReqSchema
} from '../../../src/shared/history/topic-isolation-surface'
import { LINEAGE_GRAPH_FORWARD_MEMBERS } from '../../../src/shared/history/lineage-surface-members'
import {
  folderContextSchema,
  type FolderContext
} from '../../../src/shared/history/folder-context'
import {
  isSameTopicHistoryRequest,
  type TopicHistoryRequest
} from '../../../src/shared/history/topic-contract'
import { cloneRequest } from '../../../src/main/services/history/topic-history-state'
import { annotationSchema } from '../../../src/shared/models/annotation'

const C = (over: Partial<FolderContext> = {}): FolderContext =>
  folderContextSchema.parse({
    workspaceId: '甲', generation: 'gen-1', folderId: 'folder-1', folderEpoch: 3, ...over
  })

const annotationRow = annotationSchema.parse({
  id: 'ann-1', paperId: 'p-1', page: 0, kind: 'highlight', color: 'yellow', quoteText: 'q',
  prefixText: '', suffixText: '', startOffset: 0, endOffset: 1,
  rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment: 'c',
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z'
})

const annotationCreate = (over: Record<string, unknown> = {}) => ({
  requestId: 1,
  originInstance: 'tab-1',
  source: C(),
  unit: {
    unitId: 'u-1', domain: 'reader', scopeId: ['p-1'], command: 'annotation-create',
    forward: {
      kind: 'annotation-create', workspaceId: '甲', paperId: 'p-1',
      input: {
        page: 0, kind: 'highlight', color: 'yellow', quoteText: 'q', prefixText: '', suffixText: '',
        startOffset: 0, endOffset: 1, rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment: 'c'
      }
    },
    inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
  },
  ...over
})

const reverseRequest = (over: Record<string, unknown> = {}) => ({
  requestId: 2, originInstance: 'tab-1', source: C(),
  direction: 'undo', expectedUnitId: 'u-1', expectedHistoryVersion: 1,
  ...over
})

const reconcileRequest = (over: Record<string, unknown> = {}) => ({
  requestId: 3, originInstance: 'tab-1', source: C(),
  reconcile: {
    kind: 'text-local-reconcile', workspaceId: '甲', paperId: 'p-1', annotationId: 'ann-1',
    relatedUnitId: 'u-1', source: 'local-undo', actualEndRow: annotationRow, expectedHistoryVersion: 1
  },
  ...over
})

const noteReconcileRequest = (over: Record<string, unknown> = {}) => ({
  requestId: 4, originInstance: 'tab-1', source: C(),
  reconcile: {
    kind: 'text-local-reconcile', workspaceId: '甲', paperId: 'p-1', noteId: 'note-1',
    relatedUnitId: 'u-2', source: 'local-redo',
    actualEndRow: {
      id: 'note-1', paperId: 'p-1', contentMd: 'x',
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z'
    },
    expectedHistoryVersion: 1
  },
  ...over
})

const finalizeRequest = { requestId: 5, finalize: { kind: 'finalize-topic', expectedHistoryVersion: 1 } }

const lineageFloatingAdd = (over: Record<string, unknown> = {}) => ({
  requestId: 6, originInstance: 'graph-gen-1', source: C(),
  unit: {
    unitId: 'u-3', domain: 'lineage', scopeId: ['folder-1'], command: 'floating-note-add',
    forward: {
      kind: 'floating-note-add', workspaceId: '甲', folderId: 'folder-1',
      noteId: 'fn-1', x: 0.2, y: 0.3, content: 'n'
    },
    inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
  },
  ...over
})

describe('submit 信封严格来源（schema 级）', () => {
  const cases: readonly { name: string; request: Record<string, unknown> }[] = [
    { name: 'reader annotation-create 正向', request: annotationCreate() },
    { name: 'reader annotation-delete 正向', request: {
      requestId: 1, originInstance: 'tab-1', source: C(),
      unit: {
        unitId: 'u-d', domain: 'reader', scopeId: ['p-1'], command: 'annotation-delete',
        forward: {
          kind: 'annotation-delete', workspaceId: '甲', paperId: 'p-1',
          annotationId: 'ann-1', annotation: annotationRow
        },
        inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
      }
    } },
    { name: '逆向', request: reverseRequest() },
    { name: '批注 text-local-reconcile', request: reconcileRequest() },
    { name: '总评 text-local-reconcile', request: noteReconcileRequest() },
    { name: 'lineage floating-note-add 正向', request: lineageFloatingAdd() }
  ]

  it.each(cases)('$name：带顶层 source 解析通过且保留身份字段', ({ request }) => {
    const parsed = topicHistorySubmitReqSchema.parse({ generation: 'gen-1', request })
    const parsedRequest = parsed.request as { source?: FolderContext; originInstance?: string }
    expect(parsedRequest.source).toEqual(C())
    expect(parsedRequest.originInstance).toBe((request as { originInstance: string }).originInstance)
  })

  it.each(cases)('$name：缺顶层 source 严格拒绝', ({ request }) => {
    const { source: _source, ...withoutSource } = request as Record<string, unknown>
    void _source
    expect(() => topicHistorySubmitReqSchema.parse({ generation: 'gen-1', request: withoutSource }))
      .toThrow()
  })

  it('和解缺 originInstance 严格拒绝；source 混入 reconcile 载荷（混形）拒绝', () => {
    const { originInstance: _origin, ...missingOrigin } = reconcileRequest() as Record<string, unknown>
    void _origin
    expect(() => topicHistorySubmitReqSchema.parse({ generation: 'gen-1', request: missingOrigin })).toThrow()
    const mixed = structuredClone(reconcileRequest()) as {
      reconcile: Record<string, unknown>
    }
    mixed.reconcile.source = C()
    expect(() => topicHistorySubmitReqSchema.parse({ generation: 'gen-1', request: mixed })).toThrow()
  })

  it('定稿只接受带来源的新命令，旧命令有无来源都拒绝', () => {
    const parse = (request: unknown) => topicHistorySubmitReqSchema.parse({ generation: 'gen-1', request })
    const next = { requestId: 5, finalize: { kind: 'finalize-folder', expectedHistoryVersion: 1 } }
    expect(parse({ ...next, source: C() }).request).toEqual({ ...next, source: C() })
    expect(() => parse(next)).toThrow()
    expect(() => parse(finalizeRequest)).toThrow()
    expect(() => parse({ ...finalizeRequest, source: C() })).toThrow()
  })

  it('start 与 acknowledge 信封保持无载荷/无来源（不扩 start/H/ack）', () => {
    expect(() => topicHistoryStartReqSchema.parse({})).not.toThrow()
    expect(() => topicHistoryStartReqSchema.parse({ source: C() })).toThrow()
    expect(() => topicHistoryAckReqSchema.parse({ generation: 'gen-1', requestId: 1 })).not.toThrow()
    expect(() => topicHistoryAckReqSchema.parse({ generation: 'gen-1', requestId: 1, source: C() })).toThrow()
    // cancel 信封内请求经同一 union：无 source 的请求在 cancel 通道同样拒绝
    const { source: _source, ...withoutSource } = reverseRequest() as Record<string, unknown>
    void _source
    expect(() => topicHistoryCancelReqSchema.parse({
      generation: 'gen-1', request: withoutSource
    })).toThrow()
  })

  it('lineage 正向成员全集共 12 个，floating-note-add 成员信封正反双验', () => {
    expect(LINEAGE_GRAPH_FORWARD_MEMBERS.length).toBe(12)
    const floatingAddMember = LINEAGE_GRAPH_FORWARD_MEMBERS[7]
    expect(floatingAddMember).toBeDefined()
    const base = {
      requestId: 1, originInstance: 'graph-gen-1', source: C(),
      unit: {
        unitId: 'u-x', domain: 'lineage', scopeId: ['folder-1'],
        command: 'floating-note-add',
        forward: {
          kind: 'floating-note-add', workspaceId: '甲', folderId: 'folder-1',
          noteId: 'fn-1', x: 0.2, y: 0.3, content: 'n'
        },
        inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
      }
    }
    expect(() => floatingAddMember.parse(base)).not.toThrow()
    const { source: _source, ...withoutSource } = base
    void _source
    expect(() => floatingAddMember.parse(withoutSource)).toThrow()
  })
})

describe('canonical 等值区分来源与 cloneRequest 深拷贝', () => {
  it('同号同载荷不同 source 判不等（原号换来源=载荷冲突）；同 source 同载荷判等', () => {
    const left = reverseRequest() as unknown as TopicHistoryRequest
    const right = reverseRequest({ source: C({ folderEpoch: 4 }) }) as unknown as TopicHistoryRequest
    expect(isSameTopicHistoryRequest(left, right)).toBe(false)
    expect(isSameTopicHistoryRequest(left, structuredClone(left))).toBe(true)
    const wrongGeneration = reverseRequest({ source: C({ generation: 'gen-0' }) }) as unknown as TopicHistoryRequest
    expect(isSameTopicHistoryRequest(left, wrongGeneration)).toBe(false)
  })

  it('cloneRequest 深拷贝来源与身份：克隆件与原件互不影响且字段相等', () => {
    const original = reconcileRequest() as unknown as TopicHistoryRequest
    const cloned = cloneRequest(original)
    expect(cloned).not.toBe(original)
    const clonedSource = (cloned as { source: FolderContext }).source
    const originalSource = (original as { source: FolderContext }).source
    expect(clonedSource).toEqual(originalSource)
    expect(clonedSource).not.toBe(originalSource)
    // 冻结深拷贝：改克隆不串原件（canonical 等值不被别名污染）
    expect(() => {
      ;(clonedSource as { folderEpoch: number }).folderEpoch = 99
    }).toThrow()
    expect(originalSource.folderEpoch).toBe(3)
    expect((cloned as { originInstance?: string }).originInstance).toBe('tab-1')
    // 正向克隆同样携带来源与身份
    const forwardClone = cloneRequest(annotationCreate() as unknown as TopicHistoryRequest)
    expect((forwardClone as { source: FolderContext }).source).toEqual(C())
    expect((forwardClone as { originInstance?: string }).originInstance).toBe('tab-1')
  })
})
