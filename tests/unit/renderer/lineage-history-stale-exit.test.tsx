// @vitest-environment jsdom
/**
 * [回炉 W-B3·R-D1 / 用户裁决 D-1＝甲、适用面补充裁决＝乙；设计稿 §2.5 #18（失败两栈不动）的补充；
 * 处置单 R-D1；design-inventory 表 3] 过期历史出口——撤销/重做被 history-unit 以 CONFLICT 拒绝后，
 * 栈顶历史项永久不可达（后进先出，更旧的历史都撤不到）；原缺陷：没有任何路径丢弃该过期项，
 * 唯一出口是重启应用。
 *
 * 真 service 链与工具组宿主见 lineage-history-stale-fixture（内存真库＋真 lineage.service／
 * lineage-history-unit.service；四种拒因全部由真 service 发射；「真实分叉」＝历史项落库后由 repo
 * 直接改该实体）。
 *
 * 本件覆盖出口的主路径：HISTORY_STALE 真实分叉（撤销两次均被拒、两栈不动→未确认不丢弃→确认丢弃→
 * 更旧项可撤、丢弃不写数据库）；redo 方向；显式保存清 redo 时 redo 方向标记随之清；其余三种拒因
 * 表驱动（出口出现、确认后移除）。对照与边界（系统失败、拒因集合、另一方向栈、项已不在栈顶、
 * 写链在途、Escape）见 lineage-history-stale-boundary.test.tsx。always-active。
 * [W12-E3 批01b·D3 新面] HISTORY_PAPER_MISSING/GRAPH_INVALID 两例旧前提（用户 remove→
 * B8 栈）随课题链唯一路由退役：两拒因迁「课题链真 remove 顶×测试层分叉」新面（真按键、
 * 双向语义、零业务写/版本两侧不变、重复不越顶、恢复前提后可撤）——出口 UI（每顶丢弃）
 * 为 B8 面遗留义务，课题链拒绝面无等强出口（显式定稿=粗粒度清空），呈主控裁（本批零
 * 产品改动）。FOLDER_MISSING 原格不动（moveNode=B8 既有事务面）。
 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { describe, expect, it, afterEach } from 'vitest'
import { toastStoreSpy } from '../../utils/api-client-mock'
import { runGlobalHistory, resetGlobalHistoryCommandForTests } from '../../../src/renderer/app/topic-history/global-history-command'
import { useGlobalHistoryShortcuts } from '../../../src/renderer/app/topic-history/global-history-shortcuts'
import { lineagePageMounted, lineagePageUnmounted } from '../../../src/renderer/features/lineage/lineage-page-presence'
import { peekTopicHistorySession, resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests, setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { topicHistoryResponseSchema, topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import { lineageGlobalHistoryPort } from '../../../src/renderer/features/lineage/lineage-global-history-port'
import {
  ACTION_TEXT,
  DROP_BTN,
  ERROR_ROW,
  click,
  clickDialogButton,
  dbNode,
  dialog,
  drove,
  edit,
  forkInput,
  ipcCallCount,
  mountToolbar,
  q,
  redo,
  redoIds,
  rig,
  save,
  seedNode,
  seedSession,
  seedTwoNodes,
  staleMark,
  staleMessage,
  state,
  undo,
  undoIds,
  unitCalls,
  unmountToolbar,
  setupStaleExitFixture
} from './lineage-history-stale-fixture'
import { seedFolder, seedPaper } from '../../utils/lineage-history-db'
import { useLineageViewStore, type LineageTool } from '../../../src/renderer/features/lineage/lineage-view.store'
// [T6.3-B 旧合约接线·B-fixture-3b] D3 真桥两半（renderer 安装＋主端四字段核实/
// live repos）：已核夹由各例按其 seedSession 的图夹显式指定，不从待测请求反推。
import { resetFixtureFolder, installFixtureFolder, rendererFixtureFolderPorts } from '../../utils/renderer-fixture-folder'

setupStaleExitFixture()

describe('R-D1 真实分叉·HISTORY_STALE（undo 方向）', () => {
  it('历史项落库后由 repo 直接改该实体→撤销两次均被拒、两栈不动→出口出现→未确认不丢弃→确认丢弃→更旧项可撤；丢弃不写数据库', async () => {
    seedPaper(rig().db, 'p-a')
    seedPaper(rig().db, 'p-b')
    seedTwoNodes()
    seedSession()
    edit(() => {
      state().moveNode('A', 10, 10)
      state().moveNode('B', 20, 20)
    })
    await save()
    const [olderId, topId] = undoIds()
    expect(unitCalls()).toHaveLength(0)
    expect(dbNode('B')?.x).toBe(20) // 前置：两项编辑已落库
    // 真实分叉：栈顶历史项的实体被另一条路径改过
    rig().repos.lineage.upsertNode(forkInput(dbNode('B')!, { x: 77, y: 77 }))
    expect(dbNode('B')?.x).toBe(77)
    mountToolbar()
    expect(q(DROP_BTN)).toBeNull() // 前提：尚无过期项——无出口

    expect(await undo()).toBe(false) // 第一次：HISTORY_STALE
    expect(unitCalls()[0]?.unitId).toBe(topId) // 历史项 id 专项断言：被拒的是栈顶项
    expect(state().lastWriteError).toBe(staleMessage('B'))
    expect(undoIds()).toEqual([olderId, topId]) // 被拒即停：不静默自动跳过栈顶项
    expect(await undo()).toBe(false) // 第二次（先和解再发 history-unit）仍被拒
    expect(unitCalls()).toHaveLength(2)
    expect(unitCalls()[1]?.unitId).toBe(topId)
    expect(undoIds()).toEqual([olderId, topId]) // 两栈不动
    expect(redoIds()).toEqual([])
    expect(state().saveStatus).toBe('error')
    expect(state().needsReload).toBe(true)
    // 标记按历史项 id：方向＋栈顶项 id＋拒因与 main 返回的消息
    expect(staleMark()).toEqual({ direction: 'undo', entryId: topId, reason: 'HISTORY_STALE', message: staleMessage('B') })

    // 出口：在既有保存错误行内提供「丢弃这条过期历史」
    // [B5 设计稿 §2.4/§6 C1 断言翻转] history-unit 被拒=history-undo 来源——行文案为方向文案「撤销失败：」，
    // 不再冒充保存失败（保存重试不在 history 来源的告警内；丢弃出口保留）
    expect(q(ERROR_ROW)?.textContent).toContain(`撤销失败：${staleMessage('B')}`)
    const drop = q(DROP_BTN)
    expect(drop, '过期历史项在栈顶时错误行应提供丢弃出口').not.toBeNull()
    expect(drop!.textContent).toBe(ACTION_TEXT)

    // 未确认不丢弃：点钮只弹确认框（显示 main 返回的具体拒因消息）；取消后栈不变、出口仍在
    click(drop, '丢弃出口')
    expect(dialog(), '点击出口应先弹确认框').not.toBeNull()
    expect(dialog()!.textContent).toContain(staleMessage('B'))
    expect(dialog()!.textContent).toContain('不写数据库')
    expect(undoIds()).toEqual([olderId, topId]) // 确认框弹出≠丢弃
    clickDialogButton('取消')
    expect(dialog()).toBeNull()
    expect(undoIds()).toEqual([olderId, topId])
    expect(q(DROP_BTN)).not.toBeNull()

    // 确认丢弃：只移除栈顶这一条；零 IPC；库行不变
    const ipcBefore = ipcCallCount()
    const dbBefore = rig().repos.lineage.listGraph()
    click(q(DROP_BTN), '丢弃出口')
    clickDialogButton('丢弃')
    expect(dialog()).toBeNull()
    expect(undoIds()).toEqual([olderId])
    expect(redoIds()).toEqual([])
    expect(ipcCallCount()).toBe(ipcBefore) // 丢弃不写数据库（也不读）
    expect(rig().repos.lineage.listGraph()).toEqual(dbBefore)
    expect(dbNode('B')?.x).toBe(77)
    // 清该次失败的错误态；needsReload 保留（下次命令入链先和解）
    expect(state().saveStatus).toBe('clean')
    expect(state().lastWriteError).toBeNull()
    expect(state().needsReload).toBe(true)
    expect(staleMark()).toBeNull()
    expect(q(ERROR_ROW)).toBeNull()

    // 更旧项可达：撤销成功（先和解再执行 history-unit）
    expect(await undo()).toBe(true)
    expect(unitCalls().at(-1)?.unitId).toBe(olderId)
    expect(state().nodes.find((n) => n.id === 'A')?.x).toBe(0)
    expect(dbNode('A')?.x).toBe(0)
    expect(undoIds()).toEqual([])
    expect(redoIds()).toEqual([olderId])
  })
})

describe('R-D1 redo 方向', () => {
  it('重做被 HISTORY_STALE 拒绝→出口出现（标记在 redo 方向栈顶项）→确认丢弃→更旧项可重做', async () => {
    seedPaper(rig().db, 'p-a')
    seedPaper(rig().db, 'p-b')
    seedTwoNodes()
    seedSession()
    edit(() => {
      state().moveNode('A', 10, 10)
      state().moveNode('B', 20, 20)
    })
    await save()
    expect(await undo()).toBe(true) // B 回 0——redo=[B 项]
    expect(await undo()).toBe(true) // A 回 0——redo=[B 项, A 项]（栈顶=A 项）
    const [olderRedoId, topRedoId] = redoIds()
    expect([dbNode('A')?.x, dbNode('B')?.x]).toEqual([0, 0])
    // 真实分叉：redo 栈顶项（A）的实体被另一条路径改过
    rig().repos.lineage.upsertNode(forkInput(dbNode('A')!, { x: 77, y: 77 }))
    mountToolbar()
    const unitsBefore = unitCalls().length // 此前两次 undo 各发过一次 history-unit
    expect(await redo()).toBe(false)
    expect(unitCalls()[unitsBefore]?.unitId).toBe(topRedoId) // 历史项 id 专项断言：被拒的是 redo 栈顶项
    expect(unitCalls()[unitsBefore]?.direction).toBe('redo')
    expect(await redo()).toBe(false)
    expect(unitCalls()).toHaveLength(unitsBefore + 2)
    expect(redoIds()).toEqual([olderRedoId, topRedoId])
    expect(undoIds()).toEqual([])
    expect(staleMark()).toEqual({ direction: 'redo', entryId: topRedoId, reason: 'HISTORY_STALE', message: staleMessage('A') })
    click(q(DROP_BTN), '丢弃出口')
    expect(dialog()?.textContent).toContain(staleMessage('A'))
    clickDialogButton('丢弃')
    expect(redoIds()).toEqual([olderRedoId])
    expect(staleMark()).toBeNull()
    // 更旧项可达：重做成功（B 0→20）
    expect(await redo()).toBe(true)
    expect(unitCalls().at(-1)?.unitId).toBe(olderRedoId)
    expect(dbNode('B')?.x).toBe(20)
    expect(redoIds()).toEqual([])
  })

  it('显式保存清 redo：redo 方向的过期标记随之清（不留失效标记）', async () => {
    seedPaper(rig().db, 'p-a')
    seedNode(rig(), 'A', 'p-a')
    seedSession()
    edit(() => {
      state().moveNode('A', 10, 10)
    })
    await save()
    expect(await undo()).toBe(true) // redo=[A 项]
    rig().repos.lineage.upsertNode(forkInput(dbNode('A')!, { x: 77, y: 77 }))
    expect(await redo()).toBe(false) // redo 栈顶项过期
    expect(staleMark()).toEqual({ direction: 'redo', entryId: redoIds()[0], reason: 'HISTORY_STALE', message: staleMessage('A') })
    expect(await drove(() => state().saveActiveFolder())).toBe(true) // 显式保存＝定稿（清 redo）
    expect(redoIds()).toEqual([])
    expect(staleMark()).toBeNull() // 标记随 redo 清而清
    expect(state().unfinalized).toBe(false)
  })
})

interface ForkPlan {
  folderId: string
  command(): void
  /** 分叉：由库侧直接改变（不经渲染层会话） */
  fork(): void
  message: string
}

