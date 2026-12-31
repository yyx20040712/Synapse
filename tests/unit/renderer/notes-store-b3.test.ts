/**
 * [F-UIRES-03 B3] notes.store 状态机补格 —— 四态钮后端契约（always-active，
 * 不经 guardedDescribe——B3 状态机单测全格是 INV-106 的强制面）。
 *
 * 态空间（设计稿 v1.7 §2 B3——F1 终裁方案；store 可观测态 =
 * NoteDraft{ saving, pending, saveFailed }）：
 * | 格 | 触发 | 迁移 |
 * | 1 | clean+输入 | dirty（启防抖 T） |
 * | 2 | dirty+T 到 | saving（载荷=触发时快照） |
 * | 3 | dirty+点击 | saving（点击先清 T——saveNow） |
 * | 4 | saving+输入 | saving∧pending（新输入暂存草稿，不覆盖在途载荷） |
 * | 5 | saving+成功∧pending | pending 合并态转 dirty+启新防抖 T（消费时点一） |
 * | 6 | saving+成功∧¬pending | clean |
 * | 7 | saving+失败 | error∧pending 保持（INV-04：savedAt 不推进） |
 * | 8 | error+输入 | dirty∧缓冲消解（saveFailed 清除；未落库镜像 pending 保持） |
 * | 9 | error+点击 | saving（载荷=pending 合并态——消费时点二） |
 * | U1 | 卸载∧pending∧saving 在途 | 等待在途完成后以 pending 合并态立即落盘 |
 * | U2 | 卸载∧pending∧error | 卸载前以 pending 合并态立即重试落盘一次 |
 *
 * 注：镜像 pending=「草稿含未落库编辑」（dirty/saving∧pending/error 三态皆真，
 * 与抽象机的「saving 期编辑缓冲」不同维——缓冲消解指载荷已并入在途/草稿，
 * 镜像仅在落库成功时清）。卸载三族序列（切走切回/关面板/退出）见本文件
 * 切走切回/退出两族 + reader-notes-panel-b3.test.tsx 关面板族（组件级）。
 *
 * [W12-E2 02b] 观察面迁移：正向写唯一路由=paper-note-save topic 提交——统一真桥
 * 世界（在途=submitGate 门扣住、失败=执行刻装配陈旧 workspace-stale、载荷=桥提交
 * contentLog、落库=真实 DB 行、savedAt=真实行 updatedAt）；api.notes.save 作旧正向
 * 零调用哨兵。[裁决⑥] 合并落地后自动口拦——承接方=显式 saveNow 恰一 topic。
 * 篇 id 每用例互异（loadedOnce/loadSeq 模块态按篇分键，跨用例零串扰）。
 */
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// [B4-A R1 迁移] 节拍常量 IDLE_FLUSH_MS(600s)→IDLE_FLUSH_MS(1.5s，批注/总评共用单源)
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
// [顺序契约] api-client-mock 先于被测模块 import（顶层 vi.mock 拦截 api/client）
import { makeApiStub } from '../../utils/api-client-mock'
import { setupW4IsolationFixture, teardownW4IsolationFixture, db, repos, type W4IsolationKnobs, type W4SubmitGate } from '../../utils/w4-isolation-fixture'
import { seedPaper } from '../../utils/lineage-history-db'
import { makeTab } from '../../utils/factories'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { resetNoteAuthorityForTests } from '../../../src/renderer/features/notes/notes-authority'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import type { Note } from '../../../src/shared/models/note'

interface World {
  pid: string
  get: ReturnType<typeof vi.fn>
  submitCallsArr: number[]
  contentLog: string[]
  repos: typeof repos
  workspaceRef: { current: string }
  armGate(): void
  releaseGate(): void
}

let world: World
let settledSubmits = 0

