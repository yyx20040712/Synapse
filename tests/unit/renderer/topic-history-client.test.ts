// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import type { Annotation, AnnotationInput } from '../../../src/shared/models/annotation'
import type { TopicHistoryIsolationApi, TopicHistorySnapshotResponse, TopicHistoryStartResponse, TopicHistorySubmitResponse } from '../../../src/shared/history/topic-isolation-surface'
import { configureReaderHistoryBackend, currentReaderHistoryWorkspaceId, resetReaderHistoryBackendForTests, setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import {
  ensureTopicHistorySession,
  peekTopicHistorySession,
  prepareTopicAnnotationCreate,
  resetTopicHistoryClientForTests,
  submitPreparedTopicAnnotationCreate
} from '../../../src/renderer/shared/history/topic-history-client'
// [T6.3-B 旧合约接线] prepare 接纳刻需已核活动夹来源：本件 mock 桥不设主端核，
// renderer 半经 topic-source-fixture 显式安装（独立 session 代＋固定主图范围）。
import { resetFixtureFolder, installFixtureFolder } from '../../utils/renderer-fixture-folder'

const generation = 'client-gen:1'
const calls: string[] = []
const acknowledged: number[] = []
const past: Array<{ unitId: string; annotation: Annotation; input: AnnotationInput }> = []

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

function input(comment: string): AnnotationInput {
  return {
    page: 0,
    kind: 'highlight',
    color: 'yellow',
    quoteText: 'quote',
    prefixText: '',
    suffixText: '',
    startOffset: 0,
    endOffset: 1,
    rects: [],
    comment
  }
}

function response(requestId: number, version: number) {
  return {
    generation,
    requestId,
    status: 'committed' as const,
    committedVersion: version,
    currentGeneration: generation,
    currentVersion: version
  }
}

function installApi(): void {
  const api: TopicHistoryIsolationApi = {
    async start(): Promise<{ ok: true; data: TopicHistoryStartResponse }> {
      calls.push('start')
      return {
        ok: true,
        data: {
          workspaceId: 'default',
          acknowledgedRequestId: 0,
          snapshot: {
            status: 'active' as const,
            generation,
            version: 0,
            past: [],
            future: [],
            currentGeneration: generation,
            currentVersion: 0
          }
        }
      }
    },
    async submit(request): Promise<{ ok: true; data: TopicHistorySubmitResponse }> {
      calls.push(`submit:${request.request.requestId}`)
      const unit = 'unit' in request.request ? request.request.unit : null
      if (unit === null) throw new Error('forward expected')
      const echo = annotation(String((unit.forward as { input: { comment: string } }).input.comment))
      past.push({ unitId: unit.unitId, annotation: echo, input: (unit.forward as { input: AnnotationInput }).input })
      return { ok: true as const, data: response(request.request.requestId, past.length) }
    },
    async snapshot(_req): Promise<{ ok: true; data: TopicHistorySnapshotResponse }> {
      return {
        ok: true,
        data: {
          status: 'active' as const,
        generation,
        version: past.length,
        past: past.map((item) => ({
          unitId: item.unitId,
          domain: 'reader' as const,
          scopeId: ['p-1'],
          command: 'annotation-create',
          forward: { kind: 'annotation-create', workspaceId: 'default', paperId: 'p-1', input: item.input, annotation: item.annotation },
          inverse: { undo: {}, redo: {} }
        })),
        future: [],
        currentGeneration: generation,
        currentVersion: past.length
        }
      }
    },
    async acknowledge(req) {
      acknowledged.push(req.requestId)
      calls.push(`ack:${req.requestId}`)
      return { ok: true, data: { ok: true } }
    },
    async cancel() {
      return { ok: true as const, data: { generation, requestId: 1, status: 'cancelled' as const, currentGeneration: generation, currentVersion: past.length } }
    }
  }
  window.apiHistoryIsolation = api
}

beforeEach(() => {
  vi.clearAllMocks()
  calls.length = 0
  acknowledged.length = 0
  past.length = 0
  resetReaderHistoryBackendForTests()
  resetTopicHistoryClientForTests()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  expect(currentReaderHistoryWorkspaceId()).toBe('default')
  installApi()
  installFixtureFolder('default', generation, '__main__')
})

afterEach(() => {
  resetTopicHistoryClientForTests()
  resetReaderHistoryBackendForTests()
  resetFixtureFolder()
  delete window.apiHistoryIsolation
})

describe('同代重载后首次绑定', () => {
  it('只用主进程已确认的前缀恢复取号和确认起点，不从版本推算', async () => {
    const api = window.apiHistoryIsolation!
    const start = api.start
    api.start = async () => {
      const result = await start()
      return result.ok ? { ok: true, data: { ...result.data, acknowledgedRequestId: 3 } } : result
    }
    const [first, second] = await Promise.all([ensureTopicHistorySession(), ensureTopicHistorySession()])
    expect(first).toBe(second)
    expect(first.projection.queryRequest(3).status).toBe('stale')
    expect(first.projection.queryRequest(4).status).toBe('unknown')
    expect(first.nextRequestId).toBe(4)
    expect(calls).toEqual(['start'])
    const created = await prepareTopicAnnotationCreate({ workspaceId: 'default', paperId: 'p-1', annotation: input('four'), originInstance: 'tab-t' })
    if (!created.done) throw new Error(created.reason)
    expect((await submitPreparedTopicAnnotationCreate(created.prepared)).done).toBe(true)
    expect(calls).toEqual(['start', 'submit:4', 'ack:4'])
    first.projection.rebind(first.projection.snapshot!, 0)
    expect(first.projection.queryRequest(4).status).toBe('stale')
    expect((await ensureTopicHistorySession()).nextRequestId).toBe(5)
  })

  it.each([undefined, -1, 1.5, '3', Number.MAX_SAFE_INTEGER])('拒绝缺失或无效的确认末号 %s，后续可重新绑定', async (bad) => {
    const api = window.apiHistoryIsolation!
    const start = api.start
    api.start = async () => {
      const result = await start()
      if (!result.ok) return result
      const data = { workspaceId: result.data.workspaceId, snapshot: result.data.snapshot,
        ...(bad === undefined ? {} : { acknowledgedRequestId: bad }) }
      return { ok: true, data: data as TopicHistoryStartResponse }
    }
    await expect(ensureTopicHistorySession()).rejects.toThrow()
    expect(peekTopicHistorySession()).toBeNull()
    expect(calls).toEqual(['start'])
    api.start = start
    expect((await ensureTopicHistorySession()).nextRequestId).toBe(1)
  })
})

describe('W2 topic history client', () => {
  it('乱序 #2 先到不确认，#1 到达后按连续水位确认至 #2', async () => {
    const first = await prepareTopicAnnotationCreate({ workspaceId: 'default', paperId: 'p-1', annotation: input('one'), originInstance: 'tab-t' })
    const second = await prepareTopicAnnotationCreate({ workspaceId: 'default', paperId: 'p-1', annotation: input('two'), originInstance: 'tab-t' })
    expect(first.done && second.done).toBe(true)
    if (!first.done || !second.done) return

    const secondOutcome = await submitPreparedTopicAnnotationCreate(second.prepared)
    expect(secondOutcome).toMatchObject({ done: true })
    expect(acknowledged).toEqual([])

    const firstOutcome = await submitPreparedTopicAnnotationCreate(first.prepared)
    expect(firstOutcome).toMatchObject({ done: true, annotation: { comment: 'one' } })
    expect(acknowledged).toEqual([2])
    expect(calls.filter((call) => call.startsWith('ack:'))).toEqual(['ack:2'])
  })
})

it('已提交新增不因确认传输失败而失败，后续交互继续确认', async () => {
  const prepared = await prepareTopicAnnotationCreate({ workspaceId: 'default', paperId: 'p-1', annotation: input('ack-loss'), originInstance: 'tab-t' })
  if (!prepared.done) throw new Error('prepare failed')
  const ack = window.apiHistoryIsolation!.acknowledge
  window.apiHistoryIsolation!.acknowledge = async () => { throw new Error('lost ack') }
  await expect(submitPreparedTopicAnnotationCreate(prepared.prepared)).resolves.toMatchObject({ done: true, annotation: { comment: 'ack-loss' } })
  window.apiHistoryIsolation!.acknowledge = ack
  const next = await prepareTopicAnnotationCreate({ workspaceId: 'default', paperId: 'p-1', annotation: input('next'), originInstance: 'tab-t' })
  if (!next.done) throw new Error('prepare failed')
  await submitPreparedTopicAnnotationCreate(next.prepared)
  expect(acknowledged).toEqual([2])
})
