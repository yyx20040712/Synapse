// @vitest-environment jsdom
/**
 * W11 片 A（隔离构建档，文件级 vi.mock 一文件一档位：HISTORY_ISOLATION_BUILD=true）：
 * 课题业务面（总评 tab 实例桥＋evicted 单向事件）由业务装配态驱动，与测试全局
 * 命令对象（__synapseW2/W3TopicHistory、W5 hooks）分离——后者继续留在测试构建
 * 开关后（T 片退役，本片只锁「同处一个安装函数」的耦合已解）。
 *
 * 本件锁面（隔离档正格）：
 * - 业务装配单件安装总评 tab 实例桥：桥缺席/backend off=不装（fail-closed 零行为）。
 * - W2 测试驱动安装不再附带业务桥（装驱动≠装业务桥——解耦单点证词）。
 * - W3/W5 驱动安装面原样（测试开关不动）。
 * - scopeBoundary 业务门：桥缺席=failed isolation-unavailable，零通道零触达。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import { makeLoadingTab } from '../../../src/renderer/features/reader/state/tab-state'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import {
  installTopicHistoryIsolationCommands
} from '../../../src/renderer/features/reader/state/topic-isolation-commands'
import { installLineageTopicHistoryCommands } from '../../../src/renderer/features/lineage/topic-isolation-commands'
import { installW5FinalizeTestHooks } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import {
  installNoteTopicBridgeFromAssembly,
  resetNoteTopicBridgeForTests
} from '../../../src/renderer/features/reader/state/note-topic-bridge-assembly'
import { noteTopicTabInstanceId } from '../../../src/renderer/shared/history/note-topic-ports'
import { commitReaderScopeClosedInstance, resetTopicScopeBoundaryForTests } from '../../../src/renderer/shared/history/topic-scope-boundary'

let scopeBoundaryCalls = 0

function installBridge(): void {
  window.apiHistoryIsolation = {
    start: async () => { throw new Error('本件不触 start') },
    submit: async () => { throw new Error('本件不触 submit') },
    snapshot: async () => { throw new Error('本件不触 snapshot') },
    acknowledge: async () => { throw new Error('本件不触 acknowledge') },
    cancel: async () => { throw new Error('本件不触 cancel') },
    scopeBoundary: async () => { scopeBoundaryCalls += 1; throw new Error('桥缺席格不得触达') },
    onEvicted: () => () => undefined
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
}

beforeEach(() => {
  scopeBoundaryCalls = 0
  resetNoteTopicBridgeForTests()
  resetTopicScopeBoundaryForTests()
  resetReaderHistoryBackendForTests()
  configureReaderHistoryBackend('reader')
  delete window.apiHistoryIsolation
  delete window.__synapseW2TopicHistory
  delete window.__synapseW3TopicHistory
  delete (window as unknown as Record<string, unknown>).__synapseW5FinalizeTestHooks
  useReaderStore.setState({ tabs: { 'p-1': makeLoadingTab('p-1', undefined) } })
})

afterEach(() => {
  resetNoteTopicBridgeForTests()
  resetTopicScopeBoundaryForTests()
  resetReaderHistoryBackendForTests()
  delete window.apiHistoryIsolation
  delete window.__synapseW2TopicHistory
  delete window.__synapseW3TopicHistory
  delete (window as unknown as Record<string, unknown>).__synapseW5FinalizeTestHooks
  useReaderStore.setState({ tabs: {} })
})

describe('业务装配单件：总评 tab 实例桥（隔离档正格）', () => {
  it('业务桥在场＋backend reader：安装成功，tab 实例经组合端口可读', () => {
    installBridge()
    installNoteTopicBridgeFromAssembly()
    expect(noteTopicTabInstanceId('p-1')).toBe(useReaderStore.getState().tabs['p-1']?.instanceId)
  })

  it('桥缺席：不装（fail-closed——noteTopicTabInstanceId 恒 undefined）', () => {
    installNoteTopicBridgeFromAssembly()
    expect(noteTopicTabInstanceId('p-1')).toBeUndefined()
  })

  it('backend off（显式 off 档）：桥在场亦不装', () => {
    installBridge()
    configureReaderHistoryBackend('off')
    installNoteTopicBridgeFromAssembly()
    expect(noteTopicTabInstanceId('p-1')).toBeUndefined()
  })
})

describe('测试驱动与业务桥解耦（隔离档）', () => {
  it('W2 驱动安装只装驱动：__synapseW2TopicHistory 在场而业务桥不随装', () => {
    installBridge()
    installTopicHistoryIsolationCommands()
    expect(window.__synapseW2TopicHistory).toBeDefined()
    expect(typeof window.__synapseW2TopicHistory?.undo).toBe('function')
    expect(typeof window.__synapseW2TopicHistory?.redo).toBe('function')
    // 解耦单点证词：驱动安装不再附带总评 tab 实例桥
    expect(noteTopicTabInstanceId('p-1')).toBeUndefined()
  })

  it('W3/W5 测试驱动安装面原样（测试开关不动）', () => {
    installBridge()
    installLineageTopicHistoryCommands()
    installW5FinalizeTestHooks()
    expect(window.__synapseW3TopicHistory).toBeDefined()
    expect(typeof window.__synapseW3TopicHistory?.undo).toBe('function')
    expect((window as unknown as Record<string, unknown>).__synapseW5FinalizeTestHooks).toBeDefined()
  })
})

describe('scopeBoundary 业务门（桥缺席=零通道）', () => {
  it('桥缺席提交：failed isolation-unavailable，零桥触达（畸形/缺席不进业务写）', async () => {
    const outcome = await commitReaderScopeClosedInstance({
      workspaceId: 'default',
      sessionGeneration: 'gen-w11a:1',
      paperId: 'p-1',
      closedInstance: 'inst-1'
    })
    expect(outcome).toEqual({ phase: 'failed', reason: 'isolation-unavailable' })
    expect(scopeBoundaryCalls).toBe(0)
  })
})
