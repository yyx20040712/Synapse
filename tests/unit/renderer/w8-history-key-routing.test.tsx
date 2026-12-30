// @vitest-environment jsdom
/**
 * W8/S1 键盘路由（计划 S1「先红后绿」(1)—(4)）：App 唯一 keymap id
 * topic-history-global 独占三键——挂载次序/切页卸载再挂/三键分别统计（topic
 * 派发=唯一可写入口、两 B8 域=0）。[W12-E2 02d] 档位分界退役：显式 off、缺桥、
 * 构建档不再产生 B8 本域分派——off 不让位（仍唯一课题路径）、缺桥=零写不可用
 * （键面仍消费、不拦截回落）、库页正常消费（空顶只查顶零写）；editable/Alt/
 * 已消费/组词期零派发零拦截、结束后一次真实按键恢复=1；B8 直点与 Ctrl+S 定稿
 * 单飞不变。验收门=每个真实事件至多一个可写入口——真实 keydown 经真实监听计
 * 数，桩只到隔离桥与 store/actions 边界（不 mock 键面本身）；设置页与库页共
 * 用 App 单点注册零域监听，路由面无页差（R12）。*/
import { afterEach, beforeEach, expect, it } from 'vitest'
import { counters, editableTargets, press } from './w8-key-routing-steps'
import {
  FOLDER_A, dropBridge, finalizeCount, forwardEdgeLabel, leaveLineagePage,
  mountHooks, noteCommitCount, publishedReaderTop, readerActions,
  setupW8Keys, spyLineageHistory, teardownW8Keys
} from './w8-key-routing-fixture'
import { configureReaderHistoryBackend } from '../../../src/renderer/shared/history/reader-history-backend'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'

beforeEach(setupW8Keys)
afterEach(teardownW8Keys)

it('(1) 隔离档 reader 页（App 先挂）：三键各恰好一次课题派发，两 B8 零派发', async () => {
  await publishedReaderTop()
  const unmount = mountHooks(['app', 'reader'])
  try {
    const presses: Array<[KeyboardEventInit, string]> = [
      [{ key: 'z', ctrlKey: true }, 'undo'],
      [{ key: 'Z', ctrlKey: true, shiftKey: true }, 'redo'],
      [{ key: 'z', ctrlKey: true }, 'undo'],
      [{ key: 'y', ctrlKey: true }, 'redo']
    ]
    for (const [init, direction] of presses) {
      const c = counters()
      const ev = await press(document.body, init)
      expect(ev.defaultPrevented).toBe(true)
      expect(c.submitDelta()).toBe(1) // 课题唯一可写入口恰一次（执行成功链=1 读顶+1 observe 刷新读，快照计数只在零写场景断）
      expect(c.reverse()).toMatchObject({ direction })
    }
    expect(readerActions.undo).not.toHaveBeenCalled()
    expect(readerActions.redo).not.toHaveBeenCalled()
  } finally { unmount() }
})

it('(1) 挂载次序反转与切页卸载再挂：仍唯一课题路径', async () => {
  await publishedReaderTop()
  let unmount = mountHooks(['reader', 'app'])
  let c = counters()
  await press(document.body, { key: 'z', ctrlKey: true })
  expect(c.submitDelta()).toBe(1)
  expect(readerActions.undo).not.toHaveBeenCalled()
  unmount()
  unmount = mountHooks(['app', 'reader'])
  try {
    c = counters()
    await press(document.body, { key: 'z', ctrlKey: true, shiftKey: true }) // undo 后 redo 顶
    expect(c.submitDelta()).toBe(1)
    expect(c.reverse()).toMatchObject({ direction: 'redo' })
    expect(readerActions.redo).not.toHaveBeenCalled()
  } finally { unmount() }
})

it('(1) 隔离档图页：Ctrl+Z／Ctrl+Shift+Z 仅课题路径一次，B8 与草稿提交零触发', async () => {
  await forwardEdgeLabel(FOLDER_A, '键面改名')
  const spies = spyLineageHistory()
  const unmount = mountHooks(['app', 'lineage'])
  try {
    let c = counters()
    const ev = await press(document.body, { key: 'z', ctrlKey: true })
    expect(ev.defaultPrevented).toBe(true)
    expect(c.submitDelta()).toBe(1)
    expect(c.reverse()).toMatchObject({ direction: 'undo' })
    expect(spies.undo).not.toHaveBeenCalled()
    c = counters()
    await press(document.body, { key: 'z', ctrlKey: true, shiftKey: true })
    expect(c.submitDelta()).toBe(1)
    expect(spies.redo).not.toHaveBeenCalled()
  } finally { unmount(); spies.restore() }
})

