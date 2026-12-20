// @vitest-environment jsdom
/**
 * W8/S3 reader 历史通道（计划 S3「先红后绿」①—④）：全局命令 runGlobalHistory
 * （不接键，端口注入独测）经共享执行体与 W2 共用 pending——顶 Q originInstance、
 * 冻结顶冲突零替换、空顶/关 tab/重开/换代零分配、未派发取消与已派发核账分界、
 * 并发共享一次执行、丢响应同号重试不按新代 cancel、W4/W2 不退化；真实 SQLite
 * 与真实 W1 协调器经隔离桥桩，夹具=w4-isolation-fixture 单源。
 */
import { installCommandFolder } from './folder-command-fixture'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import type * as GlobalHistorySurfaceModule from '../../../src/renderer/app/topic-history/global-history-surface'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
// [W11-T 回炉 B3] 两生产入口（真钮 onClick＋真键 keydown）透明观察：包装调用
// 原实现、只记录返回的同一命令 promise（计划 §4 前言「透明观察同一次真实调用
// 返回的 promise」口径）——生产行为零 mock，接线本身仍由真实钮＋真实键组合
// 证明；键面不分派时本记录只有一笔，并发断言即红。
const surfaceFlights = vi.hoisted(() => ({ list: [] as Array<Promise<boolean>> }))
vi.mock('../../../src/renderer/app/topic-history/global-history-surface', async (importOriginal) => {
  const actual = await importOriginal<typeof GlobalHistorySurfaceModule>()
  return {
    ...actual,
    runGlobalHistorySurface: (direction: 'undo' | 'redo'): Promise<boolean> => {
      const flight = actual.runGlobalHistorySurface(direction)
      surfaceFlights.list.push(flight)
      return flight
    }
  }
})
import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  paperId,
  tabInstanceId,
  generation,
  coordinator,
  db,
  repos,
  insertAnnotation,
  seedStoreRow,
  dbRow,
  type W4SubmitGate
} from '../../utils/w4-isolation-fixture'
import { bindHistoryReader } from './reader-entry-fixture'
import { makeTab } from '../../utils/factories'
import { seedPaper } from '../../utils/lineage-history-db'
// [T6.3-B 旧合约补接线] 直接构造请求的信封来源 C 读取口（夹具已核 store 现值）
import { currentFixtureFolder } from '../../utils/renderer-fixture-folder'
import { runGlobalHistory, resetGlobalHistoryCommandForTests, type GlobalHistoryReaderPort } from '../../../src/renderer/app/topic-history/global-history-command'
import { runReaderReverseFromTop, resetReaderReverseForTests, reconcileUnresolvedReaderDispatches } from '../../../src/renderer/features/reader/state/topic-reader-reverse'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import {
  prepareTopicAnnotationCreate,
  submitPreparedTopicAnnotationCreate,
  prepareTopicHistoryUnitReverse
} from '../../../src/renderer/shared/history/topic-history-client'
import { mountTopicHistoryControls, settleSurfaceDispatch, type TopicHistoryControls } from '../../utils/w11-t-history-controls'
import {
  prepareTopicAnnotationDelete,
  submitPreparedTopicAnnotationDelete
} from '../../../src/renderer/shared/history/topic-annotation-delete-client'
import { readTopicReverseTop } from '../../../src/renderer/shared/history/topic-reverse-top'
import { bumpReaderAuthorityEpoch } from '../../../src/renderer/shared/history/reader-history-backend'
import { enqueueTabTask } from '../../../src/renderer/shared/tab-write-lane'
import { dispatchCommentSave } from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import {
  topicHistorySnapshotSchema,
  type TopicHistoryIsolationApi
} from '../../../src/shared/history/topic-isolation-surface'
import type { Annotation } from '../../../src/shared/models/annotation'

