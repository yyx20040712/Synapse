// @vitest-environment jsdom
/**
 * [F-VISFB-14] renderer 退出收口序列测试（新建，always-active）。
 *
 * 锁链（INV-141 五要素跨格——退出握手禁把任一 Promise fulfilled 直接等同
 * 「最新值已落库」，一律收口后查态）：
 * - ①普通 dirty 转可等待立存（timer 通道不再承接退出面）；
 * - ②首载门控失败格呈现（gated 无写派发→残留 pending→仍脏→confirm 呈现）；
 * - ③收口后查草稿失败态（notes saveFailed/批注句柄 failed/注册表残留）；
 * - lineage 不旁路队列（save(): Promise<void> 正道——动作经 flush 派发）；
 * - 重启一致性（jsdom 持久化模拟：api 载荷=最新 textarea 文本）。
 * 模块态隔离：notes/lineage store 逐用例复位+pendingEdit 清扫；批注注册表
 * 模块级单例——各用例互异 id+显式回收（annotation-draft-flush 先例）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import type { LineageNode } from '../../../src/shared/models/lineage'
import { runQuitFlush } from '../../../src/renderer/app/quit-flush'
import { setQuitClosing } from '../../../src/renderer/app/quit-closing-gate'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import {
  discardAnnotationDraft,
  registerDraftFlush,
  saveAnnotationDraft,
  unregisterDraftFlush
} from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import {

  noteDraftPending,
  registerNoteDraftFlush,
  setNoteDraftSnapshot,
  unregisterNoteDraftFlush
} from '../../../src/renderer/features/lineage/lineage-note-draft'

// [W12-E2 02b] notes/批注普通写唯一路由=W1 topic 提交——本件经 setupTopicWorld
// 供真实 coordinator＋七方法桥＋tab 实例；notes 观察点=submitCallsArr/
// submitCommandsArr＋真实 DB 行（repos.notes.findByPaper），api.notes.save/
// api.reader.updateAnnotation 作旧正向零调用哨兵。
import {
  setupTopicWorld,
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  db,
  repos,
  type W4IsolationKnobs,
  type W4SubmitGate
} from '../../utils/w4-isolation-fixture'
import { seedPaper } from '../../utils/lineage-history-db'

const mocks = vi.hoisted(() => ({
  notesGet: vi.fn(),
  notesSave: vi.fn(),
  patchNode: vi.fn(),
  annoWrite: vi.fn(async () => ({ ok: true as const, data: null }))
}))
makeApiStub({
  notes: { get: mocks.notesGet, save: mocks.notesSave },
  lineage: { patchNode: mocks.patchNode },
  reader: { updateAnnotation: mocks.annoWrite }
})

/** 微任务排空（async 链逐跳——本面链深 ≤12） */
async function drain(turns = 30): Promise<void> {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}

const NODE: LineageNode = {
  id: 'n-1',
  paperId: 'qp-9',
  title: '节点',
  year: 2024,
  month: null,
  slot: 0,
  x: 0,
  y: 0,
  folderId: '__main__',
  createdAt: 't0',
  updatedAt: 't0'
}

/**
 * 非门控 dirty 篇：真实 DB 预置权威行＋get mock 返回同行（expectedRow 核账对
 * 真实库——id/updatedAt 必须一致否则 conflict 零写）＋tab 实例（writeNoteViaTopic
 * fail-closed）→load 成功（loadedOnce 打点）后 edit（pending 立起）。
 * dbRow=缺省（预置行）；盖 row 可注入端态漂移（严格条件写拒绝——失败格）。
 */
