// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { guardedDescribe } from '../../utils/guard'
// [B4-A R1 迁移] 节拍常量 AUTOSAVE_DEBOUNCE_MS(600s)→IDLE_FLUSH_MS(1.5s，批注/总评共用单源)
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
// [顺序契约] api-client-mock 先于被测模块 import（顶层 vi.mock 拦截 api/client——
// client 的 api 绑定=共享桩对象，notes.get/save 每用例经 makeApiStub 重填）
import { makeApiStub } from '../../utils/api-client-mock'
import { setupW4IsolationFixture, teardownW4IsolationFixture, db, repos, type W4IsolationKnobs, type W4SubmitGate } from '../../utils/w4-isolation-fixture'
import { seedPaper, type Repos } from '../../utils/lineage-history-db'
import { makeTab } from '../../utils/factories'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { resetNoteAuthorityForTests } from '../../../src/renderer/features/notes/notes-authority'
import type { Note } from '../../../src/shared/models/note'

// [W12-E2 02b] 统一真桥世界（家族 1 notes 模式，静态绑定+每用例重装夹具）：
// 正向写唯一路由=paper-note-save topic 提交——观察点=submitCallsArr/submitCommandsArr
// ＋真实 DB 行；api.notes.save 作旧正向零调用哨兵（局部逆写 historyWriteNow 仍
// strict notes.save 且必带完整 expected）。
// [裁决⑥] 合并落地后 saveFailed/structureConflict 恒真——自动口拦（防抖及自动收
// 口零提交），显式 saveNow 才以刚读行恰一 topic（成功清 pending/冲突）。

/** 每用例独立真桥世界（活模块绑定＋fresh coordinator/DB——夹具每用例重装） */
interface World {
  useStore: typeof useNotesStore
  pid: string
  knobs: W4IsolationKnobs & { submitCallsArr: number[]; submitCommandsArr: string[]; workspaceRef: { current: string } }
  repos: Repos
  armGate(): void
  releaseGate(): void
}

function setupWorld(get: { mockImplementation(impl: () => unknown): unknown }, save: unknown, pid: string): World {
  makeApiStub({ notes: { get, save } })
  const submitCallsArr: number[] = []
  const submitCommandsArr: string[] = []
  let holdGate: W4SubmitGate | null = null
  let gateArmed = false
  const knobs: W4IsolationKnobs & { submitCallsArr: number[]; submitCommandsArr: string[]; workspaceRef: { current: string } } = {
    workspaceRef: { current: 'default' },
    submitCalls: () => submitCallsArr,
    submitCommands: () => submitCommandsArr,
    submitGate: () => {
      if (holdGate !== null) return holdGate
      if (gateArmed && submitCallsArr.length > 0) holdGate = { requestId: submitCallsArr[submitCallsArr.length - 1] ?? 0, release: () => undefined, armed: false }
      return holdGate
    },
    failRequestIds: () => new Set<number>(),
    submitCallsArr,
    submitCommandsArr
  }
  setupW4IsolationFixture(knobs)
  if (db.prepare('SELECT id FROM papers WHERE id = ?').get(pid) === undefined) seedPaper(db, pid)
  // 篇实例 seed（writeNoteViaTopic fail-closed 需 instanceId；本件零渲染挂载——
  // tab 最小形态字面量，写路只触 instanceId/dirty/echo；篇 id 每用例互异——
  // loadedOnce/loadSeq 模块态按篇分键，跨用例零串扰）
  useReaderStore.setState({
    tabs: { [pid]: makeTab(pid, { instanceId: `i-${pid}` }) },
    order: [pid],
    activeId: pid
  })
  return {
    useStore: useNotesStore,
    pid,
    knobs,
    repos,
    armGate: (): void => { gateArmed = true },
    releaseGate: (): void => { holdGate?.release(); holdGate = null; gateArmed = false }
  }
}

/** 真实权威行预置＋get 桩同源（expectedRow 核账对真实库——id/updatedAt 必须一致） */
function seedAuthority(world: World, get: { mockImplementation(impl: () => unknown): unknown }, contentMd: string): Note {
  const seeded = world.repos.notes.upsert({ paperId: world.pid, contentMd })
  get.mockImplementation(() => ({ ok: true as const, data: seeded }))
  return seeded
}

