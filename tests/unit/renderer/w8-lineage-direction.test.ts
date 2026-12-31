// @vitest-environment jsdom
/**
 * [W8 返工 r2] R2-3/R2-4 图域方向门（复审 r1-focus 回执阻断项二＋主控 r2 裁定）：
 * lineage 侧核账口携带本次按键 direction——同上下文未决 entry 分两支：同向＝
 * 领取共享执行（running 在途，经 sameFlight）或原号核账（unknown——同号同载荷
 * 重提交查终态）；反向＝安全拒绝（本次键零写、栈不动、不重发旧动作、不读
 * fresh top——renderer 隔离桥无只读 request query，「原号核账」实为幂等重发、
 * 会执行未抵 main 的动作，反向不能靠重发核账）。解卡路径：反向拒绝后再按同向
 * 键→核账完成→终态落账后反向键恢复正常读顶执行。三态=running 领取/unknown
 * 原号核账/无未决正常读顶。装配与桩=w8-lineage-scope-fixture 单源（先 import
 * 本件、后 import 被测模块的顺序契约）；未抵 main 形态用夹具 failSubmitPreMain
 * 旋钮（请求记录在案后、coordinator.submit 前抛传输异常）。
 * [W8 返工 r3] 图域对称两例（裁定来源=复审 r2-focus 回执 F1a＋主控 r3 裁定；
 * 探针形态照抄 w8-r2-focus-window-probes）：入口级同步在途槽是域无关的共享
 * 入口承诺——图域经同一命令入口（global-history-command）获得同向并入/反向
 * 安全拒绝，闭合「第一键创建 entry 前的 snapshot await 窗」。R3-G1 双同向快照
 * 窗（r2 现状=第二键读 fresh top 误发第二个撤销）；R3-G2 双向快照窗（r2 现状
 * =反向键在未决意图在途时照常派发）。快照窗门=夹具 snapshot hook 旋钮（扣住
 * getSnapshot 求值，放行后读到提交后的新顶）。
 */
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import {
  FOLDER_A, noteCommitCount, setupW8Scope, teardownW8Scope, reverseSubmits,
  holdMain, releaseMain, dbNames, snap, requestIds, forwardNames, namesSeeded, NAMES_DEFAULT, runKeyboard,
  failSubmitPreMain, loseReceiptAfterCommit, setSnapshotHook, snapshotCount
} from './w8-lineage-scope-fixture'
import { readSaveAggregates } from '../../../src/renderer/app/use-save-aggregates'
import { runQuitFlush } from '../../../src/renderer/app/quit-flush'
import { prepareWorkspaceSwitch } from '../../../src/renderer/app/workspace-switch'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { writeErrorAlert } from '../../../src/renderer/features/lineage/lineage-write-failure'

beforeEach(setupW8Scope)

afterEach(teardownW8Scope)

/** 按序扣住前 limit 次快照响应；返回第 i 次的放行函数（未到号时放行为空操作）。 */
function armSnapshotGate(limit: number): Array<() => void> {
  const resolvers: Array<() => void> = []
  let seen = 0
  setSnapshotHook(() => {
    seen += 1
    if (seen > limit) return
    return new Promise<void>((resolve) => { resolvers.push(resolve) })
  })
  const release: Array<() => void> = []
  for (let i = 0; i < limit; i += 1) release.push(() => { resolvers[i]?.() })
  return release
}

it('R2-3 图域 running 同向领取共享执行：回执在途时第二按同向——单次提交无新号', async () => {
  await forwardNames(FOLDER_A, '一') // #1：正向建栈（v1，past=[u]）
  holdMain() // #2 提交在途（main 处理被扣住，回执未回）
  const first = runKeyboard('undo')
  await vi.waitFor(() => expect(reverseSubmits()).toHaveLength(1))
  const second = runKeyboard('undo') // 同向：领取同一在途执行
  releaseMain()
  expect(await first).toBe(true)
  expect(await second).toBe(true) // 等待者随原执行终态落定
  expect(reverseSubmits().map((entry) => entry.requestId)).toEqual([2]) // 无 #3
  expect(requestIds()).toEqual([1, 2]) // 无新号分配
  expect(dbNames(FOLDER_A)).toEqual(NAMES_DEFAULT) // 撤销生效恰一次
  expect(snap()).toMatchObject({ version: 2, past: [], future: [{ domain: 'lineage' }] })
  // 受理副作用（悬浮笔记草稿提交）随原意图执行过一次；领取等待者不重复触发
  expect(noteCommitCount()).toBe(1)
})

