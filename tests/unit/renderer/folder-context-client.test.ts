// @vitest-environment jsdom
/**
 * [T6.1-A] workspaces.folderContext 严格客户端行为测试（工单 F-FOLDERFLOW-01）。
 *
 * 实桥形态：window.api.workspaces.folderContext 按 result 回包可编程——
 * 覆盖合法往返（出站载荷=解析后 Req、返回严格解析）、错包拒绝（课题/代/目标/
 * 序号不符、错形成功包、拒绝包、桥缺失）、已绑定历史代比对（peek 会话在绑
 * 与未绑两态）。桥缺失、拒绝、错形一律抛错，不得猜主图。
 *
 * 装入次序：client.ts 在模块顶层捕获 window.api——被测件与其依赖（课题历史
 * 客户端）均在注入桩后动态导入，避免静态导入抢先求值拿到空桥。
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { FolderContext, FolderContextSelectRequest } from '../../../src/shared/history/folder-context'
import type { TopicHistoryIsolationApi } from '../../../src/shared/history/topic-isolation-surface'

import type {
  requestFolderContext,
  readFolderWork,
  resolveActiveFolderContext,
  selectActiveFolderContext
} from '../../../src/renderer/shared/folder-context-client'
import type {
  ensureTopicHistorySession,
  resetTopicHistoryClientForTests
} from '../../../src/renderer/shared/history/topic-history-client'

const MAIN = '__main__'
const W1 = 'ws-甲'
const GEN = 'gen:1'

const bridgeState: {
  calls: Array<{ req: unknown }>
  respond: (req: unknown) => Promise<unknown>
} = {
  calls: [],
  respond: async () => {
    throw new Error('测试未设置回包')
  }
}

/** 桥桩对象恒同一实例（client 模块顶层捕获 window.api——重建对象=拿到旧引用） */
type Query = (req: unknown) => Promise<unknown>
const bridgeStub: { workspaces: { folderContext?: Query; folderWork?: Query } } = { workspaces: {} }

function installBridge(): void {
  bridgeStub.workspaces.folderContext = (req: unknown) => {
    bridgeState.calls.push({ req })
    return bridgeState.respond(req)
  }
}

let client: {
  resolveActiveFolderContext: typeof resolveActiveFolderContext
  selectActiveFolderContext: typeof selectActiveFolderContext
  requestFolderContext: typeof requestFolderContext
  readFolderWork: typeof readFolderWork
}
let ensureSession: typeof ensureTopicHistorySession
let resetHistory: typeof resetTopicHistoryClientForTests

beforeAll(async () => {
  // window.api 必须先于 client 模块求值注入（client.ts 在模块顶层捕获 window.api）
  ;(window as unknown as { api?: unknown }).api = bridgeStub
  installBridge()
  const loaded = await import('../../../src/renderer/shared/folder-context-client')
  client = loaded
  const historyModule = await import('../../../src/renderer/shared/history/topic-history-client')
  ensureSession = historyModule.ensureTopicHistorySession
  resetHistory = historyModule.resetTopicHistoryClientForTests
})

afterEach(() => {
  bridgeState.calls.length = 0
  bridgeState.respond = async () => {
    throw new Error('测试未设置回包')
  }
  resetHistory()
  delete (window as unknown as { apiHistoryIsolation?: unknown }).apiHistoryIsolation
})

function ctx(folderId: string, folderEpoch: number, overrides?: Partial<FolderContext>): FolderContext {
  return { workspaceId: W1, generation: GEN, folderId, folderEpoch, ...overrides }
}
function selectReq(expected: FolderContext, targetFolderId: string, paperId?: string): FolderContextSelectRequest {
  return { kind: 'select', expected, targetFolderId, ...(paperId === undefined ? {} : { paperId }) }
}
function respondOk(data: FolderContext | Record<string, unknown>): void {
  bridgeState.respond = async () => ({ ok: true as const, data })
}

