// @vitest-environment jsdom
/**
 * W12-E2 02a（常显桥唯一构建，宏/argv 门退役——不再 mock isolation-build）：
 * 课题业务面（总评 tab 实例桥＋evicted 单向事件）由完整桥验证驱动，与测试全局
 * 命令对象分离——W2/W3/W5 测试全局均已退役（本件锁其真实装配后自有属性缺席）。
 *
 * 本件锁面（§5.1 row 3）：
 * - 正格：业务装配单件安装总评 tab 实例桥——完整桥＋backend reader，tab 实例
 *   经组合端口可读（保留）。
 * - 无桥不装→明确抛且 tab 端口未生效（静默跳过退役）。
 * - 原 off 对照→坏桥方法缺失抛、零订阅（唯一路由不读档位——装配校验与
 *   backend 无关，off 档不再构成静默豁免）。
 * - 完整真根负锚：W2/W3/W5 三全局自有属性全缺席（main.tsx 实际组合根执行）。
 * - scopeBoundary 业务门：桥缺席=failed isolation-unavailable，零通道零触达。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// [W11-T 回炉 B4] 真实组合根执行面：main.tsx 顶层装配序列在本测试世界真实运行。
// 下述三者为窗口表面无关的 UI 叶（视图树/读书回放/退出握手桥）——整 mock，
// 安装序列仍为生产逐位（configure→业务单件；W3/W5 已退役）。
vi.mock('../../../src/renderer/app/App', () => ({ App: () => null }))
vi.mock('../../../src/renderer/features/reader/time/reading-time-setup', () => ({
  getReaderOutbox: () => ({ replayOnStart: async () => undefined })
}))
vi.mock('../../../src/renderer/app/quit-flush-bridge', () => ({ installQuitFlushBridge: () => () => undefined }))
import { makeLoadingTab } from '../../../src/renderer/features/reader/state/tab-state'

let scopeBoundaryCalls = 0

function installBridge(): { subscribeCount: () => number; stub: NonNullable<typeof window.apiHistoryIsolation> } {
  let subscribeCount = 0
  const stub = {
    start: async () => { throw new Error('本件不触 start') },
    submit: async () => { throw new Error('本件不触 submit') },
    snapshot: async () => { throw new Error('本件不触 snapshot') },
    acknowledge: async () => { throw new Error('本件不触 acknowledge') },
    cancel: async () => { throw new Error('本件不触 cancel') },
    scopeBoundary: async () => {
      scopeBoundaryCalls += 1
      throw new Error('桥缺席格不得触达')
    },
    onEvicted: () => {
      subscribeCount += 1
      return () => undefined
    }
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
  window.apiHistoryIsolation = stub
  return { subscribeCount: () => subscribeCount, stub }
}

beforeEach(async () => {
  vi.resetModules()
  scopeBoundaryCalls = 0
  const bridgeAssembly = await import('../../../src/renderer/features/reader/state/note-topic-bridge-assembly')
  bridgeAssembly.resetNoteTopicBridgeForTests()
  const scope = await import('../../../src/renderer/shared/history/topic-scope-boundary')
  scope.resetTopicScopeBoundaryForTests()
  const lifecycle = await import('../../../src/renderer/shared/history/topic-lifecycle-client')
  lifecycle.resetTopicLifecycleForTests()
  const backend = await import('../../../src/renderer/shared/history/reader-history-backend')
  backend.resetReaderHistoryBackendForTests()
  backend.configureReaderHistoryBackend('reader')
  delete window.apiHistoryIsolation
  const readerStore = await import('../../../src/renderer/features/reader/state/reader.store')
  readerStore.useReaderStore.setState({ tabs: { 'p-1': makeLoadingTab('p-1', undefined) } })
  // main.tsx 组合根挂载点（动态 import 前必须在场）
  if (document.getElementById('root') === null) {
    const rootEl = document.createElement('div')
    rootEl.id = 'root'
    document.body.appendChild(rootEl)
  }
})

afterEach(async () => {
  const lifecycle = await import('../../../src/renderer/shared/history/topic-lifecycle-client')
  lifecycle.unbindTopicLifecycleEvictions()
  lifecycle.resetTopicLifecycleForTests()
  const bridgeAssembly = await import('../../../src/renderer/features/reader/state/note-topic-bridge-assembly')
  bridgeAssembly.resetNoteTopicBridgeForTests()
  const scope = await import('../../../src/renderer/shared/history/topic-scope-boundary')
  scope.resetTopicScopeBoundaryForTests()
  const backend = await import('../../../src/renderer/shared/history/reader-history-backend')
  backend.resetReaderHistoryBackendForTests()
  delete window.apiHistoryIsolation
  const readerStore = await import('../../../src/renderer/features/reader/state/reader.store')
  readerStore.useReaderStore.setState({ tabs: {} })
})

describe('业务装配单件：总评 tab 实例桥（正格保留）', () => {
  it('业务桥在场＋backend reader：安装成功，tab 实例经组合端口可读', async () => {
    installBridge()
    const bridgeAssembly = await import('../../../src/renderer/features/reader/state/note-topic-bridge-assembly')
    const ports = await import('../../../src/renderer/shared/history/note-topic-ports')
    const readerStore = await import('../../../src/renderer/features/reader/state/reader.store')
    bridgeAssembly.installNoteTopicBridgeFromAssembly()
    expect(ports.noteTopicTabInstanceId('p-1')).toBe(readerStore.useReaderStore.getState().tabs['p-1']?.instanceId)
  })

  it('桥缺席：安装明确抛且 tab 端口未生效（静默跳过退役）', async () => {
    const bridgeAssembly = await import('../../../src/renderer/features/reader/state/note-topic-bridge-assembly')
    const ports = await import('../../../src/renderer/shared/history/note-topic-ports')
    expect(() => bridgeAssembly.installNoteTopicBridgeFromAssembly()).toThrow('课题历史隔离传输不可用')
    expect(ports.noteTopicTabInstanceId('p-1')).toBeUndefined()
  })

  it('原 off 对照：坏桥方法缺失抛、零订阅（唯一路由不读档位——off 不再构成静默豁免）', async () => {
    const { subscribeCount, stub } = installBridge()
    delete (stub as unknown as Record<string, unknown>).snapshot
    const backend = await import('../../../src/renderer/shared/history/reader-history-backend')
    backend.configureReaderHistoryBackend('off')
    const assembly = await import('../../../src/renderer/app/topic-business-assembly')
    expect(() => assembly.installTopicBusinessSurfaces()).toThrow('课题历史隔离传输不可用')
    expect(subscribeCount()).toBe(0)
  })
})

describe('测试驱动与业务桥解耦（退役终态）', () => {
  it('W2/W3/W5 真实启动装配序列后自有属性全缺席（main.tsx 实际组合根执行）', async () => {
    installBridge()
    // main.tsx 顶层装配序列真实执行（configure→业务单件；App/读书
    // 回放/退出桥为 UI 叶 mock，安装面为生产逐位）。恢复旧 W2/W5 接线的组合根
    // 在本序列下即红——absence-old 判别面。
    await import('../../../src/renderer/main')
    expect(Object.prototype.hasOwnProperty.call(window, '__synapseW2TopicHistory')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(window, '__synapseW3TopicHistory')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(window, '__synapseW5FinalizeTestHooks')).toBe(false)
    // 业务桥由组合根内业务装配单件安装（完整桥在场即装——残余驱动不另行附带）
    const ports = await import('../../../src/renderer/shared/history/note-topic-ports')
    const readerStore = await import('../../../src/renderer/features/reader/state/reader.store')
    expect(ports.noteTopicTabInstanceId('p-1')).toBe(readerStore.useReaderStore.getState().tabs['p-1']?.instanceId)
  })
})

describe('scopeBoundary 业务门（桥缺席=零通道）', () => {
  it('桥缺席提交：failed isolation-unavailable，零桥触达（畸形/缺席不进业务写）', async () => {
    const scope = await import('../../../src/renderer/shared/history/topic-scope-boundary')
    const outcome = await scope.commitReaderScopeClosedInstance({
      workspaceId: 'default',
      sessionGeneration: 'gen-w11a:1',
      paperId: 'p-1',
      closedInstance: 'inst-1'
    })
    expect(outcome).toEqual({ phase: 'failed', reason: 'isolation-unavailable' })
    expect(scopeBoundaryCalls).toBe(0)
  })
})
