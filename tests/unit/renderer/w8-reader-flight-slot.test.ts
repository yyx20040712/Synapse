// @vitest-environment jsdom
/**
 * [W8 返工 r3] 入口级同步在途槽＋同向优先（裁定来源=复审 r2-focus 回执两阻断项
 * w8-implementation-review-r2-focus.json＋主控 r3 裁定；探针形态照抄
 * w8-r2-focus-window-probes.log 与 w8-r2-focus-priority-probe.log）。
 * 阻断一（F1a 快照窗同向误写）：r2 的核账门是 check-then-act——第一个按键在
 * 创建 entry 前有 snapshot await 窗，两个 Ctrl+Z 均在无 entry 时通过空门，各读
 * 各的顶并分别派发（探针实测 [3,4]、P 误删、v4；应 [3]、P 留存、v3）。修法=
 * 命令入口在第一次 await 之前同步领取短命在途槽：槽空→领取后继续读顶；同向
 * running→并入作等待者；同向 unknown→走域 owner 原号核账；反向→安全拒绝。
 * 阻断二（F1b 双 unknown 互锁）：r2「任一反向未决即整键拒绝」把互为反向的两条
 * unknown 都锁死（探针实测重复按键全部 false、提交只有 [4,5]）。修法=同向优先：
 * 混合未决集合存在同向→领取/核账同向；仅当无同向且存在反向才拒绝；双 unknown
 * 按同向逐键解卡，后落账一条的重发由 W1 expectedUnitId/version 栈守卫裁决。
 * 旋钮与本目录 w8-reader-reconcile.test.ts 同型（各测试文件自持）：
 * holdResponseId=已落 main 响应扣住（回执在途）；loseAfterCommit=提交后丢回执
 * （unknown）；failOnce=提交前传输异常（未抵 main）；快照门=按序扣住
 * readTopicReverseTop 的 snapshot 响应（构造第二键读顶晚于第一键提交的窗口，
 * 求值在放行后——第二键读到的是提交后的新顶）。
 */
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  paperId,
  tabInstanceId,
  generation,
  coordinator,
  repos,
  db,
  type W4SubmitGate
} from '../../utils/w4-isolation-fixture'
import { bindHistoryReader } from './reader-entry-fixture'
import { makeTab } from '../../utils/factories'
import { seedPaper } from '../../utils/lineage-history-db'
import { runGlobalHistory, resetGlobalHistoryCommandForTests, type GlobalHistoryReaderPort } from '../../../src/renderer/app/topic-history/global-history-command'
import { runReaderReverseFromTop, resetReaderReverseForTests, reconcileUnresolvedReaderDispatches } from '../../../src/renderer/features/reader/state/topic-reader-reverse'
import { readTopicReverseTop } from '../../../src/renderer/shared/history/topic-reverse-top'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import {
  prepareTopicAnnotationCreate,
  submitPreparedTopicAnnotationCreate
} from '../../../src/renderer/shared/history/topic-history-client'

const topPaper = 'q-1'
const ANNOTATION = { page: 0, kind: 'highlight' as const, color: 'yellow' as const, quoteText: 'W8 r3 在途槽用例引文', prefixText: '', suffixText: '', startOffset: 0, endOffset: 1, rects: [], comment: '' }
const reverseSubmits: Array<{ requestId: number; direction?: string }> = []
const ackCalls: number[] = []
const cancelCalls: number[] = []
/** 提交后丢回执的请求号（桥桩在 coordinator.submit 落账后抛传输异常）。 */
let loseAfterCommit: number[] = []
/** 已落 main 但响应扣住不回的请求号（回执在途，可释放）。 */
let holdResponseId: number | null = null
let holdResponseRelease: (() => void) | null = null
/** 首发传输异常（coordinator.submit 前抛出——未抵 main）。 */
const failOnce = new Set<number>()
let submitGate: W4SubmitGate | null = null
/** [W8 返工 r3] 快照窗门（非 null 时每次 snapshot 按调用序扣住一次）。 */
let snapshotGate: (() => Promise<void>) | null = null
let snapshotCalls = 0

