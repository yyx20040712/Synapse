// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import type { Annotation, AnnotationInput } from '../../../src/shared/models/annotation'
import type { TopicHistoryIsolationApi, TopicHistorySnapshotResponse, TopicHistoryStartResponse, TopicHistorySubmitResponse } from '../../../src/shared/history/topic-isolation-surface'
import { configureReaderHistoryBackend, currentReaderHistoryWorkspaceId, resetReaderHistoryBackendForTests, setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import {
  prepareTopicAnnotationCreate,
  resetTopicHistoryClientForTests,
  submitPreparedTopicAnnotationCreate
} from '../../../src/renderer/shared/history/topic-history-client'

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
})

afterEach(() => {
  resetTopicHistoryClientForTests()
  resetReaderHistoryBackendForTests()
  delete window.apiHistoryIsolation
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
