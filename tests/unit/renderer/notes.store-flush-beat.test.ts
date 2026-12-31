/**
 * [W12-E2 01 批中性拆件] notes.store 1.5s 节拍与可等待收口面——原
 * notes.store.test.ts :434–580 describe 整体迁驻。拆件目的：原件为存量行锁件
 * （scripts/test-len-locks.json），为 02 批改写腾行数余量。
 *
 * [W12-E2 02b] 观察面迁移：正向写唯一路由=paper-note-save topic 提交——统一真桥
 * 世界（在途=submitGate 门扣住、失败=执行刻装配陈旧 workspace-stale、载荷=桥提交
 * contentLog、落库=真实 DB 行）；api.notes.save 作旧正向零调用哨兵。篇 id 每用例
 * 互异（loadedOnce/loadSeq 模块态按篇分键，跨用例零串扰）。
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// [B4-A R1 迁移] 节拍常量 AUTOSAVE_DEBOUNCE_MS(600s)→IDLE_FLUSH_MS(1.5s，批注/总评共用单源)
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
// [顺序契约] api-client-mock 先于被测模块 import（顶层 vi.mock 拦截 api/client）
import { makeApiStub } from '../../utils/api-client-mock'
import { setupW4IsolationFixture, teardownW4IsolationFixture, db, repos, type W4IsolationKnobs, type W4SubmitGate } from '../../utils/w4-isolation-fixture'
import { seedPaper } from '../../utils/lineage-history-db'
import { makeTab } from '../../utils/factories'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { resetNoteAuthorityForTests } from '../../../src/renderer/features/notes/notes-authority'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'

interface World {
  pids: string[]
  get: ReturnType<typeof vi.fn>
  submitCallsArr: number[]
  contentLog: string[]
  workspaceRef: { current: string }
  armGate(): void
  releaseGate(): void
}

let world: World
let settledSubmits = 0

/** 每用例独立真桥世界（篇 id 互异；多篇同装——flushAll 双篇格共用） */
function setupWorld(pids: string[], armed = false): void {
  const get = vi.fn()
  const save = vi.fn()
  makeApiStub({ notes: { get, save } })
  const submitCallsArr: number[] = []
  const contentLog: string[] = []
  let holdGate: W4SubmitGate | null = null
  let gateArmed = armed
  const workspaceRef = { current: 'default' }
  const knobs: W4IsolationKnobs & { submitCallsArr: number[]; submitCommandsArr: string[] } = {
    workspaceRef,
    submitCalls: () => submitCallsArr,
    submitCommands: () => [],
    submitGate: () => {
      if (holdGate !== null) return holdGate
      if (gateArmed && submitCallsArr.length > 0) holdGate = { requestId: submitCallsArr[submitCallsArr.length - 1] ?? 0, release: () => undefined, armed: false }
      return holdGate
    },
    failRequestIds: () => new Set<number>(),
    submitCallsArr,
    submitCommandsArr: []
  }
  setupW4IsolationFixture(knobs)
  const tabs: Record<string, ReturnType<typeof makeTab>> = {}
  for (const pid of pids) {
    if (db.prepare('SELECT id FROM papers WHERE id = ?').get(pid) === undefined) seedPaper(db, pid)
    tabs[pid] = makeTab(pid, { instanceId: `i-${pid}` })
  }
  useReaderStore.setState({ tabs, order: pids, activeId: pids[0]! })
  // 桥 submit 观测包装：载荷 contentMd 入 contentLog（到达计数由夹具 knobs 承担——
  // 双处计数=同笔双计）；结算计数入 settledSubmits
  const bridge = window.apiHistoryIsolation!
  const real = bridge.submit.bind(bridge)
  bridge.submit = async (req) => {
    const unit = (req.request as { unit?: { command?: string; forward?: { contentMd?: string } } }).unit
    if (unit?.command === 'paper-note-save') contentLog.push(unit.forward?.contentMd ?? '')
    try {
      return await real(req)
    } finally {
      settledSubmits += 1
    }
  }
  world = {
    pids,
    get,
    submitCallsArr,
    contentLog,
    workspaceRef,
    armGate: (): void => { gateArmed = true },
    releaseGate: (): void => { holdGate?.release(); holdGate = null; gateArmed = false }
  }
}

