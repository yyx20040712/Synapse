// @vitest-environment jsdom
/**
 * W12-E2 02a（常显桥唯一构建，宏/argv 门退役——不再 mock isolation-build）。
 * 锁面（§5.1 rows 1–2）：
 *
 * - 真常规态（无桥/缺方法）：业务装配 fail-fast——真实 main 动态导入拒绝、无
 *   业务面、无旧通道（恢复静默安装的组合根在该序列下即红）。
 * - 完整桥常规真根：唯一路由装配成功——tab 实例经组合端口可读，W2/W3/W5 三
 *   全局自有属性全缺席。
 * - 幂等订退：重复安装订一次、退订一次；坏 onEvicted/缺方法装配独立失败（半装
 *   态不继续 render）。
 * - URL query 不能增加授权：E2 删 renderer URL 取档——注入 all/非法/关闭意图
 *   query 后真实入口零 URL 取档、零 renderer 档位诊断、不增减桥、终态交付档。
 * - 无桥 scopeBoundary：failed isolation-unavailable（常规根零通道）。
 *
 * 实例纪律：beforeEach 统一 vi.resetModules——全部产品交互经动态 import（同一
 * fresh 模块图），杜绝 reset 前静态绑定与 reset 后新实例混用。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// [W11-T 回炉 B4] 真实组合根执行面：main.tsx 顶层装配序列在本测试世界真实运行。
// 下述三者为窗口表面无关的 UI 叶（视图树/读书回放/退出握手桥）——整 mock，
// 安装序列仍为生产逐位（configure→业务单件→残余安装）。
vi.mock('../../../src/renderer/app/App', () => ({ App: () => null }))
vi.mock('../../../src/renderer/features/reader/time/reading-time-setup', () => ({
  getReaderOutbox: () => ({ replayOnStart: async () => undefined })
}))
vi.mock('../../../src/renderer/app/quit-flush-bridge', () => ({ installQuitFlushBridge: () => () => undefined }))
import { DELIVERED_UNDO_ROLLOUT } from '../../../src/shared/undo-rollout'
import { makeLoadingTab } from '../../../src/renderer/features/reader/state/tab-state'

function installBridge(): { subscribeCount: () => number; unsubscribeCount: () => number; stub: NonNullable<typeof window.apiHistoryIsolation> } {
  let subscribeCount = 0
  let unsubscribeCount = 0
  const stub = {
    start: async () => { throw new Error('本件不触 start') },
    submit: async () => { throw new Error('本件不触 submit') },
    snapshot: async () => { throw new Error('本件不触 snapshot') },
    acknowledge: async () => { throw new Error('本件不触 acknowledge') },
    cancel: async () => { throw new Error('本件不触 cancel') },
    scopeBoundary: async () => { throw new Error('本件不触 scopeBoundary') },
    onEvicted: () => {
      subscribeCount += 1
      return () => { unsubscribeCount += 1 }
    }
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
  window.apiHistoryIsolation = stub
  return { subscribeCount: () => subscribeCount, unsubscribeCount: () => unsubscribeCount, stub }
}

/** 拦 URLSearchParams：统计 undoRollout 取档次数（E2 后恒零）。 */
function interceptUndoRolloutGets(): { undoRolloutGets: () => number } {
  let undoRolloutGets = 0
  const Original = window.URLSearchParams
  class SpyURLSearchParams extends Original {
    override get(name: string): string | null {
      if (name === 'undoRollout') undoRolloutGets += 1
      return super.get(name)
    }
  }
  vi.stubGlobal('URLSearchParams', SpyURLSearchParams)
  return { undoRolloutGets: () => undoRolloutGets }
}

beforeEach(async () => {
  vi.resetModules()
  const bridgeAssembly = await import('../../../src/renderer/features/reader/state/note-topic-bridge-assembly')
  bridgeAssembly.resetNoteTopicBridgeForTests()
  const scope = await import('../../../src/renderer/shared/history/topic-scope-boundary')
  scope.resetTopicScopeBoundaryForTests()
  const lifecycle = await import('../../../src/renderer/shared/history/topic-lifecycle-client')
  lifecycle.resetTopicLifecycleForTests()
  const backend = await import('../../../src/renderer/shared/history/reader-history-backend')
  backend.resetReaderHistoryBackendForTests()
  backend.configureReaderHistoryBackend('reader')
  const readerStore = await import('../../../src/renderer/features/reader/state/reader.store')
  readerStore.useReaderStore.setState({ tabs: { 'p-1': makeLoadingTab('p-1', undefined) } })
  delete window.apiHistoryIsolation
  // main.tsx 组合根挂载点（动态 import 前必须在场）
  if (document.getElementById('root') === null) {
    const rootEl = document.createElement('div')
    rootEl.id = 'root'
    document.body.appendChild(rootEl)
  }
  window.history.replaceState(null, '', '/')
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
  vi.unstubAllGlobals()
})