beforeEach(() => {
  reverseSubmits.length = 0; ackCalls.length = 0; cancelCalls.length = 0
  loseAfterCommit = []
  holdResponseId = null; holdResponseRelease = null
  failOnce.clear(); submitGate = null
  snapshotGate = null; snapshotCalls = 0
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
  const fixtureSubmit = bridge.submit.bind(bridge)
  bridge.submit = async (req) => {
    if ('direction' in req.request) {
      reverseSubmits.push({ requestId: req.request.requestId, direction: req.request.direction })
    }
    const res = await fixtureSubmit(req)
    if (loseAfterCommit.includes(req.request.requestId)) {
      loseAfterCommit = loseAfterCommit.filter((id) => id !== req.request.requestId)
      throw new Error('receipt lost after commit')
    }
    if (holdResponseId === req.request.requestId) {
      holdResponseId = null
      await new Promise<void>((resolve) => { holdResponseRelease = resolve })
    }
    return res
  }
  const fixtureCancel = bridge.cancel.bind(bridge)
  bridge.cancel = async (req) => {
    cancelCalls.push(req.request.requestId)
    return fixtureCancel(req)
  }
  const fixtureAck = bridge.acknowledge.bind(bridge)
  bridge.acknowledge = async (req) => {
    ackCalls.push(req.requestId)
    return fixtureAck(req)
  }
  const fixtureSnapshot = bridge.snapshot.bind(bridge)
  bridge.snapshot = async (req) => {
    snapshotCalls += 1
    if (snapshotGate !== null) await snapshotGate()
    return fixtureSnapshot(req)
  }
  resetReaderReverseForTests()
  resetGlobalHistoryCommandForTests()
  seedTabs({ paper: paperId, instanceId: tabInstanceId }, { paper: topPaper, instanceId: 'tab-q' })
})

afterEach(() => {
  teardownW4IsolationFixture()
  resetReaderReverseForTests()
  resetGlobalHistoryCommandForTests()
})

