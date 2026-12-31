// @vitest-environment jsdom
/**
 * [F-RECOV-04 回炉 W2 → Task 4 L2（R23–R25）] 「未落定写先落定、落定不过不放行」在两个生产出口的
 * 真编排锁。文件名沿用（可追溯的历史测试名）：RecoveryBarHost、替换确认框与恢复预检已随磁盘
 * 恢复副本退役。
 *
 * 原件渲染生产 RecoveryBarHost，经恢复条的落定步驱动 B-2 四条件：①queue 非空守卫→先落定后确认
 * ②草稿在守卫→既有 commit 入口收口 ③flushing 守卫→停条可重试 ④预检读面 reject=阻断。其中只有
 * ①–③ 的「落定」是运行期义务，现由课题切换准备段（prepareWorkspaceSwitch——ViewHost 注入
 * WorkspaceDirectory 的 prepare）与退出收口（runQuitFlush——退出握手桥调用）承担；本件把同一组真实
 * 输入（真 store+真 registry 写链+可控 IPC 桩）改从这两个出口逐一触发。④ 与替换确认框只属恢复
 * 流程，随副本退役，无替代格。always-active。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

const stubApi = makeApiStub({
  lineage: {
    graph: vi.fn(),
    patchNode: vi.fn(),
    removeNode: vi.fn(),
    upsertEdge: vi.fn(),
    removeEdge: vi.fn(),
    upsertLineTypes: vi.fn(),
    upsertFloatingNote: vi.fn(),
    removeFloatingNote: vi.fn()
  }
})

import { runQuitFlush } from '../../../src/renderer/app/quit-flush'
import { setQuitClosing } from '../../../src/renderer/app/quit-closing-gate'
import { prepareWorkspaceSwitch } from '../../../src/renderer/app/workspace-switch'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import {
  noteDraftSnapshot,
  registerNoteDraftFlush,
  setNoteDraftSnapshot,
  unregisterNoteDraftFlush
} from '../../../src/renderer/features/lineage/lineage-note-draft'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import type { FloatingNote, LineageNode } from '@shared/models/lineage'

function node(id: string): LineageNode {
  return {
    id,
    paperId: `paper-${id}`,
    title: `节点${id}`,
    year: 2022,
    x: null,
    y: null,
    month: 9,
    slot: 0,
    folderId: '__main__',
    createdAt: 't',
    updatedAt: 't'
  }
}

function note(id: string, content: string): FloatingNote {
  return { id, folderId: '__main__', x: 10, y: 10, content, createdAt: 't', updatedAt: 't' }
}

/**
 * 两个生产出口（归一为「放行」布尔：true=未落定写已落定且收口干净）：
 * - 课题切换=prepareWorkspaceSwitch（ViewHost 注入 WorkspaceDirectory 的 prepare；true=可以 switch）；
 * - 退出=runQuitFlush（退出握手桥在置 closing 门后调用；返回 stillDirty，取反=clean 回执）。
 *   握手桥对 closing 门的置位/解除在此同形复位（帧到达置位；按脏收口或 abort 解除）。
 */
const EXITS = [
  { name: '课题切换', pass: (): Promise<boolean> => prepareWorkspaceSwitch() },
  {
    name: '退出',
    pass: async (): Promise<boolean> => {
      setQuitClosing(true)
      try {
        return !(await runQuitFlush())
      } finally {
        setQuitClosing(false)
      }
    }
  }
]

const state = () => useLineageStore.getState()

beforeEach(() => {
  lineageRegistry.cancelAllIdle()
  resetLineageSessionsForTests() // 前例残留的会话清出（未落定写先 flush 不丢）
  setQuitClosing(false)
  unregisterNoteDraftFlush()
  setNoteDraftSnapshot(null)
  vi.clearAllMocks()
  for (const fn of Object.values(stubApi.lineage)) fn.mockReset() // Once 实现队列不跨用例残留
  stubApi.lineage.graph.mockResolvedValue({
    ok: true,
    data: { nodes: [], edges: [], paperMetrics: {}, lineTypeNames: ['一', '二', '三', '四', '五', '六'], pubNos: {}, tagNames: {}, floatingNotes: [] }
  })
  stubApi.lineage.patchNode.mockImplementation(async (req: Partial<LineageNode>) => ({
    ok: true,
    data: { ...node(String(req.id ?? 'A')), ...req, updatedAt: 'server' }
  }))
  stubApi.lineage.upsertFloatingNote.mockImplementation(async (req: { id?: string; content?: string }) => ({
    ok: true,
    data: note(String(req.id ?? 'f1'), String(req.content ?? '草稿正文'))
  }))
  useLineageStore.setState({
    nodes: [node('A')],
    edges: [],
    status: 'ready',
    error: null,
    saveStatus: 'clean',
    lastWriteError: null,
    queue: [],
    flushing: false,
    inflight: null,
    needsReload: false,
    undoStack: [],
    redoStack: [],
    folderId: '__main__',
    floatingNotes: []
  })
})

afterEach(() => {
  lineageRegistry.cancelAllIdle()
  setQuitClosing(false)
  unregisterNoteDraftFlush()
  setNoteDraftSnapshot(null)
})