guardedDescribe('SR-NOTE-02', 'notes.store —— 防抖自动保存', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    useNotesStore.getState().resetEditStateForTests()
    resetNoteAuthorityForTests()
    useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  })
  afterEach(() => {
    teardownW4IsolationFixture()
    vi.useRealTimers()
  })

  it('load 写入；edit 标 dirty；防抖窗口后保存一次（topic 恰一提交落库）', async () => {
    const get = vi.fn()
    const save = vi.fn()
    const world = setupWorld(get, save, 'p-u1')
    seedAuthority(world, get, '旧')

    await world.useStore.getState().load(world.pid)
    expect(world.useStore.getState().noteByPaper[world.pid]?.contentMd).toBe('旧')

    world.useStore.getState().edit(world.pid, { contentMd: '新1' })
    world.useStore.getState().saveSoon(world.pid)
    world.useStore.getState().edit(world.pid, { contentMd: '新2' })
    world.useStore.getState().saveSoon(world.pid)
    expect(world.knobs.submitCallsArr).toHaveLength(0)

    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100)
    expect(world.knobs.submitCallsArr).toHaveLength(1)
    expect(world.knobs.submitCommandsArr).toContain('paper-note-save')
    expect(save).not.toHaveBeenCalled() // 正向写不触旧 IPC
    expect(world.repos.notes.findByPaper(world.pid)?.contentMd).toBe('新2')
  })

  it('保存后 savedAt 更新；saving 态翻转', async () => {
    const world = setupWorld(vi.fn(), vi.fn(), 'p-u2')
    // [W12-E2 02b] 初始缺行且目标空正文=零业务变化（不为自动保存造行）——本格写
    // 非空正文锁「保存成功推进 savedAt」契约（无 edit 打点=不经首载门控——旧格同形）
    world.useStore.setState({ noteByPaper: { [world.pid]: { contentMd: '初稿值', saving: false, savedAt: null, pending: false, saveFailed: false } } })
    world.useStore.getState().saveSoon(world.pid)
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100)
    // 回显行=真实 DB 行（真实时间戳——savedAt 与库一致）
    expect(world.useStore.getState().noteByPaper[world.pid]?.savedAt).toBe(world.repos.notes.findByPaper(world.pid)?.updatedAt)
  })

  it('load 期间草稿被编辑：字段级合并，用户碰过的字段赢（同毫秒 edit 同样受保护）', async () => {
    const get = vi.fn()
    // 场景 1：fake timers 冻结时间轴——load 发起与 edit 同处一个毫秒（>= 语义：
    // 同毫秒的 edit 必然晚于 load 调用，同样受保护）。用户改 contentMd →
    // contentMd 保用户输入，savedAt 取服务器
    const world = setupWorld(get, vi.fn(), 'p-u3')
    const seeded = seedAuthority(world, get, '服务器旧内容')
    const loading = world.useStore.getState().load(world.pid)
    world.useStore.getState().edit(world.pid, { contentMd: '用户输入' })
    await loading
    const merged = world.useStore.getState().noteByPaper[world.pid]
    expect(merged?.contentMd).toBe('用户输入')
    expect(merged?.savedAt).toBe(seeded.updatedAt)

    // 场景 2：不触碰字段（无编辑的另一侧）由场景 3 整版承载
    // （[A2 F-CONTRACTA-01] title 停用——编辑域坍缩为 contentMd 单字段，
    //  原「只改 title → contentMd 取服务器」场景随字段消亡）

    // 场景 3（新不变量的另一侧）：编辑已落库（topic 成功清"未保存编辑"标记）→
    // 再次 load 整版落地取服务器
    await world.useStore.getState().load(world.pid) // 首载落地（打首载标记，防抖门控放行）
    world.useStore.getState().edit(world.pid, { contentMd: '已保存编辑' })
    // [裁决⑥] 场景 1 的合并置 structureConflict 恒真——自动口拦；显式保存以刚读行
    // 恰一 topic 落库清"未保存编辑"标记
    await world.useStore.getState().saveNow(world.pid)
    expect(world.knobs.submitCallsArr).toHaveLength(1)
    await world.useStore.getState().load(world.pid) // 无未保存编辑 → 整版落地
    const landed = world.useStore.getState().noteByPaper[world.pid]
    expect(landed?.contentMd).toBe('服务器旧内容')
  })

  it('迟到的旧 load 响应被丢弃', async () => {
    let resolveFirst!: (v: unknown) => void
    const get = vi.fn()
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r }))
      .mockImplementationOnce(async () => ({ ok: true as const, data: null }))
    const world = setupWorld(get, vi.fn(), 'p-u4')

    const first = world.useStore.getState().load(world.pid) // 旧请求：挂起
    const second = world.useStore.getState().load(world.pid) // 新请求：立即完成
    await second
    expect(world.useStore.getState().noteByPaper[world.pid]?.contentMd).toBe('')

    resolveFirst({
      ok: true,
      data: { id: 'n-1', paperId: 'p-1', contentMd: '迟到内容', createdAt: 't', updatedAt: 't' }
    })
    await first
    expect(world.useStore.getState().noteByPaper[world.pid]?.contentMd).toBe('')
  })

  it('迟到的旧 load 失败被丢弃：仅最新请求的失败上抛', async () => {
    let rejectFirst!: (r: { ok: false; error: { code: string; message: string } }) => void
    const get = vi.fn()
      .mockImplementationOnce(() => new Promise((_, rej) => { rejectFirst = rej }))
      .mockImplementationOnce(async () => ({ ok: true as const, data: null }))
    const world = setupWorld(get, vi.fn(), 'p-u5')

    const first = world.useStore.getState().load(world.pid) // 旧请求：挂起且注定失败
    const second = world.useStore.getState().load(world.pid) // 新请求：立即成功
    await second
    rejectFirst({ ok: false, error: { code: 'E_NOTES', message: '旧失败' } })
    await first // 旧失败按迟到丢弃：不得 reject（reject 会让本用例直接红）
    expect(world.useStore.getState().noteByPaper[world.pid]?.savedAt).toBeNull()
  })

  it('首次 load 落地前编辑不触发保存，落地后合并置冲突——自动口零提交、显式保存恰一 topic', async () => {
    let resolveGet!: (v: unknown) => void
    const get = vi.fn().mockImplementationOnce(() => new Promise((r) => { resolveGet = r }))
    const save = vi.fn()
    const world = setupWorld(get, save, 'p-u6')
    const seeded = world.repos.notes.upsert({ paperId: world.pid, contentMd: '服务器旧内容' })
    get.mockImplementation(() => ({ ok: true as const, data: seeded }))

    // 首载挂起期间用户编辑（模拟面板 onEdit：edit + saveSoon）
    const loading = world.useStore.getState().load(world.pid)
    world.useStore.getState().edit(world.pid, { contentMd: '用户输入' })
    world.useStore.getState().saveSoon(world.pid)
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100) // 防抖窗口跨过：首载未落地不得保存半成品
    expect(world.knobs.submitCallsArr).toHaveLength(0)

    resolveGet({ ok: true, data: seeded })
    await loading // 保护合并落地 → [裁决⑥] 自动口拦（零补存提交）
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100)
    expect(world.knobs.submitCallsArr).toHaveLength(0) // 合并后 structureConflict 恒真——防抖/自动收口零提交
    // 显式保存以刚读行恰一 topic
    await world.useStore.getState().saveNow(world.pid)
    expect(world.knobs.submitCallsArr).toHaveLength(1)
    expect(save).not.toHaveBeenCalled()
    expect(world.repos.notes.findByPaper(world.pid)?.contentMd).toBe('用户输入')
  })

  it('load 失败→用户编辑→重试成功：编辑不被覆盖；显式保存恰一 topic 补存', async () => {
    const get = vi.fn()
      .mockImplementationOnce(async () => ({ ok: false as const, error: { code: 'E_NOTES', message: '失败' } }))
    const save = vi.fn()
    const world = setupWorld(get, save, 'p-u7')
    const seeded = world.repos.notes.upsert({ paperId: world.pid, contentMd: '服务器旧内容' })
    get.mockImplementation(() => ({ ok: true as const, data: seeded }))

    // 首载失败（不打卡首载标记）
    await expect(world.useStore.getState().load(world.pid)).rejects.toBeInstanceOf(Error)
    // 失败后的编辑（store 契约层面：编辑时刻早于重试 load 的发起时刻）
    world.useStore.getState().edit(world.pid, { contentMd: '用户输入' })
    world.useStore.getState().saveSoon(world.pid)
    vi.advanceTimersByTime(IDLE_FLUSH_MS + 500) // 用户稍后才点重试：编辑时刻严格早于重试发起时刻
    // 重试成功：编辑早于本次 load——仍须合并而非整版覆盖
    await world.useStore.getState().load(world.pid)
    const merged = world.useStore.getState().noteByPaper[world.pid]
    expect(merged?.contentMd).toBe('用户输入')
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100)
    expect(world.knobs.submitCallsArr).toHaveLength(0) // 合并后自动口拦——零自动提交
    await world.useStore.getState().saveNow(world.pid) // 显式保存恰一 topic 补存
    expect(world.knobs.submitCallsArr).toHaveLength(1)
    expect(save).not.toHaveBeenCalled()
    expect(world.repos.notes.findByPaper(world.pid)?.contentMd).toBe('用户输入')
  })

  it('防抖窗口内切走切回：未保存编辑不被覆盖', async () => {
    const get = vi.fn()
    const save = vi.fn()
    const world = setupWorld(get, save, 'p-u8')
    seedAuthority(world, get, '服务器旧内容')

    await world.useStore.getState().load(world.pid) // 首载落地
    world.useStore.getState().edit(world.pid, { contentMd: '窗口内编辑' })
    world.useStore.getState().saveSoon(world.pid) // 防抖排程，不推进到到期 = 窗口内切走
    vi.advanceTimersByTime(1000) // 窗口内流逝（<防抖窗），编辑时刻早于切回的 load
    await world.useStore.getState().load(world.pid) // 切回触发：须合并非覆盖
    const merged = world.useStore.getState().noteByPaper[world.pid]
    expect(merged?.contentMd).toBe('窗口内编辑')
    expect(world.knobs.submitCallsArr).toHaveLength(0) // 窗口未到 + 合并自动口拦：尚无提交
  })

  it('保存进行中再编辑：旧保存成功不误清新编辑的未保存标记', async () => {
    const get = vi.fn()
    const save = vi.fn()
    const world = setupWorld(get, save, 'p-u9')
    seedAuthority(world, get, '服务器旧内容')

    await world.useStore.getState().load(world.pid) // 首载落地
    world.useStore.getState().edit(world.pid, { contentMd: '第一次编辑' })
    world.useStore.getState().saveSoon(world.pid)
    world.armGate()
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100) // 防抖到期：topic 派发但挂起（门扣住）
    expect(world.knobs.submitCallsArr).toHaveLength(1)

    world.useStore.getState().edit(world.pid, { contentMd: '新编辑' }) // 保存进行中再编辑（面板会重排防抖）
    world.useStore.getState().saveSoon(world.pid)

    world.releaseGate() // 旧保存的成功回执落地
    await vi.advanceTimersByTimeAsync(0)

    await world.useStore.getState().load(world.pid) // 旧保存成功后立即 load
    const merged = world.useStore.getState().noteByPaper[world.pid]
    expect(merged?.contentMd).toBe('新编辑') // 新编辑标记未被误清 → 合并非整版覆盖
    expect(save).not.toHaveBeenCalled()
  })

  it('合并落地后自动口拦零提交：触碰记录仍在，用户编辑不被服务器值覆盖', async () => {
    const get = vi.fn()
    const save = vi.fn()
    const world = setupWorld(get, save, 'p-u10')
    const seeded = seedAuthority(world, get, '服务器旧内容')

    const loading = world.useStore.getState().load(world.pid) // 首载挂起
    world.useStore.getState().edit(world.pid, { contentMd: '用户输入' }) // 挂起期编辑（首载门控吞防抖）
    await loading // 合并落地：contentMd 保用户输入
    expect(world.useStore.getState().noteByPaper[world.pid]?.pending).toBe(true) // 合并产物未落库——面板显示"未保存"
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100) // [裁决⑥] 合并后 structureConflict 恒真——自动口零提交
    expect(world.knobs.submitCallsArr).toHaveLength(0)
    expect(world.useStore.getState().noteByPaper[world.pid]?.saving).toBe(false)
    expect(world.useStore.getState().noteByPaper[world.pid]?.pending).toBe(true) // 未落库态延续——面板经周期判定显示"保存失败"

    await world.useStore.getState().load(world.pid) // 切回再 load：仍须合并保用户输入
    const merged = world.useStore.getState().noteByPaper[world.pid]
    expect(merged?.contentMd).toBe('用户输入') // 合并不得退化为整版取服务器
    expect(merged?.savedAt).toBe(seeded.updatedAt) // 服务器值未变——面板周期比对不误判成功
    expect(merged?.pending).toBe(true) // S5 跨格序列终点：显示输入仍为"有未落库编辑"
    expect(save).not.toHaveBeenCalled()
  })

  // ── pending 生命周期（UBS 批三 A4：pendingEdit 的响应式镜像，四个同步点）──
  // 锁定「面板诚实显示」的 store 契约：pending=true 表示草稿含未落库编辑，
  // 面板据此显示"未保存"（合并落地窗口/防抖窗口内切回 remount 不再误显"已保存"）

  it('pending：edit 置 true；topic 保存成功（派发后无新编辑）清 false；失败保留', async () => {
    const get = vi.fn(async () => ({ ok: true as const, data: null }))
    const save = vi.fn()
    const world = setupWorld(get, save, 'p-u11')
    await world.useStore.getState().load(world.pid) // 首载成功（空草稿）——过首载门控，否则 saveSoon 被吞
    world.useStore.setState({ noteByPaper: { [world.pid]: { contentMd: '', saving: false, savedAt: null, pending: false, saveFailed: false } } })

    world.useStore.getState().edit(world.pid, { contentMd: 'x' })
    expect(world.useStore.getState().noteByPaper[world.pid]?.pending).toBe(true)

    world.useStore.getState().saveSoon(world.pid)
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100) // 成功且派发后无新编辑 → 清
    expect(world.knobs.submitCallsArr).toHaveLength(1)
    expect(world.useStore.getState().noteByPaper[world.pid]?.pending).toBe(false)

    world.useStore.getState().edit(world.pid, { contentMd: 'y' })
    expect(world.useStore.getState().noteByPaper[world.pid]?.pending).toBe(true)
    world.useStore.getState().saveSoon(world.pid)
    world.knobs.workspaceRef.current = 'stale' // 第二笔执行刻装配陈旧=真实失败
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100) // 失败 → 保留（未保存态延续）
    expect(world.knobs.submitCallsArr).toHaveLength(2)
    expect(world.useStore.getState().noteByPaper[world.pid]?.pending).toBe(true)
  })

  it('pending：保存成功但派发后又有新编辑（编辑序号前进）→ 保留 true', async () => {
    const get = vi.fn(async () => ({ ok: true as const, data: null }))
    const save = vi.fn()
    const world = setupWorld(get, save, 'p-u12')
    await world.useStore.getState().load(world.pid) // 首载成功——过首载门控，否则 saveSoon 被吞
    world.useStore.setState({ noteByPaper: { [world.pid]: { contentMd: '', saving: false, savedAt: null, pending: false, saveFailed: false } } })

    world.useStore.getState().edit(world.pid, { contentMd: '第一次' })
    world.useStore.getState().saveSoon(world.pid)
    world.armGate()
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100) // 派发（快照 seq=1），提交门扣住
    world.useStore.getState().edit(world.pid, { contentMd: '第二次' }) // 派发后新编辑（seq=2）
    world.releaseGate()
    await vi.advanceTimersByTimeAsync(0)
    // 成功不清：新编辑仍未落库（由重排防抖收尾）
    expect(world.useStore.getState().noteByPaper[world.pid]?.pending).toBe(true)
  })

  it('pending：load 合并落地保持 true（落库前不得谎称已保存）；显式保存落库后清、整版落地 false', async () => {
    const get = vi.fn()
    const save = vi.fn()
    const world = setupWorld(get, save, 'p-u13')
    seedAuthority(world, get, '服务器旧内容')

    // 合并路径：挂起期编辑 → load 落地合并 → 此刻必须 pending=true
    const loading = world.useStore.getState().load(world.pid)
    world.useStore.getState().edit(world.pid, { contentMd: '用户输入' })
    await loading
    expect(world.useStore.getState().noteByPaper[world.pid]?.pending).toBe(true)

    // [裁决⑥] 自动口拦——显式保存（以刚读行恰一 topic）成功后清
    await world.useStore.getState().saveNow(world.pid)
    expect(world.knobs.submitCallsArr).toHaveLength(1)
    expect(world.useStore.getState().noteByPaper[world.pid]?.pending).toBe(false)

    // 整版路径：无未保存编辑 → pending=false
    await world.useStore.getState().load(world.pid)
    expect(world.useStore.getState().noteByPaper[world.pid]?.pending).toBe(false)
  })

  // ── D2 零依赖性质测试（ADR-0009）：固定种子伪随机交错攻击 store 竞态不变量 ──
  // 不变量（U2 内容安全）：任意操作序列下，草稿正文字段恒等于最后一条用户输入
  // （合并保 touched 字段 / 整版仅发生在无未保存编辑即服务器值已等于该输入）；
  // savedAt 单调不回退（服务器单写者模型）。fast-check 引入被 ADR-0009 否决，
  // 固定种子序列 = 可复现、可锁定、零依赖的性质攻击。
  // [W12-E2 02b] 正向写走 topic 真链（真实 DB 行=服务器模型）；合并后自动口拦
  // （零提交）——不变量对真实写/合并/整版三分岔全序列成立。

  /** mulberry32：确定性 PRNG（种子相同 → 序列相同，失败可精确复现） */
  function mulberry32(seed: number): () => number {
    let a = seed >>> 0
    return () => {
      a = (a + 0x6d2b79f5) | 0
      let t = Math.imul(a ^ (a >>> 15), 1 | a)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }

  it('固定种子伪随机交错攻击：草稿正文恒等于最后一条用户输入；savedAt 单调', async () => {
    for (let seed = 1; seed <= 12; seed++) {
      const rng = mulberry32(seed)
      // 单写者服务器模型：topic 提交成功推进真实 DB 行（updatedAt 服务端生成）；
      // load 读权威行
      const get = vi.fn()
      const save = vi.fn()
      const world = setupWorld(get, save, 'p-u14')
        seedAuthority(world, get, '服务器初值')
      get.mockImplementation(() => ({ ok: true as const, data: world.repos.notes.findByPaper(world.pid) }))
      await world.useStore.getState().load(world.pid) // 首载基线（过首载门控）

      let lastUser = '服务器初值'
      let maxSavedAt = world.repos.notes.findByPaper(world.pid)?.updatedAt ?? ''
      const assertInvariants = (): void => {
        const d = world.useStore.getState().noteByPaper[world.pid]
        expect(d?.contentMd, `seed=${seed} 内容安全不变量（步骤后）`).toBe(lastUser)
        // 本模型服务器恒有笔记：首载后 savedAt 为 null/undefined 本身即回归
        expect(d?.savedAt ?? null, `seed=${seed} savedAt 不得置空`).not.toBeNull()
        if (d?.savedAt !== null && d?.savedAt !== undefined) {
          expect(d.savedAt >= maxSavedAt, `seed=${seed} savedAt 单调`).toBe(true)
          if (d.savedAt > maxSavedAt) {
            maxSavedAt = d.savedAt
          }
        }
      }

      for (let step = 0; step < 24; step++) {
        const op = rng()
        if (op < 0.45) {
          lastUser = `用户输入-${seed}-${step}`
          world.useStore.getState().edit(world.pid, { contentMd: lastUser })
        } else if (op < 0.75) {
          world.useStore.getState().saveSoon(world.pid)
          await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100) // 派发+settle（合并冲突态零提交——自动口拦）
        } else {
          await world.useStore.getState().load(world.pid) // 合并或整版（按 pendingEdit 分岔）
        }
        assertInvariants()
      }
      // 收尾排空：显式保存落库后再 load 整版——终态同样守恒
      await world.useStore.getState().saveNow(world.pid)
      await world.useStore.getState().load(world.pid)
      assertInvariants()
    }
  })
})
