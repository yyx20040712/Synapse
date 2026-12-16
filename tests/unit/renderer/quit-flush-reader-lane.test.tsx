// @vitest-environment jsdom
/**
 * [B4-A R2 §2.5 #37 → 审查 6 回归] 退出收口 drain reader 各打开 tab 的写链
 * （tab-write-lane）：在途 history-unit 与普通写属 IO——无人 await 的链任务在
 * 最终 stillDirty 判定前落定。
 *
 * 锁链（审查反例转正 + 补全）：
 * - 操作历史写在途（快捷键 undo 的反向写）：runQuitFlush 不返回，写落定后才回执；
 * - 普通写在途失败：等待落定后按脏呈现（标注失败残留计入 stillDirty）；
 * - 普通写在途成功：等待落定后 clean 回执；
 * - 后台 tab 的在途写同样等待（drain 覆盖全部打开 tab 的链）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'

const mocks = vi.hoisted(() => ({
  notesGet: vi.fn(),
  notesSave: vi.fn(),
  deleteAnnotation: vi.fn(),
  updateAnnotation: vi.fn()
}))
makeApiStub({
  notes: { get: mocks.notesGet, save: mocks.notesSave },
  reader: { deleteAnnotation: mocks.deleteAnnotation, updateAnnotation: mocks.updateAnnotation }
})

import { runQuitFlush } from '../../../src/renderer/app/quit-flush'
import { setQuitClosing } from '../../../src/renderer/app/quit-closing-gate'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { clearStack, pushUndo } from '../../../src/renderer/features/reader/state/annotation-undo'
import { openReaderOpHistory } from '../../../src/renderer/features/reader/state/reader-op-history-registry'
import { undoTabOperations } from '../../../src/renderer/features/reader/state/reader-history-commands'
import {
  useAnnotationPopupActions,
  type AnnotationPopupActions
} from '../../../src/renderer/features/reader/interact/annotation-popups-actions'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import type { Annotation } from '../../../src/shared/models/annotation'
// [W12-E2 02b] reader 写链（操作历史删除写＋批注普通写）唯一路由=W1 topic 提交——
// setupTopicWorld 供真实 coordinator＋七方法桥＋tab 实例；api.reader.deleteAnnotation/
// updateAnnotation 作旧正向零调用哨兵，api.notes 保留 notes.load 桩面。
import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  db,
  repos,
  generation,
  coordinator,
  type W4SubmitGate
} from '../../utils/w4-isolation-fixture'
import { seedPaper } from '../../utils/lineage-history-db'
// 切库准备入口与挂载句柄注册表（仅新增观察面，不改原断言）
import { prepareWorkspaceSwitch, isWorkspaceSwitchPreparing } from '../../../src/renderer/app/workspace-switch'
import {
  registerDraftFlush,
  unregisterDraftFlush
} from '../../../src/renderer/features/reader/interact/annotation-draft-registry'

const workspaceRef = { current: 'default' }
let submitCallsArr: number[] = []
let holdGate: W4SubmitGate | null = null
let gateArmed = false
const armGate = (): void => { gateArmed = true }
const releaseGate = (): void => { holdGate?.release(); holdGate = null; gateArmed = false }

/** 微任务排空（async 链逐跳） */
async function drain(turns = 30): Promise<void> {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}

/** 等待前 n 笔提交结算（回执应用完成——store 回显/失败置位时序锚） */
async function waitForSettles(n: number): Promise<void> {
  for (let i = 0; i < 5000 && settledSubmits < n; i++) await Promise.resolve()
  await drain(60)
}
let settledSubmits = 0

/** 真实 DB 行（操作历史 create 撤销的删除写按行核账；store 行=同一行对象） */
function insertRealRow(paperId: string): Annotation {
  seedPaper(db, paperId)
  return repos.annotations.insert(paperId, {
    page: 0,
    kind: 'highlight',
    color: 'yellow',
    quoteText: '被标注的引文内容',
    prefixText: '前',
    suffixText: '后',
    startOffset: 1,
    endOffset: 10,
    rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }],
    comment: ''
  })
}

function seedTabs(main: string, extra: string[] = []): Annotation {
  const a = insertRealRow(main)
  const tabs: Record<string, ReturnType<typeof makeTab>> = {
    [main]: makeTab(main, { annotations: [a], instanceId: `tab-${main}` })
  }
  for (const id of extra) tabs[id] = makeTab(id, { instanceId: `tab-${id}` })
  useReaderStore.setState({ tabs, order: [main, ...extra], activeId: extra[0] ?? main })
  return a
}

let root: Root | null = null
let host: HTMLDivElement | null = null

beforeEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  mocks.notesGet.mockReset()
  mocks.notesSave.mockReset()
  mocks.deleteAnnotation.mockReset()
  mocks.updateAnnotation.mockReset()
  setQuitClosing(false)
  resetTabLanes()
  // [W12-E2 02b] 真桥世界＋首发提交门控（在途写挂起）
  submitCallsArr = []; holdGate = null; gateArmed = false; settledSubmits = 0
  setupW4IsolationFixture({
    workspaceRef,
    submitCalls: () => submitCallsArr,
    submitCommands: () => [],
    submitGate: () => {
      if (holdGate !== null) return holdGate
      if (gateArmed && submitCallsArr.length > 0) holdGate = { requestId: submitCallsArr[submitCallsArr.length - 1] ?? 0, release: () => undefined, armed: false }
      return holdGate
    },
    failRequestIds: () => new Set<number>()
  })
  const bridge = window.apiHistoryIsolation!; const real = bridge.submit.bind(bridge)
  bridge.submit = async (req) => {
    try { return await real(req) } finally { settledSubmits += 1 }
  }
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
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
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  workspaceRef.current = 'default'
  teardownW4IsolationFixture()
  resetTabLanes()
  for (const id of useReaderStore.getState().order) clearStack(id)
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  useNotesStore.getState().resetEditStateForTests()
})

/** Probe：取弹层动作 hook 面（普通写入口——真实 annotation-popups-actions） */
function mountActions(): AnnotationPopupActions {
  let actions: AnnotationPopupActions | null = null
  function Probe(): null {
    actions = useAnnotationPopupActions({
      busy: false,
      setBusy: () => undefined,
      closeEditing: () => undefined,
      closeMenu: () => undefined,
      onChanged: () => undefined
    })
    return null
  }
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root!.render(<Probe />)
  })
  return actions!
}

describe('quit-flush × reader 写链 drain（§2.5 #37）—— 在途写属 IO，最终查态前落定', () => {
  it('操作历史写在途：runQuitFlush 不返回（不把在途误报 clean）；写落定后才回执', async () => {
    const paperId = 'qp-lane'
    const a = seedTabs(paperId)
    // [W12-E2 02b] 操作层逆向写=strict api 条件写（非 topic 正向）——在途=mock 扣住；
    // 共享执行体起步核 scope：生产打开篇即开户（pushUndo 前须有会话）
    openReaderOpHistory(paperId)
    pushUndo(paperId, { kind: 'create', annotation: a })
    let resolveDelete!: () => void
    mocks.deleteAnnotation.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolveDelete = () => r({ ok: true, data: { ok: true } })
        })
    )
    const undoing = useReaderStore.getState().undo()
    await drain()
    expect(mocks.deleteAnnotation).toHaveBeenCalledTimes(1)
    let settled = false
    let quit: Promise<boolean> | null = null
    await act(async () => {
      quit = runQuitFlush().then((d) => {
        settled = true
        return d
      })
      await drain()
    })
    // 在途未落定——收口不返回
    expect(settled).toBe(false)
    resolveDelete()
    await expect(undoing).resolves.toBe(true)
    await expect(quit).resolves.toBe(false)
    expect(settled).toBe(true)
    // 在途 undo 的回显已写回原 tab
    expect(useReaderStore.getState().tabs[paperId]?.annotations).toHaveLength(0)
  })

  it('普通写在途失败：等待落定后按脏呈现（标注失败残留计入 stillDirty）', async () => {
    const paperId = 'qp-lane-fail'
    const a = seedTabs(paperId)
    // 失败注入=外部真删行（严格条件写 HISTORY_MISSING 拒绝——写已派发非零写）
    repos.annotations.delete(a.id)
    armGate()
    const actions = mountActions()
    void actions.autosaveComment(a, '将失败')
    await drain()
    expect(submitCallsArr).toHaveLength(1)
    let settled = false
    let quit: Promise<boolean> | null = null
    await act(async () => {
      quit = runQuitFlush().then((d) => {
        settled = true
        return d
      })
      await drain()
    })
    expect(settled).toBe(false)
    releaseGate()
    await expect(quit).resolves.toBe(true)
    expect(useReaderStore.getState().tabs[paperId]?.dirty).toBe(true)
    expect(mocks.updateAnnotation).not.toHaveBeenCalled()
  })

  it('普通写在途成功：等待落定后 clean 回执', async () => {
    const paperId = 'qp-lane-ok'
    const a = seedTabs(paperId)
    armGate()
    const actions = mountActions()
    void actions.autosaveComment(a, '在途值')
    await drain()
    expect(submitCallsArr).toHaveLength(1)
    let settled = false
    let quit: Promise<boolean> | null = null
    await act(async () => {
      quit = runQuitFlush().then((d) => {
        settled = true
        return d
      })
      await drain()
    })
    expect(settled).toBe(false)
    releaseGate()
    await waitForSettles(1)
    await expect(quit).resolves.toBe(false)
    expect(useReaderStore.getState().tabs[paperId]?.annotations[0]?.comment).toBe('在途值')
    expect(mocks.updateAnnotation).not.toHaveBeenCalled()
  })

  it('后台 tab 的在途写同样等待（drain 覆盖全部打开 tab 的链）', async () => {
    const paperId = 'qp-lane-bg'
    const a = seedTabs(paperId, ['qp-front'])
    expect(useReaderStore.getState().activeId).toBe('qp-front')
    // [W12-E2 02b] 操作层逆向写=strict api 条件写（非 topic 正向）；后台 tab 同链
    openReaderOpHistory(paperId)
    pushUndo(paperId, { kind: 'create', annotation: a })
    let resolveDelete!: () => void
    mocks.deleteAnnotation.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolveDelete = () => r({ ok: true, data: { ok: true } })
        })
    )
    // 后台 tab 的操作历史写（执行器按 paperId 寻址——回显归原 tab，不经活动篇）
    const history = undoTabOperations(paperId)
    await drain()
    expect(mocks.deleteAnnotation).toHaveBeenCalledTimes(1)
    let settled = false
    let quit: Promise<boolean> | null = null
    await act(async () => {
      quit = runQuitFlush().then((d) => {
        settled = true
        return d
      })
      await drain()
    })
    expect(settled).toBe(false)
    resolveDelete()
    await expect(history).resolves.toMatchObject({ done: true })
    await expect(quit).resolves.toBe(false)
    expect(settled).toBe(true)
  })
})

