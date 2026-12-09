// @vitest-environment jsdom
/**
 * W11 片 A（常规构建档，文件级 vi.mock 一文件一档位：HISTORY_ISOLATION_BUILD=false
 * ——与真实常规构建同形）。锁面：
 *
 * - 真常规态（无桥）：业务装配单件静默零安装、测试驱动/W5 钩子零安装——常规
 *   包零驱动负证。
 * - 解耦锚：业务装配单件不读测试构建开关——桥在场＋backend reader 时总评 tab
 *   实例桥照常安装，而测试全局命令对象仍被测试开关挡住（混档格在真实构建不
 *   可达：桥在场⟹同束构建宏为真；本格锁「业务面不因测试开关缺席而缺席」）。
 * - 两端不同档=装配失败：evicted 订阅安装遇「桥在场但测试开关缺席」直接抛
 *   「课题历史隔离传输不可用」，不在同一会话试另一写路（fail-fast 合约）。
 * - 篡改 URL query 不能增加授权：query 非 IPC 授权——越上限/非法值解析恒回
 *   reader/off，renderer 不存在 query 自升档路径。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: false }))
import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import { makeLoadingTab } from '../../../src/renderer/features/reader/state/tab-state'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import {
  installTopicHistoryIsolationCommands
} from '../../../src/renderer/features/reader/state/topic-isolation-commands'
import { installLineageTopicHistoryCommands } from '../../../src/renderer/features/lineage/topic-isolation-commands'
import { installW5FinalizeTestHooks } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { installTopicBusinessSurfaces } from '../../../src/renderer/app/topic-business-assembly'
import {
  installNoteTopicBridgeFromAssembly,
  resetNoteTopicBridgeForTests
} from '../../../src/renderer/features/reader/state/note-topic-bridge-assembly'
import { noteTopicTabInstanceId } from '../../../src/renderer/shared/history/note-topic-ports'
import {
  unbindTopicLifecycleEvictions,
  resetTopicLifecycleForTests
} from '../../../src/renderer/shared/history/topic-lifecycle-client'
import { resolveStartupUndoRollout } from '../../../src/shared/undo-rollout'
import { commitReaderScopeClosedInstance, resetTopicScopeBoundaryForTests } from '../../../src/renderer/shared/history/topic-scope-boundary'

function installBridge(): void {
  window.apiHistoryIsolation = {
    start: async () => { throw new Error('本件不触 start') },
    submit: async () => { throw new Error('本件不触 submit') },
    snapshot: async () => { throw new Error('本件不触 snapshot') },
    acknowledge: async () => { throw new Error('本件不触 acknowledge') },
    cancel: async () => { throw new Error('本件不触 cancel') },
    scopeBoundary: async () => { throw new Error('本件不触 scopeBoundary') },
    onEvicted: () => () => undefined
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
}

beforeEach(() => {
  resetNoteTopicBridgeForTests()
  resetTopicScopeBoundaryForTests()
  resetTopicLifecycleForTests()
  resetReaderHistoryBackendForTests()
  configureReaderHistoryBackend('reader')
  delete window.apiHistoryIsolation
  delete window.__synapseW2TopicHistory
  delete window.__synapseW3TopicHistory
  delete (window as unknown as Record<string, unknown>).__synapseW5FinalizeTestHooks
  useReaderStore.setState({ tabs: { 'p-1': makeLoadingTab('p-1', undefined) } })
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  unbindTopicLifecycleEvictions()
  resetNoteTopicBridgeForTests()
  resetTopicScopeBoundaryForTests()
  resetTopicLifecycleForTests()
  resetReaderHistoryBackendForTests()
  delete window.apiHistoryIsolation
  delete window.__synapseW2TopicHistory
  delete window.__synapseW3TopicHistory
  delete (window as unknown as Record<string, unknown>).__synapseW5FinalizeTestHooks
  useReaderStore.setState({ tabs: {} })
  window.history.replaceState(null, '', '/')
})

describe('真常规态（无桥）：零业务面零驱动', () => {
  it('业务装配单件静默零安装零抛错；测试驱动/W5 钩子零安装', () => {
    expect(() => installTopicBusinessSurfaces()).not.toThrow()
    expect(noteTopicTabInstanceId('p-1')).toBeUndefined()
    installTopicHistoryIsolationCommands()
    installLineageTopicHistoryCommands()
    installW5FinalizeTestHooks()
    expect(window.__synapseW2TopicHistory).toBeUndefined()
    expect(window.__synapseW3TopicHistory).toBeUndefined()
    expect((window as unknown as Record<string, unknown>).__synapseW5FinalizeTestHooks).toBeUndefined()
  })

  it('scopeBoundary 无桥提交：failed isolation-unavailable（常规根零通道）', async () => {
    const outcome = await commitReaderScopeClosedInstance({
      workspaceId: 'default',
      sessionGeneration: 'gen-w11a:1',
      paperId: 'p-1',
      closedInstance: 'inst-1'
    })
    expect(outcome).toEqual({ phase: 'failed', reason: 'isolation-unavailable' })
  })
})

describe('解耦锚：业务面不读测试构建开关', () => {
  it('桥在场＋backend reader：业务单件照常安装总评桥；测试开关仍挡住 W2/W3 驱动', () => {
    installBridge()
    installNoteTopicBridgeFromAssembly()
    expect(noteTopicTabInstanceId('p-1')).toBe(useReaderStore.getState().tabs['p-1']?.instanceId)
    installTopicHistoryIsolationCommands()
    installLineageTopicHistoryCommands()
    expect(window.__synapseW2TopicHistory).toBeUndefined()
    expect(window.__synapseW3TopicHistory).toBeUndefined()
  })

  it('两端不同档（桥在场但测试开关缺席）：evicted 安装抛装配失败，不试另一写路', () => {
    installBridge()
    expect(() => installTopicBusinessSurfaces()).toThrow('课题历史隔离传输不可用')
    // 总评桥先于 evicted 安装（已装）；订阅面保持未装（拒用不完整能力）
    expect(noteTopicTabInstanceId('p-1')).toBeDefined()
    unbindTopicLifecycleEvictions()
  })

  it('backend off：桥在场亦不装业务桥（档位驱动，非桥存在性驱动）', () => {
    installBridge()
    configureReaderHistoryBackend('off')
    installNoteTopicBridgeFromAssembly()
    expect(noteTopicTabInstanceId('p-1')).toBeUndefined()
  })
})

describe('篡改 URL query 不能增加授权（query 非 IPC 授权）', () => {
  it('越上限值（undoRollout=all）解析恒回 reader＋诊断；非法值回 off', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    window.history.replaceState(null, '', '/?undoRollout=all')
    const over = resolveStartupUndoRollout(window.location.search)
    expect(over.rollout).toBe('reader')
    expect(over.diagnostic).not.toBeNull()
    window.history.replaceState(null, '', '/?undoRollout=not-a-tier')
    const illegal = resolveStartupUndoRollout(window.location.search)
    expect(illegal.rollout).toBe('off')
    expect(illegal.diagnostic).not.toBeNull()
    expect(warn).toHaveBeenCalledTimes(0) // 解析不打印；打印责任在装配点
    warn.mockRestore()
  })

  it('query 注 off：桥在场亦零业务桥零驱动（档位来自 main 已解析值）', () => {
    installBridge()
    window.history.replaceState(null, '', '/?undoRollout=off')
    configureReaderHistoryBackend(resolveStartupUndoRollout(window.location.search).rollout)
    installTopicBusinessSurfaces()
    installTopicHistoryIsolationCommands()
    expect(noteTopicTabInstanceId('p-1')).toBeUndefined()
    expect(window.__synapseW2TopicHistory).toBeUndefined()
  })
})
