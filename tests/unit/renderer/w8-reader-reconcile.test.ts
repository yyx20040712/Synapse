// @vitest-environment jsdom
/**
 * W8 返工 r1 F1 回归（审核终判 FAIL 阻断项一：global-history-command 读顶后按
 * 新号误撤另一篇）：已派发回执丢失（协调器已提交、renderer 未获终态）后的下一
 * 次同上下文命令必须先向原执行体原号核账（原号查结果并 ack），不以 fresh top
 * 发起新业务——重试不是对新顶的第二次操作（计划 S3「未知窗专门验」）。①真实
 * 协调器提交后丢回执→第二次命令原号核账 [3,3]、P 不动、版本不动；③空顶＋未
 * 决核账完成路径（读顶先空的 naive 实现会漏核账）。②「顶已迁移（他域推进）」
 * 在 w8-lineage-history-scope.test.ts（双域真实协调器）。回执丢失形态=桥桩在
 * coordinator.submit 落账后抛传输异常（区别于 failOnce 的提交前失败）；真实
 * SQLite+真实 W1 协调器沿 w4 夹具单源。
 * [W8 返工 r2] R2-1/R2-2/R2-4（复审 r1-focus 回执两阻断项＋主控 r2 裁定）：
 * running（IPC 在途）→ 同向领取同一执行作等待者（不占新号、不读 fresh top）；
 * unknown → 原号核账（r1 口径保持）；反向按键 → 安全拒绝（零写、栈不动、不重
 * 发旧动作、不读 fresh top——「原号核账」实为幂等重发会执行未抵 main 的动作，
 * 反向不能靠重发核账）；解卡路径=反向拒绝后再按同向核账完成、反向键恢复正常
 * 读顶执行。r2 旋钮 holdResponseId=#3 已落 main 但响应扣住不回（回执在途——
 * 区别于 loseAfterCommit 的永久丢失）。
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
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import {
  prepareTopicAnnotationCreate,
  submitPreparedTopicAnnotationCreate
} from '../../../src/renderer/shared/history/topic-history-client'

const topPaper = 'q-1'
const ANNOTATION = { page: 0, kind: 'highlight' as const, color: 'yellow' as const, quoteText: 'W8 返工核账引文', prefixText: '', suffixText: '', startOffset: 0, endOffset: 1, rects: [], comment: '' }
const reverseSubmits: Array<{ requestId: number; originInstance?: string; direction?: string }> = []
const ackCalls: number[] = []
const cancelCalls: number[] = []
/** 提交后丢回执的请求号（桥桩在 coordinator.submit 落账后抛传输异常）。 */
let loseAfterCommit: number[] = []
/** [W8 返工 r2] 提交已落 main 但响应扣住不回的请求号（回执在途，可释放）。 */
let holdResponseId: number | null = null
let holdResponseRelease: (() => void) | null = null
/** [W8 返工 r2] 首发传输异常（coordinator.submit 前抛出——未抵 main）。 */
const failOnce = new Set<number>()
let submitGate: W4SubmitGate | null = null