/** 其余三种 CONFLICT 拒因——全部由真 history-unit service 发射（适用面＝用户补充裁决乙） */
const OTHER_REASONS: Array<{ reason: string; build(): ForkPlan }> = [
  {
    reason: 'HISTORY_FOLDER_MISSING',
    build: () => ({
      folderId: 'f-x',
      command: () => {
        state().moveNode('D', 5, 5)
      },
      fork: () => {
        // 文献移出该文件夹后，文件夹行被删（节点随外键级联删除）
        rig().db.prepare("UPDATE papers SET folder_id = '__main__' WHERE id = ?").run('p-d')
        rig().db.prepare('DELETE FROM collections WHERE id = ?').run('f-x')
      },
      message: '文件夹不存在：f-x'
    })
  },
]

describe('R-D1 其余 CONFLICT 拒因（B8 面——FOLDER_MISSING 既有事务格）', () => {
  it.each(OTHER_REASONS)('拒因 $reason：撤销被拒→出口出现（确认框显示 main 的拒因消息）→确认后移除栈顶项', async ({ reason, build }) => {
    seedPaper(rig().db, 'p-c')
    seedFolder(rig().db, 'f-x', '夹X')
    seedPaper(rig().db, 'p-d', 'f-x')
    seedFolder(rig().db, 'f-y', '夹Y')
    seedPaper(rig().db, 'p-e', 'f-y')
    seedNode(rig(), 'C', 'p-c')
    seedNode(rig(), 'D', 'p-d', 'f-x')
    seedNode(rig(), 'E', 'p-e', 'f-y')
    const plan = build()
    seedSession(plan.folderId)
    edit(plan.command)
    await save()
    const [entryId] = undoIds()
    expect(undoIds()).toHaveLength(1)
    plan.fork()
    mountToolbar()
    expect(await undo()).toBe(false)
    expect(unitCalls()[0]?.unitId).toBe(entryId)
    expect(state().lastWriteError).toBe(plan.message) // 拒因消息＝main 返回的原文
    expect(staleMark()).toEqual({ direction: 'undo', entryId, reason, message: plan.message })
    const drop = q(DROP_BTN)
    expect(drop, `${reason} 应出现同一出口`).not.toBeNull()
    expect(drop!.textContent).toBe(ACTION_TEXT)
    click(drop, '丢弃出口')
    expect(dialog()?.textContent).toContain(plan.message)
    const ipcBefore = ipcCallCount()
    clickDialogButton('丢弃')
    expect(undoIds()).toEqual([])
    expect(ipcCallCount()).toBe(ipcBefore) // 丢弃零 IPC
    expect(staleMark()).toBeNull()
    expect(state().saveStatus).toBe('clean')
    expect(state().lastWriteError).toBeNull()
    expect(state().needsReload).toBe(true)
  })
})