it('R2-3 图域反向安全拒绝：undo #2 传输失败未抵 main，Ctrl+Y 不重发旧 undo', async () => {
  await forwardNames(FOLDER_A, '一') // #1（v1，past=[u]）
  failSubmitPreMain([2])
  expect(await runKeyboard('undo')).toBe(false) // 传输异常：lane 内捕获，命令 false
  expect(reverseSubmits().map((entry) => entry.requestId)).toEqual([2]) // 已派发（记录在案）未抵 main
  expect(snap()).toMatchObject({ version: 1 }) // 未抵 main：撤销未执行
  // Ctrl+Y：未决 entry 方向=undo——反向安全拒绝（零写、栈不动、不读 fresh top）
  expect(await runKeyboard('redo')).toBe(false)
  expect(reverseSubmits().map((entry) => entry.requestId)).toEqual([2]) // #2 未被重发执行
  expect(requestIds()).toEqual([1, 2]) // 无新号
  expect(dbNames(FOLDER_A)).toEqual(namesSeeded('一')) // 行名不动（undo 未被执行、redo 零写）
  expect(snap()).toMatchObject({ version: 1, past: [{ domain: 'lineage' }], future: [] })
})

it.each(['pre', 'post'])('%s：未确认的撤销阻止静默退出和换库，普通排空不消除提示或重发', async (when) => {
  await forwardNames(FOLDER_A, '一')
  if (when === 'pre') failSubmitPreMain([2])
  else loseReceiptAfterCommit([2])
  expect(await runKeyboard('undo')).toBe(false)
  expect(dbNames(FOLDER_A)).toEqual(when === 'pre' ? namesSeeded('一') : NAMES_DEFAULT)
  const state = useLineageStore.getState
  expect(state().reverseUnknown).toBe(true)
  await state().save()
  expect(readSaveAggregates()).toMatchObject({ quitDirty: true, lineagePending: false })
  await expect(runQuitFlush()).resolves.toBe(true)
  await expect(prepareWorkspaceSwitch()).resolves.toBe(false)
  const alert = writeErrorAlert(state())
  expect(alert).toMatchObject({ kind: 'alert', retrySave: false, dropStale: false, text: expect.stringContaining('撤销结果尚未确认') })
  expect(alert.kind === 'alert' && alert.text.includes('历史栈未变化')).toBe(false)
  expect(await runKeyboard('redo')).toBe(false)
  expect(requestIds()).toEqual([1, 2])
  expect(await runKeyboard('undo')).toBe(true)
  expect(requestIds()).toEqual([1, 2, 2])
  expect(dbNames(FOLDER_A)).toEqual(NAMES_DEFAULT)
  expect(writeErrorAlert(state()).kind).toBe('none')
  expect(readSaveAggregates().quitDirty).toBe(false)
  await expect(runQuitFlush()).resolves.toBe(false)
})

it('R2-4 图域反向拒绝后解卡：同向原号核账完成，反向键恢复正常读顶执行', async () => {
  await forwardNames(FOLDER_A, '一')
  failSubmitPreMain([2])
  expect(await runKeyboard('undo')).toBe(false)
  expect(await runKeyboard('redo')).toBe(false) // 反向安全拒绝
  expect(await runKeyboard('undo')).toBe(true) // 同向：原号核账完成
  expect(reverseSubmits().map((entry) => entry.requestId)).toEqual([2, 2])
  expect(dbNames(FOLDER_A)).toEqual(NAMES_DEFAULT) // 核账送达：撤销生效
  expect(snap()).toMatchObject({ version: 2 })
  expect(await runKeyboard('redo')).toBe(true) // 反向键恢复正常读顶执行（#3 redo）
  expect(reverseSubmits().map((entry) => entry.requestId)).toEqual([2, 2, 3])
  expect(reverseSubmits()[2]).toMatchObject({ requestId: 3, direction: 'redo' })
  expect(dbNames(FOLDER_A)).toEqual(namesSeeded('一')) // 重做回写
  expect(snap()).toMatchObject({ version: 3, past: [{ domain: 'lineage' }], future: [] })
})

