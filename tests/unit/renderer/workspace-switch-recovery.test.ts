// @vitest-environment jsdom
/**
 * [回炉 W-D1·T-B02 → Task 4 L2（R23–R25）] 多 folder 课题切换的 store 级编排锁（文件名沿用
 * ——可追溯的历史测试名）。本件原锁三面：ws 切换 release 时序（R3）、启动 peek 屏障×首编辑
 * （W10）、多 folder 全成功才 release（回炉 W-D1）。前两面只属磁盘恢复副本，随副本读写退役
 * 一并撤出；现只锁第三面保留的运行期义务：
 * - 等待闸=最后一笔真实图写：任一图的写在途，switchTo 不返回、switch 不发、清史不先行；
 * - 两图全成功才切：任一图的写系统失败＝false 留旧课题、switch 零调用，全部会话历史与失败写保留；
 * - 成功才清：switch 成功后 afterSwitch（resetWorkspace）才清全部会话历史/U/队列。
 * 两会话（主图活动、f-b 挂起）经真实 registry 会话与生产写链各建一条待写；走 workspace.store
 * .switchTo 的真实编排（prepare=prepareWorkspaceSwitch、afterSwitch=clearAllMemoryHistoryForSwitch
 * ——ViewHost 同形注入）。always-active。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

const stubApi = makeApiStub({
  workspaces: { list: vi.fn(), create: vi.fn(), rename: vi.fn(), switch: vi.fn() },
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

import { useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'
import { clearAllMemoryHistoryForSwitch, prepareWorkspaceSwitch } from '../../../src/renderer/app/workspace-switch'
import type { LineageNode } from '@shared/models/lineage'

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

beforeEach(async () => {
  vi.clearAllMocks()
  window.confirm = () => true // dirty 确认直过（时序面不在确认框）
  stubApi.workspaces.list.mockResolvedValue({
    ok: true,
    data: { items: [{ id: 'ws-1', name: '一', createdAt: 't', paperCount: 1 }, { id: 'ws-2', name: '二', createdAt: 't', paperCount: 0 }], currentId: 'ws-1' }
  })
  stubApi.workspaces.switch.mockResolvedValue({ ok: true, data: { ok: true } })
  stubApi.lineage.patchNode.mockImplementation(async (req: Partial<LineageNode>) =>
    ({ ok: true, data: { ...node(String(req.id ?? 'X')), ...req } as LineageNode })
  )
  await useWorkspaceStore.getState().load()
})

// ── [回炉 W-D1·T-B02] 设计稿 §12.2 行 807 增补：多 folder 两图全成功才切；失败保旧 ws 与全部历史。
//    两会话=「主图活动＋f-b 挂起」各持待写，走 workspace.store.switchTo 的真实编排
//    （prepare→switch→afterSwitch）。
describe('[回炉 W-D1] 多 folder 课题切换：两图全成功才切且成功才清、任一失败保旧课题与全部历史（§2.5 #38、§8.4 行 10）', () => {
  const MAIN = '__main__'
  const SUSPENDED = 'f-b'
  /** 会话的历史两栈（按历史项 id）／待写数／U／相位（「历史保留」的对照面——按内容比较，不按引用） */
  interface Stacks {
    undo: string[]
    redo: string[]
    queue: number
    unfinalized: boolean
    phase: string
  }
  const stacksOf = (d: { undoStack: Array<{ id: string }>; redoStack: Array<{ id: string }>; queue: unknown[]; unfinalized: boolean; saveStatus: string }): Stacks => ({
    undo: d.undoStack.map((e) => e.id), redo: d.redoStack.map((e) => e.id), queue: d.queue.length, unfinalized: d.unfinalized, phase: d.saveStatus
  })
  /** 两会话各一条待写：主图活动（store.moveNode）、f-b 挂起（registry lane 命令）——生产写链入队 */
  const seedTwoSessions = (): void => {
    resetLineageSessionsForTests() // 前例残留的写在此先 flush-first（落孤儿 entry 的物理账本）——其后清调用记录，本段计数只含本例
    stubApi.lineage.patchNode.mockClear()
    useLineageStore.setState({
      nodes: [node('A')], edges: [], floatingNotes: [], status: 'ready', error: null, saveStatus: 'clean', lastWriteError: null,
      queue: [], flushing: false, inflight: null, needsReload: false, undoStack: [], redoStack: [], unfinalized: false, folderId: MAIN
    })
    lineageRegistry.ensure(SUSPENDED)
    lineageRegistry.update(SUSPENDED, { nodes: [{ ...node('B'), folderId: SUSPENDED }], status: 'ready' })
    useLineageStore.getState().moveNode('A', 1, 2) // 活动会话：Q=1、undo 1
    lineageRegistry.lane(SUSPENDED).commands.moveNode('B', 3, 4) // 挂起会话：Q=1、undo 1
  }
  /** 两会话的历史/U/队列快照（并锁前提：各 undo 1、Q=1、U=1、dirty） */
  const snapshotBefore = (): { main: Stacks; suspended: Stacks } => {
    const main = stacksOf(lineageRegistry.entry(MAIN)!.data)
    const suspended = stacksOf(lineageRegistry.entry(SUSPENDED)!.data)
    expect({ main, suspended }, '前提：两会话各 undo 1、Q=1').toEqual({
      main: { undo: [expect.any(String)], redo: [], queue: 1, unfinalized: true, phase: 'dirty' },
      suspended: { undo: [expect.any(String)], redo: [], queue: 1, unfinalized: true, phase: 'dirty' }
    })
    return { main, suspended }
  }
  /** ViewHost 同形注入：[W12-E2 02d] prepare 不清史，switch 成功后 afterSwitch（resetWorkspace）才清 */
  const switchNow = (): Promise<boolean> =>
    useWorkspaceStore.getState().switchTo('ws-2', { dirty: true, prepare: prepareWorkspaceSwitch, afterSwitch: clearAllMemoryHistoryForSwitch })
  const patchIds = (): Array<string | undefined> => stubApi.lineage.patchNode.mock.calls.map((c) => (c[0] as { id?: string }).id).sort()
  /** 指定节点 id 的写返回系统失败，其余照常回显 */
  const failWriteOf = (failedId: string, message: string): void => {
    stubApi.lineage.patchNode.mockImplementation(async (req: Partial<LineageNode>) =>
      req.id === failedId
        ? { ok: false as const, error: { code: 'DB_ERROR', message } }
        : { ok: true as const, data: { ...node(String(req.id ?? 'X')), ...req } as LineageNode }
    )
  }

  it('等待闸=最后一笔真实图写；两图全成功才 switch；成功才清：挂起图的写在途→switchTo 不返回、switch 不发、清史不先行；落定→switch 恰一次→全部会话历史/U/队列清', async () => {
    seedTwoSessions()
    const before = snapshotBefore()
    stubApi.workspaces.switch.mockClear()
    // 最后一笔真实图写（挂起图 B）的放行句柄（访问器形——闭包取现值：变量形会被类型窄化判为恒 null）
    const okImpl = stubApi.lineage.patchNode.getMockImplementation()!
    let releaseFn: (() => void) | null = null
    const lastWrite = { fire: (): void => { releaseFn?.() } }
    stubApi.lineage.patchNode.mockImplementation(async (req: Partial<LineageNode>) => {
      if (req.id === 'B') await new Promise<void>((r) => { releaseFn = r })
      return okImpl(req)
    })
    // switch IPC 到达时刻的注册表现场（判别「清史在 switch 成功后」）
    let atSwitch: unknown = null
    stubApi.workspaces.switch.mockImplementation(async (req: { id: string }) => {
      atSwitch = {
        req,
        sessions: lineageRegistry.sessions().map((e) => e.key),
        history: [stacksOf(lineageRegistry.entry(MAIN)!.data), stacksOf(lineageRegistry.entry(SUSPENDED)!.data)]
      }
      return { ok: true, data: { ok: true } }
    })
    let settled = false
    const switched = switchNow().then((v) => {
      settled = true
      return v
    })
    try {
      await vi.waitFor(() => expect(patchIds(), '两图的写都已发出（等待闸=最后一笔真实图写）').toEqual(['A', 'B']))
      expect(settled, '最后一笔写在途：switchTo 不返回').toBe(false)
      expect(stubApi.workspaces.switch, '最后一笔写在途：switch 不发').not.toHaveBeenCalled()
      // 未决不清：两会话仍在册，两图历史与 U 原样（活动图的写已落库、挂起图的写在途）
      expect(lineageRegistry.sessions().map((e) => e.key)).toEqual([MAIN, SUSPENDED])
      expect({ main: stacksOf(lineageRegistry.entry(MAIN)!.data), suspended: stacksOf(lineageRegistry.entry(SUSPENDED)!.data) })
        .toEqual({ main: { ...before.main, queue: 0, phase: 'clean' }, suspended: { ...before.suspended, phase: 'saving' } })
      lastWrite.fire()
      await expect(switched).resolves.toBe(true)
      expect(Math.max(...stubApi.lineage.patchNode.mock.invocationCallOrder), '全部写先于 switch').toBeLessThan(stubApi.workspaces.switch.mock.invocationCallOrder[0]!)
      expect(stubApi.workspaces.switch).toHaveBeenCalledTimes(1)
      expect(stubApi.workspaces.switch).toHaveBeenCalledWith({ id: 'ws-2' })
      // 成功才清：switch IPC 到达时两图已落库（Q=0）而历史/U 仍在——清史单点=switch 成功后的 afterSwitch
      expect(atSwitch).toEqual({
        req: { id: 'ws-2' },
        sessions: [MAIN, SUSPENDED],
        history: [{ ...before.main, queue: 0, phase: 'clean' }, { ...before.suspended, queue: 0, phase: 'clean' }]
      })
      expect(lineageRegistry.sessions().map((e) => e.key), '成功后全部会话随 resetWorkspace 清').toEqual([MAIN])
      expect(stacksOf(lineageRegistry.entry(MAIN)!.data)).toEqual({ undo: [], redo: [], queue: 0, unfinalized: false, phase: 'clean' })
    } finally {
      // 断言先红时不留悬挂在途：最后一笔写未放行则放行，并等 switchTo 收束
      lastWrite.fire()
      await switched.catch(() => undefined)
    }
  })

  it('挂起会话写失败：false 留旧课题——switch 零调用；两图的写都确曾发出；全部会话历史与失败写保留（活动图的写已落库）', async () => {
    seedTwoSessions()
    const before = snapshotBefore()
    stubApi.workspaces.switch.mockClear()
    failWriteOf('B', '挂起会话写失败')
    await expect(switchNow()).resolves.toBe(false)
    expect(stubApi.workspaces.switch, '任一会话未落库：不 switch').not.toHaveBeenCalled()
    expect(patchIds(), '两图的写都确曾发出').toEqual(['A', 'B'])
    // 零清账：两会话的历史（同一批历史项 id）保留；失败写保留在挂起会话队首；活动会话的写已落库
    expect({ sessions: lineageRegistry.sessions().length, main: stacksOf(lineageRegistry.entry(MAIN)!.data), suspended: stacksOf(lineageRegistry.entry(SUSPENDED)!.data) })
      .toEqual({ sessions: 2, main: { ...before.main, queue: 0, phase: 'clean' }, suspended: { ...before.suspended, queue: 1, phase: 'error' } })
    expect(lineageRegistry.entry(SUSPENDED)!.data.lastWriteError).toBe('挂起会话写失败')
    expect(useWorkspaceStore.getState().currentId).toBe('ws-1')
  })

  it('活动会话自身的写失败（挂起会话成功）：同样 false——switch 零调用；两图的写都确曾发出；两会话历史保留（失败写留活动会话队首）', async () => {
    seedTwoSessions()
    const before = snapshotBefore()
    stubApi.workspaces.switch.mockClear()
    failWriteOf('A', '主图写失败')
    await expect(switchNow()).resolves.toBe(false)
    expect(stubApi.workspaces.switch, '活动图未落库：不 switch').not.toHaveBeenCalled()
    expect(patchIds(), '两图的写都确曾发出').toEqual(['A', 'B'])
    expect({ main: stacksOf(lineageRegistry.entry(MAIN)!.data), suspended: stacksOf(lineageRegistry.entry(SUSPENDED)!.data) })
      .toEqual({ main: { ...before.main, queue: 1, phase: 'error' }, suspended: { ...before.suspended, queue: 0, phase: 'clean' } })
    expect(lineageRegistry.entry(MAIN)!.data.lastWriteError).toBe('主图写失败')
    expect(useWorkspaceStore.getState().currentId).toBe('ws-1')
  })
})