const topPaper = 'q-1'
const ANNOTATION = { page: 0, kind: 'highlight' as const, color: 'yellow' as const, quoteText: 'W8 可见引文', prefixText: '', suffixText: '', startOffset: 0, endOffset: 1, rects: [], comment: '' }
let submitGate: W4SubmitGate | null = null
const failOnce = new Set<number>()
const reverseSubmits: Array<{ requestId: number; originInstance?: string; direction?: string }> = []
const cancelCalls: number[] = []
const ackCalls: number[] = []
let rawSnapshot: TopicHistoryIsolationApi['snapshot']
let snapshotHook: TopicHistoryIsolationApi['snapshot'] | null = null

beforeEach(() => {
  submitGate = null; failOnce.clear(); snapshotHook = null
  reverseSubmits.length = 0; cancelCalls.length = 0; ackCalls.length = 0
  surfaceFlights.list.length = 0
  setupW4IsolationFixture({
    bindReaderEntry: bindHistoryReader,
    workspaceRef: { current: 'default' },
    submitCalls: () => [],
    submitCommands: () => [],
    submitGate: () => submitGate,
    failRequestIds: () => failOnce
  })
  seedPaper(db, topPaper)
  const bridge = window.apiHistoryIsolation!
  const originalSnapshot = bridge.snapshot
  const fixtureSubmit = bridge.submit.bind(bridge)
  const fixtureCancel = bridge.cancel.bind(bridge)
  const fixtureAck = bridge.acknowledge.bind(bridge)
  rawSnapshot = (req) => originalSnapshot(req)
  bridge.submit = async (req) => {
    if ('direction' in req.request) {
      reverseSubmits.push({ requestId: req.request.requestId, originInstance: req.request.originInstance, direction: req.request.direction })
    }
    return fixtureSubmit(req)
  }
  bridge.cancel = async (req) => {
    cancelCalls.push(req.request.requestId)
    return fixtureCancel(req)
  }
  bridge.acknowledge = async (req) => {
    ackCalls.push(req.requestId)
    return fixtureAck(req)
  }
  bridge.snapshot = async (req) => (snapshotHook !== null ? snapshotHook(req) : rawSnapshot(req))
  resetReaderReverseForTests()
  resetGlobalHistoryCommandForTests()
  seedTabs({ paper: paperId, instanceId: tabInstanceId })
})

afterEach(() => {
  teardownW4IsolationFixture()
  resetReaderReverseForTests()
  resetGlobalHistoryCommandForTests()
})

function seedTabs(...entries: Array<{ paper: string; instanceId: string; annotations?: Annotation[] }>): void {
  const tabs: Record<string, ReturnType<typeof makeTab>> = {}
  for (const entry of entries) tabs[entry.paper] = makeTab(entry.paper, { folderId: '__main__', instanceId: entry.instanceId, annotations: entry.annotations ?? [] })
  useReaderStore.setState({ tabs, order: entries.map((entry) => entry.paper), activeId: entries[0]?.paper ?? null })
}

const readerPort: GlobalHistoryReaderPort<ReturnType<typeof useReaderStore.getState>['tabs']> = {
  captureTabsRef: () => useReaderStore.getState().tabs,
  instanceIn: (tabs, target) => tabs[target]?.instanceId,
  currentInstance: (target) => useReaderStore.getState().tabs[target]?.instanceId,
  runFromTop: (top) => runReaderReverseFromTop(top),
  reconcileUnresolved: (direction) => reconcileUnresolvedReaderDispatches(direction)
}
const runKeyboard = (direction: 'undo' | 'redo') => runGlobalHistory(direction, { reader: readerPort })

async function createOn(target: string, originInstance: string): Promise<string> {
  const prepared = await prepareTopicAnnotationCreate({ workspaceId: 'default', paperId: target, originInstance, annotation: ANNOTATION })
  if (!prepared.done) throw new Error('create 准备失败')
  const created = await submitPreparedTopicAnnotationCreate(prepared.prepared)
  if (!created.done || created.annotation === null) throw new Error('create 提交失败')
  const tab = useReaderStore.getState().tabs[target]
  if (tab !== undefined) useReaderStore.setState({ tabs: { ...useReaderStore.getState().tabs, [target]: { ...tab, annotations: [...tab.annotations, created.annotation] } } })
  return created.annotation.id
}