describe('folder-context-client —— 合法往返', () => {
  it('resolve：返回严格解析的 C，出站载荷=解析后 Req（恰一次调用）', async () => {
    respondOk(ctx(MAIN, 0))
    const c = await client.resolveActiveFolderContext(W1)
    expect(c).toEqual(ctx(MAIN, 0))
    expect(bridgeState.calls).toEqual([{ req: { kind: 'resolve', workspaceId: W1 } }])
  })

  it('select 真实切夹：回包序号=expected+1 放行；同夹重选=原序号放行', async () => {
    const expected = ctx('f-a', 1)
    respondOk(ctx('f-b', 2))
    await expect(client.selectActiveFolderContext(selectReq(expected, 'f-b'))).resolves.toEqual(ctx('f-b', 2))
    expect(bridgeState.calls[0]?.req).toEqual(selectReq(expected, 'f-b'))
    bridgeState.calls.length = 0
    respondOk(ctx('f-b', 2))
    await expect(client.selectActiveFolderContext(selectReq(expected, 'f-b', 'p-1'))).resolves.toMatchObject({
      folderEpoch: 2
    })
    expect(bridgeState.calls[0]?.req).toEqual(selectReq(expected, 'f-b', 'p-1'))
    bridgeState.calls.length = 0
    respondOk(ctx('f-b', 2))
    await expect(client.selectActiveFolderContext(selectReq(ctx('f-b', 2), 'f-b'))).resolves.toMatchObject({
      folderEpoch: 2
    })
  })
})

describe('folder-context-client —— 错包拒绝（不猜主图、不采用）', () => {
  it('返回课题与请求不符=抛错', async () => {
    respondOk(ctx(MAIN, 0, { workspaceId: 'ws-乙' }))
    await expect(client.resolveActiveFolderContext(W1)).rejects.toThrow('课题与请求不符')
  })

  it('select 返回代与 expected 不符=抛错；目标夹不符=抛错；序号不符=抛错', async () => {
    const expected = ctx('f-a', 1)
    respondOk(ctx('f-b', 2, { generation: 'gen:2' }))
    await expect(client.selectActiveFolderContext(selectReq(expected, 'f-b'))).rejects.toThrow('会话代与请求不符')
    respondOk(ctx('f-a', 2))
    await expect(client.selectActiveFolderContext(selectReq(expected, 'f-b'))).rejects.toThrow('返回夹与目标不符')
    respondOk(ctx('f-b', 3))
    await expect(client.selectActiveFolderContext(selectReq(expected, 'f-b'))).rejects.toThrow('切夹序号与预期不符')
    // 同夹重选却返回 +1——序号不符
    respondOk(ctx('f-b', 3))
    await expect(client.selectActiveFolderContext(selectReq(ctx('f-b', 2), 'f-b'))).rejects.toThrow('切夹序号与预期不符')
    expect(bridgeState.calls).toHaveLength(4)
  })

  it('坏成功包（错形）=严格解析抛错：额外键/缺字段', async () => {
    respondOk({ ...ctx(MAIN, 0), extra: 1 })
    await expect(client.resolveActiveFolderContext(W1)).rejects.toThrow()
    respondOk({ workspaceId: W1, generation: GEN, folderId: MAIN })
    await expect(client.resolveActiveFolderContext(W1)).rejects.toThrow()
  })

  it('拒绝包=ApiClientError 透传（code/message 不改写、不重试）', async () => {
    bridgeState.respond = async () => ({
      ok: false as const,
      error: { code: 'CONFLICT', message: '选择过期：切夹序号已推进（旧意图不可复用）' }
    })
    await expect(client.selectActiveFolderContext(selectReq(ctx('f-a', 0), 'f-b'))).rejects.toMatchObject({
      name: 'ApiClientError',
      code: 'CONFLICT',
      message: '选择过期：切夹序号已推进（旧意图不可复用）'
    })
  })

  it('桥缺失=装配失败抛错（不猜主图、不发调用）', async () => {
    delete bridgeStub.workspaces.folderContext
    try {
      await expect(client.resolveActiveFolderContext(W1)).rejects.toThrow('folderContext 桥不可用')
      expect(bridgeState.calls).toHaveLength(0)
    } finally {
      installBridge()
    }
  })
})