// ── 挂载句柄 failed/拒绝 × 共享等待面 ──
// 退出与切课题共享同一段 reader 写链 drain：挂载句柄终态 'failed' 在退出计入
// 风险、仍须等待后台篇在途批注写落库再查净；在切库立即留页、不等待不做后段；
// 句柄拒绝退出原样上抛、切库归 failed 返回 false（INV-141 fulfilled≠落库）。
// 观察全取标量：提交次数、settledSubmits、库行正文、tab 实例与前台篇引用、
// 协调器 past 命令序列；门未放时跨事件循环核完成标量，finally 放写并注销句柄。
const P_MOUNT_HANDLE_ID = 'qp-mount-flush-handle'
const P_HELD_COMMENT = '在途值'

interface PHeldWorld {
  bg: string
  front: string
  annotationId: string
  frontTabBefore: ReturnType<typeof makeTab> | undefined
}

/** 后台篇造数＋门扣真实 submit：先证门已扣（提交已到、未结算、库行仍旧）再继续 */
async function seedHeldBackgroundWrite(bg: string): Promise<PHeldWorld> {
  const front = `${bg}-front`
  const a = seedTabs(bg, [front])
  expect(useReaderStore.getState().activeId).toBe(front)
  const frontTabBefore = useReaderStore.getState().tabs[front]
  armGate()
  const actions = mountActions()
  void actions.autosaveComment(a, P_HELD_COMMENT)
  await drain()
  expect(submitCallsArr, '后台篇提交已到且门已扣').toHaveLength(1)
  expect(settledSubmits, '门扣住：提交尚未结算').toBe(0)
  expect(repos.annotations.findById(a.id)?.comment, '门扣住：库行仍旧').toBe('')
  return { bg, front, annotationId: a.id, frontTabBefore }
}

/** 后台批注落库后的共享检查：库行与原篇回显、实例标量、前台篇保留、提交恰一次 */
function expectHeldWriteLanded(world: PHeldWorld): void {
  const { bg, front, annotationId, frontTabBefore } = world
  expect(repos.annotations.findById(annotationId)?.comment).toBe(P_HELD_COMMENT)
  const reader = useReaderStore.getState()
  expect(reader.activeId).toBe(front)
  expect(reader.order).toEqual([bg, front])
  expect(reader.tabs[bg]?.annotations[0]?.comment).toBe(P_HELD_COMMENT)
  expect(reader.tabs[bg]?.instanceId).toBe(`tab-${bg}`)
  expect(reader.tabs[front]?.instanceId).toBe(`tab-${front}`)
  expect(reader.tabs[front] === frontTabBefore).toBe(true)
  expect(submitCallsArr).toHaveLength(1)
  expect(coordinator.getSnapshot(generation).past.map((u) => u.command)).toEqual(['annotation-comment-save'])
}

function registerPFailedHandle(): void {
  registerDraftFlush(P_MOUNT_HANDLE_ID, async () => 'failed')
}