/** 以合成顶替换单读视图的 past 尾（不动真实栈——零提交可证零写零分配）。 */
function replacePastTop(unit: { domain: 'reader' | 'lineage'; scopeId: string[]; command: string }): void {
  snapshotHook = async (req) => {
    const base = await rawSnapshot(req)
    if (!base.ok) throw new Error('snapshot 桩失败')
    const data = JSON.parse(JSON.stringify(base.data)) as { past: unknown[] }
    data.past[data.past.length - 1] = { unitId: 'synthetic-top', ...unit, forward: {}, inverse: { undo: {}, redo: {} } }
    return { ok: true as const, data: topicHistorySnapshotSchema.parse(data) }
  }
}

it('① 活动 P、顶 Q：undo/redo 均只选 Q 且 originInstance=Q 原 tab', async () => {
  seedTabs({ paper: paperId, instanceId: 'tab-p' }, { paper: topPaper, instanceId: 'tab-q' })
  await createOn(paperId, 'tab-p')
  const qAnnotationId = await createOn(topPaper, 'tab-q')
  expect(await runKeyboard('undo')).toBe(true)
  expect(reverseSubmits).toEqual([{ requestId: 3, originInstance: 'tab-q', direction: 'undo' }])
  expect(repos.annotations.countByPaper(topPaper)).toBe(0)
  expect(repos.annotations.countByPaper(paperId)).toBe(1)
  expect(useReaderStore.getState().tabs[topPaper]!.annotations).toHaveLength(0)
  expect(await runKeyboard('redo')).toBe(true)
  const rebuilt = repos.annotations.listByPaper(topPaper)
  expect(rebuilt).toHaveLength(1)
  expect(rebuilt[0]!.id).not.toBe(qAnnotationId)
  expect(reverseSubmits[1]).toEqual({ requestId: 4, originInstance: 'tab-q', direction: 'redo' })
  expect(useReaderStore.getState().tabs[topPaper]!.annotations.map((row) => row.id)).toEqual([rebuilt[0]!.id])
})

it('① 读顶与 prepare 间另一写推进：仍冻结旧 id/版本，main 拒冲突零替换', async () => {
  seedTabs({ paper: paperId, instanceId: tabInstanceId }, { paper: topPaper, instanceId: 'tab-q' })
  await createOn(paperId, tabInstanceId)
  let advanced = false
  snapshotHook = async (req) => {
    const stale = await rawSnapshot(req)
    if (!advanced) {
      advanced = true
      await coordinator.submit(req.generation, {
        requestId: 900001,
        // [T6.3-B] 直接构造的推进写补信封身份：实例=该篇已种子 tab（真实实例）、
        // 来源=夹具已核 C（store 现值——不从请求反推）
        originInstance: 'tab-q',
        source: currentFixtureFolder(),
        unit: {
          unitId: 'probe-unit',
          domain: 'reader',
          command: 'annotation-create',
          scopeId: [topPaper],
          forward: { kind: 'annotation-create', workspaceId: 'default', paperId: topPaper, input: ANNOTATION },
          inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
        }
      })
    }
    return stale
  }
  expect(await runKeyboard('undo')).toBe(false)
  expect(reverseSubmits).toEqual([{ requestId: 2, originInstance: tabInstanceId, direction: 'undo' }])
  expect(repos.annotations.countByPaper(paperId)).toBe(1)
  expect(repos.annotations.countByPaper(topPaper)).toBe(1)
  expect(coordinator.getSnapshot(generation).version).toBe(2)
})

it('② 空顶零占号；顶篇无原 tab 直接拒不开篇', async () => {
  seedTabs({ paper: paperId, instanceId: tabInstanceId })
  expect(await runKeyboard('undo')).toBe(false)
  expect(reverseSubmits).toHaveLength(0)
  const prepared = await prepareTopicAnnotationCreate({ workspaceId: 'default', paperId, originInstance: tabInstanceId, annotation: ANNOTATION })
  if (!prepared.done) throw new Error('准备失败')
  expect(prepared.prepared.request.request.requestId).toBe(1)
  await submitPreparedTopicAnnotationCreate(prepared.prepared)
  await createOn(topPaper, 'tab-q-gone')
  expect(await runKeyboard('undo')).toBe(false)
  expect(reverseSubmits).toHaveLength(0)
  expect(repos.annotations.countByPaper(topPaper)).toBe(1)
})