/** 每用例独立真桥世界（篇 id 互异——loadedOnce/loadSeq 模块态按篇分键零串扰） */
function setupWorld(pid: string, armed = false): void {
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
  if (db.prepare('SELECT id FROM papers WHERE id = ?').get(pid) === undefined) seedPaper(db, pid)
  useReaderStore.setState({
    tabs: { [pid]: makeTab(pid, { instanceId: `i-${pid}` }) },
    order: [pid], activeId: pid
  })
  // 桥 submit 观测包装：载荷注释值入 contentLog（到达计数仍由夹具 knobs 承担——
  // 双处计数=同笔双计，故此层只记载荷）；结算计数入 settledSubmits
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
    pid,
    get,
    submitCallsArr,
    contentLog,
    repos,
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

/** 载入成功基线（真实空笔记行；get 动态读当前行=单写者服务器模型），返回基线行 */
async function loadBaseline(): Promise<Note> {
  const seeded = world.repos.notes.upsert({ paperId: world.pid, contentMd: '' })
  world.get.mockImplementation(() => ({ ok: true as const, data: world.repos.notes.findByPaper(world.pid) ?? seeded }))
  await useNotesStore.getState().load(world.pid)
  return seeded
}

describe('F-UIRES-03 B3 notes.store 状态机全格（四态钮后端契约）', () => {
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

  it('格1：clean+输入→dirty（pending 置位+防抖 T 排程）', async () => {
    setupWorld('p-b3-g1')
    await loadBaseline()
    expect(useNotesStore.getState().noteByPaper[world.pid]?.pending).toBe(false) // clean 起点

    useNotesStore.getState().edit(world.pid, { contentMd: '输入' })
    useNotesStore.getState().saveSoon(world.pid) // 面板 onEdit 契约：edit+saveSoon 成对
    const d = useNotesStore.getState().noteByPaper[world.pid]
    expect(d?.pending).toBe(true) // dirty
    expect(d?.saving).toBe(false)
    expect(d?.saveFailed).toBe(false)
    expect(vi.getTimerCount()).toBe(1) // 防抖 T 已排程
  })

  it('格2：dirty+防抖 T 到→saving（saving 置位+载荷=触发时草稿）', async () => {
    setupWorld('p-b3-g2', true)
    await loadBaseline()
    useNotesStore.getState().edit(world.pid, { contentMd: '新' })
    useNotesStore.getState().saveSoon(world.pid)
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS - 1)
    expect(world.submitCallsArr).toHaveLength(0) // T 未到不派发
    await vi.advanceTimersByTimeAsync(1)
    await waitSubmits(1)
    expect(world.contentLog).toEqual(['新']) // 载荷=触发时草稿（桥提交单元面）
    const inflightDraft = useNotesStore.getState().noteByPaper[world.pid]
    expect(inflightDraft?.saving).toBe(true) // saving（在途——门扣住）
    expect(inflightDraft?.saveFailed).toBe(false) // 派发即清 error 面（error+点击→saving 的共用口）
    world.releaseGate()
    await waitForSettles(1)
  })

  it('格3：dirty+点击→saving（点击先清防抖 T+立即落盘——saveNow）', async () => {
    setupWorld('p-b3-g3', true)
    await loadBaseline()
    useNotesStore.getState().edit(world.pid, { contentMd: '草稿' })
    useNotesStore.getState().saveSoon(world.pid)
    expect(vi.getTimerCount()).toBe(1)

    useNotesStore.getState().saveNow(world.pid)
    expect(vi.getTimerCount()).toBe(0) // 点击先清 T
    await waitSubmits(1) // 未到 1.5s 即落盘（派发=桥提交到达）
    expect(world.contentLog).toEqual(['草稿'])
    expect(useNotesStore.getState().noteByPaper[world.pid]?.saving).toBe(true)
    world.releaseGate()
    await waitForSettles(1)
  })

  it('格3 边界（RR1 k1-W1）：首载窗口内点击 saveNow→零派发；合并置冲突后承接方=显式 saveNow 恰一 topic', async () => {
    setupWorld('p-b3-g3b')
    const seeded = world.repos.notes.upsert({ paperId: world.pid, contentMd: '服务器内容' })
    let resolveGet!: (v: unknown) => void
    world.get.mockImplementationOnce(() => new Promise((r) => { resolveGet = r }))
    world.get.mockImplementation(() => ({ ok: true as const, data: world.repos.notes.findByPaper(world.pid) ?? seeded }))
    const loading = useNotesStore.getState().load(world.pid) // 首载挂起：loadedOnce 未打卡

    // 首载窗口内输入+点击（面板契约：edit+saveSoon 成对，钮点击=saveNow）——
    // !loadedOnce ∧ lastEditedAt 有值：saveNow/saveSoon 同门控吞（服务器基线
    // 未知不抢存半成品）
    useNotesStore.getState().edit(world.pid, { contentMd: '首载窗口输入' })
    useNotesStore.getState().saveSoon(world.pid)
    useNotesStore.getState().saveNow(world.pid)
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100)
    expect(world.submitCallsArr).toHaveLength(0) // 零 timer 零在途——点击零派发

    resolveGet({ ok: true as const, data: seeded })
    await loading // 合并落地（保用户字段）
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100)
    // [裁决⑥] 合并后 structureConflict 恒真——自动口拦（旧「补存承接」退役）
    expect(world.submitCallsArr).toHaveLength(0)
    // 显式保存承接：以刚读行恰一 topic
    useNotesStore.getState().saveNow(world.pid)
    await waitSubmits(1)
    expect(world.contentLog).toEqual(['首载窗口输入'])
    await waitForSettles(1)
    expect(world.repos.notes.findByPaper(world.pid)?.contentMd).toBe('首载窗口输入')
  })

  it('格4：saving+输入→saving∧pending（新输入暂存草稿，不覆盖在途载荷）', async () => {
    setupWorld('p-b3-g4', true)
    await loadBaseline()
    useNotesStore.getState().edit(world.pid, { contentMd: '第一次' })
    useNotesStore.getState().saveSoon(world.pid)
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100) // 在途（载荷=「第一次」闭包快照——门扣住）
    await waitSubmits(1)
    expect(useNotesStore.getState().noteByPaper[world.pid]?.saving).toBe(true)

    useNotesStore.getState().edit(world.pid, { contentMd: '第二次' }) // saving 中新输入
    const mid = useNotesStore.getState().noteByPaper[world.pid]
    expect(mid?.saving).toBe(true) // saving∧
    expect(mid?.pending).toBe(true) // pending（缓冲在草稿）
    expect(mid?.saveFailed).toBe(false)
    expect(mid?.contentMd).toBe('第二次')

    world.releaseGate() // 在途以旧载荷落库——不被新输入覆盖
    await waitForSettles(1)
    const d = useNotesStore.getState().noteByPaper[world.pid]
    expect(d?.contentMd).toBe('第二次') // 新输入不丢
    expect(d?.pending).toBe(true)
  })

  it('格5：saving+成功∧pending→pending 合并态转 dirty+启新防抖 T（消费时点一）', async () => {
    setupWorld('p-b3-g5', true)
    await loadBaseline()
    useNotesStore.getState().edit(world.pid, { contentMd: '第一次' })
    useNotesStore.getState().saveSoon(world.pid)
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100) // 在途（门扣住）
    useNotesStore.getState().edit(world.pid, { contentMd: '第二次' }) // 派发后新编辑（缓冲）

    world.releaseGate()
    await waitForSettles(1) // 成功回调落地
    const d = useNotesStore.getState().noteByPaper[world.pid]
    expect(d?.saving).toBe(false)
    expect(d?.contentMd).toBe('第二次') // 编辑态=pending 合并态
    expect(d?.pending).toBe(true) // 转 dirty（未落库）
    expect(vi.getTimerCount()).toBe(1) // 启新防抖 T（消费时点一）

    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100) // 新 T 到：合并态落库
    await waitForSettles(2)
    expect(world.submitCallsArr).toHaveLength(2)
    expect(world.contentLog).toEqual(['第一次', '第二次'])
    expect(useNotesStore.getState().noteByPaper[world.pid]?.pending).toBe(false) // clean
  })

  it('格6：saving+成功∧无 pending→clean（savedAt 推进+不启新防抖）', async () => {
    setupWorld('p-b3-g6')
    await loadBaseline()
    useNotesStore.getState().edit(world.pid, { contentMd: '唯一' })
    useNotesStore.getState().saveSoon(world.pid)
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100)
    await waitForSettles(1)
    const d = useNotesStore.getState().noteByPaper[world.pid]
    expect(d?.saving).toBe(false)
    expect(d?.pending).toBe(false)
    expect(d?.saveFailed).toBe(false)
    expect(d?.savedAt).toBe(world.repos.notes.findByPaper(world.pid)?.updatedAt) // savedAt=真实行服务端时间戳
    expect(vi.getTimerCount()).toBe(0) // clean 不启新 T
  })

  it('格7：saving+失败→error（saveFailed 置位）∧pending 保持（INV-04：savedAt 不推进）', async () => {
    setupWorld('p-b3-g7')
    const baseline = await loadBaseline()
    world.workspaceRef.current = 'stale' // 执行刻装配陈旧=真实业务失败
    useNotesStore.getState().edit(world.pid, { contentMd: '草稿' })
    useNotesStore.getState().saveSoon(world.pid)
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100)
    await waitForSettles(1)
    const d = useNotesStore.getState().noteByPaper[world.pid]
    expect(d?.saving).toBe(false)
    expect(d?.saveFailed).toBe(true) // error
    expect(d?.pending).toBe(true) // pending 保持
    expect(d?.savedAt).toBe(baseline.updatedAt) // 失败不推进 savedAt（=基线行服务端时间戳）
  })

  it('格8：error+输入→dirty∧缓冲消解（saveFailed 清除；未落库镜像 pending 保持）', async () => {
    setupWorld('p-b3-g8')
    await loadBaseline()
    world.workspaceRef.current = 'stale'
    useNotesStore.getState().edit(world.pid, { contentMd: '草稿' })
    useNotesStore.getState().saveSoon(world.pid)
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100) // error
    await waitForSettles(1)
    expect(useNotesStore.getState().noteByPaper[world.pid]?.saveFailed).toBe(true)

    useNotesStore.getState().edit(world.pid, { contentMd: '再输入' })
    const d = useNotesStore.getState().noteByPaper[world.pid]
    expect(d?.saveFailed).toBe(false) // 清 error（缓冲并入 dirty 编辑态）
    expect(d?.saving).toBe(false)
    expect(d?.pending).toBe(true) // 镜像语义=未落库（非 saving 期缓冲位）
  })

  it('格9：error+点击→saving（载荷=pending 合并态且缓冲消解——消费时点二）', async () => {
    setupWorld('p-b3-g9')
    await loadBaseline()
    world.workspaceRef.current = 'stale'
    useNotesStore.getState().edit(world.pid, { contentMd: '合并态' })
    useNotesStore.getState().saveSoon(world.pid)
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100) // error（pending 保持）
    await waitForSettles(1)
    expect(useNotesStore.getState().noteByPaper[world.pid]?.saveFailed).toBe(true)

    world.workspaceRef.current = 'default'
    world.armGate()
    useNotesStore.getState().saveNow(world.pid) // 点击重试
    await waitSubmits(2)
    expect(world.contentLog).toEqual(['合并态', '合并态']) // 载荷=pending 合并态
    const mid = useNotesStore.getState().noteByPaper[world.pid]
    expect(mid?.saving).toBe(true) // 在途（门扣住）
    expect(mid?.saveFailed).toBe(false) // error 清除→saving
    world.releaseGate()
    await waitForSettles(2)
    expect(useNotesStore.getState().noteByPaper[world.pid]?.pending).toBe(false) // 重试成功→clean
  })

  // ── 卸载面（U1/U2 + 三族序列）──

  it('U1：pending∧saving 在途→flush 等待在途完成后以 pending 合并态立即落盘', async () => {
    setupWorld('p-b3-u1', true)
    await loadBaseline()
    useNotesStore.getState().edit(world.pid, { contentMd: '第一次' })
    useNotesStore.getState().saveSoon(world.pid)
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100) // 在途（门扣住）
    useNotesStore.getState().edit(world.pid, { contentMd: '第二次' }) // pending 缓冲

    const flushing = useNotesStore.getState().flush(world.pid) // 卸载时调（不 await 在途前的派发）
    world.releaseGate() // 在途稍后完成
    await flushing
    await waitForSettles(2)
    // 在途完成后立即（不等新防抖 1.5s）以合并态落盘
    expect(world.submitCallsArr).toHaveLength(2)
    expect(world.contentLog).toEqual(['第一次', '第二次'])
    const d = useNotesStore.getState().noteByPaper[world.pid]
    expect(d?.pending).toBe(false) // 落库完成
    expect(d?.savedAt).toBe(world.repos.notes.findByPaper(world.pid)?.updatedAt)
  })

  it('U2：pending∧error→flush 卸载前以 pending 合并态立即重试落盘一次', async () => {
    setupWorld('p-b3-u2')
    await loadBaseline()
    world.workspaceRef.current = 'stale'
    useNotesStore.getState().edit(world.pid, { contentMd: '草稿' })
    useNotesStore.getState().saveSoon(world.pid)
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100) // error（无 timer、无在途）
    await waitForSettles(1)
    expect(vi.getTimerCount()).toBe(0)

    world.workspaceRef.current = 'default'
    await useNotesStore.getState().flush(world.pid) // 卸载：立即重试一次
    await waitForSettles(2)
    expect(world.submitCallsArr).toHaveLength(2)
    expect(world.contentLog).toEqual(['草稿', '草稿'])
    expect(useNotesStore.getState().noteByPaper[world.pid]?.pending).toBe(false) // 重试成功→clean
  })

  it('U 边界：clean/dirty（无在途无 error）flush=no-op（防抖 timer 通道承接，不强制立即）', async () => {
    setupWorld('p-b3-ub')
    await loadBaseline()
    await useNotesStore.getState().flush(world.pid) // clean
    useNotesStore.getState().edit(world.pid, { contentMd: '窗口内' })
    useNotesStore.getState().saveSoon(world.pid) // dirty（timer 在排）
    await useNotesStore.getState().flush(world.pid)
    expect(world.submitCallsArr).toHaveLength(0) // 不抢跑：普通 dirty 由既有防抖通道落盘
    expect(vi.getTimerCount()).toBe(1)
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100)
    await waitForSettles(1)
    expect(world.submitCallsArr).toHaveLength(1) // 既有通道兑现
  })

  it('序列族·切走切回：saving∧pending 在途切走（flush）→合并态落库→切回 load 整版取已落库值', async () => {
    // 单写者服务器模型：topic 提交成功推进真实 DB 行；切走=组件调 flush（组件级钩子
    // 另测）；切回=load（pendingEdit 已清→整版——flush 落库后无合并回填）
    setupWorld('p-b3-sq1', true)
    await loadBaseline()

    useNotesStore.getState().edit(world.pid, { contentMd: '切走前输入' })
    useNotesStore.getState().saveSoon(world.pid)
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100) // 在途（挂起）
    useNotesStore.getState().edit(world.pid, { contentMd: '切走瞬间输入' }) // pending 维

    const flushing = useNotesStore.getState().flush(world.pid) // 切走
    world.releaseGate() // 在途完成
    await flushing // 合并态立即落库
    await waitForSettles(2)
    expect(world.repos.notes.findByPaper(world.pid)?.contentMd).toBe('切走瞬间输入')

    await useNotesStore.getState().load(world.pid) // 切回
    const d = useNotesStore.getState().noteByPaper[world.pid]
    expect(d?.contentMd).toBe('切走瞬间输入') // 整版取已落库值（无未保存编辑）
    expect(d?.pending).toBe(false)
    expect(d?.savedAt).toBe(world.repos.notes.findByPaper(world.pid)?.updatedAt)
  })

  it('序列族·退出：saving∧pending/error 全程保持退出拦截信号（tabDirty 输入恒真——INV-22 通道）', async () => {
    setupWorld('p-b3-sq2', true)
    await loadBaseline()
    // 退出拦截族消费的 IO 信号源（[B4-A R2 迁移] tabDirtySignals 退役——灰点改
    // U 单源后，quitDirty 的 notes 输入=noteByPaper.pending 直读）
    const signals = (pid: string): { notesPending: boolean } => ({
      notesPending: useNotesStore.getState().noteByPaper[pid]?.pending === true
    })

    useNotesStore.getState().edit(world.pid, { contentMd: '退出窗口' })
    useNotesStore.getState().saveSoon(world.pid)
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100) // 在途（门扣住）
    useNotesStore.getState().edit(world.pid, { contentMd: '退出窗口二' }) // saving∧pending
    expect(signals(world.pid).notesPending).toBe(true) // 退出拦截信号在途保持

    world.releaseGate()
    await waitForSettles(1) // 成功但 pending 存在（消费时点一→dirty）
    expect(signals(world.pid).notesPending).toBe(true) // 新防抖未落库——仍拦截

    world.workspaceRef.current = 'stale'
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100) // 新 T 到：真实失败→error
    await waitForSettles(2)
    expect(useNotesStore.getState().noteByPaper[world.pid]?.saveFailed).toBe(true)
    expect(signals(world.pid).notesPending).toBe(true) // error 态仍拦截（卸载重试=面板路径）

    world.workspaceRef.current = 'default'
    await useNotesStore.getState().flush(world.pid) // 卸载重试成功
    await waitForSettles(3)
    expect(signals(world.pid).notesPending).toBe(false) // 拦截解除（clean）
  })
})