it('(1)(4) 隔离档库页空课题：只问一次顶、零业务写、不新建课题', async () => {
  leaveLineagePage()
  const unmount = mountHooks(['app'])
  try {
    for (const init of [{ key: 'z', ctrlKey: true }, { key: 'y', ctrlKey: true }] as KeyboardEventInit[]) {
      const c = counters()
      const ev = await press(document.body, init)
      expect(ev.defaultPrevented).toBe(true)
      expect(c.snapshotDelta()).toBe(1) // 只问一次顶（零写场景无 observe 刷新读）
      expect(c.submitDelta()).toBe(0)
    }
  } finally { unmount() }
})

it('(4) 隔离档库页 reader 顶：一次顶读后经共享执行体跨页执行一次', async () => {
  await publishedReaderTop()
  leaveLineagePage()
  const unmount = mountHooks(['app'])
  try {
    const c = counters()
    await press(document.body, { key: 'z', ctrlKey: true })
    expect(c.submitDelta()).toBe(1)
    expect(c.reverse()).toMatchObject({ direction: 'undo', originInstance: 'inst-q' })
    expect(useReaderStore.getState().tabs['q']?.annotations).toHaveLength(0)
  } finally { unmount() }
})

it('(4) 隔离档库页图顶：无可见图零 submit、图与焦点不动', async () => {
  await forwardEdgeLabel(FOLDER_A, '键面改名')
  leaveLineagePage()
  const nodesBefore = useLineageStore.getState().nodes
  const unmount = mountHooks(['app'])
  try {
    const c = counters()
    const ev = await press(document.body, { key: 'z', ctrlKey: true })
    expect(ev.defaultPrevented).toBe(true)
    expect(c.snapshotDelta()).toBe(1) // 只问一次顶
    expect(c.submitDelta()).toBe(0) // 图顶无图零 submit
    expect(useLineageStore.getState().folderId).toBe(FOLDER_A) // 不 setFolder 不开图
    expect(useLineageStore.getState().nodes).toEqual(nodesBefore)
  } finally { unmount() }
})

it('(1) 显式 off：不让位——三键仍唯一课题路径，两 B8 域零派发', async () => {
  configureReaderHistoryBackend('off')
  await publishedReaderTop()
  const unmount = mountHooks(['app', 'reader'])
  try {
    const c = counters()
    const ev = await press(document.body, { key: 'z', ctrlKey: true })
    expect(ev.defaultPrevented).toBe(true)
    expect(c.submitDelta()).toBe(1)
    expect(c.reverse()).toMatchObject({ direction: 'undo' })
    await press(document.body, { key: 'y', ctrlKey: true })
    expect(c.submitDelta()).toBe(2)
    expect(c.reverse()).toMatchObject({ direction: 'redo' })
    expect(readerActions.undo).not.toHaveBeenCalled()
    expect(readerActions.redo).not.toHaveBeenCalled()
  } finally { unmount() }
})

it('(1) 缺桥：零写且不可用——键面仍消费（不拦截回落 B8）', async () => {
  dropBridge()
  const unmount = mountHooks(['app', 'reader'])
  try {
    const c = counters()
    const ev = await press(document.body, { key: 'z', ctrlKey: true })
    expect(ev.defaultPrevented).toBe(true) // App 唯一槽消费（无第二拥有者回落）
    expect(readerActions.undo).toHaveBeenCalledTimes(0) // 零旧写
    expect(c.snapshotDelta()).toBe(0)
    expect(c.submitDelta()).toBe(0)
    expect(c.startDelta()).toBe(0)
  } finally { unmount() }
})

it('(1) 构建档不分派键面：图页两方向唯一课题头各一次；库页正常消费空顶零写', async () => {
  await forwardEdgeLabel(FOLDER_A, '键面改名') // 正向课题顶（edge-label 开放命令）
  const spies = spyLineageHistory()
  let unmount = mountHooks(['app', 'lineage'])
  try {
    const c = counters()
    const ev = await press(document.body, { key: 'z', ctrlKey: true })
    expect(ev.defaultPrevented).toBe(true)
    expect(spies.undo).toHaveBeenCalledTimes(0) // 图 Z 不落 B8 本域
    expect(c.submitDelta()).toBe(1)
    expect(c.reverse()).toMatchObject({ direction: 'undo' })
    await press(document.body, { key: 'y', ctrlKey: true })
    expect(spies.redo).toHaveBeenCalledTimes(0)
    expect(c.submitDelta()).toBe(2)
    expect(c.reverse()).toMatchObject({ direction: 'redo' })
  } finally { unmount(); spies.restore() }
  leaveLineagePage() // R12：无可见本图的界面对图顶零写拒绝——键面照常消费
  unmount = mountHooks(['app'])
  try {
    const c = counters()
    const ev = await press(document.body, { key: 'z', ctrlKey: true })
    expect(ev.defaultPrevented).toBe(true) // 库页正常消费（不再零拦截）
    expect(c.snapshotDelta()).toBeGreaterThanOrEqual(1) // 读顶照常（空顶恰一次的口径由「隔离档库页空课题」格锁定）
    expect(c.submitDelta()).toBe(0) // 无可见图零写
  } finally { unmount() }
})