it('② 同步中同篇重开或换代：0 分配 0 逆写', async () => {
  seedTabs({ paper: topPaper, instanceId: 'tab-q' })
  await createOn(topPaper, 'tab-q')
  snapshotHook = async (req) => {
    const data = await rawSnapshot(req)
    seedTabs({ paper: topPaper, instanceId: 'tab-q-reopened' })
    return data
  }
  expect(await runKeyboard('undo')).toBe(false)
  expect(reverseSubmits).toHaveLength(0)
  const newGen = coordinator.newSession('default').sessionGeneration
  snapshotHook = async () => ({ ok: true as const, data: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(newGen)) })
  expect(await runKeyboard('undo')).toBe(false)
  expect(reverseSubmits).toHaveLength(0)
  expect(repos.annotations.countByPaper(topPaper)).toBe(1)
})

it('② scope 非单项与未开放合成命令零逆写；W2 指名不符仍 empty', async () => {
  seedTabs({ paper: topPaper, instanceId: 'tab-q' }, { paper: paperId, instanceId: tabInstanceId })
  await createOn(topPaper, 'tab-q')
  replacePastTop({ domain: 'reader', command: 'annotation-create', scopeId: [topPaper, 'extra'] })
  expect(await runKeyboard('undo')).toBe(false)
  // [W9③ 主控裁决 3（A2）] 原以 annotation-delete 代表「未开放」负控；该命令自 W9③ 起入开放集，
  // 负控换仍不开放的合成命令承载；畸形同名（载荷空壳）由 main 游标/载荷门拒绝——零 SQL 强度不挪（下例）。
  replacePastTop({ domain: 'reader', command: 'synthetic-unopened-cmd', scopeId: [topPaper] })
  expect(await runKeyboard('undo')).toBe(false)
  replacePastTop({ domain: 'lineage', command: 'edge-label', scopeId: ['folder-x'] }) // [批二 C20] lineage 顶样本换保留成员（断言面=域不匹配拒绝，与命令字面量无关）
  expect(await runKeyboard('undo')).toBe(false)
  expect(reverseSubmits).toHaveLength(0)
  expect(repos.annotations.countByPaper(topPaper)).toBe(1)
  snapshotHook = null
  // [W11-T] W2 指名入口退役：错 scope 负例保在生产错 scope 门——具名协议
  // prepareTopicHistoryUnitReverse({domain:'reader',scopeId:P})（零号零 SQL；
  // 正常 H 恰撤 Q 由本件 ① 与 ③ 真钮/真键例承载）。
  const named = await prepareTopicHistoryUnitReverse({ workspaceId: 'default', domain: 'reader', scopeId: paperId, direction: 'undo', originInstance: tabInstanceId })
  expect(named).toEqual({ done: false, reason: 'empty' })
})