/** [W8 返工 r3 图域对称一] 双同向快照窗：两个 Ctrl+Z 均在无 entry 时入门、快照
 * 交错放行（第一键 #3 提交后再放第二快照）。修法后第二键在入口并入同一执行；
 * r2 现状=第二键读 fresh top 误发第二个撤销（u1 也被撤、行名回种前、v4）。 */
it('R3-G1 图域双同向快照窗：第二键并入在途执行——单次撤销、无 stale 新号', async () => {
  await forwardNames(FOLDER_A, '一') // #1（v1）
  await forwardNames(FOLDER_A, '二') // #2（v2，past=[u1,u2]，行名=「?二」组）
  const base = snapshotCount() // 建栈位移各含投影读——门只作用于其后的命令读顶
  const release = armSnapshotGate(2)
  const first = runKeyboard('undo')
  await vi.waitFor(() => expect(snapshotCount()).toBe(base + 1)) // 第一键已扣在快照窗（入门时无 entry）
  const second = runKeyboard('undo') // 第一键仍无 entry——修法后并入
  release[0]!() // 放行首个快照：#3 撤 u2（v3）
  await vi.waitFor(() => expect(snap().version).toBe(3)) // #3 已落 main
  await vi.waitFor(() => expect(snapshotCount()).toBeGreaterThanOrEqual(base + 2)) // 绿=回执刷新读顶已到门；红=第二键读顶已扣住（其刷新旁路计数）
  release[1]!() // 放行第二快照（修法后第二键无自己的快照——空操作）
  expect(await first).toBe(true)
  expect(await second).toBe(true) // 等待者随同一执行终态落定
  expect(reverseSubmits().map((entry) => entry.requestId)).toEqual([3]) // 无 stale #4
  expect(requestIds()).toEqual([1, 2, 3]) // 无新号分配
  expect(dbNames(FOLDER_A)).toEqual(namesSeeded('一')) // 只撤一层（红态=回种子前行名）
  expect(snap()).toMatchObject({ version: 3 }) // 红态=v4
  expect(noteCommitCount()).toBe(1) // 受理副作用随原意图恰一次
})

/** [W8 返工 r3 图域对称二] 双向快照窗：Ctrl+Z 与 Ctrl+Y 先后入门（均在无 entry
 * 时过门）。修法后反向键在入口被槽安全拒绝（零写、不读 fresh top）；r2 现状=
 * 反向键读顶照常派发 stale redo（未决 undo 在途时执行了 redo）。解卡=未决意图
 * 落账后反向键恢复正常读顶执行。 */
it('R3-G2 图域双向快照窗：反向键在未决意图在途时安全拒绝，落账后恢复正常', async () => {
  await forwardNames(FOLDER_A, '一') // #1（v1，past=[u]）
  const base = snapshotCount() // 建栈位移含投影读——门只作用于其后的命令读顶
  const release = armSnapshotGate(2)
  const first = runKeyboard('undo')
  await vi.waitFor(() => expect(snapshotCount()).toBe(base + 1)) // 第一键已扣在快照窗（入门时无 entry）
  const second = runKeyboard('redo') // 反向：修法后在入口安全拒绝（无快照无派发）
  release[0]!() // 放行首个快照：#2 撤 u（v2）
  await vi.waitFor(() => expect(snap().version).toBe(2)) // #2 已落 main
  await vi.waitFor(() => expect(snapshotCount()).toBeGreaterThanOrEqual(base + 2)) // 绿=回执刷新读顶已到门；红=反向键读顶已扣住（其刷新旁路计数）
  release[1]!()
  expect(await first).toBe(true)
  expect(await second).toBe(false) // 红态=true（stale redo #3 被派发并执行）
  expect(reverseSubmits().map((entry) => entry.requestId)).toEqual([2]) // 红态=[2,3]
  expect(snap()).toMatchObject({ version: 2 }) // 红态=v3
  expect(await runKeyboard('redo')).toBe(true) // 解卡：反向键恢复正常读顶执行（#3）
  expect(reverseSubmits().map((entry) => entry.requestId)).toEqual([2, 3])
  expect(reverseSubmits()[1]).toMatchObject({ requestId: 3, direction: 'redo' })
  expect(dbNames(FOLDER_A)).toEqual(namesSeeded('一')) // 重做回写
  expect(snap()).toMatchObject({ version: 3 })
})
