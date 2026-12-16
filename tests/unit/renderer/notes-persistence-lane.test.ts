/**
 * [B4-A R1 §2.2/§4.3] notes 写体入 per-tab lane —— store 级（新建，always-active；
 * §12.2 notes.store 行「迁到 persistence 适配」的串行化合约）。
 *
 * 总评写与同 tab 批注文本写/操作层 undo-redo 反向写共用一条 per-tab 串行链：
 * - 在途写即链任务（laneDepth 可见；laneDrain 等待它）；
 * - 同篇并发派发不并发：第二发提交在第一笔落定后才发起（载荷=各自派发时快照）；
 * - 跨篇写互不阻塞。
 * [W12-E2 02b] 观察面迁移：普通写唯一路由=paper-note-save topic 提交——沿用
 * resetModules+stubGlobal 桩法（每用例新模块态），夹具动态 import（同一新模块
 * 态——静态绑定指向旧实例），stubGlobal 先于夹具（桥落桩上）；在途=夹具门扣
 * （到达≠结算）；载荷观测=桥提交包装 contentLog（forward.contentMd 扁平）；
 * 落库=真实 DB 行；权威行=真实库行且 api.notes.get 返回同一行（expectedRow
 * 核账 id/updatedAt 必须一致）；api.notes.save 作旧正向零调用哨兵。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { W4SubmitGate } from '../../utils/w4-isolation-fixture'
import type { Note } from '../../../src/shared/models/note'

async function loadWorld(papers: string[] = ['p-1']) {
  vi.resetModules()
  // 传输面只读 window.apiHistoryIsolation（夹具装载后落桩上）；notes 读写经
  // api-client-mock 路径 mock（夹具静态传递引入其 vi.mock 注册——fresh 模块态
  // 的 notes.store 拿桩对象，非 window.api 直读）
  vi.stubGlobal('window', {})
  const fixture = await import('../../utils/w4-isolation-fixture')
  const factories = await import('../../utils/factories')
  const { seedPaper } = await import('../../utils/lineage-history-db')
  const { makeApiStub } = await import('../../utils/api-client-mock')
  const notesGet = vi.fn(async (_req?: { paperId: string }): Promise<unknown> => ({ ok: true as const, data: null }))
  const notesSave = vi.fn() as ReturnType<typeof vi.fn>
  makeApiStub({ notes: { get: notesGet, save: notesSave } })
  const api = { notes: { get: notesGet, save: notesSave } }
  // 门扣自持旋钮（在途=submitGate 扣住提交，release 后落定）
  let holdGate: W4SubmitGate | null = null
  let gateArmed = false
  const submitCallsArr: number[] = []
  const contentLog: string[] = []
  fixture.setupW4IsolationFixture({
    workspaceRef: { current: 'default' },
    submitCalls: () => submitCallsArr,
    submitCommands: () => [],
    submitGate: () => {
      if (holdGate !== null) return holdGate
      if (gateArmed && submitCallsArr.length > 0) {
        holdGate = { requestId: submitCallsArr[submitCallsArr.length - 1] ?? 0, release: () => undefined, armed: false }
      }
      return holdGate
    },
    failRequestIds: () => new Set<number>()
  })
  const { db, repos } = fixture
  const { useReaderStore } = await import('../../../src/renderer/features/reader/state/reader.store')
  // 权威行=真实库行；api.notes.get 返回同一真实行（expectedRow 核账）
  const rows = new Map<string, Note>()
  const tabs: Record<string, ReturnType<typeof factories.makeTab>> = {}
  for (const pid of papers) {
    if (db.prepare('SELECT id FROM papers WHERE id = ?').get(pid) === undefined) seedPaper(db, pid)
    const row = repos.notes.upsert({ paperId: pid, contentMd: '' })
    if (row === null) throw new Error('权威行预置失败')
    rows.set(pid, row)
    tabs[pid] = factories.makeTab(pid, { instanceId: `i-${pid}` })
  }
  notesGet.mockImplementation(async (req?: { paperId: string }) => (
    { ok: true as const, data: rows.get(req?.paperId ?? '') ?? null }
  ))
  useReaderStore.setState({ tabs, order: papers, activeId: papers[0] })
  const [notesMod, laneMod] = await Promise.all([
    import('../../../src/renderer/features/notes/notes.store'),
    import('../../../src/renderer/shared/tab-write-lane')
  ])
  const useStore = notesMod.useNotesStore
  for (const pid of papers) await useStore.getState().load(pid)
  // 桥 submit 观测包装：载荷 contentMd 入 contentLog（到达计数由夹具 knobs 承担）
  const bridge = window.apiHistoryIsolation!
  const real = bridge.submit.bind(bridge)
  bridge.submit = async (req) => {
    const unit = (req.request as { unit?: { command?: string; forward?: { contentMd?: string } } }).unit
    if (unit?.command === 'paper-note-save') contentLog.push(unit.forward?.contentMd ?? '')
    return real(req)
  }
  return {
    api,
    useStore,
    lane: laneMod,
    fixture,
    repos,
    rows,
    submitCallsArr,
    contentLog,
    armGate: (): void => { gateArmed = true },
    releaseGate: (): void => { holdGate?.release(); holdGate = null; gateArmed = false }
  }
}

async function laneTick(): Promise<void> {
  await Promise.resolve()
}

async function flush(turns = 12): Promise<void> {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(async () => {
  vi.useRealTimers()
  const mod = await import('../../utils/w4-isolation-fixture')
  if (typeof window.apiHistoryIsolation !== 'undefined') mod.teardownW4IsolationFixture()
  vi.unstubAllGlobals()
})

describe('B4-A R1 notes 写体经 per-tab lane 串行', () => {
  it('在途写=链任务：laneDepth 可见、laneDrain 等待其落定', async () => {
    const w = await loadWorld()
    w.armGate()
    w.useStore.getState().edit('p-1', { contentMd: '在途' })
    void w.useStore.getState().saveNow('p-1')
    await laneTick()
    for (let i = 0; i < 50 && w.submitCallsArr.length < 1; i++) await Promise.resolve()
    // 到达：提交已发起并被门扣住；api.notes.save 旧正向零调用哨兵
    expect(w.submitCallsArr).toHaveLength(1)
    expect(w.api.notes.save).not.toHaveBeenCalled()
    expect(w.lane.laneDepth('p-1')).toBe(1)
    let drained = false
    const draining = w.lane.laneDrain('p-1').then(() => {
      drained = true
    })
    await flush()
    expect(drained).toBe(false)
    w.releaseGate()
    await draining
    expect(drained).toBe(true)
    expect(w.lane.laneDepth('p-1')).toBe(0)
    expect(w.repos.notes.findByPaper('p-1')?.contentMd).toBe('在途')
  })

  it('同篇并发派发不并发：第二发提交在第一笔落定后才发起（各自派发时载荷快照）', async () => {
    const w = await loadWorld()
    w.useStore.getState().edit('p-1', { contentMd: '第一笔' })
    const first = w.useStore.getState().saveNow('p-1')
    await laneTick()
    w.useStore.getState().edit('p-1', { contentMd: '第二笔' })
    const second = w.useStore.getState().saveNow('p-1')
    await flush()
    // 第一笔在途：第二发尚未提交（不并发——旧实现可双发在途）
    expect(w.submitCallsArr).toHaveLength(1)
    expect(w.lane.laneDepth('p-1')).toBe(2)
    await Promise.all([first, second])
    expect(w.submitCallsArr).toHaveLength(2)
    expect(w.contentLog).toEqual(['第一笔', '第二笔'])
    expect(w.api.notes.save).not.toHaveBeenCalled()
    expect(w.useStore.getState().noteByPaper['p-1']?.pending).toBe(false)
  })

  it('跨篇写互不阻塞：p-1 在途不阻塞 p-2 的写', async () => {
    const w = await loadWorld(['p-1', 'p-2'])
    w.useStore.getState().edit('p-1', { contentMd: '甲' })
    w.useStore.getState().edit('p-2', { contentMd: '乙' })
    void w.useStore.getState().saveNow('p-1')
    await laneTick()
    const b = w.useStore.getState().saveNow('p-2')
    await flush()
    expect(w.submitCallsArr).toHaveLength(2)
    await b
    expect(w.repos.notes.findByPaper('p-2')?.contentMd).toBe('乙')
  })
})