// ── [B5 设计稿 §6.2/§6.3 R4 → UI02 等强迁移] 告警与丢弃出口不随视图态改变：各线型/聚焦态与工具栏重挂后均可达 ──
// 原 browse/focus 两格锁「出口不依赖页面模式」；三模式入口已撤，对照改为现存的视图态（线型、聚焦集）
// 与工具栏重挂——不建兼容模式。

/** 视图态对照：pressed=工具栏上呈按下的线型钮；count=聚焦计数（null=无标记）；remount=被拒后卸载再挂载工具栏 */
const VIEW_STATES: Array<{ label: string; tool: LineageTool; pressed: string; count: string | null; remount: boolean }> = [
  { label: '实线工具', tool: 'draw-solid', pressed: 'lineage-tool-solid', count: null, remount: false },
  { label: '虚线工具＋聚焦非空', tool: 'draw-dashed', pressed: 'lineage-tool-dashed', count: '聚焦 1', remount: false },
  { label: '工具栏重挂后', tool: 'select', pressed: 'lineage-tool-select', count: null, remount: true }
]

describe('[B5 §6.3 R4] 过期历史丢弃出口各视图态可达（线型与聚焦不拦出口；重挂后出口仍在场、可确认丢弃）', () => {
  it.each(VIEW_STATES)('$label：撤销被 HISTORY_STALE 拒→告警在场（方向文案、无保存重试）→丢弃出口在场→确认丢弃→更旧历史可撤', async ({ label, tool, pressed, count, remount }) => {
    seedPaper(rig().db, 'p-a')
    seedPaper(rig().db, 'p-b')
    seedTwoNodes()
    seedSession()
    edit(() => {
      state().moveNode('A', 10, 10)
      state().moveNode('B', 20, 20)
    })
    await save()
    const [olderId, topId] = undoIds()
    rig().repos.lineage.upsertNode(forkInput(dbNode('B')!, { x: 77, y: 77 }))
    useLineageViewStore.setState({ tool, focusSet: count === null ? [] : ['A'], paletteFor: null })
    mountToolbar()
    expect([q(`[data-testid="${pressed}"]`)?.getAttribute('aria-pressed'), q('[data-testid="lineage-focus-count"]')?.textContent ?? null], `${label}：挂载于目标视图态（工具栏如实呈现）`).toEqual(['true', count])
    expect(q(DROP_BTN)).toBeNull() // 前提：尚无过期项

    expect(await undo()).toBe(false) // HISTORY_STALE
    expect(unitCalls()[0]?.unitId).toBe(topId)
    // 出口可达不依赖视图态：告警在场、方向文案、无保存重试
    expect(q(ERROR_ROW), `${label}：告警在场`).not.toBeNull()
    expect(q(ERROR_ROW)?.textContent).toContain(`撤销失败：${staleMessage('B')}`)
    expect(q('[data-testid="lineage-save-retry"]'), `${label}：history 来源无保存重试`).toBeNull()
    if (remount) {
      unmountToolbar() // 出口随会话态，不随工具栏组件实例
      mountToolbar()
    }
    const drop = q(DROP_BTN)
    expect(drop, `${label}：丢弃出口在场`).not.toBeNull()
    expect(drop!.textContent).toBe(ACTION_TEXT)

    click(drop, `${label} 丢弃出口`)
    expect(dialog(), `${label}：确认框`).not.toBeNull()
    expect(dialog()!.textContent).toContain(staleMessage('B'))
    clickDialogButton('丢弃')
    expect(dialog()).toBeNull()
    expect(undoIds()).toEqual([olderId]) // 只移除栈顶这一条
    expect(state().saveStatus).toBe('clean')
    expect(q(ERROR_ROW)).toBeNull()
    // 更旧项可达：撤销成功
    expect(await undo()).toBe(true)
    expect(unitCalls().at(-1)?.unitId).toBe(olderId)
  })
})

