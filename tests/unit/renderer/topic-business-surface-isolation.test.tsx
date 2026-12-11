// @vitest-environment jsdom
/**
 * W11 片 A（隔离构建档，文件级 vi.mock 一文件一档位：HISTORY_ISOLATION_BUILD=true）：
 * 课题业务面（总评 tab 实例桥＋evicted 单向事件）由业务装配态驱动，与测试全局
 * 命令对象分离——[W11-T] W2 驱动随消费者清零退役（本件锁其真实装配后缺席）；
 * W3/W5 驱动继续留在测试构建开关后（W3 保留、W5 归后续片）。
 *
 * 本件锁面（隔离档正格）：
 * - 业务装配单件安装总评 tab 实例桥：桥缺席/backend off=不装（fail-closed 零行为）。
 * - [W11-T] W2 测试驱动已退役：缺席锁接入实际装配路径——main.tsx 顶层组合根
 *   在本测试世界真实执行后的窗口表面（回炉 B4：不再以手工枚举 W3/W5 安装器
 *   拼盘作负证；恢复旧 W2 接线的组合根在该序列下即红）。
 * - W3/W5 驱动安装面原样（测试开关不动；残余安装器单独调用不附带业务桥）。
 * - scopeBoundary 业务门：桥缺席=failed isolation-unavailable，零通道零触达。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
// [W11-T 回炉 B4] 真实组合根执行面：main.tsx 顶层装配序列在本测试世界真实运行。
// 下述三者为窗口表面无关的 UI 叶（视图树/读书回放/退出握手桥）——整 mock，
// 安装序列仍为生产逐位（configure→业务单件→W3→W5）。
vi.mock('../../../src/renderer/app/App', () => ({ App: () => null }))
vi.mock('../../../src/renderer/features/reader/time/reading-time-setup', () => ({
  getReaderOutbox: () => ({ replayOnStart: async () => undefined })
}))
vi.mock('../../../src/renderer/app/quit-flush-bridge', () => ({ installQuitFlushBridge: () => () => undefined }))
import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests } from '../../../src/renderer/shared/history/reader-history-backend'
import { makeLoadingTab } from '../../../src/renderer/features/reader/state/tab-state'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { installLineageTopicHistoryCommands } from '../../../src/renderer/features/lineage/topic-isolation-commands'
import { installW5FinalizeTestHooks } from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import {
  installNoteTopicBridgeFromAssembly,
  resetNoteTopicBridgeForTests
} from '../../../src/renderer/features/reader/state/note-topic-bridge-assembly'
import { noteTopicTabInstanceId } from '../../../src/renderer/shared/history/note-topic-ports'
import {
  unbindTopicLifecycleEvictions,
  resetTopicLifecycleForTests
} from '../../../src/renderer/shared/history/topic-lifecycle-client'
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
  resetTopicLifecycleForTests()
  resetReaderHistoryBackendForTests()
  configureReaderHistoryBackend('reader')
  delete window.apiHistoryIsolation
  delete window.__synapseW3TopicHistory
  delete (window as unknown as Record<string, unknown>).__synapseW5FinalizeTestHooks
  useReaderStore.setState({ tabs: { 'p-1': makeLoadingTab('p-1', undefined) } })
  // main.tsx 组合根挂载点（动态 import 前必须在场）
  if (document.getElementById('root') === null) {
    const rootEl = document.createElement('div')
    rootEl.id = 'root'
    document.body.appendChild(rootEl)
  }
})

afterEach(() => {
  unbindTopicLifecycleEvictions()
  resetNoteTopicBridgeForTests()
  resetTopicScopeBoundaryForTests()
  resetTopicLifecycleForTests()
  resetReaderHistoryBackendForTests()
  delete window.apiHistoryIsolation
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
  it('[W11-T] W2 真实启动装配序列后缺席（main.tsx 实际组合根执行）', async () => {
    installBridge()
    // main.tsx 顶层装配序列真实执行（configure→业务单件→残余 W3/W5；App/读书
    // 回放/退出桥为 UI 叶 mock，安装面为生产逐位）。恢复旧 W2 接线的组合根在
    // 本序列下即红——absence-old 判别面；非 delete 后 undefined、非手工安装
    // 器拼盘。
    await import('../../../src/renderer/main')
    expect(Object.prototype.hasOwnProperty.call(window, '__synapseW2TopicHistory')).toBe(false)
    expect(window.__synapseW3TopicHistory).toBeDefined()
    expect(typeof window.__synapseW3TopicHistory?.undo).toBe('function')
    expect((window as unknown as Record<string, unknown>).__synapseW5FinalizeTestHooks).toBeDefined()
    // 业务桥由组合根内业务装配单件安装（桥在场即装——残余驱动不另行附带）
    expect(noteTopicTabInstanceId('p-1')).toBe(useReaderStore.getState().tabs['p-1']?.instanceId)
  })

  it('W3/W5 测试驱动安装面原样（测试开关不动）', () => {
    installBridge()
    installLineageTopicHistoryCommands()
    installW5FinalizeTestHooks()
    expect(window.__synapseW3TopicHistory).toBeDefined()
    expect(typeof window.__synapseW3TopicHistory?.undo).toBe('function')
    expect((window as unknown as Record<string, unknown>).__synapseW5FinalizeTestHooks).toBeDefined()
    // 解耦单点证词保有：残余驱动安装器单独调用不附带总评 tab 实例桥（只由
    // 业务装配单件装——组合根序列格已锁其在场形态）
    expect(noteTopicTabInstanceId('p-1')).toBeUndefined()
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