describe('挂载句柄 failed/拒绝 × 共享等待面——句柄非 clean 不豁免 reader drain 与末查', () => {
  it('退出：挂载句柄 failed 后仍等后台批注落库，保留原篇历史并回执仍脏', async () => {
    const world = await seedHeldBackgroundWrite('qp-hd-bg')
    registerPFailedHandle()
    let settled = false
    let quit: Promise<boolean> | null = null
    try {
      await act(async () => {
        quit = runQuitFlush().then((d) => {
          settled = true
          return d
        })
        await drain()
      })
      // 门未放：跨事件循环核完成标量——句柄 failed 不豁免等待段
      await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
      expect(settled, '门未放：退出收口不得提前完成').toBe(false)
      releaseGate()
      await waitForSettles(1)
      // 句柄 failed 计入本轮风险——回执仍脏
      await expect(quit).resolves.toBe(true)
    } finally {
      releaseGate()
      await waitForSettles(1)
      unregisterDraftFlush(P_MOUNT_HANDLE_ID)
    }
    expectHeldWriteLanded(world)
    // 撤去失败句柄再退：干净回执
    await expect(runQuitFlush()).resolves.toBe(false)
  })

  it('切库准备：挂载句柄 failed 立即留页，恢复后重选等后台批注落库且不清史', async () => {
    const world = await seedHeldBackgroundWrite('qp-sw-bg')
    registerPFailedHandle()
    let settled1 = false
    let first: Promise<boolean> | null = null
    let settled2 = false
    let second: Promise<boolean> | null = null
    try {
      // 首轮：句柄 failed——立即留页（不等待被扣的后台写、不做后段）
      await act(async () => {
        first = prepareWorkspaceSwitch().then((v) => {
          settled1 = true
          return v
        })
        await drain()
      })
      await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
      expect(settled1, '句柄 failed：首轮须立即返回').toBe(true)
      await expect(first).resolves.toBe(false)
      expect(isWorkspaceSwitchPreparing()).toBe(false) // 互斥已释放
      expect(settledSubmits).toBe(0)
      // 首轮不清史：打开篇与前台/后台实例全保留，尚无已结算单元
      const reader1 = useReaderStore.getState()
      expect(reader1.order).toEqual([world.bg, world.front])
      expect(reader1.tabs[world.bg]?.instanceId).toBe(`tab-${world.bg}`)
      expect(reader1.tabs[world.front]?.instanceId).toBe(`tab-${world.front}`)
      expect(reader1.tabs[world.front] === world.frontTabBefore).toBe(true)
      expect(coordinator.getSnapshot(generation).past).toHaveLength(0)
      // 恢复重选（解除句柄失败）：第二轮等后台批注落库——门未放不完成
      unregisterDraftFlush(P_MOUNT_HANDLE_ID)
      await act(async () => {
        second = prepareWorkspaceSwitch().then((v) => {
          settled2 = true
          return v
        })
        await drain()
      })
      await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
      expect(settled2, '门未放：重选轮不得提前完成').toBe(false)
    } finally {
      releaseGate()
      await waitForSettles(1)
      unregisterDraftFlush(P_MOUNT_HANDLE_ID)
    }
    // 放写后才放行
    await expect(second).resolves.toBe(true)
    expectHeldWriteLanded(world)
  })

  it('挂载句柄拒绝：退出原样抛给桥，切库准备返回 false 并释放互斥', async () => {
    seedTabs('qp-rj')
    const boom = new Error('挂载句柄炸了')
    registerDraftFlush(P_MOUNT_HANDLE_ID, async () => {
      throw boom
    })
    try {
      // 退出：句柄拒绝原样上抛（异常身份不变；桥报脏解冻由 quit-flush-bridge.test.ts 负责）
      await expect(runQuitFlush()).rejects.toBe(boom)
      // 拒绝后零提交：收口在句柄处中断，未发出任何写
      expect(submitCallsArr).toHaveLength(0)
      expect(settledSubmits).toBe(0)
      // 切库：句柄异常归 failed——正常 false 留页并释放互斥，不向调用方抛错
      await expect(prepareWorkspaceSwitch(), '句柄拒绝：切库须返回 false 而非抛错').resolves.toBe(false)
      expect(isWorkspaceSwitchPreparing()).toBe(false)
    } finally {
      unregisterDraftFlush(P_MOUNT_HANDLE_ID)
    }
    // 移除句柄后可重试：切库放行、退出干净
    await expect(prepareWorkspaceSwitch()).resolves.toBe(true)
    await expect(runQuitFlush()).resolves.toBe(false)
    expect(submitCallsArr).toHaveLength(0)
  })
})