// ── [W12-E3 批01b·D3 新面] 课题链真 remove 顶×测试层分叉（两例旧前提迁移）──
// 世界：既有夹具真库真服务＋真协调器桥（真 remove-node 课题提交——正文 remove
// 顶有了真实生产者）＋页在场＋App 全局键（真按键路径）。分叉=测试层造缺席/错属
// （非用户路径；用户可达的等价生命周期=正式删文献/移动文献（folders.service
// 级联全真），可达性取证归本批 D3 探针记录）。课题链拒绝面无每顶丢弃出口、
// 拒因文案为通用 reason（「conditional-write-conflict」）——旧 UI「真实消息/
// 标记/确认/丢顶」义务无课题链等强出口，呈主控裁（本批零产品改动）。
function installTopicBridgeOverRig(folderId: string): void {
  const r = rig()
  const coordinator = createTopicHistoryCoordinator({
    domainAdapters: new Map([['lineage', createLineageTopicAdapter({ repos: r.repos, currentWorkspaceId: () => 'default' })]]),
    withTransaction: <T,>(fn: () => T): T => r.repos.withTransaction(fn),
    ...rendererFixtureFolderPorts(r.repos)
  })
  const generation = coordinator.newSession('default').sessionGeneration
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: 'default', acknowledgedRequestId: coordinator.getAcknowledgedRequestId(generation)!, snapshot: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(generation)) } }),
    submit: async (req: { generation: string; request: Parameters<typeof coordinator.submit>[1] }) => ({
      ok: true as const,
      data: topicHistoryResponseSchema.parse(await coordinator.submit(req.generation, req.request))
    }),
    snapshot: async (req: { generation: string }) => ({ ok: true as const, data: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(req.generation)) }),
    acknowledge: async (req: { generation: string; requestId: number }) => ({ ok: true as const, data: { ok: coordinator.acknowledgeThrough(req.generation, req.requestId) } }),
    cancel: async () => ({ ok: true as const, data: { generation, requestId: 0, status: 'cancelled' as const, currentGeneration: generation, currentVersion: 0 } })
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  resetTopicHistoryClientForTests()
  installFixtureFolder('default', generation, folderId)
  lineagePageMounted()
}
function AppProbe(): null { useGlobalHistoryShortcuts(); return null }
let probeRoot: Root | null = null
function mountKeyProbe(): () => void {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  probeRoot = root
  act(() => { root.render(createElement(AppProbe)) })
  return () => {
    act(() => { probeRoot?.unmount() })
    host.remove()
    probeRoot = null
  }
  // （probeRoot 非空断言由调用处 unmount 生命周期保证）
}
const pressUndoKey = async (): Promise<boolean> => {
  let result = false
  await act(async () => {
    result = await runGlobalHistory('undo', {
      reader: { captureTabsRef: () => ({}), instanceIn: () => undefined, currentInstance: () => undefined, runFromTop: async () => false, reconcileUnresolved: async () => null },
      lineage: lineageGlobalHistoryPort
    })
  })
  return result
}
const topicSnap = (): { version: number; past: number; future: number } => {
  const session = peekTopicHistorySession()
  if (session === null || session.projection.snapshot === null) return { version: -1, past: -1, future: -1 }
  const snap = session.projection.snapshot
  return { version: snap.version, past: snap.past.length, future: snap.future.length }
}

