import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * W11 片 A：隔离 IPC 入站负格（错代/畸形/成员面）——错 generation 原样透传
 * 不改写（main 协调器按代裁决 stale，零改写面在 IPC）、畸形请求入站口即拒
 * （协调器零触达零业务写）、注册面成员恰六通道无通用 invoke。
 * W12-E2 03（§8 第 3 项）：真实 main submit handler（src/main/ipc/
 * topic-isolation.ts:76–77）直测退役成员准入负控——W3 node-move 随专链退役
 * 后，同形信封整载荷在入站口即拒 INVALID_REQUEST，协调器/领域适配器/事务
 * （SQL 写面）触达均零、双侧与版本不变；合法保留成员同形信封正控恰一透传
 * （可触达正控——计数观察触达面，不以终态同值冒充判别力）；node-move 单独
 * 提交精确定位成员准入失败（不与合法成员混填、不用空对象/错代冒充）。
 * 判别力反控＝测试侧可逆放行：临时在 lineage-surface-members 复原历史
 * node-move 成员（cp 备份变异法）后本件负格必红、还原后必绿（证据
 * $W/e2/03/03-2-preload-contract/），最终工作树不复活该成员。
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
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { fixtureSource } from '../../utils/history-folder-fixture'
import { installProbeSession, probeScopePorts } from './topic-probe-source'
import type { TopicHistoryDomainAdapter } from '../../../src/shared/history/topic-contract'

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
  getAcknowledgedRequestId: () => 0,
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
      originInstance: 'tab-1',
      source: fixtureSource('next', 'gen:stale-old', 'folder-1')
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

// 仅类型导入，运行期擦除；写在新段内，既有行与 L2 索引保留锚的行号不动。
import type { TopicScopeBoundaryRequest } from '../../../src/shared/history/topic-scope-boundary'

/**
 * Task 4 H：作用域边界请求样本。reader（W7d 关页，保留域）真实样本的形状由共享
 * 契约在编译期裁定（satisfies），不另写等价类型；scopeId、closedInstance 的域内
 * 语义（reader 为 paperId 与已关闭页签实例）对校验面只是非空字符串。原件只作逐
 * 字段对照的独立预期，不发给被测端：发给被测端的一律是浅拷贝，被测端在校验前原
 * 地改字段也不会波及预期。完整旧图信封（W7c 恢复替换，已退域）由 reader 样本展开、
 * 仅替换 domain——五身份字段齐备，不是畸形载荷；两格唯一差异是 domain 字面量，
 * 拒绝可精确定位到域成员面，不以缺字段、空对象或错代冒充合法载荷。
 */
const READER_SCOPE_BOUNDARY = {
  domain: 'reader',
  workspaceId: 'next',
  sessionGeneration: 'gen:2',
  scopeId: 'scope-1',
  closedInstance: 'instance-1',
  boundaryId: 'boundary-1'
} as const satisfies TopicScopeBoundaryRequest

const RETIRED_LINEAGE_SCOPE_BOUNDARY = { ...READER_SCOPE_BOUNDARY, domain: 'lineage' } as const

/**
 * Task 4 H：真实 scope-boundary 注册通道的域校验——绕开 preload，从 ipcMain.handle
 * 捕获表直调 handler。入站校验与 preload 出站校验（tests/contracts/
 * preload-isolation-surface.test.ts）各自独立：旧图恢复替换请求随恢复载入退役后，
 * 合法但已退域的完整图请求也须在入站口被共享 schema 拒绝，边界服务零调用；
 * reader 正控证明拒绝来自域成员而非全拒。入口是注册表里的真实 handler，不以手写
 * schema 或直调 parse 代替；断言只取布尔值与标量，不对对象做深比较。
 */
