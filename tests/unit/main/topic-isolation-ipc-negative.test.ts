import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * W11 片 A：隔离 IPC 入站负格（错代/畸形/成员面）——错 generation 原样透传
 * 不改写（main 协调器按代裁决 stale，零改写面在 IPC）、畸形请求入站口即拒
 * （协调器零触达零业务写）、注册面成员恰六通道无通用 invoke。
 */
const handlers = new Map<string, unknown>()
vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, handler: unknown) => {
      handlers.set(channel, handler)
    })
  }
}))

import { registerTopicHistoryIsolationIpc } from '../../../src/main/ipc/topic-isolation'
import { TOPIC_HISTORY_EVICTED_CHANNEL } from '../../../src/shared/history/topic-isolation-surface'
import { TOPIC_HISTORY_SCOPE_BOUNDARY_CHANNEL, topicScopeBoundaryResSchema } from '../../../src/shared/history/topic-scope-boundary'

const submitCalls: unknown[][] = []
const scopeBoundaryCalls: unknown[] = []

const coordinator = {
  newSession: () => ({ workspaceId: 'next', sessionGeneration: 'gen:2' }),
  submit: vi.fn(async (...args: unknown[]) => {
    submitCalls.push(args)
    const generation = args[0] as string
    return {
      generation,
      requestId: 1,
      status: 'stale' as const,
      currentGeneration: 'gen:9',
      currentVersion: 4
    }
  }),
  getSnapshot: () => ({
    status: 'active' as const,
    generation: 'gen:2',
    version: 0,
    past: [],
    future: [],
    currentGeneration: 'gen:2',
    currentVersion: 0
  }),
  acknowledgeThrough: () => true,
  cancelRequest: (generation: string) => ({
    generation,
    requestId: 1,
    status: 'cancelled',
    reason: 'before-dispatch',
    currentGeneration: generation,
    currentVersion: 0
  })
}

beforeEach(() => {
  handlers.clear()
  submitCalls.length = 0
  scopeBoundaryCalls.length = 0
  vi.clearAllMocks()
})

function register(): void {
  registerTopicHistoryIsolationIpc({
    coordinator,
    workspaceId: () => 'next',
    generation: () => 'gen:2',
    scopeBoundary: (req: { boundaryId: string }) => {
      scopeBoundaryCalls.push(req)
      return topicScopeBoundaryResSchema.parse({ phase: 'committed', boundaryId: req.boundaryId, epoch: 1, version: 2 })
    }
  })
}

type ErrShape = { ok: false; error: { code: string; message: string } }

describe('W11 片 A：隔离 IPC 入站负格', () => {
  it('注册成员面恰六通道（五历史通道＋scope-boundary）＋evicted 单向发送口常量；无通用 invoke', () => {
    register()
    expect([...handlers.keys()].sort()).toEqual([
      'topic-history/acknowledge',
      'topic-history/cancel',
      'topic-history/scope-boundary',
      'topic-history/snapshot',
      'topic-history/start',
      'topic-history/submit'
    ])
    expect(TOPIC_HISTORY_SCOPE_BOUNDARY_CHANNEL).toBe('topic-history/scope-boundary')
    expect(TOPIC_HISTORY_EVICTED_CHANNEL).toBe('topic-history/evicted')
  })

  it('畸形 submit（request 缺成员字段）：入站口即拒 INVALID_REQUEST，协调器零触达', async () => {
    register()
    const submit = handlers.get('topic-history/submit') as (_e: unknown, raw: unknown) => Promise<unknown>
    const result = (await submit(undefined, { generation: 'gen:2', request: { broken: true } })) as ErrShape
    expect(result.ok).toBe(false)
    expect(result.error.code).toBe('INVALID_REQUEST')
    expect(submitCalls).toHaveLength(0)
  })

  it('畸形 submit（generation 缺失）：入站口即拒，协调器零触达', async () => {
    register()
    const submit = handlers.get('topic-history/submit') as (_e: unknown, raw: unknown) => Promise<unknown>
    const result = (await submit(undefined, {})) as ErrShape
    expect(result.ok).toBe(false)
    expect(result.error.code).toBe('INVALID_REQUEST')
    expect(submitCalls).toHaveLength(0)
  })

  it('错代 submit：generation 原样透传不改写（main 协调器按代裁决 stale）', async () => {
    register()
    const submit = handlers.get('topic-history/submit') as (_e: unknown, raw: unknown) => Promise<unknown>
    const request = {
      requestId: 7,
      direction: 'undo' as const,
      expectedUnitId: 'unit-1',
      expectedHistoryVersion: 0,
      originInstance: 'tab-1'
    }
    const result = (await submit(undefined, { generation: 'gen:stale-old', request })) as {
      ok: true; data: { status: string; currentGeneration: string }
    }
    expect(result.ok).toBe(true)
    expect(submitCalls).toHaveLength(1)
    expect(submitCalls[0]).toEqual(['gen:stale-old', request])
    expect(result.data).toMatchObject({ status: 'stale', currentGeneration: 'gen:9' })
  })

  it('畸形 scopeBoundary（缺 boundaryId）：入站口即拒，边界服务零触达', async () => {
    register()
    const boundary = handlers.get(TOPIC_HISTORY_SCOPE_BOUNDARY_CHANNEL) as (_e: unknown, raw: unknown) => Promise<unknown>
    const result = (await boundary(undefined, { scopeId: 'p-1' })) as ErrShape
    expect(result.ok).toBe(false)
    expect(result.error.code).toBe('INVALID_REQUEST')
    expect(scopeBoundaryCalls).toHaveLength(0)
  })
})