beforeEach(() => {
  reverseSubmits.length = 0; ackCalls.length = 0; cancelCalls.length = 0
  loseAfterCommit = []
  holdResponseId = null; holdResponseRelease = null
  failOnce.clear(); submitGate = null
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
      reverseSubmits.push({ requestId: req.request.requestId, originInstance: req.request.originInstance, direction: req.request.direction })
    }
    const res = await fixtureSubmit(req)
    // 只丢首发（核账重试同号放行——丢失回执后第二次到达必须送达）
    if (loseAfterCommit.includes(req.request.requestId)) {
      loseAfterCommit = loseAfterCommit.filter((id) => id !== req.request.requestId)
      throw new Error('receipt lost after commit')
    }
    // [W8 返工 r2] 回执在途旋钮：main 已落账（release 后响应继续回传并被观察）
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

async function createOn(target: string, originInstance: string): Promise<void> {
  const prepared = await prepareTopicAnnotationCreate({ workspaceId: 'default', paperId: target, originInstance, annotation: ANNOTATION })
  if (!prepared.done) throw new Error('create 准备失败')
  const created = await submitPreparedTopicAnnotationCreate(prepared.prepared)
  if (!created.done || created.annotation === null) throw new Error('create 提交失败')
  const tab = useReaderStore.getState().tabs[target]
  if (tab !== undefined) useReaderStore.setState({ tabs: { ...useReaderStore.getState().tabs, [target]: { ...tab, annotations: [...tab.annotations, created.annotation] } } })
}

it('① Q 撤销已提交但回执丢失：第二按原号核账 [3,3]，不按新顶 P 误撤', async () => {
  await createOn(paperId, tabInstanceId) // #1：P 新增
  await createOn(topPaper, 'tab-q') // #2：Q 新增（撤销顶）
  loseAfterCommit = [3]
  await expect(runKeyboard('undo')).rejects.toThrow('receipt lost after commit')
  // 协调器已落账：Q 撤销已提交（版本 3、Q 移 future），renderer 未获终态
  expect(reverseSubmits.map((entry) => entry.requestId)).toEqual([3])
  expect(coordinator.getSnapshot(generation).version).toBe(3)
  // 第二次命令：先向原执行体原号核账——不是对新顶（P）的第二次操作
  expect(await runKeyboard('undo')).toBe(true)
  expect(reverseSubmits.map((entry) => entry.requestId)).toEqual([3, 3])
  expect(cancelCalls).toHaveLength(0)
  expect(ackCalls).toContain(3)
  expect(repos.annotations.countByPaper(paperId)).toBe(1) // P 不动
  expect(repos.annotations.countByPaper(topPaper)).toBe(0) // Q 撤销生效（回执经核账送达）
  expect(coordinator.getSnapshot(generation).version).toBe(3) // 版本不动（无新号提交）
  expect(useReaderStore.getState().tabs[topPaper]!.annotations).toHaveLength(0) // 回显照常
})

it('③ 空顶＋未决核账完成路径：先核账再判顶，不因读顶为空漏核账', async () => {
  useReaderStore.setState({ tabs: { [topPaper]: makeTab(topPaper, { folderId: '__main__', instanceId: 'tab-q', annotations: [] }) }, order: [topPaper], activeId: topPaper })
  await createOn(topPaper, 'tab-q') // #1：唯一单元
  loseAfterCommit = [2]
  await expect(runKeyboard('undo')).rejects.toThrow('receipt lost after commit')
  expect(coordinator.getSnapshot(generation).version).toBe(2) // 撤销已提交：双侧皆空
  // 第二按（此时 fresh top 为空——naive 读顶先空返回会漏核账）：原号核账完成
  expect(await runKeyboard('undo')).toBe(true)
  expect(reverseSubmits.map((entry) => entry.requestId)).toEqual([2, 2])
  expect(cancelCalls).toHaveLength(0)
  expect(ackCalls).toContain(2)
  expect(coordinator.getSnapshot(generation).version).toBe(2)
  expect(repos.annotations.countByPaper(topPaper)).toBe(0)
  expect(useReaderStore.getState().tabs[topPaper]!.annotations).toHaveLength(0)
})

it('R2-1 #3 已提交回执在途：第二按同向领取共享执行——无 #4、P 不动、版本不动', async () => {
  await createOn(paperId, tabInstanceId) // #1：P 新增
  await createOn(topPaper, 'tab-q') // #2：Q 新增（撤销顶）
  holdResponseId = 3
  const first = runKeyboard('undo')
  await vi.waitFor(() => expect(holdResponseRelease).not.toBeNull()) // #3 已落 main、响应扣住
  expect(coordinator.getSnapshot(generation).version).toBe(3)
  const second = runKeyboard('undo') // 同向：领取在途执行（不占新号、不读 fresh top）
  await new Promise((resolve) => setTimeout(resolve, 0))
  holdResponseRelease!()
  expect(await first).toBe(true)
  expect(await second).toBe(true) // 等待者随原执行终态落定
  expect(reverseSubmits.map((entry) => entry.requestId)).toEqual([3]) // 无 #4（不误撤 P）
  expect(cancelCalls).toHaveLength(0)
  expect(ackCalls).toContain(3)
  expect(coordinator.getSnapshot(generation).version).toBe(3) // 版本不动（无新号提交）
  expect(repos.annotations.countByPaper(paperId)).toBe(1) // P 不动
  expect(repos.annotations.countByPaper(topPaper)).toBe(0) // Q 撤销生效恰一次
  expect(useReaderStore.getState().tabs[topPaper]!.annotations).toHaveLength(0) // 终态回显由原执行处理
})

it('R2-2 #2 传输失败未抵 main：Ctrl+Y 反向安全拒绝——零写、栈不动、旧 undo 不被执行', async () => {
  await createOn(topPaper, 'tab-q') // #1：Q 新增（撤销顶）
  failOnce.add(2)
  await expect(runKeyboard('undo')).rejects.toThrow('transport down')
  expect(reverseSubmits.map((entry) => entry.requestId)).toEqual([2]) // 已派发（号已分配）未抵 main
  expect(coordinator.getSnapshot(generation).version).toBe(1)
  // Ctrl+Y：同上下文未决 entry 方向=undo——反向安全拒绝（本次键零写零派发）
  expect(await runKeyboard('redo')).toBe(false)
  expect(reverseSubmits.map((entry) => entry.requestId)).toEqual([2]) // #2 未被重发执行
  expect(coordinator.getSnapshot(generation).version).toBe(1) // v1 不变
  expect(repos.annotations.countByPaper(topPaper)).toBe(1) // 批注保留
  expect(coordinator.getSnapshot(generation).future).toHaveLength(0) // 栈不动
})

it('R2-4 反向拒绝后解卡：同向原号核账完成，反向键恢复正常读顶执行', async () => {
  await createOn(topPaper, 'tab-q') // #1：Q 新增（撤销顶）
  failOnce.add(2)
  await expect(runKeyboard('undo')).rejects.toThrow('transport down')
  expect(await runKeyboard('redo')).toBe(false) // 反向安全拒绝
  expect(await runKeyboard('undo')).toBe(true) // 同向：原号核账完成
  expect(reverseSubmits.map((entry) => entry.requestId)).toEqual([2, 2])
  expect(coordinator.getSnapshot(generation).version).toBe(2)
  expect(repos.annotations.countByPaper(topPaper)).toBe(0) // 撤销经核账生效
  expect(await runKeyboard('redo')).toBe(true) // 反向键恢复正常读顶执行（#3）
  expect(reverseSubmits.map((entry) => entry.requestId)).toEqual([2, 2, 3])
  expect(reverseSubmits[2]).toMatchObject({ requestId: 3, direction: 'redo' })
  expect(coordinator.getSnapshot(generation).version).toBe(3)
  expect(repos.annotations.countByPaper(topPaper)).toBe(1) // 重做重建
})