describe('Task 4 H：真实 scope-boundary handler 域校验（旧图拒绝／额外字段拒绝／reader 正控）', () => {
  it('完整旧图边界请求（domain=lineage，五身份字段齐备）：入站口即拒 INVALID_REQUEST，边界服务零触达', async () => {
    register()
    const boundary = handlers.get(TOPIC_HISTORY_SCOPE_BOUNDARY_CHANNEL) as (_e: unknown, raw: unknown) => Promise<unknown>
    const result = (await boundary(undefined, { ...RETIRED_LINEAGE_SCOPE_BOUNDARY })) as ErrShape
    // 先断言服务零触达：旧实现放行时先在触达计数处变红，红证直接对应「完整图请求到达边界服务」。
    expect(scopeBoundaryCalls).toHaveLength(0)
    expect(result.ok).toBe(false)
    expect(result.error.code).toBe('INVALID_REQUEST')
  })

  it('reader 信封夹带额外字段：入站口即拒 INVALID_REQUEST，边界服务零触达（strict 形状保留）', async () => {
    register()
    const boundary = handlers.get(TOPIC_HISTORY_SCOPE_BOUNDARY_CHANNEL) as (_e: unknown, raw: unknown) => Promise<unknown>
    const result = (await boundary(undefined, { ...READER_SCOPE_BOUNDARY, extra: 'not-in-contract' })) as ErrShape
    expect(scopeBoundaryCalls).toHaveLength(0)
    expect(result.ok).toBe(false)
    expect(result.error.code).toBe('INVALID_REQUEST')
  })

  it('reader 对照（同形信封仅 domain=reader）：恰一次到达边界服务且全字段不改写（可触达正控）', async () => {
    register()
    const boundary = handlers.get(TOPIC_HISTORY_SCOPE_BOUNDARY_CHANNEL) as (_e: unknown, raw: unknown) => Promise<unknown>
    const result = (await boundary(undefined, { ...READER_SCOPE_BOUNDARY })) as { ok: boolean; data: { phase: string; boundaryId: string } }
    expect(result.ok).toBe(true)
    expect(scopeBoundaryCalls).toHaveLength(1)
    const received = scopeBoundaryCalls[0] as Record<string, unknown> | undefined
    // 预期取自独立原件；键数相等＋六个具名字段逐一相等＝恰好这六个键（无增删改键）
    expect(Object.keys(received ?? {}).length).toBe(Object.keys(READER_SCOPE_BOUNDARY).length)
    expect(received?.domain).toBe(READER_SCOPE_BOUNDARY.domain)
    expect(received?.workspaceId).toBe(READER_SCOPE_BOUNDARY.workspaceId)
    expect(received?.sessionGeneration).toBe(READER_SCOPE_BOUNDARY.sessionGeneration)
    expect(received?.scopeId).toBe(READER_SCOPE_BOUNDARY.scopeId)
    expect(received?.closedInstance).toBe(READER_SCOPE_BOUNDARY.closedInstance)
    expect(received?.boundaryId).toBe(READER_SCOPE_BOUNDARY.boundaryId)
    expect(result.data.phase).toBe('committed')
    expect(result.data.boundaryId).toBe(READER_SCOPE_BOUNDARY.boundaryId)
  })
})

/** W3 退役 node-move 的历史载荷形状（a0a680be 前 lineage-topic-contract 单源；仅测试引用）。 */
const nodeMovePayload = (x: number, y: number | null) => ({
  kind: 'node-move' as const,
  workspaceId: 'ws-1',
  folderId: 'folder-1',
  nodeId: 'node-1',
  before: { x, y },
  after: { x: 2, y: 3 }
})

/**
 * W12-E2 03 两个信封构造器：合法保留成员（edge-label，W9④ 在册）与退役
 * node-move 用同一信封形状（requestId、originInstance、source、unit 及其 domain/
 * scopeId/forward/inverse）——两格唯一差异是成员（command＋载荷／逆side），
 * 准入失败可精确定位到成员面；不用空对象、不错写 generation。
 */
function retainedMemberEnvelope(generation: string): { generation: string; request: Record<string, unknown> } {
  return {
    generation,
    request: {
      requestId: 2,
      originInstance: generation,
      source: fixtureSource('ws-1', generation, 'folder-1'),
      unit: {
        unitId: 'unit-edge-label-1',
        domain: 'lineage',
        scopeId: ['folder-1'],
        command: 'edge-label',
        forward: {
          kind: 'edge-label',
          workspaceId: 'ws-1',
          folderId: 'folder-1',
          edgeId: 'edge-1',
          expected: { id: 'edge-1', fromNode: 'n1', toNode: 'n2', label: '', dashed: false, color: '#000000', via: null, fromAnchor: null, toAnchor: null },
          label: '新标签'
        },
        inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
      }
    }
  }
}

function retiredNodeMoveEnvelope(generation: string): { generation: string; request: Record<string, unknown> } {
  return {
    generation,
    request: {
      requestId: 3,
      originInstance: generation,
      source: fixtureSource('ws-1', generation, 'folder-1'),
      unit: {
        unitId: 'unit-node-move-1',
        domain: 'lineage',
        scopeId: ['folder-1'],
        command: 'node-move',
        forward: nodeMovePayload(1, null),
        inverse: { undo: nodeMovePayload(2, 3), redo: nodeMovePayload(1, null) }
      }
    }
  }
}

