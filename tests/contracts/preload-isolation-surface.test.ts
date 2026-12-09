/**
 * W11 片 A：隔离业务桥 preload 暴露面契约（暴露矩阵＋确切方法清单）。
 *
 * 暴露门=测试构建宏＋窗口启动 argv 双条件（src/preload/index.ts）——两条件均由
 * main 侧装配决定驱动（argv 只在 main 四条件门通过时随 webPreferences 传入），
 * renderer/query 无法自造。本件逐格断言：
 * - 常规构建（宏 false）＋argv 残留 → apiHistoryIsolation 缺席（base api 原样）。
 * - 隔离构建＋argv → apiHistoryIsolation 暴露，方法=具名业务清单恰七项
 *   （start/submit/snapshot/acknowledge/cancel/scopeBoundary/onEvicted），
 *   无通用 invoke、无多无少。
 * - 隔离构建＋argv 缺席 → 缺席（argv=main 装配决定，preload 不自造）。
 * - 出站 strict schema：畸形 submit 载荷在 preload 出站口即拒（零 invoke——
 *   畸形请求不进业务写的第一道闸）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const exposed = vi.hoisted(() => new Map<string, unknown>())
const mocks = vi.hoisted(() => ({
  invoke: vi.fn<(channel: string, req: unknown) => Promise<unknown>>(),
  on: vi.fn<(channel: string, listener: (e: unknown, payload: unknown) => void) => Promise<void>>(),
  removeListener: vi.fn<(channel: string, listener: unknown) => void>()
}))
const isolationBuild = vi.hoisted(() => ({ value: true }))

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: (key: string, value: unknown): void => {
      exposed.set(key, value)
    }
  },
  ipcRenderer: mocks,
  webUtils: { getPathForFile: () => '' }
}))
vi.mock('../../src/shared/history/isolation-build', () => ({ get HISTORY_ISOLATION_BUILD() { return isolationBuild.value } }))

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
  await import('../../src/preload/index')
}

beforeEach(() => {
  savedArgv = process.argv
  isolationBuild.value = true
})

afterEach(() => {
  process.argv = savedArgv
})

describe('contracts/preload-isolation-surface —— 隔离业务桥暴露矩阵', () => {
  it('常规构建（宏 false）＋argv 残留：apiHistoryIsolation 缺席，base api 原样暴露', async () => {
    isolationBuild.value = false
    process.argv = ['electron', 'app', '--synapse-history-isolation']
    await importPreload()
    expect(exposed.has('apiHistoryIsolation')).toBe(false)
    expect(exposed.has('api')).toBe(true)
    expect(exposed.has('apiEvents')).toBe(true)
  })

  it('隔离构建＋argv：暴露恰七项具名方法（无多无少）', async () => {
    process.argv = ['electron', 'app', '--synapse-history-isolation']
    await importPreload()
    const bridge = exposed.get('apiHistoryIsolation') as Record<string, unknown> | undefined
    expect(bridge).toBeDefined()
    expect(Object.keys(bridge ?? {}).sort()).toEqual([...TOPIC_BUSINESS_METHODS].sort())
    for (const method of TOPIC_BUSINESS_METHODS) {
      expect(typeof bridge?.[method]).toBe('function')
    }
  })

  it('隔离构建＋argv 缺席：apiHistoryIsolation 缺席（argv=main 装配决定）', async () => {
    process.argv = ['electron', 'app']
    await importPreload()
    expect(exposed.has('apiHistoryIsolation')).toBe(false)
  })

  it('出站 strict schema：畸形 submit 载荷出站口即拒，零 invoke（畸形不进业务写）', async () => {
    process.argv = ['electron', 'app', '--synapse-history-isolation']
    await importPreload()
    const bridge = exposed.get('apiHistoryIsolation') as {
      submit(req: unknown): Promise<unknown>
    }
    // 出站解析在调用段同步抛（preload 堆内拒绝，零通道触达）
    expect(() => bridge.submit({ generation: 'g', request: { broken: true } })).toThrow()
    expect(mocks.invoke).not.toHaveBeenCalled()
  })

  it('具名通道出站：合法载荷按通道名透传（无通用 invoke 面）', async () => {
    process.argv = ['electron', 'app', '--synapse-history-isolation']
    await importPreload()
    const bridge = exposed.get('apiHistoryIsolation') as {
      start(): Promise<unknown>
      snapshot(req: { generation: string }): Promise<unknown>
    }
    mocks.invoke.mockResolvedValue({ ok: true, data: {} })
    await bridge.start()
    expect(mocks.invoke).toHaveBeenCalledWith('topic-history/start')
    await bridge.snapshot({ generation: 'g-1' })
    expect(mocks.invoke).toHaveBeenLastCalledWith('topic-history/snapshot', { generation: 'g-1' })
  })
})