function seedTabs(...entries: Array<{ paper: string; instanceId: string }>): void {
  const tabs: Record<string, ReturnType<typeof makeTab>> = {}
  for (const entry of entries) tabs[entry.paper] = makeTab(entry.paper, { folderId: '__main__', instanceId: entry.instanceId, annotations: [] })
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

/**
 * [W11-T] W2 指名入口退役后的原域协议夹具：仅 tests 中读真实
 * readTopicReverseTop(direction)、核真实 scope（顶 scope=指名篇）与原 tab 实例，
 * 经共用 runReaderReverseFromTop 发起原预置——被测的领取/核账仍从正常命令；
 * 不自造选顶器、不写产品驱动（A2 批准的内部包装夹具形态）。
 */
async function runNamedFromRealTop(paperId: string, direction: 'undo' | 'redo'): Promise<boolean> {
  const instanceId = useReaderStore.getState().tabs[paperId]?.instanceId
  if (instanceId === undefined) return Promise.resolve(false)
  const top = await readTopicReverseTop(direction)
  if (!top.done) throw new Error(`读顶失败：${top.reason}`)
  const selected = top.top.selected
  if (selected.domain !== 'reader' || selected.scopeId.length !== 1 || selected.scopeId[0] !== paperId) {
    throw new Error(`顶 scope 与指名篇不符：${selected.domain} [${selected.scopeId.join(',')}]`)
  }
  // 夹具原 tab 实例等值断言（上注「核 scope/实例」的实例半边——回炉 W2 补实
  // 装）：顶的原实例与指名篇起步 tab 实例不符即拒绝发起（零 FromTop 零结算）
  if (selected.sourceInstance !== instanceId) {
    throw new Error(`顶原实例与指名篇 tab 实例不符：${String(selected.sourceInstance)} ≠ ${instanceId}`)
  }
  return runReaderReverseFromTop(top.top)
}

/** 按序扣住前 limit 次快照响应；返回第 i 次的放行函数（未到号时放行为空操作）。 */
function armSnapshotGate(limit: number): Array<() => void> {
  const resolvers: Array<() => void> = []
  let seen = 0
  snapshotGate = () => {
    seen += 1
    if (seen > limit) return Promise.resolve()
    return new Promise<void>((resolve) => { resolvers.push(resolve) })
  }
  const release: Array<() => void> = []
  for (let i = 0; i < limit; i += 1) release.push(() => { resolvers[i]?.() })
  return release
}

async function createOn(target: string, originInstance: string): Promise<void> {
  const prepared = await prepareTopicAnnotationCreate({ workspaceId: 'default', paperId: target, originInstance, annotation: ANNOTATION })
  if (!prepared.done) throw new Error('create 准备失败')
  const created = await submitPreparedTopicAnnotationCreate(prepared.prepared)
  if (!created.done || created.annotation === null) throw new Error('create 提交失败')
  const tab = useReaderStore.getState().tabs[target]
  if (tab !== undefined) useReaderStore.setState({ tabs: { ...useReaderStore.getState().tabs, [target]: { ...tab, annotations: [...tab.annotations, created.annotation] } } })
}

const submitIds = (): number[] => reverseSubmits.map((entry) => entry.requestId)

/** [r3 阻断一] 双同向快照窗竞态：两个 Ctrl+Z 均在无 entry 时入门、快照交错放行
 * （#3 提交后扣回执再放第二快照）。修法后第二键并入同一执行：[3]、P 留存、v3
 * 不变；r2 现状=第二键读 fresh top 误撤 P（[3,4]、v4、P 误删）。 */
it('R3-F1a 双同向快照窗：第二键并入在途执行——无 #4、P 留存、版本不动', async () => {
  await createOn(paperId, tabInstanceId) // #1：P 新增
  await createOn(topPaper, 'tab-q') // #2：Q 新增（撤销顶）
  const base = snapshotCalls // 建栈 create 各含一次投影读——门只作用于其后的命令读顶
  const release = armSnapshotGate(2)
  holdResponseId = 3
  const first = runKeyboard('undo')
  await vi.waitFor(() => expect(snapshotCalls).toBe(base + 1)) // 第一键已扣在快照窗（入门时无 entry）
  const second = runKeyboard('undo') // 第一键仍无 entry——修法后并入
  release[0]!() // 放行首个快照：#3 撤 Q 提交（v3），回执扣住
  await vi.waitFor(() => expect(holdResponseRelease).not.toBeNull())
  expect(coordinator.getSnapshot(generation).version).toBe(3) // #3 已落 main
  holdResponseRelease!()
  await vi.waitFor(() => expect(snapshotCalls).toBe(base + 2)) // 回执刷新读顶（绿态）；红态此号=第二键读顶（已放行）
  release[1]!()
  expect(await first).toBe(true)
  expect(await second).toBe(true) // 等待者随同一执行终态落定
  expect(submitIds()).toEqual([3]) // 无 #4（不误撤 P）
  expect(cancelCalls).toHaveLength(0)
  expect(ackCalls).toContain(3)
  expect(coordinator.getSnapshot(generation).version).toBe(3) // 版本不动
  expect(repos.annotations.countByPaper(paperId)).toBe(1) // P 留存
  expect(repos.annotations.countByPaper(topPaper)).toBe(0) // Q 撤销生效恰一次
  expect(useReaderStore.getState().tabs[topPaper]!.annotations).toHaveLength(0)
})

/** [r3 阻断二] 双 unknown 互反向：Q-undo unknown（#3 已提交回执丢）＋Q-redo
 * unknown（#4 未抵 main）并存。r2 现状=任一反向未决即整键拒绝→两键全锁死；
 * 修法=同向优先逐键解卡：先核账 #3（已提交→回执补送达），再核账 #4（W1 栈守卫
 * 裁决——顶/版本匹配则重做执行）。 */
it('R3-F1b 双 unknown 互反向：同向优先逐键解卡——无死锁、无误写面', async () => {
  await createOn(paperId, tabInstanceId) // #1：P 新增
  await createOn(topPaper, 'tab-q') // #2：Q 新增
  loseAfterCommit = [3]
  await expect(runKeyboard('undo')).rejects.toThrow('receipt lost after commit') // #3 落 main（v3）回执丢
  expect(coordinator.getSnapshot(generation).version).toBe(3)
  failOnce.add(4)
  await expect(runNamedFromRealTop(topPaper, 'redo')).rejects.toThrow('transport down') // #4 未抵 main → Q-redo unknown
  expect(submitIds()).toEqual([3, 4])
  expect(await runKeyboard('undo')).toBe(true) // 同向优先：原号核账 #3（已提交→回执补送达，不占新号）
  expect(submitIds()).toEqual([3, 4, 3])
  expect(coordinator.getSnapshot(generation).version).toBe(3) // 核账不推进版本
  expect(await runKeyboard('redo')).toBe(true) // 同向核账 #4：W1 守卫裁决（顶 Q、版本匹配）→ 重做执行
  expect(submitIds()).toEqual([3, 4, 3, 4])
  expect(coordinator.getSnapshot(generation).version).toBe(4)
  expect(repos.annotations.countByPaper(topPaper)).toBe(1) // Q 重做重建
  expect(repos.annotations.countByPaper(paperId)).toBe(1) // P 全程不动
  expect(cancelCalls).toHaveLength(0)
})

/** [r3 对照] 混合 running 成功（探针 [4,5,5,6] 形态）：running undo 回执成功落
 * 账后，同向 stale redo 核账被 W1 权威拒绝（顶/版本已推进）并释放，下一次重
 * 做正常读顶执行（fresh 号重做最近撤销单元）。 */
it('R3 对照：混合 running 回执成功——stale redo 权威拒绝释放，fresh redo 恢复', async () => {
  await createOn(paperId, tabInstanceId) // #1：P 新增
  await createOn(topPaper, 'tab-q') // #2：Q 新增
  holdResponseId = 3
  const running = runNamedFromRealTop(topPaper, 'undo') // #3 落 main（v3）响应扣住 → Q-undo running
  await vi.waitFor(() => expect(holdResponseRelease).not.toBeNull())
  expect(coordinator.getSnapshot(generation).version).toBe(3) // #3 已落 main
  holdResponseRelease!() // running 回执成功（探针序：回包成功后才有核账重做键）
  expect(await running).toBe(true)
  failOnce.add(4)
  await expect(runNamedFromRealTop(topPaper, 'redo')).rejects.toThrow('transport down') // #4 未抵 main → Q-redo unknown
  expect(await runNamedFromRealTop(paperId, 'undo')).toBe(true) // #5：P 撤销 → v4（推进权威版本）
  expect(coordinator.getSnapshot(generation).version).toBe(4)
  expect(await runKeyboard('redo')).toBe(false) // 同向核账 #4：expectedVersion=3≠v4 → W1 权威拒绝并释放
  expect(submitIds()).toEqual([3, 4, 5, 4])
  expect(coordinator.getSnapshot(generation).version).toBe(4)
  expect(await runKeyboard('redo')).toBe(true) // 已释放：正常读顶 fresh #6
  expect(submitIds()).toEqual([3, 4, 5, 4, 6])
  expect(coordinator.getSnapshot(generation).version).toBe(5)
  expect(repos.annotations.countByPaper(paperId)).toBe(1) // P 重做重建（redo 顶=最近撤销单元）
  expect(repos.annotations.countByPaper(topPaper)).toBe(0) // Q 保持已撤销
})

/** [r3 对照] 同向 running＋unknown 顺序：先领取 running #4（unknown #3 留待下次
 * 同向键），#4 终态后再按同向核账 #3——[3,4,3]、确认水位 #4（r2 priority probe
 * 已过，保持回归）。 */
it('R3 对照：同向 running＋unknown 顺序——先领 #4 再核 #3，[3,4,3] 确认至 #4', async () => {
  await createOn(paperId, tabInstanceId) // #1：P 新增
  await createOn(topPaper, 'tab-q') // #2：Q 新增
  loseAfterCommit = [3]
  await expect(runNamedFromRealTop(topPaper, 'undo')).rejects.toThrow('receipt lost after commit') // #3 → Q-undo unknown
  holdResponseId = 4
  const running = runNamedFromRealTop(paperId, 'undo') // #4 落 main（v4）响应扣住 → P-undo running
  await vi.waitFor(() => expect(holdResponseRelease).not.toBeNull())
  const press = runKeyboard('undo') // 同向 running 优先领取（unknown #3 不抢跑）
  holdResponseRelease!()
  expect(await running).toBe(true)
  expect(await press).toBe(true)
  expect(submitIds()).toEqual([3, 4]) // 无新号、无提前核账
  expect(coordinator.getSnapshot(generation).version).toBe(4)
  expect(await runKeyboard('undo')).toBe(true) // 同向：原号核账 #3（#4 已提交后 W1 裁决：#3 已落账→回执补送达）
  expect(submitIds()).toEqual([3, 4, 3])
  expect(coordinator.getSnapshot(generation).version).toBe(4)
  expect(ackCalls).toContain(4) // 确认水位 #4
  expect(repos.annotations.countByPaper(paperId)).toBe(0) // P 撤销生效
  expect(repos.annotations.countByPaper(topPaper)).toBe(0) // Q 撤销经核账生效
})