describe('folder-context-client —— 已绑定历史代比对', () => {
  async function bindSession(generation: string): Promise<void> {
    const snapshot = {
      status: 'active' as const,
      generation,
      version: 0,
      past: [],
      future: [],
      currentGeneration: generation,
      currentVersion: 0
    }
    ;(window as unknown as { apiHistoryIsolation?: TopicHistoryIsolationApi }).apiHistoryIsolation = {
      start: async () => ({ ok: true as const, data: { workspaceId: W1, acknowledgedRequestId: 0, snapshot } }),
      submit: async () => {
        throw new Error('not used')
      },
      snapshot: async () => {
        throw new Error('not used')
      },
      acknowledge: async () => ({ ok: true as const, data: { ok: true } }),
      cancel: async () => {
        throw new Error('not used')
      }
    }
    await ensureSession()
  }

  it('folderWork：查询保留仅重挂事实，拒绝缺桥、坏请求和拒绝包，不降级成选夹', async () => {
    const expected = ctx('a', 1)
    const req = { expected, target: { targetFolderId: 'b', paperId: 'p' } }
    expect(typeof client.readFolderWork).toBe('function')
    await expect(client.readFolderWork(req)).rejects.toThrow('folderWork 桥不可用')
    const queries: unknown[] = []
    bridgeStub.workspaces.folderWork = (arg) => {
      queries.push(arg)
      return bridgeState.respond(arg)
    }
    try {
      await expect(client.readFolderWork({ expected, target: { targetFolderId: '' } })).rejects.toThrow()
      expect(queries).toHaveLength(0)
      const facts = { source: expected, version: 3, hasHistory: false, hasRecoverableRemount: true, hasInFlight: false }
      respondOk(facts)
      await expect(client.readFolderWork(req)).resolves.toEqual(facts)
      bridgeState.respond = async () => ({ ok: false, error: { code: 'CONFLICT', message: '历史不可核实' } })
      await expect(client.readFolderWork({ expected })).rejects.toMatchObject({ code: 'CONFLICT', message: '历史不可核实' })
      expect(queries).toEqual([req, { expected }])
      expect(bridgeState.calls).toHaveLength(0)
    } finally {
      delete bridgeStub.workspaces.folderWork
    }
  })

  it('folderWork：错课题、错代、异夹、同夹旧序号、坏事实或历史换代均不采纳', async () => {
    const expected = ctx('a', 3)
    const facts = { source: expected, version: 2, hasHistory: false, hasRecoverableRemount: false, hasInFlight: false }
    expect(typeof client.readFolderWork).toBe('function')
    bridgeStub.workspaces.folderWork = (arg) => bridgeState.respond(arg)
    try {
      respondOk(facts)
      await expect(client.readFolderWork({ expected })).resolves.toEqual(facts)
      for (const mismatch of [{ workspaceId: 'other' }, { generation: 'g2' }, { folderId: 'b' }, { folderEpoch: 1 }]) {
        respondOk({ ...facts, source: { ...expected, ...mismatch } })
        await expect(client.readFolderWork({ expected })).rejects.toThrow()
      }
      respondOk({ ...facts, hasInFlight: 0 })
      await expect(client.readFolderWork({ expected })).rejects.toThrow()
      await bindSession('gen:next')
      respondOk(facts)
      await expect(client.readFolderWork({ expected })).rejects.toThrow('与已绑定历史不符')
    } finally {
      delete bridgeStub.workspaces.folderWork
    }
  })

  it('未绑定历史：resolve 不比对代（首屏核夹先于历史绑定）', async () => {
    respondOk(ctx(MAIN, 0, { generation: 'gen:main-1' }))
    await expect(client.resolveActiveFolderContext(W1)).resolves.toMatchObject({ generation: 'gen:main-1' })
  })

  it('已绑定历史：返回代与绑定会话不符=抛错；一致放行', async () => {
    await bindSession('gen:bound-1')
    respondOk(ctx(MAIN, 0, { generation: 'gen:main-2' }))
    await expect(client.resolveActiveFolderContext(W1)).rejects.toThrow('与已绑定历史不符')
    respondOk(ctx(MAIN, 0, { generation: 'gen:bound-1' }))
    await expect(client.resolveActiveFolderContext(W1)).resolves.toMatchObject({ generation: 'gen:bound-1' })
    // select 同口径：expected 自身已过期（回包与 expected 一代、但非绑定会话代）——绑定历史比对拒绝
    respondOk(ctx('f-b', 2, { generation: 'gen:stale-0' }))
    await expect(
      client.selectActiveFolderContext(selectReq(ctx('f-a', 1, { generation: 'gen:stale-0' }), 'f-b'))
    ).rejects.toThrow('与已绑定历史不符')
  })
})