async function seedDirtyNote(
  paperId: string,
  content: string,
  options?: { seedNote?: boolean; getRow?: (seeded: ReturnType<typeof repos.notes.upsert>) => unknown }
): Promise<void> {
  seedPaper(db, paperId)
  const seeded = options?.seedNote === false
    ? ({ id: `n-${paperId}`, paperId, contentMd: '基线', createdAt: 't0', updatedAt: 't1' } as ReturnType<typeof repos.notes.upsert>)
    : repos.notes.upsert({ paperId, contentMd: '基线' })
  mocks.notesGet.mockResolvedValueOnce({ ok: true as const, data: options?.getRow !== undefined ? options.getRow(seeded) : seeded })
  useReaderStore.setState({
    tabs: { [paperId]: makeTab(paperId, { instanceId: `tab-${paperId}` }) },
    order: [paperId],
    activeId: paperId
  })
  await useNotesStore.getState().load(paperId)
  useNotesStore.getState().edit(paperId, { contentMd: content })
}

/** 世界旋钮（beforeEach 装默认世界；门控格换装自定义旋钮世界） */
let world: ReturnType<typeof setupTopicWorld>

/** 首发提交门控旋钮世界（在途写挂起——submitCallsArr 第一笔扣住不放）。
 *  release 由夹具注入（gate.release=夹具 resolve）——releaseFirst 经持存的
 *  gate 对象放行，不另造 deferred。 */
function setupGateWorld(): W4IsolationKnobs & { submitCallsArr: number[]; submitCommandsArr: string[]; releaseFirst(): void } {
  const submitCallsArr: number[] = []
  const submitCommandsArr: string[] = []
  let gate: W4SubmitGate | null = null
  const knobs = {
    workspaceRef: { current: 'default' },
    submitCalls: () => submitCallsArr,
    submitCommands: () => submitCommandsArr,
    submitGate: (): W4SubmitGate | null => {
      if (submitCallsArr.length !== 1 || gate !== null) return null
      gate = { requestId: submitCallsArr[0] ?? 0, release: () => undefined, armed: false }
      return gate
    },
    failRequestIds: () => new Set<number>(),
    submitCallsArr,
    submitCommandsArr,
    releaseFirst: () => { gate?.release(); gate = null }
  }
  setupW4IsolationFixture(knobs)
  return knobs
}

beforeEach(() => {
  vi.clearAllMocks()
  world = setupTopicWorld()
  // [F-VISFB-64] closing gate 模块单例复位（gate 用例冻结态不跨用例泄漏）
  setQuitClosing(false)
  // [回炉 W-6 m6 根因修] Once 实现队列跨用例残留（clearAllMocks 只清调用不
  // 清 once 队列——前用例未消费的 mockResolvedValueOnce 会错位消费本用例的
  // deferred 桩→变异下 TypeError 非断言红）：notes/lineage 三桩逐用例 reset
  mocks.notesGet.mockReset()
  mocks.notesSave.mockReset()
  mocks.patchNode.mockReset()
  // notes 编辑态清扫（弃改 API 退役——测试隔离锚）
  useNotesStore.getState().resetEditStateForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  useLineageStore.setState({
    nodes: [],
    edges: [],
    saveStatus: 'clean',
    queue: [],
    flushing: false,
    lastWriteError: null,
    undoStack: [],
    redoStack: []
  })
})

afterEach(() => {
  teardownW4IsolationFixture()
})