const drain = async (turns = 60): Promise<void> => { for (let i = 0; i < turns; i++) await Promise.resolve() }
const waitSubmits = async (n: number): Promise<void> => {
  for (let i = 0; i < 5000 && world.submitCallsArr.length < n; i++) await Promise.resolve()
  await drain(200)
}
const waitForSettles = async (n: number): Promise<void> => {
  for (let i = 0; i < 5000 && settledSubmits < n; i++) await Promise.resolve()
  await drain(200)
}

/** 载入成功基线（真实空笔记行；get 按篇动态读当前行=单写者服务器模型） */
async function loadBaseline(pid: string): Promise<void> {
  const seeded = repos.notes.upsert({ paperId: pid, contentMd: '' })
  world.get.mockImplementation((req: { paperId: string }) => ({
    ok: true as const,
    data: repos.notes.findByPaper(req.paperId) ?? seeded
  }))
  await useNotesStore.getState().load(pid)
}

describe('notes.store 1.5s 节拍与可等待收口面（F-VISFB-11→B4-A R1）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    useNotesStore.getState().resetEditStateForTests()
    resetNoteAuthorityForTests()
    useReaderStore.setState({ tabs: {}, order: [], activeId: null })
    settledSubmits = 0
  })
  afterEach(() => {
    teardownW4IsolationFixture()
    vi.useRealTimers()
  })

  it('节拍边界下沿：1_499ms 零提交（api.notes.save 旧正向零调用）', async () => {
    setupWorld(['p-fb0-a'])
    const save = vi.fn()
    makeApiStub({ notes: { get: world.get, save } })
    await loadBaseline(world.pids[0]!)
    useNotesStore.getState().edit(world.pids[0]!, { contentMd: '草稿' })
    useNotesStore.getState().saveSoon(world.pids[0]!)
    await vi.advanceTimersByTimeAsync(1_499)
    expect(world.submitCallsArr).toHaveLength(0)
    expect(save).not.toHaveBeenCalled()
  })

  it('节拍边界上沿：1_500ms 恰提交一次（载荷=最新草稿）', async () => {
    setupWorld(['p-fb1-a'])
    await loadBaseline(world.pids[0]!)
    useNotesStore.getState().edit(world.pids[0]!, { contentMd: '草稿' })
    useNotesStore.getState().saveSoon(world.pids[0]!)
    await vi.advanceTimersByTimeAsync(1_500)
    await waitForSettles(1)
    expect(world.submitCallsArr).toHaveLength(1)
    expect(world.contentLog).toEqual(['草稿'])
    expect(repos.notes.findByPaper(world.pids[0]!)?.contentMd).toBe('草稿')
  })

  it('在途新输入后：旧在途完成不清新编辑标记，重排防抖到期再写最新值', async () => {
    setupWorld(['p-fb2-a'], true)
    await loadBaseline(world.pids[0]!)
    const pid = world.pids[0]!
    useNotesStore.getState().edit(pid, { contentMd: '第一次' })
    useNotesStore.getState().saveSoon(pid)
    // 防抖到期：在途（载荷=「第一次」闭包快照），提交门扣住不回执
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
    await waitSubmits(1)
    // 在途新输入（面板契约：edit+saveSoon 成对——防抖重排）
    useNotesStore.getState().edit(pid, { contentMd: '最新值' })
    useNotesStore.getState().saveSoon(pid)
    world.releaseGate()
    await waitForSettles(1)
    // 序号守卫：派发后又有新编辑——旧成功不清未保存标记
    expect(useNotesStore.getState().noteByPaper[pid]?.pending).toBe(true)
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
    await waitForSettles(2)
    expect(world.submitCallsArr).toHaveLength(2)
    expect(world.contentLog).toEqual(['第一次', '最新值'])
    expect(useNotesStore.getState().noteByPaper[pid]?.pending).toBe(false)
  })

  it('saveNow 可等待：返回在途 promise，保存完成才 resolve（直通 dispatchSave）', async () => {
    setupWorld(['p-fb3-a'], true)
    await loadBaseline(world.pids[0]!)
    const pid = world.pids[0]!
    useNotesStore.getState().edit(pid, { contentMd: '立即存' })
    let settled = false
    const saving = useNotesStore.getState().saveNow(pid).then(() => { settled = true })
    expect(settled).toBe(false)
    await drain()
    expect(settled).toBe(false)
    expect(world.submitCallsArr).toHaveLength(1)
    world.releaseGate()
    await saving
    expect(settled).toBe(true)
    expect(useNotesStore.getState().noteByPaper[pid]?.pending).toBe(false)
  })

  it('flushAllNow：写入新稿后清待写提示，再次收口不重复提交', async () => {
    setupWorld(['pending-pair'])
    const pid = world.pids[0]!
    const read = () => useNotesStore.getState()
    await loadBaseline(pid)
    read().edit(pid, { contentMd: '新稿' })
    expect(read().noteByPaper[pid]?.pending).toBe(true)

    await read().flushAllNow()
    expect(read().noteByPaper[pid]?.pending).toBe(false)
    expect(repos.notes.findByPaper(pid)?.contentMd).toBe('新稿')
    expect(world.submitCallsArr).toHaveLength(1)
    await read().flushAllNow()
    expect(world.submitCallsArr).toHaveLength(1)
  })

  it('flushAll：快照遍历逐篇收口——error 篇立即重试、dirty 篇 timer 通道承接', async () => {
    setupWorld(['p-fb4-a', 'p-fb4-b'])
    const [pa, pb] = world.pids as [string, string]
    await loadBaseline(pa)
    await loadBaseline(pb)
    // p-1：防抖到期即真实失败（装配陈旧——error 态，flush 的立即重试面）
    world.workspaceRef.current = 'stale'
    useNotesStore.getState().edit(pa, { contentMd: '甲' })
    useNotesStore.getState().saveSoon(pa)
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
    await waitForSettles(1)
    expect(useNotesStore.getState().noteByPaper[pa]?.saveFailed).toBe(true)
    // p-2：dirty（timer 在排——flush 的 no-op 面，既有通道承接）
    world.workspaceRef.current = 'default'
    useNotesStore.getState().edit(pb, { contentMd: '乙' })
    useNotesStore.getState().saveSoon(pb)
    await useNotesStore.getState().flushAll()
    await waitForSettles(2)
    expect(world.submitCallsArr).toHaveLength(2)
    expect(world.contentLog).toEqual(['甲', '甲']) // error 篇立即重试（载荷同源）
    expect(repos.notes.findByPaper(pa)?.contentMd).toBe('甲')
    expect(useNotesStore.getState().noteByPaper[pa]?.pending).toBe(false)
    expect(useNotesStore.getState().noteByPaper[pb]?.pending).toBe(true)
    expect(vi.getTimerCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
    await waitForSettles(3)
    expect(world.submitCallsArr).toHaveLength(3)
    expect(world.contentLog).toEqual(['甲', '甲', '乙'])
    expect(repos.notes.findByPaper(pb)?.contentMd).toBe('乙')
    expect(useNotesStore.getState().noteByPaper[pb]?.pending).toBe(false)
  })

  it('flushAll 串行：前篇收口完成才处理后篇（无 Promise.all 并发派发）', async () => {
    setupWorld(['p-fb5-a', 'p-fb5-b'])
    const [pa, pb] = world.pids as [string, string]
    await loadBaseline(pa)
    await loadBaseline(pb)
    // 两篇各自防抖到期且均真实失败（装配陈旧——双 error 态）
    world.workspaceRef.current = 'stale'
    useNotesStore.getState().edit(pa, { contentMd: '甲' })
    useNotesStore.getState().saveSoon(pa)
    useNotesStore.getState().edit(pb, { contentMd: '乙' })
    useNotesStore.getState().saveSoon(pb)
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
    await waitForSettles(2)
    expect(useNotesStore.getState().noteByPaper[pa]?.saveFailed).toBe(true)
    expect(useNotesStore.getState().noteByPaper[pb]?.saveFailed).toBe(true)
    world.workspaceRef.current = 'default'
    world.armGate()
    const flushing = useNotesStore.getState().flushAll()
    // p-1 的重试挂起（提交第三笔被门扣住）——串行语义：p-2 的重试不得先行派发
    await waitSubmits(3)
    expect(world.submitCallsArr).toHaveLength(3)
    world.releaseGate() // p-1 重试结算
    await flushing
    await waitForSettles(4)
    expect(world.submitCallsArr).toHaveLength(4)
    expect(world.contentLog).toEqual(['甲', '乙', '甲', '乙'])
    expect(repos.notes.findByPaper(pb)?.contentMd).toBe('乙')
    expect(useNotesStore.getState().noteByPaper[pa]?.pending).toBe(false)
    expect(useNotesStore.getState().noteByPaper[pb]?.pending).toBe(false)
  })
})
