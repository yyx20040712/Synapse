import { beforeEach, describe, expect, it, vi } from 'vitest'
import { API_SURFACE, EVENT_CHANNELS, PRELOAD_HIDDEN_METHODS } from '../../src/shared/ipc/api-surface'

/**
 * preload 暴露面对账（src/preload/index.ts 头部规约指定的契约测试）。
 * preload/index.ts 用双重类型断言把运行时对象交给 PreloadApi——类型层对不上
 * 编译器管不到，因此必须在运行时断言：window 上暴露的 api/apiEvents 与
 * API_SURFACE 接线表逐域逐方法一致（无多无少、通道名正确、请求透传）。
 * preload 属已完成基建（不在工单守卫范围），本组测试立即生效，不做延期。
 */
const exposed = vi.hoisted(() => new Map<string, unknown>())
const mocks = vi.hoisted(() => ({
  invoke: vi.fn<(channel: string, req: unknown) => Promise<unknown>>(),
  on: vi.fn<(channel: string, listener: (e: unknown, payload: unknown) => void) => void>(),
  removeListener: vi.fn<(channel: string, listener: unknown) => void>()
}))

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: (key: string, value: unknown): void => {
      exposed.set(key, value)
    }
  },
  ipcRenderer: mocks
}))

await import('../../src/preload/index')

type ApiShape = Record<string, Record<string, (req: unknown) => Promise<unknown>>>

function exposedApi(): ApiShape {
  const api = exposed.get('api')
  if (typeof api !== 'object' || api === null) throw new Error('window.api 未暴露')
  return api as ApiShape
}

describe('contracts/preload-surface —— 运行时暴露面与接线表一致', () => {
  beforeEach(() => {
    mocks.invoke.mockClear()
    mocks.on.mockClear()
    mocks.removeListener.mockClear()
  })

  it('window 暴露 api、apiDrag、apiEvents 与 apiHistoryIsolation 四个键（无额外泄漏面）', () => {
    expect([...exposed.keys()].sort()).toEqual(['api', 'apiDrag', 'apiEvents', 'apiHistoryIsolation'])
  })

  it('api 暴露面与 API_SURFACE 减 PRELOAD_HIDDEN_METHODS 一致（隐藏通道不上桥）', () => {
    const api = exposedApi()
    const hidden = PRELOAD_HIDDEN_METHODS as Record<string, readonly string[]>
    expect(Object.keys(api).sort()).toEqual(Object.keys(API_SURFACE).sort())
    for (const [domain, methods] of Object.entries(API_SURFACE)) {
      const expected = Object.keys(methods).filter((m) => !(hidden[domain] ?? []).includes(m))
      expect(
        Object.keys(api[domain] ?? {}).sort(),
        `域 ${domain} 的方法集与接线表减隐藏面不一致`
      ).toEqual(expected.sort())
    }
  })

  it('notes 域实际暴露键=get/save（独立总评删除入口已退役——remove 回归桥面即红）', () => {
    expect(Object.keys(exposedApi().notes ?? {}).sort()).toEqual(['get', 'save'])
  })

  it('每个方法按接线表通道转发且请求原样透传（全量对账，非抽样；隐藏面除外）', () => {
    const api = exposedApi()
    const hidden = PRELOAD_HIDDEN_METHODS as Record<string, readonly string[]>
    for (const [domain, methods] of Object.entries(API_SURFACE)) {
      for (const [method, ep] of Object.entries(methods)) {
        if ((hidden[domain] ?? []).includes(method)) continue
        const fn = api[domain]?.[method]
        if (typeof fn !== 'function') throw new Error(`api.${domain}.${method} 不是函数`)
        const probe = { __probe: `${domain}.${method}` }
        void fn(probe)
        expect(
          mocks.invoke,
          `api.${domain}.${method} 应转发到通道 ${ep.channel}`
        ).toHaveBeenLastCalledWith(ep.channel, probe)
      }
    }
  })

  // [T6.1-A 2026-12-16] 新通道具名透传专项锚（泛用例之外的具名点检——通道名/载荷
  // 原样转发一次实测，防泛化遍历静默漏项）。
  it('workspaces.folderContext 具名透传：按接线表通道转发且请求原样透传', () => {
    const fn = exposedApi().workspaces?.folderContext
    if (typeof fn !== 'function') throw new Error('api.workspaces.folderContext 不是函数')
    const probe = { kind: 'resolve', workspaceId: 'default' }
    void fn(probe)
    expect(mocks.invoke).toHaveBeenLastCalledWith('workspaces/folder-context', probe)
  })

  it('workspaces.folderWork 只透传一次查询，不代发选夹或历史命令', () => {
    const query = exposedApi().workspaces?.folderWork
    expect(typeof query).toBe('function')
    const probe = {
      expected: { workspaceId: 'w', generation: 'g', folderId: 'a', folderEpoch: 3 },
      target: { targetFolderId: 'b', paperId: 'p' }
    }
    void query!(probe)
    expect(mocks.invoke.mock.calls).toEqual([['workspaces/folder-work', probe]])
  })

  it('apiDrag 形状：仅 importDropped 单方法（拖拽桥单口——File→路径解析唯一途径）', () => {
    const drag = exposed.get('apiDrag')
    if (typeof drag !== 'object' || drag === null) throw new Error('window.apiDrag 未暴露')
    expect(Object.keys(drag).sort()).toEqual(['importDropped'])
    expect(typeof (drag as { importDropped: unknown }).importDropped).toBe('function')
  })

  it('事件桥：订阅接线表事件通道并透传 payload，退订函数移除同一监听', () => {
    const events = exposed.get('apiEvents') as {
      onImportProgress(cb: (e: unknown) => void): () => void
    }
    let fire: ((payload: unknown) => void) | undefined
    mocks.on.mockImplementation((_channel, listener) => {
      fire = (payload: unknown) => listener(undefined, payload)
    })
    const received: unknown[] = []
    const off = events.onImportProgress((e) => received.push(e))

    expect(mocks.on).toHaveBeenCalledTimes(1)
    expect(mocks.on).toHaveBeenCalledWith(EVENT_CHANNELS.importProgress, expect.any(Function))
    // [SR-IPC-10 主控裁决 A 案] 样例载荷勘正：旧样例 {phase,done,total} 系 F-D4
    // （sessionId 强制）前的陈旧形态，旧纯透传不校验故绿；接收侧 safeParse 兜底落地
    // 后按 importProgressEventSchema 合法载荷取样（用例意图=桥形态检查，名不变）。
    fire?.({ phase: 'extracting', current: 1, total: 3, fileName: 'demo.pdf', sessionId: 'sess-1' })
    expect(received).toEqual([
      { phase: 'extracting', current: 1, total: 3, fileName: 'demo.pdf', sessionId: 'sess-1' }
    ])

    off()
    expect(mocks.removeListener).toHaveBeenCalledWith(
      EVENT_CHANNELS.importProgress,
      expect.any(Function)
    )
  })

  it('事件桥 onWindowState：订阅 windowState 通道透传 payload，退订移除同一监听（R2-SH3 增量）', () => {
    const events = exposed.get('apiEvents') as {
      onWindowState(cb: (e: unknown) => void): () => void
    }
    let fire: ((payload: unknown) => void) | undefined
    mocks.on.mockImplementation((_channel, listener) => {
      fire = (payload: unknown) => listener(undefined, payload)
    })
    const received: unknown[] = []
    const off = events.onWindowState((e) => received.push(e))

    expect(mocks.on).toHaveBeenCalledTimes(1)
    expect(mocks.on).toHaveBeenCalledWith(EVENT_CHANNELS.windowState, expect.any(Function))
    fire?.({ maximized: true })
    expect(received).toEqual([{ maximized: true }])

    off()
    expect(mocks.removeListener).toHaveBeenCalledWith(
      EVENT_CHANNELS.windowState,
      expect.any(Function)
    )
  })
})