type SubmitHandler = (_e: unknown, raw: unknown) => Promise<unknown>

describe('W12-E2 03：真实 submit handler 成员准入负控（mock 协调器计数）', () => {
  it('退役 node-move 同形信封：入站口即拒 INVALID_REQUEST，协调器零触达（单独提交精确定位成员面）', async () => {
    register()
    const submit = handlers.get('topic-history/submit') as SubmitHandler
    const result = (await submit(undefined, retiredNodeMoveEnvelope('gen:2'))) as ErrShape
    expect(result.ok).toBe(false)
    expect(result.error.code).toBe('INVALID_REQUEST')
    expect(submitCalls).toHaveLength(0)
  })

  it('合法保留成员同形信封正控：恰一透传协调器且原载荷不改写（可触达正控）', async () => {
    register()
    const submit = handlers.get('topic-history/submit') as SubmitHandler
    const envelope = retainedMemberEnvelope('gen:2')
    const result = (await submit(undefined, envelope)) as { ok: true; data: { status: string } }
    expect(result.ok).toBe(true)
    expect(submitCalls).toHaveLength(1)
    expect(submitCalls[0]).toEqual(['gen:2', envelope.request])
    expect(result.data).toMatchObject({ status: 'stale' })
  })
})

/** 真协调器＋计数适配器／事务面（零 SQLite：事务端口为计数直通）。 */
describe('W12-E2 03：真实 submit handler＋真协调器（适配器/事务触达计数与双侧版本不变）', () => {
  const touches = { admit: 0, execute: 0, tx: 0 }
  let coordinator: ReturnType<typeof createTopicHistoryCoordinator>
  let generation: string

  beforeEach(() => {
    handlers.clear()
    touches.admit = 0
    touches.execute = 0
    touches.tx = 0
    // 豁免口=非产品合成夹具显式 opt-in（契约同款语义；execute 返回 noop——
    // 本件只证触达计数，不产业务写）。SQL 写触达面=事务端口调用计数：协调器
    // 的全部领域读写都在 withTransaction 内（无事务触达即无 SQL 写可达）。
    const adapter: TopicHistoryDomainAdapter = {
      admit: vi.fn(async () => {
        touches.admit += 1
      }),
      execute: vi.fn(() => {
        touches.execute += 1
        return { kind: 'noop', reason: 'empty' } as const
      }),
      trustedDepsExempt: true
    }
    coordinator = createTopicHistoryCoordinator({
      processEpoch: 'epoch-w12e2-03',
      ...probeScopePorts(() => coordinator),
      domainAdapters: new Map([
        ['reader', adapter],
        ['lineage', adapter]
      ]),
      withTransaction: <T>(fn: () => T): T => {
        touches.tx += 1
        return fn()
      }
    })
    generation = installProbeSession(coordinator, 'ws-1')
    registerTopicHistoryIsolationIpc({
      coordinator,
      workspaceId: () => 'ws-1',
      generation: () => generation,
      scopeBoundary: () => topicScopeBoundaryResSchema.parse({ phase: 'committed', boundaryId: 'b', epoch: 1, version: 0 })
    })
  })

  it('退役 node-move：入站口即拒，协调器/适配器/事务触达均零，双侧与版本不变', async () => {
    const before = coordinator.getSnapshot(generation)
    const submit = handlers.get('topic-history/submit') as SubmitHandler
    const result = (await submit(undefined, retiredNodeMoveEnvelope(generation))) as ErrShape
    expect(result.ok).toBe(false)
    expect(result.error.code).toBe('INVALID_REQUEST')
    expect(touches).toEqual({ admit: 0, execute: 0, tx: 0 })
    const after = coordinator.getSnapshot(generation)
    expect(after.past).toEqual(before.past)
    expect(after.future).toEqual(before.future)
    expect(after.version).toBe(before.version)
    expect(after.generation).toBe(before.generation)
    expect(after).toEqual(before)
  })

  it('合法保留成员同形信封：恰一透传至适配器 admit/execute 与事务端口（触达正控）', async () => {
    const submit = handlers.get('topic-history/submit') as SubmitHandler
    const result = (await submit(undefined, retainedMemberEnvelope(generation))) as { ok: true; data: { status: string } }
    expect(result.ok).toBe(true)
    expect(result.data.status).toBe('no_change')
    expect(touches).toEqual({ admit: 1, execute: 1, tx: 1 })
  })
})