it('(2) editable 家族零派发零拦截（原生文本撤销保留）', async () => {
  await publishedReaderTop()
  const unmount = mountHooks(['app', 'reader'])
  const { targets, cleanup } = editableTargets()
  try {
    const c = counters()
    for (const t of targets) {
      const ev = await press(t, { key: 'z', ctrlKey: true })
      expect(ev.defaultPrevented).toBe(false)
    }
    expect(c.submitDelta()).toBe(0)
    expect(c.snapshotDelta()).toBe(0)
    expect(readerActions.undo).not.toHaveBeenCalled()
  } finally { cleanup(); unmount() }
})

it('(2) Alt 组合与已消费事件不接管', async () => {
  await publishedReaderTop()
  const unmount = mountHooks(['app', 'reader'])
  try {
    const c = counters()
    const alt = await press(document.body, { key: 'z', ctrlKey: true, altKey: true })
    expect(alt.defaultPrevented).toBe(false)
    const consumed = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })
    consumed.preventDefault()
    document.body.dispatchEvent(consumed)
    await press(document.body, { key: 'z', ctrlKey: true, altKey: true }) // Alt 按压落定（本身零消费路径）
    expect(c.submitDelta()).toBe(0)
    expect(c.snapshotDelta()).toBe(0)
    expect(readerActions.undo).not.toHaveBeenCalled()
  } finally { unmount() }
})

it('(2) 组词期零派发零拦截；结束后一次真实按键恢复=1', async () => {
  await publishedReaderTop()
  const spies = spyLineageHistory()
  const unmount = mountHooks(['app', 'lineage'])
  try {
    const c = counters()
    const ev = await press(document.body, { key: 'z', ctrlKey: true, isComposing: true })
    expect(ev.defaultPrevented).toBe(false) // 组词期零默认拦截（框内外同）
    expect(spies.undo).not.toHaveBeenCalled()
    expect(c.snapshotDelta()).toBe(0)
    const real = await press(document.body, { key: 'z', ctrlKey: true })
    expect(real.defaultPrevented).toBe(true)
    expect(c.submitDelta()).toBe(1) // IME 结束一次真实按键恢复
  } finally { unmount(); spies.restore() }
})

it('(3) 隔离档 Ctrl+S 框内外均为课题定稿；B8 动作直点可用', async () => {
  // [RW4] 定稿正控前提：publishedReaderTop 造课题真实历史顶（有工作才发令），
  // 同 fixture 既有入口——不模拟产品许可。
  await publishedReaderTop()
  const spies = spyLineageHistory()
  const unmount = mountHooks(['app', 'lineage'])
  try {
    const ta = document.createElement('textarea'); document.body.appendChild(ta)
    const inBox = await press(ta, { key: 's', ctrlKey: true })
    expect(inBox.defaultPrevented).toBe(true)
    expect(finalizeCount()).toBe(1) // 框内定稿原样
    const outBox = await press(document.body, { key: 's', ctrlKey: true })
    expect(outBox.defaultPrevented).toBe(true)
    expect(finalizeCount()).toBe(2) // 框外同命令
    expect(noteCommitCount()).toBe(0) // 隔离档不预提交草稿
    readerActions.undo() // B8 按钮直点 wiring 原样（工具栏→actions）
    expect(readerActions.undo).toHaveBeenCalledTimes(1)
    ta.remove()
  } finally { unmount(); spies.restore() }
})

it('(3) lineage Ctrl+S 唯一语义（无档位分派）：课题定稿单飞、零预提交零本图保存', async () => {
  await publishedReaderTop() // [RW4] 课题真实历史顶=定稿正控前提（有工作才发令）
  const spies = spyLineageHistory()
  const unmount = mountHooks(['lineage'])
  try {
    const ev = await press(document.body, { key: 's', ctrlKey: true })
    expect(ev.defaultPrevented).toBe(true)
    expect(noteCommitCount()).toBe(0) // 零旧预提交
    expect(spies.save).toHaveBeenCalledTimes(0) // 零本图保存
    expect(finalizeCount()).toBe(1) // 唯一定稿单飞
  } finally { unmount(); spies.restore() }
})

it('(1) 隔离档空 reader tab：仍消费按键但不误开新篇、不回落 B8', async () => {
  await publishedReaderTop()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null }) // 顶在、原 tab 无
  const unmount = mountHooks(['app', 'reader'])
  try {
    const c = counters()
    const ev = await press(document.body, { key: 'z', ctrlKey: true })
    expect(ev.defaultPrevented).toBe(true)
    expect(c.snapshotDelta()).toBe(1)
    expect(c.submitDelta()).toBe(0) // 无原 tab 零占号零写
    expect(useReaderStore.getState().order).toEqual([]) // 不开新篇取执行许可
    expect(readerActions.undo).not.toHaveBeenCalled() // 不回落 B8
  } finally { unmount() }
})
