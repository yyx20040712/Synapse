import { beforeEach, describe, expect, it, vi } from 'vitest'

const handlers = new Map<string, unknown>()
vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, handler: unknown) => {
      handlers.set(channel, handler)
    })
  }
}))

import { registerTopicHistoryIsolationIpc } from '../../../src/main/ipc/topic-isolation'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { currentProbeFolder, installProbeSession, probeScopePorts } from './topic-probe-source'
import { fixtureSource } from '../../utils/history-folder-fixture'
import { ok } from '../../../src/shared/app-error'
import { topicScopeBoundaryResSchema } from '../../../src/shared/history/topic-scope-boundary'

/** W7d/R3：隔离装配恒提供的作用域边界端口（本件只测 IPC 转发，语义归
 * topic-scope-boundary.test.ts）。 */
const scopeBoundary = vi.fn((req: { boundaryId: string }) =>
  topicScopeBoundaryResSchema.parse({ phase: 'committed', boundaryId: req.boundaryId, epoch: 1, version: 2 })
)

const newSession = vi.fn(() => ({ workspaceId: 'next', sessionGeneration: 'random-next:2' }))
const coordinator = {
  newSession,
  submit: vi.fn(async (generation: string) => ({
    generation,
    requestId: 1,
    status: 'committed' as const,
    committedVersion: 1,
    currentGeneration: generation,
    currentVersion: 1
  })),
  getSnapshot: vi.fn((generation: string) => ({
    status: 'active' as const,
    generation,
    version: 0,
    past: [],
    future: [],
    currentGeneration: generation,
    currentVersion: 0
  })),
  getAcknowledgedRequestId: vi.fn((_generation: string) => 0),
  acknowledgeThrough: vi.fn(() => true),
  cancelRequest: vi.fn((generation: string) => ({
    generation,
    requestId: 1,
    status: 'cancelled',
    reason: 'before-dispatch',
    currentGeneration: generation,
    currentVersion: 0
  })),
}

beforeEach(() => {
  handlers.clear()
  vi.clearAllMocks()
})

describe('W2 隔离 IPC binding', () => {
  it('start 只读组合根当前 generation；submit 原样携带冻结 generation', async () => {
    registerTopicHistoryIsolationIpc({
      coordinator,
      workspaceId: () => 'next',
      generation: () => 'random-next:2',
      scopeBoundary
    })
    expect(handlers.get('topic-history/start')).toBeTypeOf('function')

    const start = handlers.get('topic-history/start') as (_e: unknown, raw: unknown) => Promise<unknown>
    const started = await start(undefined, {})
    expect(started).toEqual(ok({
      workspaceId: 'next',
      acknowledgedRequestId: 0,
      snapshot: expect.objectContaining({ generation: 'random-next:2' })
    }))
    expect(coordinator.getAcknowledgedRequestId).toHaveBeenCalledWith('random-next:2')
    expect(newSession).not.toHaveBeenCalled()

    const submit = handlers.get('topic-history/submit') as (_e: unknown, raw: unknown) => Promise<unknown>
    const request = {
      generation: 'random-next:2',
      request: {
        requestId: 1,
        direction: 'undo' as const,
        expectedUnitId: 'unit-1',
        expectedHistoryVersion: 0,
        originInstance: 'tab-1',
        source: fixtureSource('next', 'random-next:2', 'folder-1')
      }
    }
    const submitted = await submit(undefined, request)
    expect(submitted).toEqual(ok(expect.objectContaining({
      generation: 'random-next:2',
      status: 'committed'
    })))
    expect(coordinator.submit).toHaveBeenCalledWith('random-next:2', request.request)
  })

  it('start 同步读取同一代的真实确认末号，未确认的已提交请求不被回收或覆盖', async () => {
    const real: ReturnType<typeof createTopicHistoryCoordinator> = createTopicHistoryCoordinator({
      domainAdapters: new Map(), withTransaction: (fn) => fn(), ...probeScopePorts(() => real)
    })
    const gen = installProbeSession(real, 'next')
    const generation = vi.fn(() => gen)
    registerTopicHistoryIsolationIpc({ coordinator: real, workspaceId: () => 'next', generation, scopeBoundary })
    const start = handlers.get('topic-history/start') as (_e: unknown, raw: unknown) => Promise<unknown>
    const seal = (requestId: number, expectedHistoryVersion: number) => ({
      requestId, source: currentProbeFolder(), finalize: { kind: 'finalize-folder' as const, expectedHistoryVersion }
    })
    expect((await real.submit(gen, seal(1, 0))).status).toBe('committed')
    expect(real.acknowledgeThrough(gen, 1)).toBe(true)
    expect((await real.submit(gen, seal(2, 1))).status).toBe('committed')
    const expected = ok({ workspaceId: 'next', acknowledgedRequestId: 1, snapshot: real.getSnapshot(gen) })
    expect(await start(undefined, {})).toEqual(expected)
    expect(await start(undefined, {})).toEqual(expected)
    expect(generation).toHaveBeenCalledTimes(2)
    expect(await real.submit(gen, seal(2, 2))).toMatchObject({ status: 'rejected', reason: 'request-payload-conflict', unrecorded: true })
    expect(real.queryRequest(gen, 2).status).toBe('committed')
    expect((await real.submit(gen, seal(3, 2))).reason).toBe('finalize-ack-gap')
    const next = real.newSession('other').sessionGeneration
    expect(real.getAcknowledgedRequestId(gen)).toBeUndefined()
    expect(real.getAcknowledgedRequestId(next)).toBe(0)
  })

  it('cancel 返回登记后的实际终态响应（renderer 据此观察推进确认水位，未知不伪记）', async () => {
    registerTopicHistoryIsolationIpc({
      coordinator,
      workspaceId: () => 'next',
      generation: () => 'random-next:2',
      scopeBoundary
    })
    const cancel = handlers.get('topic-history/cancel') as (_e: unknown, raw: unknown) => Promise<unknown>
    const request = {
      generation: 'random-next:2',
      request: {
        requestId: 1,
        direction: 'undo' as const,
        expectedUnitId: 'unit-1',
        expectedHistoryVersion: 0,
        originInstance: 'tab-1',
        source: fixtureSource('next', 'random-next:2', 'folder-1')
      }
    }
    const cancelled = await cancel(undefined, request)
    expect(coordinator.cancelRequest).toHaveBeenCalledWith('random-next:2', request.request)
    expect(cancelled).toEqual(ok(expect.objectContaining({
      generation: 'random-next:2',
      requestId: 1,
      status: 'cancelled'
    })))
  })
})