describe('真常规态（无桥/缺方法）：组合根 fail-fast', () => {
  it('缺桥：真实 main 动态导入拒绝、无业务面、无旧通道', async () => {
    await expect(import('../../../src/renderer/main')).rejects.toThrow('课题历史隔离传输不可用')
    const ports = await import('../../../src/renderer/shared/history/note-topic-ports')
    expect(ports.noteTopicTabInstanceId('p-1')).toBeUndefined()
    expect(Object.prototype.hasOwnProperty.call(window, '__synapseW2TopicHistory')).toBe(false)
    expect((window as unknown as Record<string, unknown>).__synapseW3TopicHistory).toBeUndefined()
    expect((window as unknown as Record<string, unknown>).__synapseW5FinalizeTestHooks).toBeUndefined()
  })

  it('任一必需方法缺失/非函数：同拒绝（不静默安装）', async () => {
    const broken = installBridge()
    delete (broken.stub as unknown as Record<string, unknown>).scopeBoundary
    await expect(import('../../../src/renderer/main')).rejects.toThrow('课题历史隔离传输不可用')
    vi.resetModules()
    const nonFunction = installBridge()
    ;(nonFunction.stub as unknown as Record<string, unknown>).onEvicted = 'nope'
    await expect(import('../../../src/renderer/main')).rejects.toThrow('课题历史隔离传输不可用')
    const ports = await import('../../../src/renderer/shared/history/note-topic-ports')
    expect(ports.noteTopicTabInstanceId('p-1')).toBeUndefined()
  })

  it('scopeBoundary 无桥提交：failed isolation-unavailable（常规根零通道）', async () => {
    const scope = await import('../../../src/renderer/shared/history/topic-scope-boundary')
    const outcome = await scope.commitReaderScopeClosedInstance({
      workspaceId: 'default',
      sessionGeneration: 'gen-w11a:1',
      paperId: 'p-1',
      closedInstance: 'inst-1'
    })
    expect(outcome).toEqual({ phase: 'failed', reason: 'isolation-unavailable' })
  })
})

describe('完整桥常规真根：唯一路由装配成功', () => {
  it('真实 main 组合根执行：tabInstance 经组合端口可读，W2/W3/W5 自有属性全缺席', async () => {
    installBridge()
    await import('../../../src/renderer/main')
    const ports = await import('../../../src/renderer/shared/history/note-topic-ports')
    const readerStore = await import('../../../src/renderer/features/reader/state/reader.store')
    expect(ports.noteTopicTabInstanceId('p-1')).toBe(readerStore.useReaderStore.getState().tabs['p-1']?.instanceId)
    expect(Object.prototype.hasOwnProperty.call(window, '__synapseW2TopicHistory')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(window, '__synapseW3TopicHistory')).toBe(false)
    expect(Object.prototype.hasOwnProperty.call(window, '__synapseW5FinalizeTestHooks')).toBe(false)
  })
})

describe('幂等订退与坏桥（installTopicBusinessSurfaces）', () => {
  it('重复安装订一次、退订一次；复装不重复订阅；退后重复退订幂等', async () => {
    const { subscribeCount, unsubscribeCount } = installBridge()
    const assembly = await import('../../../src/renderer/app/topic-business-assembly')
    const lifecycle = await import('../../../src/renderer/shared/history/topic-lifecycle-client')
    assembly.installTopicBusinessSurfaces()
    assembly.installTopicBusinessSurfaces()
    expect(subscribeCount()).toBe(1)
    expect(unsubscribeCount()).toBe(0)
    lifecycle.unbindTopicLifecycleEvictions()
    expect(unsubscribeCount()).toBe(1)
    lifecycle.unbindTopicLifecycleEvictions()
    expect(unsubscribeCount()).toBe(1)
  })

  it('坏 onEvicted：装配独立失败且零安装（先完整验桥再一次安装——§3 行 64，无半装态）', async () => {
    const { subscribeCount, stub } = installBridge()
    ;(stub as unknown as Record<string, unknown>).onEvicted = undefined
    const assembly = await import('../../../src/renderer/app/topic-business-assembly')
    expect(() => assembly.installTopicBusinessSurfaces()).toThrow('课题历史隔离传输不可用')
    const ports = await import('../../../src/renderer/shared/history/note-topic-ports')
    expect(ports.noteTopicTabInstanceId('p-1')).toBeUndefined()
    expect(subscribeCount()).toBe(0)
  })

  it('必需方法缺失：装配独立失败（桥方法缺失抛，零订阅）', async () => {
    const { subscribeCount, stub } = installBridge()
    delete (stub as unknown as Record<string, unknown>).snapshot
    const assembly = await import('../../../src/renderer/app/topic-business-assembly')
    expect(() => assembly.installTopicBusinessSurfaces()).toThrow('课题历史隔离传输不可用')
    expect(subscribeCount()).toBe(0)
  })
})

describe('篡改 URL query 不能增加授权（E2 删 renderer URL 取档）', () => {
  it('注入 all/非法/关闭意图 query：真实入口零 URL 取档、零诊断、不增减桥、终态交付档', async () => {
    const { undoRolloutGets } = interceptUndoRolloutGets()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    for (const query of ['/?undoRollout=all', '/?undoRollout=not-a-tier', '/?undoRollout=off']) {
      vi.resetModules()
      const readerStore = await import('../../../src/renderer/features/reader/state/reader.store')
      readerStore.useReaderStore.setState({ tabs: { 'p-1': makeLoadingTab('p-1', undefined) } })
      const { stub } = installBridge()
      window.history.replaceState(null, '', query)
      await import('../../../src/renderer/main')
      expect(undoRolloutGets()).toBe(0)
      expect(warn).toHaveBeenCalledTimes(0) // renderer 不再输出档位诊断
      expect(window.apiHistoryIsolation).toBe(stub) // 不增减桥
      const ports = await import('../../../src/renderer/shared/history/note-topic-ports')
      expect(ports.noteTopicTabInstanceId('p-1')).toBeDefined()
      expect(DELIVERED_UNDO_ROLLOUT).toBe('lineage')
    }
    warn.mockRestore()
  })
})