it('②补 W9③ 开放后正向与畸形同名仍拒：真实删除载荷按键重建新行；空壳载荷 main 拒零写', async () => {
  seedTabs({ paper: topPaper, instanceId: 'tab-q' })
  const created = await createOn(topPaper, 'tab-q')
  // 真实独立删除入栈（W9③ 正向客户端；直接调用无流程 store 同步——按真实流程同形移行）
  const prepared = await prepareTopicAnnotationDelete({ workspaceId: 'default', paperId: topPaper, annotationId: created, row: dbRow(created), originInstance: 'tab-q' })
  if (!prepared.done) throw new Error('delete 准备失败')
  expect((await submitPreparedTopicAnnotationDelete(prepared.prepared)).done).toBe(true)
  expect(repos.annotations.countByPaper(topPaper)).toBe(0)
  const tabNow = useReaderStore.getState().tabs[topPaper]!
  useReaderStore.setState({ tabs: { ...useReaderStore.getState().tabs, [topPaper]: { ...tabNow, annotations: tabNow.annotations.filter((item) => item.id !== created) } } })
  // W8 键盘反向：独立删除单元 undo=重建（真实新 id；undo=重建 apply 真实新 id 行回显原 tab）
  expect(await runKeyboard('undo')).toBe(true)
  const rebuilt = repos.annotations.listByPaper(topPaper)
  expect(rebuilt).toHaveLength(1)
  expect(rebuilt[0]!.id).not.toBe(created)
  expect(useReaderStore.getState().tabs[topPaper]!.annotations.map((row) => row.id)).toEqual([rebuilt[0]!.id])
  const versionAfterUndo = coordinator.getSnapshot(generation).version
  // 畸形同名（空壳载荷）仍拒：经 main 游标/载荷门拒绝，零 SQL、栈版本不动
  replacePastTop({ domain: 'reader', command: 'annotation-delete', scopeId: [topPaper] })
  expect(await runKeyboard('undo')).toBe(false)
  expect(reverseSubmits.length).toBeGreaterThan(0)
  expect(repos.annotations.countByPaper(topPaper)).toBe(1)
  expect(coordinator.getSnapshot(generation).version).toBe(versionAfterUndo)
})

it('③ 篇链等候中 epoch 推进：未派发意图按原号取消，零逆写零移栈', async () => {
  seedTabs({ paper: topPaper, instanceId: 'tab-q' })
  await createOn(topPaper, 'tab-q')
  let releaseBlocker!: () => void
  const blocker = enqueueTabTask(topPaper, () => new Promise<boolean>((resolve) => { releaseBlocker = () => resolve(false) }))
  const pending = runKeyboard('undo')
  await new Promise((resolve) => setTimeout(resolve, 0))
  bumpReaderAuthorityEpoch()
  releaseBlocker()
  expect(await blocker).toBe(false)
  expect(await pending).toBe(false)
  expect(cancelCalls).toEqual([2])
  expect(reverseSubmits).toHaveLength(0)
  expect(repos.annotations.countByPaper(topPaper)).toBe(1)
  expect(coordinator.getSnapshot(generation).version).toBe(1)
})

it('③ 已派发延迟回执：observe/ack 照常，结构代推进只抑制旧回显', async () => {
  seedTabs({ paper: topPaper, instanceId: 'tab-q' })
  await createOn(topPaper, 'tab-q')
  submitGate = { requestId: 2, release: () => {}, armed: false }
  const pending = runKeyboard('undo')
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(submitGate.armed).toBe(true)
  bumpReaderAuthorityEpoch()
  submitGate.release()
  expect(await pending).toBe(true)
  expect(reverseSubmits).toHaveLength(1)
  expect(repos.annotations.countByPaper(topPaper)).toBe(0)
  expect(useReaderStore.getState().tabs[topPaper]!.annotations).toHaveLength(1)
  expect(ackCalls).toContain(2)
})

it('③ 丢一次响应：同号重试完成；结构代推进后仍原号核账不 cancel', async () => {
  seedTabs({ paper: topPaper, instanceId: 'tab-q' })
  await createOn(topPaper, 'tab-q')
  failOnce.add(2)
  await expect(runKeyboard('undo')).rejects.toThrow('transport down')
  expect(await runKeyboard('undo')).toBe(true)
  expect(reverseSubmits.map((entry) => entry.requestId)).toEqual([2, 2])
  expect(repos.annotations.countByPaper(topPaper)).toBe(0)
  expect(useReaderStore.getState().tabs[topPaper]!.annotations).toHaveLength(0)
  expect(coordinator.getSnapshot(generation).version).toBe(2)
  await createOn(topPaper, 'tab-q')
  failOnce.add(4)
  await expect(runKeyboard('undo')).rejects.toThrow('transport down')
  bumpReaderAuthorityEpoch()
  expect(await runKeyboard('undo')).toBe(true)
  expect(cancelCalls).toHaveLength(0)
  expect(reverseSubmits.map((entry) => entry.requestId)).toEqual([2, 2, 4, 4])
  expect(repos.annotations.countByPaper(topPaper)).toBe(0)
})