/**
 * 已退役恢复副本域（recovery）的独立负锚——硬写字面量，不取接线表。上方对账组的期望值
 * 出自 API_SURFACE，与 preload 同源；接线表删域前本组两例红（红因=旧域仍在），删域后绿。
 */
const RETIRED_DOMAIN = 'recovery'
const RETIRED_CHANNEL_PREFIX = 'recovery/'

describe('contracts/preload-surface —— 已退役 recovery 域独立负锚（硬写字面量，不取接线表）', () => {
  beforeEach(() => {
    mocks.invoke.mockClear()
  })

  it('window.api 不暴露 recovery 域（自有与继承）', () => {
    expect(RETIRED_DOMAIN in exposedApi(), 'window.api 不得持有 recovery 域键').toBe(false)
  })

  it('主桥各域方法逐一 await 调用：实际 invoke 零 recovery/ 前缀通道，相邻通道仍被 invoke', async () => {
    const api = exposedApi()
    for (const methods of Object.values(api)) {
      for (const fn of Object.values(methods)) {
        await fn({ __probe: 'retired-domain-anchor' })
      }
    }
    const channels = mocks.invoke.mock.calls.map(([channel]) => channel)
    expect(channels.length, '正控：主桥方法须产生 invoke').toBeGreaterThan(0)
    for (const alive of ['lineage/graph', 'snapshot/export-to-file', 'workspaces/switch']) {
      expect(channels.includes(alive), `正控：相邻通道 ${alive} 应仍被 invoke`).toBe(true)
    }
    const retired = channels.filter((channel) => channel.startsWith(RETIRED_CHANNEL_PREFIX))
    expect(retired.length, `仍有主桥方法向已退役通道发起 invoke：${[...new Set(retired)].join(', ')}`).toBe(0)
  })
})