describe('quit-flush —— renderer 收口序列（F-VISFB-14）', () => {
  it('①普通 dirty 转可等待立存：防抖窗内 pending → 立即写最新值一次 → 不再脏', async () => {
    await seedDirtyNote('qp-1', '最新值')
    const stillDirty = await runQuitFlush()
    // [W12-E2 02b] 观察点迁移：普通写=恰一 paper-note-save topic 提交＋真实 DB 行
    expect(world.submitCallsArr).toHaveLength(1)
    expect(world.submitCommandsArr).toContain('paper-note-save')
    expect(mocks.notesSave).not.toHaveBeenCalled()
    expect(repos.notes.findByPaper('qp-1')?.contentMd).toBe('最新值')
    expect(stillDirty).toBe(false)
  })

  it('②首载门控失败格呈现：从未 load 的编辑→零写派发→仍脏（不把空 promise 等同已落库）', async () => {
    useNotesStore.getState().edit('qp-2', { contentMd: '门控草稿' })
    const stillDirty = await runQuitFlush()
    expect(mocks.notesSave).not.toHaveBeenCalled()
    expect(stillDirty).toBe(true)
    expect(useNotesStore.getState().noteByPaper['qp-2']?.pending).toBe(true)
  })

  it('[B4-A R2 §2.5 #37] U=1 且 Q0：stillDirty=false（灰点不入 quit 判定——idle-flush 落库即 clean 回执）', async () => {
    useReaderStore.setState({
      tabs: { 'qp-u': makeTab('qp-u') },
      order: ['qp-u'],
      activeId: 'qp-u'
    })
    // 真实输入链置 U（编辑器控制器沿）+已全部落库（Q0/无失败残留）
    useReaderStore.getState().markTabUnfinalized('qp-u')
    expect(useReaderStore.getState().tabs['qp-u']?.unfinalized).toBe(true)
    const stillDirty = await runQuitFlush()
    expect(stillDirty).toBe(false)
  })

  it('③收口后查失败态：写失败→saveFailed 置位→仍脏（收口后查草稿失败态）', async () => {
    // [W12-E2 02b] 失败注入=get mock 行与真实 DB 端态漂移（严格条件写拒绝——
    // 写已派发但核账失败，非零写派发）
    await seedDirtyNote('qp-3', '会失败', { seedNote: false })
    const stillDirty = await runQuitFlush()
    expect(world.submitCallsArr).toHaveLength(1)
    expect(mocks.notesSave).not.toHaveBeenCalled()
    expect(stillDirty).toBe(true)
    expect(useNotesStore.getState().noteByPaper['qp-3']?.saveFailed).toBe(true)
  })

  it('在途×新编辑跨格：等在途 settle→pending 合并态立存最新值→净', async () => {
    const gate = setupGateWorld()
    seedPaper(db, 'qp-4')
    const seeded = repos.notes.upsert({ paperId: 'qp-4', contentMd: '基线' })
    mocks.notesGet.mockResolvedValueOnce({ ok: true as const, data: seeded })
    useReaderStore.setState({
      tabs: { 'qp-4': makeTab('qp-4', { instanceId: 'tab-qp-4' }) },
      order: ['qp-4'],
      activeId: 'qp-4'
    })
    await useNotesStore.getState().load('qp-4')
    useNotesStore.getState().edit('qp-4', { contentMd: 'a' })
    void useNotesStore.getState().saveNow('qp-4')
    await drain()
    expect(gate.submitCallsArr).toHaveLength(1)
    useNotesStore.getState().edit('qp-4', { contentMd: 'b' })
    const quit = runQuitFlush()
    await drain()
    gate.releaseFirst()
    const stillDirty = await quit
    // 两笔提交：在途 'a' settle 后 flushNow 立存最新合并值 'b'
    expect(gate.submitCallsArr).toHaveLength(2)
    expect(gate.submitCommandsArr.filter((c) => c === 'paper-note-save')).toHaveLength(2)
    expect(mocks.notesSave).not.toHaveBeenCalled()
    expect(repos.notes.findByPaper('qp-4')?.contentMd).toBe('b')
    expect(stillDirty).toBe(false)
  })

  it('批注挂载句柄 flush：全量句柄被消费，saved 终态→净', async () => {
    const handle = vi.fn(async () => {
      await mocks.annoWrite()
      return 'saved' as const
    })
    registerDraftFlush('anno-b5', handle)
    try {
      const stillDirty = await runQuitFlush()
      expect(handle).toHaveBeenCalledTimes(1)
      expect(stillDirty).toBe(false)
    } finally {
      unregisterDraftFlush('anno-b5')
    }
  })

  it('批注句柄 failed 终态：计入仍脏（fulfilled≠已落库——查态）', async () => {
    registerDraftFlush('anno-b5f', vi.fn(async () => 'failed' as const))
    try {
      const stillDirty = await runQuitFlush()
      expect(stillDirty).toBe(true)
    } finally {
      unregisterDraftFlush('anno-b5f')
    }
  })

  it('注册表残留（已卸载未落盘条目）：计入仍脏', async () => {
    saveAnnotationDraft('anno-b6', '残留草稿', true)
    try {
      const stillDirty = await runQuitFlush()
      expect(stillDirty).toBe(true)
    } finally {
      discardAnnotationDraft('anno-b6')
    }
  })

  it('lineage 不旁路队列：dirty→await save()（动作经队列 flush 派发）→clean→净', async () => {
    useLineageStore.setState({ nodes: [NODE], status: 'ready' })
    useLineageStore.getState().moveNode('n-1', 10, 20)
    expect(useLineageStore.getState().saveStatus).toBe('dirty')
    mocks.patchNode.mockResolvedValueOnce({ ok: true as const, data: { ...NODE, x: 10, y: 20, updatedAt: 't1' } })
    const stillDirty = await runQuitFlush()
    expect(mocks.patchNode).toHaveBeenCalledTimes(1)
    expect(mocks.patchNode).toHaveBeenCalledWith(expect.objectContaining({ id: 'n-1', x: 10, y: 20 }))
    expect(useLineageStore.getState().saveStatus).toBe('clean')
    expect(stillDirty).toBe(false)
  })

  it('lineage 写失败：error 态→仍脏', async () => {
    useLineageStore.setState({ nodes: [NODE], status: 'ready' })
    useLineageStore.getState().moveNode('n-1', 1, 2)
    mocks.patchNode.mockResolvedValueOnce({ ok: false as const, error: { code: 'E', message: '图写失败' } })
    const stillDirty = await runQuitFlush()
    expect(useLineageStore.getState().saveStatus).toBe('error')
    expect(stillDirty).toBe(true)
  })

  it('lineage 在途 flushing：save() 让位早退→仍按脏呈现（不把 fulfilled 等同落库）', async () => {
    useLineageStore.setState({
      saveStatus: 'saving',
      flushing: true,
      queue: [{ kind: 'remove-edge', id: 'e-x' }]
    })
    const stillDirty = await runQuitFlush()
    expect(mocks.patchNode).not.toHaveBeenCalled()
    expect(stillDirty).toBe(true)
  })

  it('重启一致性（jsdom 持久化模拟）：收口写载荷=最新 textarea 文本', async () => {
    await seedDirtyNote('qp-10', '最终文本')
    await runQuitFlush()
    expect(world.submitCallsArr).toHaveLength(1)
    expect(repos.notes.findByPaper('qp-10')?.contentMd).toBe('最终文本')
    expect(mocks.notesSave).not.toHaveBeenCalled()
  })

  it('组合判定：notes 净+批注 failed 句柄→仍脏（单一失败面即拦）', async () => {
    registerDraftFlush('anno-b11', vi.fn(async () => 'failed' as const))
    try {
      const stillDirty = await runQuitFlush()
      expect(stillDirty).toBe(true)
    } finally {
      unregisterDraftFlush('anno-b11')
    }
  })

  it('[回炉 W-2] 纯在途×pendingEdit 无键（冗余 saveNow 在途）：收口等待在途 settle（不写途 destroy）', async () => {
    const gate = setupGateWorld()
    seedPaper(db, 'qp-12')
    const seeded = repos.notes.upsert({ paperId: 'qp-12', contentMd: '基线' })
    mocks.notesGet.mockResolvedValue({ ok: true as const, data: seeded })
    useReaderStore.setState({
      tabs: { 'qp-12': makeTab('qp-12', { instanceId: 'tab-qp-12' }) },
      order: ['qp-12'],
      activeId: 'qp-12'
    })
    await useNotesStore.getState().load('qp-12')
    // 冗余 saveNow（无未保存编辑仍派发写）——pendingEdit 无键而在途写仍飞；
    // 纯在途面由 flushAllNow 的在途兜底等待（弃改残余写源已随 discard API 退役）
    void useNotesStore.getState().saveNow('qp-12')
    await drain()
    let settled = false
    const quit = runQuitFlush().then((d) => {
      settled = true
      return d
    })
    await drain()
    // 在途未 settle——收口不返回（旧代码此格即返回 false=写途 destroy 面）
    expect(settled).toBe(false)
    expect(gate.submitCallsArr).toHaveLength(1)
    gate.releaseFirst()
    await expect(quit).resolves.toBe(false)
    expect(settled).toBe(true)
    expect(mocks.notesSave).not.toHaveBeenCalled()
  })

  it('[F-VISFB-64] closing gate 冻结用户写：closing 中 edit 拒绝（pending 不立起）→收口仍净', async () => {
    try {
      setQuitClosing(true)
      useNotesStore.getState().edit('qp-g1', { contentMd: '冻结窗内输入' })
      expect(useNotesStore.getState().noteByPaper['qp-g1']).toBeUndefined()
      const stillDirty = await runQuitFlush()
      expect(mocks.notesSave).not.toHaveBeenCalled()
      expect(stillDirty).toBe(false)
    } finally {
      setQuitClosing(false)
    }
  })

  it('[F-VISFB-64] origin 豁免：closing 中收口 ②.5 fireLineageNoteCommit 不自锁（pending 清→净）', async () => {
    registerNoteDraftFlush(() => setNoteDraftSnapshot(null))
    try {
      setNoteDraftSnapshot({ noteId: 'fn-q64', text: '豁免域草稿' })
      setQuitClosing(true)
      const stillDirty = await runQuitFlush()
      expect(noteDraftPending()).toBe(false)
      expect(stillDirty).toBe(false)
    } finally {
      unregisterNoteDraftFlush()
      setNoteDraftSnapshot(null)
      setQuitClosing(false)
    }
  })

  it('[F-VISFB-64] closing 中 lineage 用户写冻结：moveNode no-op（队列不立起）→收口仍净', async () => {
    try {
      useLineageStore.setState({ nodes: [NODE], status: 'ready' })
      setQuitClosing(true)
      useLineageStore.getState().moveNode('n-1', 30, 40)
      expect(useLineageStore.getState().queue).toEqual([])
      expect(useLineageStore.getState().saveStatus).toBe('clean')
      const stillDirty = await runQuitFlush()
      expect(mocks.patchNode).not.toHaveBeenCalled()
      expect(stillDirty).toBe(false)
    } finally {
      setQuitClosing(false)
    }
  })

  it('[F-VISFB-64·回炉 B1] flush await 窗内用户写被拒：① 在途（豁免同步域已释放）期 edit 不入新值→收口仍净', async () => {
    const gate = setupGateWorld()
    await seedDirtyNote('qp-b1', '在途值')
    void useNotesStore.getState().saveNow('qp-b1')
    await drain()
    let quit: Promise<boolean> | null = null
    try {
      setQuitClosing(true)
      quit = runQuitFlush()
      await drain()
      // ① 收口立存在途（收口核心放行）——同步豁免域不跨 await：在途窗内
      // 用户输入被拒（新值不入草稿）
      useNotesStore.getState().edit('qp-b1', { contentMd: '窗口内新输入' })
      expect(useNotesStore.getState().noteByPaper['qp-b1']?.contentMd).toBe('在途值')
      expect(gate.submitCallsArr).toHaveLength(1)
      gate.releaseFirst()
      await expect(quit).resolves.toBe(false)
      expect(gate.submitCallsArr).toHaveLength(1)
      expect(repos.notes.findByPaper('qp-b1')?.contentMd).toBe('在途值')
      expect(mocks.notesSave).not.toHaveBeenCalled()
    } finally {
      // 红证失败路径不留悬挂在途（inflight 模块闭包跨用例——残余未 settle 写
      // 会挂死下游用例的收口在途网）：deferred 兜底 release+quit 收尾+编辑态清扫
      setQuitClosing(false)
      gate.releaseFirst()
      if (quit !== null) {
        await quit.catch(() => undefined)
      }
      useNotesStore.getState().resetEditStateForTests()
    }
  })
})