it('③ 两次同意图与真钮＋真键并发共享一次执行', async () => {
  seedTabs({ paper: topPaper, instanceId: 'tab-q' })
  await createOn(topPaper, 'tab-q')
  const [first, second] = await Promise.all([runKeyboard('undo'), runKeyboard('undo')])
  expect(first).toBe(true)
  expect(second).toBe(true)
  expect(reverseSubmits).toHaveLength(1)
  expect(repos.annotations.countByPaper(topPaper)).toBe(0)
  await createOn(topPaper, 'tab-q')
  // [W11-T] W2 受控对象退役：并发对改真钮＋真键（同场挂载证明接线；两入口
  // 共用同一 surface 在途槽/共享执行体——只一次 SQL/号，两入口同结算）。
  installCommandFolder('default', generation, '__main__')
  const controls: TopicHistoryControls = mountTopicHistoryControls()
  try {
    await vi.waitFor(() => expect(controls.undoButton().disabled).toBe(false))
    const observedBefore = surfaceFlights.list.length
    controls.clickUndo()
    controls.pressUndoKey()
    await settleSurfaceDispatch()
    // 两生产入口均真实派发且共享同一次执行：钮与键各登记一笔入口 flight，
    // 且为同一命令 promise（在途槽并入作等待者——非第二执行）
    const flights = surfaceFlights.list.slice(observedBefore)
    expect(flights).toHaveLength(2)
    expect(flights[1]).toBe(flights[0])
    expect(await flights[0]!).toBe(true)
    expect(await flights[1]!).toBe(true)
    await vi.waitFor(() => expect(reverseSubmits).toHaveLength(2))
    expect(reverseSubmits.filter((entry) => entry.requestId === reverseSubmits[1]?.requestId)).toHaveLength(1) // 同号只一次提交
    expect(reverseSubmits[1]).toMatchObject({ originInstance: 'tab-q', direction: 'undo' })
    // 两入口同结算：课题顶清空（无可逆）、Q 已撤、undo 钮沿投影刷新翻禁
    await vi.waitFor(() => expect(controls.undoButton().disabled).toBe(true))
    expect(await readTopicReverseTop('undo')).toMatchObject({ done: false, reason: 'empty' })
    expect(repos.annotations.countByPaper(topPaper)).toBe(0)
  } finally {
    controls.unmount()
  }
})

it('④ W4 正文批注双向值更新经全局入口不退化', async () => {
  const row = insertAnnotation('A')
  seedStoreRow(row)
  await dispatchCommentSave({ annotation: row, comment: 'B', isGenerationCurrent: () => true })
  expect(dbRow(row.id).comment).toBe('B')
  expect(await runKeyboard('undo')).toBe(true)
  expect(dbRow(row.id).comment).toBe('A')
  expect(useReaderStore.getState().tabs[paperId]!.annotations[0]!.comment).toBe('A')
  expect(await runKeyboard('redo')).toBe(true)
  expect(dbRow(row.id).comment).toBe('B')
  expect(useReaderStore.getState().tabs[paperId]!.annotations[0]!.comment).toBe('B')
})

it('④ 新增批注撤销重做经全局入口重建新 UUID', async () => {
  seedTabs({ paper: paperId, instanceId: tabInstanceId })
  const createdId = await createOn(paperId, tabInstanceId)
  expect(await runKeyboard('undo')).toBe(true)
  expect(repos.annotations.countByPaper(paperId)).toBe(0)
  expect(await runKeyboard('redo')).toBe(true)
  const rows = repos.annotations.listByPaper(paperId)
  expect(rows).toHaveLength(1)
  expect(rows[0]!.id).not.toBe(createdId)
  expect(useReaderStore.getState().tabs[paperId]!.annotations.map((row) => row.id)).toEqual([rows[0]!.id])
})