describe('[D3 新面] 课题链真 remove 顶×测试层分叉（真按键拒绝/版本两侧不变/重复不越顶/恢复前提可撤）', () => {
  afterEach(() => {
    lineagePageUnmounted()
    resetFixtureFolder()
    delete window.apiHistoryIsolation
    resetTopicHistoryClientForTests()
    resetGlobalHistoryCommandForTests()
    resetReaderHistoryBackendForTests()
  })

  it('HISTORY_PAPER_MISSING：真删卡顶已提交→分叉删文献→真按键撤销被拒（真实通用拒因、零业务写/DB 改动、版本与两侧不变、重复不越顶）；恢复文献行后可撤（暂态对照）', async () => {
    seedPaper(rig().db, 'p-c')
    seedNode(rig(), 'C', 'p-c')
    seedSession('__main__')
    installTopicBridgeOverRig('__main__')
    // 真 remove 顶：课题链正向（页在场——真实用户手势同径）
    act(() => {
      state().removeNode('C')
    })
    await save()
    expect(dbNode('C'), '前提：删卡已落库').toBeUndefined()
    const afterForward = topicSnap()
    expect(afterForward.past, '前提：课题栈一项').toBe(1)
    // 测试层分叉（非用户路径）：文献行删除——恢复前提永久失效
    rig().db.prepare('DELETE FROM papers WHERE id = ?').run('p-c')
    const unmount = mountKeyProbe()
    try {
      toastStoreSpy.mockClear()
      expect(await pressUndoKey(), '真按键撤销被拒').toBe(false)
      expect(toastStoreSpy, '课题链拒绝面 toast 通用拒因（领域消息不上屏——呈裁项）').toHaveBeenCalledWith('conditional-write-conflict', 'error')
      expect(state().lastWriteError, '错误面=通用拒因').toBe('conditional-write-conflict')
      expect(staleMark(), '课题链拒绝面无 B8 丢弃标记（旧 UI 义务无等强出口——呈裁项）').toBeNull()
      expect(q(DROP_BTN), '无每顶丢弃出口（呈裁项）').toBeNull()
      expect(dbNode('C'), '零业务写：库行不变').toBeUndefined()
      expect(topicSnap(), '版本与两侧不变').toEqual(afterForward)
      // 重复按键不越顶：栈顶仍是该 remove 项，不静默跳过
      expect(await pressUndoKey()).toBe(false)
      expect(topicSnap()).toEqual(afterForward)
      // 恢复正确前提后可撤（暂态对照——分叉可修复时顶可达）
      rig().db.prepare(
        `INSERT INTO papers (id, file_ref, sha256, title, added_at, updated_at, folder_id)
         VALUES ('p-c', 'f/p-c.pdf', 'sha-pc-r', '文献p-c', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '__main__')`
      ).run()
      expect(await pressUndoKey(), '前提恢复后撤销成功').toBe(true)
      expect(dbNode('C'), '节点已恢复（原 ID）').not.toBeUndefined()
      expect(topicSnap().version, '版本恰增').toBe(afterForward.version + 1)
      expect(topicSnap().future, '重做侧进项').toBe(1)
    } finally {
      unmount()
    }
  })

  it('HISTORY_GRAPH_INVALID：真删卡顶已提交→分叉错属（文献移图）→真按键撤销被拒（INV-88 零写/两侧不变/重复不越顶）；恢复归属后可撤', async () => {
    seedFolder(rig().db, 'f-y', '夹Y')
    seedPaper(rig().db, 'p-e', 'f-y')
    seedNode(rig(), 'E', 'p-e', 'f-y')
    seedSession('f-y')
    installTopicBridgeOverRig('f-y')
    act(() => {
      state().removeNode('E')
    })
    await save()
    expect(dbNode('E'), '前提：删卡已落库').toBeUndefined()
    const afterForward = topicSnap()
    expect(afterForward.past).toBe(1)
    // 测试层分叉（非用户路径）：文献移到别的文件夹——撤销将在原图恢复其节点（INV-88 拒）
    rig().db.prepare("UPDATE papers SET folder_id = '__main__' WHERE id = ?").run('p-e')
    const unmount = mountKeyProbe()
    try {
      toastStoreSpy.mockClear()
      expect(await pressUndoKey(), '真按键撤销被拒').toBe(false)
      expect(toastStoreSpy).toHaveBeenCalledWith('conditional-write-conflict', 'error')
      expect(dbNode('E'), '零业务写').toBeUndefined()
      expect(topicSnap(), '版本与两侧不变').toEqual(afterForward)
      expect(await pressUndoKey(), '重复按键不越顶').toBe(false)
      expect(topicSnap()).toEqual(afterForward)
      // 恢复归属后可撤
      rig().db.prepare("UPDATE papers SET folder_id = 'f-y' WHERE id = ?").run('p-e')
      expect(await pressUndoKey(), '前提恢复后撤销成功').toBe(true)
      expect(dbNode('E')).not.toBeUndefined()
      expect(topicSnap().version).toBe(afterForward.version + 1)
    } finally {
      unmount()
    }
  })
})
