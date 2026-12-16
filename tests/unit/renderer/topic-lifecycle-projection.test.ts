// @vitest-environment jsdom
/**
 * G 投影缺口 renderer 侧测试：evicted 单向事件仅同代且较新才拉权威快照、
 * 投影单调 refresh、未绑定不自动 bind、常规无桥零通道、订退成对。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import type { TopicHistoryEvictedEvent, TopicHistoryIsolationApi } from '../../../src/shared/history/topic-isolation-surface'
import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests } from '../../../src/renderer/features/reader/state/reader-history-backend'
import {
  ensureTopicHistorySession,
  resetTopicHistoryClientForTests
} from '../../../src/renderer/shared/history/topic-history-client'
import {
  installTopicLifecycleEvictions,
  resetTopicLifecycleForTests,
  unbindTopicLifecycleEvictions
} from '../../../src/renderer/shared/history/topic-lifecycle-client'

const generation = 'lifecycle-gen:1'
let snapshotCalls: number[]
let evictedListener: ((event: TopicHistoryEvictedEvent) => void) | null
let currentVersion: number

function installApi(): void {
  const api: TopicHistoryIsolationApi = {
    async start() {
      return {
        ok: true as const,
        data: {
          workspaceId: 'default',
          acknowledgedRequestId: 0,
          snapshot: {
            status: 'active' as const,
            generation,
            version: currentVersion,
            past: [],
            future: [],
            currentGeneration: generation,
            currentVersion
          }
        }
      }
    },
    async submit() {
      throw new Error('本测试不提交')
    },
    async snapshot() {
      snapshotCalls.push(currentVersion)
      return {
        ok: true as const,
        data: {
          status: 'active' as const,
          generation,
          version: currentVersion,
          past: [],
          future: [],
          currentGeneration: generation,
          currentVersion
        }
      }
    },
    async acknowledge() {
      return { ok: true as const, data: { ok: true } }
    },
    async cancel() {
      throw new Error('本测试不取消')
    },
    onEvicted(listener) {
      evictedListener = listener
      return () => {
        evictedListener = null
      }
    }
  }
  window.apiHistoryIsolation = api
}

function fireEvicted(version: number, gen = generation): void {
  evictedListener?.({ generation: gen, version })
}

beforeEach(() => {
  snapshotCalls = []
  evictedListener = null
  currentVersion = 5
  resetReaderHistoryBackendForTests()
  resetTopicHistoryClientForTests()
  resetTopicLifecycleForTests()
  configureReaderHistoryBackend('reader')
  installApi()
})

afterEach(() => {
  resetTopicLifecycleForTests()
  resetTopicHistoryClientForTests()
  resetReaderHistoryBackendForTests()
  delete window.apiHistoryIsolation
})

describe('topic-lifecycle 投影缺口收口', () => {
  it('非已绑定不自动 bind：事件到达零拉取', async () => {
    installTopicLifecycleEvictions()
    fireEvicted(6)
    await Promise.resolve()
    expect(snapshotCalls).toEqual([])
  })

  it('迟到/异代事件不触发拉取', async () => {
    await ensureTopicHistorySession()
    installTopicLifecycleEvictions()
    fireEvicted(4)
    fireEvicted(99, 'other-gen:1')
    await Promise.resolve()
    expect(snapshotCalls).toEqual([])
  })

  it('丢事件后重读：同代较新事件拉权威快照，投影单调 refresh', async () => {
    await ensureTopicHistorySession()
    installTopicLifecycleEvictions()
    currentVersion = 7
    fireEvicted(6)
    await Promise.resolve()
    await Promise.resolve()
    expect(snapshotCalls).toEqual([7])
    const session = await ensureTopicHistorySession()
    expect(session.projection.snapshot?.version).toBe(7)
    // 重复/回退事件不再拉取（单调）
    fireEvicted(6)
    await Promise.resolve()
    expect(snapshotCalls).toEqual([7])
  })

  it('桥缺席安装：明确抛（W12-E2 02a——静默零订阅退役），零订阅零拉取', () => {
    delete window.apiHistoryIsolation
    expect(() => installTopicLifecycleEvictions()).toThrow('课题历史隔离传输不可用')
    expect(evictedListener).toBeNull()
  })

  it('onEvicted 缺席/非函数：安装抛（缺桥/缺口不能静默 return）', () => {
    delete (window.apiHistoryIsolation as unknown as Record<string, unknown>).onEvicted
    expect(() => installTopicLifecycleEvictions()).toThrow('课题历史隔离传输不可用')
    ;(window.apiHistoryIsolation as unknown as Record<string, unknown>).onEvicted = 'nope'
    expect(() => installTopicLifecycleEvictions()).toThrow('课题历史隔离传输不可用')
    expect(evictedListener).toBeNull()
  })

  it('恢复完整桥后幂等订退；退订成对、退后事件零拉取', async () => {
    installApi()
    await ensureTopicHistorySession()
    installTopicLifecycleEvictions()
    installTopicLifecycleEvictions() // 幂等：重复安装不重复订阅
    expect(evictedListener).not.toBeNull()
    unbindTopicLifecycleEvictions()
    expect(evictedListener).toBeNull()
    unbindTopicLifecycleEvictions() // 幂等退订
    expect(evictedListener).toBeNull()
    installTopicLifecycleEvictions()
    currentVersion = 6
    fireEvicted(6)
    await Promise.resolve()
    await Promise.resolve()
    expect(snapshotCalls).toEqual([6])
    unbindTopicLifecycleEvictions()
    currentVersion = 7
    fireEvicted(7)
    await Promise.resolve()
    expect(snapshotCalls).toEqual([6]) // 退订后零拉取
  })
})
