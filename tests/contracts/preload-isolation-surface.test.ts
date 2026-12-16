/**
 * W12-E2 02a：隔离业务桥 preload 常显暴露契约（暴露矩阵＋确切方法清单）。
 *
 * 暴露门退役（W12 §2：唯一构建常显一次原桥——src/preload/index.ts 不再读
 * HISTORY_ISOLATION_BUILD，也不读窗口 argv）：无论 process.argv 是否残留
 * --synapse-history-isolation，apiHistoryIsolation 均暴露且方法=具名业务清单
 * 恰七项（start/submit/snapshot/acknowledge/cancel/scopeBoundary/onEvicted），
 * 无通用 invoke、无多无少；api/apiDrag/apiEvents 三桥原样保留。
 * 出站 strict schema：畸形 submit 载荷在 preload 出站口即拒（零 invoke——
 * 畸形请求不进业务写的第一道闸）。
 * onEvicted：合法帧回调、损毁帧丢弃（接收侧 schema safeParse 兜底）、退订移除
 * 同一监听（订退成对）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TOPIC_HISTORY_EVICTED_CHANNEL } from '../../src/shared/history/topic-isolation-surface'

const exposed = vi.hoisted(() => new Map<string, unknown>())
const mocks = vi.hoisted(() => ({
  invoke: vi.fn<(channel: string, req: unknown) => Promise<unknown>>(),
  on: vi.fn<(channel: string, listener: (e: unknown, payload: unknown) => void) => Promise<void>>(),
  removeListener: vi.fn<(channel: string, listener: unknown) => void>()
}))

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: (key: string, value: unknown): void => {
      exposed.set(key, value)
    }
  },
  ipcRenderer: mocks,
  webUtils: { getPathForFile: () => '' }
}))

/** 具名业务方法清单（与 TopicHistoryIsolationApi 单一真相源对账——无通用 invoke）。 */
const TOPIC_BUSINESS_METHODS = [
  'start',
  'submit',
  'snapshot',
  'acknowledge',
  'cancel',
  'scopeBoundary',
  'onEvicted'
] as const

let savedArgv: string[]

async function importPreload(): Promise<void> {
  vi.resetModules()
  exposed.clear()
  mocks.invoke.mockClear()
  mocks.on.mockClear()
  mocks.removeListener.mockClear()
  await import('../../src/preload/index')
}

function exposedBridge(): Record<string, unknown> {
  const bridge = exposed.get('apiHistoryIsolation')
  if (typeof bridge !== 'object' || bridge === null) throw new Error('apiHistoryIsolation 未暴露')
  return bridge as Record<string, unknown>
}

beforeEach(() => {
  savedArgv = process.argv
})

afterEach(() => {
  process.argv = savedArgv
})

describe('contracts/preload-isolation-surface —— 常显桥暴露矩阵', () => {
  it('无 argv：常显 apiHistoryIsolation 恰七项具名方法（无多无少），base 三桥原样', async () => {
    process.argv = ['electron', 'app']
    await importPreload()
    expect(exposed.has('api')).toBe(true)
    expect(exposed.has('apiDrag')).toBe(true)
    expect(exposed.has('apiEvents')).toBe(true)
    const bridge = exposedBridge()
    expect(Object.keys(bridge).sort()).toEqual([...TOPIC_BUSINESS_METHODS].sort())
    for (const method of TOPIC_BUSINESS_METHODS) {
      expect(typeof bridge[method]).toBe('function')
    }
  })

  it('残 argv（--synapse-history-isolation 残留）：新码不读 argv，七方法精确有序比键同形', async () => {
    process.argv = ['electron', 'app', '--synapse-history-isolation']
    await importPreload()
    const bridge = exposedBridge()
    expect(Object.keys(bridge).sort()).toEqual([...TOPIC_BUSINESS_METHODS].sort())
    for (const method of TOPIC_BUSINESS_METHODS) {
      expect(typeof bridge[method]).toBe('function')
    }
  })

  it('出站 strict schema：畸形 submit 载荷出站口即拒，零 invoke（畸形不进业务写）', async () => {
    await importPreload()
    const bridge = exposedBridge() as unknown as { submit(req: unknown): Promise<unknown> }
    // 出站解析在调用段同步抛（preload 堆内拒绝，零通道触达）
    expect(() => bridge.submit({ generation: 'g', request: { broken: true } })).toThrow()
    expect(mocks.invoke).not.toHaveBeenCalled()
  })

  it('具名通道出站：合法载荷按通道名透传（无通用 invoke 面）', async () => {
    await importPreload()
    const bridge = exposedBridge() as unknown as {
      start(): Promise<unknown>
      snapshot(req: { generation: string }): Promise<unknown>
    }
    mocks.invoke.mockResolvedValue({ ok: true, data: {} })
    await bridge.start()
    expect(mocks.invoke).toHaveBeenCalledWith('topic-history/start')
    await bridge.snapshot({ generation: 'g-1' })
    expect(mocks.invoke).toHaveBeenLastCalledWith('topic-history/snapshot', { generation: 'g-1' })
  })

  it('onEvicted 成员负验：合法帧回调、损毁帧丢弃（接收侧 schema 兜底，坏帧不进业务）', async () => {
    await importPreload()
    const bridge = exposedBridge() as unknown as {
      onEvicted(listener: (event: unknown) => void): () => void
    }
    const received: unknown[] = []
    bridge.onEvicted((event) => received.push(event))
    const forward = mocks.on.mock.calls[0]?.[1] as ((e: unknown, raw: unknown) => void) | undefined
    expect(mocks.on).toHaveBeenCalledWith(TOPIC_HISTORY_EVICTED_CHANNEL, expect.any(Function))
    forward?.(undefined, { generation: 'gen-1', version: 3 })
    expect(received).toEqual([{ generation: 'gen-1', version: 3 }])
    forward?.(undefined, { broken: true })
    forward?.(undefined, null)
    forward?.(undefined, { generation: 'gen-1' })
    expect(received).toHaveLength(1)
  })

  it('onEvicted 退订：移除同一监听（订退成对）', async () => {
    await importPreload()
    const bridge = exposedBridge() as unknown as {
      onEvicted(listener: (event: unknown) => void): () => void
    }
    const off = bridge.onEvicted(() => undefined)
    const forward = mocks.on.mock.calls[0]?.[1]
    off()
    expect(mocks.removeListener).toHaveBeenCalledTimes(1)
    expect(mocks.removeListener).toHaveBeenCalledWith(TOPIC_HISTORY_EVICTED_CHANNEL, forward)
  })
})