describe.each(EXITS)('$name 出口：未落定写先落定、落定不过不放行（真 store+真 registry 写链）', ({ pass }) => {
  it('W2① queue 非空守卫→先落定后放行：真实写在途则出口不返回；落定（真 flush clean+queue 清空）才放行', async () => {
    // 该笔写的放行句柄（访问器形——闭包取现值：变量形会被类型窄化判为恒 null）
    let releaseFn: (() => void) | null = null
    const held = { fire: (): void => { releaseFn?.() } }
    stubApi.lineage.patchNode.mockImplementationOnce(
      () => new Promise((r) => { releaseFn = () => r({ ok: true, data: { ...node('A'), x: 3, y: 4, updatedAt: 'server' } }) })
    )
    state().moveNode('A', 3, 4) // 未落定写：queue 非空
    expect(state().queue).toHaveLength(1)
    let settled = false
    const passing = pass().then((v) => {
      settled = true
      return v
    })
    try {
      await vi.waitFor(() => expect(stubApi.lineage.patchNode, '出口已派发该笔真实写').toHaveBeenCalledTimes(1))
      expect(settled, '写在途：出口不返回（不放行）').toBe(false)
      expect({ queue: state().queue.length, phase: state().saveStatus }, '未误清：写在途仍在队列').toEqual({ queue: 1, phase: 'saving' })
      held.fire()
      await expect(passing).resolves.toBe(true)
      expect({ saveStatus: state().saveStatus, queue: state().queue.length }, '落定步已真跑：真 flush 收口 clean+queue 清空').toEqual({ saveStatus: 'clean', queue: 0 })
      expect(stubApi.lineage.patchNode).toHaveBeenCalledTimes(1)
      expect(stubApi.lineage.patchNode).toHaveBeenCalledWith(expect.objectContaining({ id: 'A', x: 3, y: 4 }))
    } finally {
      // 断言先红时不留悬挂在途：写未放行则放行，并等出口收束
      held.fire()
      await passing.catch(() => undefined)
    }
  })

  it('W2② 草稿在守卫→落定步经既有 commit 入口收口草稿：真 flush 收口（快照清+clean+queue 空），草稿正文经真实写恰一次落库', async () => {
    useLineageStore.setState({ floatingNotes: [note('f1', '旧文')] })
    registerNoteDraftFlush(() => {
      state().updateFloatingNote('f1', { content: '草稿正文' })
    })
    setNoteDraftSnapshot({ noteId: 'f1', text: '草稿正文' })
    expect(noteDraftSnapshot()).not.toBeNull()
    await expect(pass()).resolves.toBe(true)
    expect(noteDraftSnapshot(), '快照清（草稿经既有 commit 入口交接）').toBeNull()
    expect({ saveStatus: state().saveStatus, queue: state().queue.length }, '落定步：草稿转队列→真 flush 收口').toEqual({ saveStatus: 'clean', queue: 0 })
    expect(stubApi.lineage.upsertFloatingNote).toHaveBeenCalledTimes(1)
    expect(stubApi.lineage.upsertFloatingNote).toHaveBeenCalledWith({ id: 'f1', folderId: '__main__', x: 10, y: 10, content: '草稿正文' })
  })

  it('W2③ flushing 守卫→落定不过不放行、可重试：出口到达前已在途的 flush 窗=save() 让位早退≠落定——不放行、不误判成功、不误清队列；在途以系统失败收场=失败写保留；写面恢复后同出口重试落定', async () => {
    // [B4 L1 最小迁移] 真实在途 flush（patch 回包 deferred）替代 saveStatus/flushing 字面夹具——串行写链下
    // `save()` 的「在途 flush 让位早退」须由真实在途任务承载
    let releaseFn: ((v: { ok: false; error: { code: string; message: string } }) => void) | null = null
    const inflight = { fail: (v: { ok: false; error: { code: string; message: string } }): void => { releaseFn?.(v) } }
    stubApi.lineage.patchNode.mockImplementationOnce(() => new Promise((r) => { releaseFn = r }))
    state().moveNode('A', 3, 4)
    void state().save()
    expect(state().flushing).toBe(true) // 在途 flush 窗
    await expect(pass(), '在途 flush 窗：出口不放行（让位早退≠落定成功）').resolves.toBe(false)
    expect({ queue: state().queue.length, flushing: state().flushing }, '不误判成功、不误清队列').toEqual({ queue: 1, flushing: true })
    // 在途 flush 以系统失败收场（队首保留）
    inflight.fail({ ok: false, error: { code: 'DB_ERROR', message: '写入失败' } })
    await vi.waitFor(() => expect(state().flushing).toBe(false))
    expect({ queue: state().queue.length, phase: state().saveStatus }, '失败写保留').toEqual({ queue: 1, phase: 'error' })
    expect(state().lastWriteError).toBe('写入失败')
    // 写面恢复→同出口重试（可重试语义）：真 flush 该 1 项→落定过→放行
    await expect(pass()).resolves.toBe(true)
    expect({ saveStatus: state().saveStatus, queue: state().queue.length }, '重试落定').toEqual({ saveStatus: 'clean', queue: 0 })
    expect(stubApi.lineage.patchNode, '失败一次＋重试成功一次，不多发').toHaveBeenCalledTimes(2)
  })
})