// 仅类型导入，运行期擦除；写在新段内，既有行与 L2 索引保留锚的行号不动。
import type { TopicScopeBoundaryRequest } from '../../src/shared/history/topic-scope-boundary'

/**
 * Task 4 H：作用域边界请求样本。reader 真实样本的形状由共享契约在编译期裁定
 * （satisfies），不另写等价类型；scopeId、closedInstance 的域内语义（reader 为
 * paperId 与已关闭页签实例）对校验面只是非空字符串。原件只作逐字段对照的独立
 * 预期，不发给被测端：发给被测端的一律是浅拷贝，被测端在校验前原地改字段也不会
 * 波及预期。完整旧图信封由 reader 样本展开、仅替换 domain——五身份字段齐备，不是
 * 畸形载荷。
 */
const READER_SCOPE_BOUNDARY = {
  domain: 'reader',
  workspaceId: 'ws-1',
  sessionGeneration: 'gen:2',
  scopeId: 'scope-1',
  closedInstance: 'instance-1',
  boundaryId: 'boundary-1'
} as const satisfies TopicScopeBoundaryRequest

const RETIRED_LINEAGE_SCOPE_BOUNDARY = { ...READER_SCOPE_BOUNDARY, domain: 'lineage' } as const

/**
 * Task 4 H：scope-boundary 出站域校验（preload 端；main 入站端的同形对照见
 * tests/unit/main/topic-isolation-ipc-negative.test.ts）。旧图恢复替换请求
 * （W7c，domain='lineage'）随恢复载入退役后，完整合法载荷也须在出站口拒绝且零
 * invoke；reader（W7d 关页）对照恰一次进具名通道且全字段一致。两格唯一差异是
 * domain 字面量——拒绝可定位到域成员面。入口是真实桥方法 scopeBoundary，不以手写
 * schema 或直调 parse 代替出站校验；断言只取布尔值与标量。
 */
describe('contracts/preload-isolation-surface —— scope-boundary 出站域校验（旧图拒绝＋reader 对照）', () => {
  it('完整旧图边界请求（domain=lineage，五身份字段齐备）：invoke 前拒绝，零 invoke', async () => {
    await importPreload()
    const bridge = exposedBridge() as unknown as { scopeBoundary(req: unknown): Promise<unknown> }
    let rejected = false
    try {
      await bridge.scopeBoundary({ ...RETIRED_LINEAGE_SCOPE_BOUNDARY })
    } catch {
      rejected = true
    }
    // 先断言零 invoke：旧实现放行时先在调用记录处变红，红证直接对应「完整图请求进入通道」。
    expect(mocks.invoke).not.toHaveBeenCalled()
    expect(rejected).toBe(true)
  })

  it('reader 对照（同形信封仅 domain=reader）：恰一次 invoke 进 scope-boundary 通道且全字段一致', async () => {
    await importPreload()
    const bridge = exposedBridge() as unknown as { scopeBoundary(req: unknown): Promise<unknown> }
    await bridge.scopeBoundary({ ...READER_SCOPE_BOUNDARY })
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
    const call = mocks.invoke.mock.calls[0]
    expect(call?.[0]).toBe('topic-history/scope-boundary')
    const sent = call?.[1] as Record<string, unknown> | undefined
    // 预期取自独立原件；键数相等＋六个具名字段逐一相等＝恰好这六个键（无增删改键）
    expect(Object.keys(sent ?? {}).length).toBe(Object.keys(READER_SCOPE_BOUNDARY).length)
    expect(sent?.domain).toBe(READER_SCOPE_BOUNDARY.domain)
    expect(sent?.workspaceId).toBe(READER_SCOPE_BOUNDARY.workspaceId)
    expect(sent?.sessionGeneration).toBe(READER_SCOPE_BOUNDARY.sessionGeneration)
    expect(sent?.scopeId).toBe(READER_SCOPE_BOUNDARY.scopeId)
    expect(sent?.closedInstance).toBe(READER_SCOPE_BOUNDARY.closedInstance)
    expect(sent?.boundaryId).toBe(READER_SCOPE_BOUNDARY.boundaryId)
  })
})
