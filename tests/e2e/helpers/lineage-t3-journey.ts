/**
 * [#29-r1] T3 调序回滚与退出旅程（tests-only；lineage.spec T3 的 ⑦ 写失败面）。
 *
 * 旧 T3 的写失败来源是 topic-history/submit 桩：它截断委托并伪造 failed 回执；拖拽落点
 * 又压在容器左缘横滚带与左导航上，调序载荷本身已错（L0 #29 原始红证）。本旅程全部走
 * 真实路径，观测与注入见 lineage-t3-observe：
 * ① 乙卡拖至根卡左四分之一：按下前核两卡题名可见、完整入容器与命中，落点在容器两轴
 *    非滚动带内；松手核「置 入」、零滚动与乐观序甲乙根。几何只取一次，不满足即红。
 * ② 第一笔调序在委托前被写观测门扣留：图库态与双栈不动，此时点定稿只忙不封口。放行
 *    后隔离库触发器中止真实调序事务——同号同代 failed/rolled-back、可见「操作未生效」、
 *    权威重读恢复原序、不留假错误；本轮定稿仍失败，下一次显式定稿才成功且不重发。
 * ③ 第二笔同代新号再次真实回滚，只对随后的原图读取持续注入错误：告警实字与「重新读取」。
 *    原按钮的可信点击先发只读标记（L2a 判据），严格核首次读失败 → 标记 → 唯一第二次读
 *    失败；定稿拒绝、无新封口、告警保留。
 * ④ 退出两态复用 quitInterceptTwoState；关窗前等真实脏态推送落定，不用固定睡眠。两次
 *    关窗帧号不同，各自同号 stillDirty=true 回执先于确认且未超最短期限；取消发同号中止
 *    且留一窗，确认后才归零。Linux 另核受控对话框消费序与零原生委托；Windows 沿
 *    quit-intercept 原路径（无受控对话框证据面）。
 * 失败路径的清理关窗不作退出证据；清理次序＝先放闸 → 逆序还原观测 → 移除本例触发器。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type ElectronApplication, type Page } from '@playwright/test'
import { DIALOG_CONSUMED_FILE, NATIVE_CALLS_SCHEMA } from '../../../src/main/native-dialog-policy.js'
import { QUIT_CLEAN_GRACE_MS, QUIT_FLUSH_TIMEOUT_MS } from '../../../src/shared/constants'
import { AUTOSCROLL_ZONE_RATIO } from '../../../src/renderer/features/lineage/drag-autoscroll'
import { lastAttemptRecord } from '../../utils/controlled-attempt'
import { readNativeCalls, readViolations, scheduleQuitScript, stubDialogsViaEvaluate } from '../../utils/controlled-dialog'
import { quitInterceptTwoState } from '../../utils/quit-intercept'
import { finalizeTopicS } from './lineage-finalize-s'
import {
  DEFAULT_LEGACY_CHANNELS,
  releaseAllTopicGate,
  releaseTopicGate,
  topicGateSnapshot,
  topicGateTrace,
  uninstallTopicGate,
  waitForTopicGateEvent,
  type TopicGateEvent,
  type TopicGatePlan,
  type TopicGateSides
} from './topic-submit-gate'
import {
  T3_FOLDER,
  T3_READ_FAULT,
  armT3ReadFault,
  installT3Observer,
  markT3,
  readTaps,
  t3ArmTrigger,
  t3DisarmTrigger,
  t3Graph,
  tapsOf,
  uninstallT3Observer,
  type T3Tap
} from './lineage-t3-observe'

const CMD = 'slot-reroute'
const SEAL = 'finalize-folder'
/** 种子序与调序后的乐观序（lineage.spec T3 种子：同月 2022-05，甲槽 0／根槽 1／乙槽 2） */
const SEED = ['脉络甲文献', '脉络根文献', '脉络乙文献']
const PLACED = ['脉络甲文献', '脉络乙文献', '脉络根文献']
const SEED_SLOTS: Array<[string, number | null]> = [['e2e-lg-a', 0], ['e2e-lg-root', 1], ['e2e-lg-b', 2]]
const TITLE_B = '脉络乙文献'
const TITLE_ROOT = '脉络根文献'
/** 只读标记所查的篇（notes.get 只读） */
const MARKER_PAPER = 'e2e-lg-a'

/** 旧通道零到达观测集：缺省三通道＋lineage/patch-node（安装与断言同一来源） */
export const T3_LEGACY_CHANNELS: readonly string[] = [...DEFAULT_LEGACY_CHANNELS, 'lineage/patch-node']
/** T3 写观测门：首笔调序委托前扣留；旧通道观测含 lineage/patch-node */
export const T3_GATE_PLAN: TopicGatePlan = { holdBeforeOps: [CMD], legacyChannels: [...T3_LEGACY_CHANNELS] }

export interface T3Journey {
  app: ElectronApplication
  win: Page
  userData: string
  /** installTopicGate 的安装时基线快照 */
  base: TopicGateSides
}

const card = (win: Page, title: string) => win.locator('.tl-card[data-node-id]').filter({ hasText: title })
const titles = (win: Page) => win.locator('.month-frame .tl-card .c-title').allTextContents()
const evid = (stage: string, data: unknown): void => console.log(`T3EVID ${stage} ${JSON.stringify(data)}`)
function at<T>(xs: readonly T[], i: number): T {
  const value = xs[i]
  if (value === undefined) throw new Error(`缺第 ${i + 1} 项`)
  return value
}

/**
 * 乙卡拖至根卡左四分之一。
 * [F-CIFLK-01] 拖拽前滚动锚：1024×768 下月框内容宽落入低容量区，卡会被推出视口——
 * attached 查询的 boundingBox 对视口外卡仍给坐标，mouse.down 落空则拖拽会话不启动。
 * 故先即时滚动（乙横向末端、纵向居中），滚后重取乙与根卡坐标（不用拖前快照）；
 * behavior 显式 instant（k1-W2：防未来 scroll-behavior:smooth 引入动画中间态坐标）。
 * [T3 CI 修沿革] 旧落点（甲左 1/4）在 1024 档压在容器左缘横滚带与左导航覆盖区：驻留
 * 期横滚推框越过指针，松手按「源月框外=回弹不写」；其后的甲右 1/4 仍依赖甲卡可见。
 * L0 #29 实测甲乙外沿跨度 528 > 容器 476，两卡不能同时完整共视——现改乙靠容器末端、
 * 落根左 1/4，并在按下前核两卡题名可见、完整入容器与命中，落点在容器两轴非滚动带内
 * （比例取产品 drag-autoscroll 单源）。任一不满足即红——不换点重试、不做运行时补救。
 */
async function dragCardBToRoot(win: Page): Promise<void> {
  const b = card(win, TITLE_B)
  const root = card(win, TITLE_ROOT)
  await b.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'end', behavior: 'instant' }))
  for (const loc of [b, root]) {
    await expect(loc.locator('.c-title')).toBeVisible()
    await expect(loc.locator('.c-title')).toBeInViewport()
  }
  const geo = await win.evaluate(({ titles: t, zone }) => {
    const timeline = document.querySelector<HTMLElement>('.timeline')
    if (timeline === null) throw new Error('.timeline 不在场')
    const tr = timeline.getBoundingClientRect()
    // 可视内容盒（clientLeft/Top＝边框宽）：完整入容器＝卡盒不越出该盒
    const box = {
      left: tr.left + timeline.clientLeft,
      top: tr.top + timeline.clientTop,
      right: tr.left + timeline.clientLeft + timeline.clientWidth,
      bottom: tr.top + timeline.clientTop + timeline.clientHeight
    }
    const point = (title: string, fx: number) => {
      const el = [...document.querySelectorAll<HTMLElement>('.tl-card[data-node-id]')].find((n) => n.querySelector('.c-title')?.textContent === title)
      if (el === undefined) throw new Error(`卡片不在场：${title}`)
      const r = el.getBoundingClientRect()
      const x = r.left + r.width * fx
      const y = r.top + r.height / 2
      return {
        x,
        y,
        full: r.left >= box.left && r.right <= box.right && r.top >= box.top && r.bottom <= box.bottom,
        hit: document.elementFromPoint(x, y)?.closest('.tl-card') === el,
        safe: x > tr.left + zone * timeline.clientWidth && x < tr.right - zone * timeline.clientWidth &&
          y > tr.top + zone * timeline.clientHeight && y < tr.bottom - zone * timeline.clientHeight
      }
    }
    return { scroll: [timeline.scrollLeft, timeline.scrollTop], src: point(t.b, 0.5), dst: point(t.root, 0.25) }
  }, { titles: { b: TITLE_B, root: TITLE_ROOT }, zone: AUTOSCROLL_ZONE_RATIO })
  evid('DRAG-GEO', geo)
  expect(geo.src, '乙卡完整入容器且中心命中').toMatchObject({ full: true, hit: true })
  expect(geo.dst, '根卡完整入容器、左四分之一处命中且避开两轴边缘滚动带').toMatchObject({ full: true, hit: true, safe: true })
  await win.mouse.move(geo.src.x, geo.src.y)
  await win.mouse.down()
  await win.mouse.move(geo.dst.x, geo.dst.y, { steps: 6 })
  const slot = win.locator('.drag-slot:not(.cand)')
  await expect(slot).toBeVisible()
  await expect(slot).toBeInViewport()
  await expect(slot).toHaveText('置 入')
  await expect(slot, '加深目标槽＝落点在月框内（overFrame）').toHaveClass(/target/)
  // 无横滚：驻留落点期间时间线滚动位置与按下前一致（带外不触发自动滚动）
  expect(await win.evaluate(() => {
    const timeline = document.querySelector<HTMLElement>('.timeline')
    return timeline === null ? null : [timeline.scrollLeft, timeline.scrollTop]
  }), '拖拽驻留期零滚动（含横滚）').toEqual(geo.scroll)
  await win.mouse.up()
  await expect.poll(() => titles(win), '松手后乐观序 甲乙根').toEqual(PLACED)
}

function linuxAttemptDir(): string {
  const record = lastAttemptRecord()
  if (record === null || record.channel !== 't2') throw new Error('当例无已登记的受控 attempt——读不到受控对话框证据')
  return record.attemptDir
}

interface ConsumedRow { kind: string; response: number; at: string }
function readConsumed(attemptDir: string): ConsumedRow[] {
  const file = join(attemptDir, DIALOG_CONSUMED_FILE)
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as ConsumedRow)
}

/** T3 的 ⑦ 段：两次真实调序回滚 → 显式重读 → 脏态退出两态。调用前已回到选择工具。 */
export async function runT3RerouteRollbackJourney(j: T3Journey): Promise<void> {
  await installT3Observer(j.app)
  let completed = false
  try {
    await journey(j)
    completed = true
  } finally {
    await finish(j, completed)
  }
}

async function journey(j: T3Journey): Promise<void> {
  const { app, win, userData, base } = j
  const btn = win.getByTestId('lineage-save-btn')
  const result = win.getByTestId('lineage-finalize-result')
  const error = win.getByTestId('lineage-save-error')
  const errorText = error.locator('.lg-save-error-text')
  const retry = win.getByTestId('lineage-save-retry')
  const alerts = win.getByRole('alert').filter({ hasText: '操作未生效' })
  const receives = async (op: string): Promise<TopicGateEvent[]> =>
    (await topicGateTrace(app)).filter((e) => e.ch === 'submit' && e.where === 'receive' && (op === SEAL ? e.op.startsWith('finalize-') : e.op === op))
  const since = (mark: number): T3Tap[] => readTaps().slice(mark)
  const faultText = `保存失败：${T3_READ_FAULT}`

  const before = await t3Graph(userData)
  evid('BASE', { base, sha: before.sha, nodes: before.nodes.map((n) => [n.paper_id, n.id, n.slot]), epochs: before.epochs })
  expect(before.nodes.map((n) => [n.paper_id, n.slot]), '种子槽位 甲0／根1／乙2').toEqual(SEED_SLOTS)
  expect(before.edges, '两边').toHaveLength(2)
  const ids = before.nodes.map((n) => n.id)
  const [aId, rootId, bId] = [at(ids, 0), at(ids, 1), at(ids, 2)]
  const order = [aId, bId, rootId]
  const unchanged = async (stage: string, history: TopicGateSides | null): Promise<void> => {
    const now = await t3Graph(userData)
    const live = history === null ? null : await topicGateSnapshot(app)
    evid('DB', { stage, sha: now.sha, slots: now.nodes.map((n) => [n.paper_id, n.slot]), edges: now.edges.length, epochs: now.epochs, live })
    expect(now.sha, `${stage}：图库态与旅程起点相同（调序事务已回滚）`).toBe(before.sha)
    if (history !== null) expect(live, `${stage}：权威双栈与版本`).toEqual(history)
  }
  /** 第 n 笔调序：门内结果与真实回执均与请求同号同代，终态 failed/rolled-back；可见「操作未生效」 */
  const checkResult = async (n: number): Promise<TopicGateEvent> => {
    await expect.poll(async () => (await topicGateTrace(app)).filter((e) => e.op === CMD && e.where === 'result').length).toBe(n)
    const trace = (await topicGateTrace(app)).filter((e) => e.op === CMD)
    const received = trace.filter((e) => e.where === 'receive')
    expect(received).toHaveLength(n)
    const last = at(received, n - 1)
    const events = trace.filter((x) => x.id === last.id)
    const returned = tapsOf(readTaps(), 'submit-return')
    evid('RESULT', { n, id: last.id, gen: last.gen, unit: last.unit, fwd: last.fwd, returned })
    expect(last.gen, '外层信封代际在场').toBeTruthy()
    expect(last.gen, '与首笔同一权威代').toBe(at(received, 0).gen)
    expect(last.paper).toBe(T3_FOLDER)
    expect(events.filter((x) => x.where === 'receive')).toHaveLength(1)
    expect(events.filter((x) => x.where === 'delegate'), '每笔只委托真实 handler 一次').toHaveLength(1)
    expect(events.map((x) => x.where), '门内事件步序').toEqual(n === 1 ? ['receive', 'hold-before', 'delegate', 'result', 'return'] : ['receive', 'delegate', 'result', 'return'])
    expect(at(events.filter((x) => x.where === 'result'), 0), '门内结果：同号同代 failed/rolled-back').toMatchObject({ gen: last.gen, id: last.id, status: 'failed', reason: 'rolled-back' })
    expect(returned.length, '截至本笔的业务提交数').toBe(n === 1 ? 1 : 3)
    expect(at(returned, returned.length - 1), '真实回执：同号同代 failed/rolled-back').toMatchObject({ ok: true, requestId: last.id, generation: last.gen, status: 'failed', reason: 'rolled-back' })
    await expect(alerts).toBeVisible()
    await expect(alerts, '可见操作失败').toHaveText('操作未生效：rolled-back')
    return last
  }

  // ── 第一笔：委托前扣留 ──
  await t3ArmTrigger(userData)
  await expect.poll(() => titles(win)).toEqual(SEED)
  const mark1 = readTaps().length
  await dragCardBToRoot(win)
  const held = await waitForTopicGateEvent(app, 'hold-before', CMD)
  expect(held.fwd, '扣留的调序原件＝乙卡拖成 甲乙根').toMatchObject({ folderId: T3_FOLDER, nodeId: bId, order, frame: { year: 2022, month: 5 } })
  // 触发条件对应本次调序：乙 OLD.slot=2 → NEW.slot=1（order 下标），且根已在槽 2
  expect(at(before.nodes, 2), '乙行＝触发器 WHEN 的 OLD（paper_id 与原槽位）').toMatchObject({ paper_id: 'e2e-lg-b', slot: 2 })
  expect(order.indexOf(bId)).toBe(1)
  expect(order.indexOf(rootId)).toBe(2)
  await unchanged('held', base)
  await expect(btn).toBeEnabled()
  await btn.click()
  await expect(btn, '扣留期间点定稿：先忙').toBeDisabled()
  expect(await receives(SEAL), '扣留期间不封口').toHaveLength(0)
  await expect(result, '忙态不出结果行').toHaveCount(0)
  await releaseTopicGate(app, `before:${CMD}`)
  const first = await checkResult(1)
  expect(tapsOf(since(mark1), 'graph-fault'), '第一笔不注入读故障').toHaveLength(0)
  // 权威重读：界面回到原序由一次真实读（委托原 handler、回种子槽位）承载
  await expect.poll(() => titles(win), '权威重读恢复原序').toEqual(SEED)
  const restored = tapsOf(since(mark1), 'graph-return')
  evid('RESTORED', { reads: restored.length, slots: restored.at(-1)?.slots, edges: restored.at(-1)?.edges })
  expect(restored.at(-1), '权威重读回原序').toMatchObject({ ok: true, slots: SEED_SLOTS, edges: 2 })
  await expect(error, '已和解不留假错误').toHaveCount(0)
  await expect(btn).toBeEnabled()
  await expect(result, '本次定稿仍失败').toContainText('当前文件夹未定稿')
  expect(await result.textContent()).toContain('保存失败')
  expect(await receives(SEAL), '失败的一轮不封口').toHaveLength(0)
  await unchanged('restored', base)
  // 下一次显式定稿才成功；原操作不重发
  await finalizeTopicS(win, app)
  await expect(result).toBeVisible()
  await expect(result).toContainText('当前文件夹已定稿', { useInnerText: true })
  const sealedMessage = await result.textContent()
  const sealed = await topicGateSnapshot(app)
  expect(sealed, '定稿提交一代、双侧清空').toEqual({ v: base.v + 1, p: [], f: [] })
  expect(await receives(CMD), '不重发原操作').toHaveLength(1)
  expect(await receives(SEAL)).toHaveLength(1)
  await unchanged('next-explicit-S', sealed)
  await expect(alerts, '首笔提示已消失（第二笔提示须为新出现）').toHaveCount(0, { timeout: 10_000 })

  // ── 第二笔：同代新号再次真实回滚；只对随后的原图读取持续注入错误 ──
  const mark2 = readTaps().length
  await armT3ReadFault(app, true)
  await dragCardBToRoot(win)
  const second = await checkResult(2)
  expect(second.id, '新号').not.toBe(first.id)
  expect(second.unit).not.toBe(first.unit)
  await expect.poll(() => tapsOf(since(mark2), 'graph-fault').length, '首次原图读失败').toBe(1)
  await expect(error).toBeVisible()
  await expect(errorText, '失败实字').toHaveText(faultText)
  await expect(errorText).toBeInViewport()
  await expect(retry).toBeVisible()
  await expect(retry).toBeEnabled()
  await expect(retry, '处置入口＝重新读取').toHaveText('重新读取')
  await expect.poll(() => titles(win), '重读未成——界面停在乐观序').toEqual(PLACED)
  expect(tapsOf(since(mark2), 'graph-ask'), '点击前只有首次读失败这一次读取').toHaveLength(1)
  // 只读标记：仅在原重试按钮的可信 click 捕获期发一次 notes.get——先于产品 onClick，不代发图读、不拦事件
  await retry.evaluate((button, paperId) => {
    button.addEventListener('click', (ev) => {
      if (ev.isTrusted) void window.api.notes.get({ paperId })
    }, { capture: true, once: true })
  }, MARKER_PAPER)
  await retry.scrollIntoViewIfNeeded()
  expect(tapsOf(since(mark2), 'graph-ask'), '标记安装后、点击前仍无自动重读').toHaveLength(1)
  await retry.click()
  await expect.poll(() => tapsOf(since(mark2), 'graph-fault').length, '唯一第二次读失败').toBe(2)
  const phase2 = since(mark2)
  const asks = tapsOf(phase2, 'graph-ask')
  const faults = tapsOf(phase2, 'graph-fault')
  const marks = tapsOf(phase2, 'notes-ask')
  const pos = (t: T3Tap) => phase2.indexOf(t)
  evid('READS', phase2.filter((t) => t.kind.startsWith('graph') || t.kind.startsWith('notes')))
  expect(asks, '原图读取恰两次').toHaveLength(2)
  expect(faults, '两次读取均被注入').toHaveLength(2)
  expect(tapsOf(phase2, 'graph-delegate'), '故障期零委托').toHaveLength(0)
  expect(marks, '只读标记恰一次').toMatchObject([{ paperId: MARKER_PAPER }])
  expect(pos(at(faults, 0))).toBeLessThan(pos(at(marks, 0)))
  expect(pos(at(marks, 0))).toBeLessThan(pos(at(asks, 1)))
  expect(pos(at(asks, 1))).toBeLessThan(pos(at(faults, 1)))
  await expect(errorText).toHaveText(faultText)
  await expect(retry).toHaveText('重新读取')
  expect(await receives(CMD), '重读不重发调序').toHaveLength(2)
  await unchanged('read-only-retry', sealed)
  // 定稿拒绝、无新封口、告警保留
  await expect(result, '新修改撤下上次定稿成功提示').toHaveCount(0)
  await expect(btn).toBeEnabled()
  await btn.click()
  await expect(result, '定稿拒绝').toContainText('当前文件夹未定稿')
  await expect(result).toBeVisible()
  await expect(result).toContainText('保存失败', { useInnerText: true })
  const secondMessage = await result.textContent()
  expect(secondMessage, '本轮结论为新结果').not.toBe(sealedMessage)
  expect(secondMessage).toContain('保存失败')
  await expect(errorText, '告警保留').toHaveText(faultText)
  await expect(retry).toHaveText('重新读取')
  expect(await receives(SEAL), '无新封口').toHaveLength(1)
  expect(await receives(CMD)).toHaveLength(2)
  await unchanged('second-refusal', sealed)

  // ── 退出两态 ──
  // 退出拦截走真聚合链：未决的正向写→useLineageDirty→App effect→system/set-quit-dirty
  // 推送→main 缓存。旧稿以 1s 固定睡眠等这次推送；现改为等第二次读失败之后的推送真实
  // 到达并由原 handler 受理，再关窗。
  const all = readTaps()
  const afterFault = all.indexOf(at(tapsOf(all, 'graph-fault'), 1))
  const linux = process.platform === 'linux'
  const attemptDir = linux ? linuxAttemptDir() : null
  await expect.poll(async () => {
    const taps = readTaps()
    const pushes = tapsOf(taps, 'quit-dirty-ask')
    const last = pushes.at(-1)
    return pushes.length > 0 && pushes.length === tapsOf(taps, 'quit-dirty-return').length &&
      last !== undefined && taps.indexOf(last) > afterFault && last.dirty === true
  }, '第二次读失败后的真实脏态推送已到达且受理').toBe(true)
  evid('DIRTY-PUSH', tapsOf(readTaps(), 'quit-dirty-ask').slice(-3))
  // 两态序列与 close#2 同步点由共享助手承担（[F-QUITHAND-01]：取消腿 poll===1 瞬时
  // 通过后 close#2 与 receipt#1 亚 10ms 竞速——助手以同号 abort＝main 回 I 的因果见证
  // 消除；两态断言语义不变：取消=保持／确认=归零）
  await quitInterceptTwoState(app, win)

  // ── 退出帧对账（记录在当例输出目录，主进程退出后可读） ──
  const taps = readTaps()
  const closes = tapsOf(taps, 'window-close')
  const frames = tapsOf(taps, 'quit-frame')
  const aborts = tapsOf(taps, 'quit-abort')
  const reports = tapsOf(taps, 'quit-report')
  const destroyed = tapsOf(taps, 'window-closed')
  const frameIds = frames.map((f) => f.requestId)
  const consumed = attemptDir === null ? [] : readConsumed(attemptDir)
  const rank = (t: T3Tap): number => taps.indexOf(t)
  evid('QUIT', {
    frames, aborts, closes, reports, destroyed,
    elapsed: reports.map((r, i) => r.at - at(closes, i).at),
    consumed,
    native: attemptDir === null ? null : readNativeCalls(attemptDir)
  })
  expect(tapsOf(taps, 'lab'), '通过路径没有失败清理关窗').toEqual([])
  expect(closes.map((c) => c.alive)).toEqual([1, 1])
  expect(frames, '两次关闭各发一帧').toHaveLength(2)
  expect(new Set(frameIds).size, '两次关闭帧号不同').toBe(2)
  expect(reports.map((r) => r.requestId), '回执与各帧同号').toEqual(frameIds)
  expect(reports.map((r) => r.stillDirty), '两次回执均 stillDirty=true').toEqual([true, true])
  const limit = Math.min(QUIT_CLEAN_GRACE_MS, QUIT_FLUSH_TIMEOUT_MS)
  for (const [i, report] of reports.entries()) {
    const elapsed = report.at - at(closes, i).at
    expect(elapsed >= 0 && elapsed < limit, `第 ${i + 1} 次关窗回执未超最短期限`).toBe(true)
    if (attemptDir !== null) expect(Date.parse(at(consumed, i).at) >= report.at, `第 ${i + 1} 次确认在回执之后`).toBe(true)
  }
  expect(rank(at(aborts, 0))).toBeGreaterThan(rank(at(reports, 0)))
  expect(rank(at(aborts, 0))).toBeLessThan(rank(at(closes, 1)))
  expect(aborts.map((a) => a.requestId), '取消发同号中止').toEqual([frameIds[0]])
  expect(aborts.map((a) => a.alive), '取消后留一窗').toEqual([1])
  expect(rank(at(destroyed, 0))).toBeGreaterThan(rank(at(reports, 1)))
  expect(destroyed.map((d) => d.alive), '确认后才归零').toEqual([0])
  if (attemptDir !== null) {
    expect(consumed.map((c) => [c.kind, c.response]), '受控对话框：取消 → 确认').toEqual([['quit', 1], ['quit', 0]])
    expect(readNativeCalls(attemptDir), '零原生委托').toEqual({ schema: NATIVE_CALLS_SCHEMA, open: 0, save: 0, errorBox: 0, message: 2, nativeDelegated: 0 })
    expect(readViolations(attemptDir) ?? [], '无受控对话框违规').toEqual([])
  }

  // ── 终态：图库态与起点相同；业务提交仅 调序／定稿／调序 三笔；旧通道全程零到达 ──
  const end = await t3Graph(userData)
  const submits = tapsOf(taps, 'submit-return')
  const trace = tapsOf(taps, 'gate-trace').at(-1)?.events as TopicGateEvent[] | null | undefined
  const arrived = (trace ?? []).filter((e) => e.where === 'receive')
  evid('FINAL', { sha: end.sha, slots: end.nodes.map((n) => [n.paper_id, n.slot]), submits, legacy: arrived.filter((e) => T3_LEGACY_CHANNELS.includes(e.ch)).length })
  expect(end.sha, '最终库态＝起点（两次调序均回滚，定稿不动图）').toBe(before.sha)
  expect(submits.map((s) => s.status), '仅 调序／定稿／调序 三次业务提交').toEqual(['failed', 'committed', 'failed'])
  expect(trace, '关窗时写观测门迹线快照在场').toBeTruthy()
  expect(arrived.filter((e) => e.ch === 'submit').map((e) => e.op)).toEqual([CMD, SEAL, CMD])
  expect(arrived.filter((e) => T3_LEGACY_CHANNELS.includes(e.ch)), '旧通道全程零到达（含 lineage/patch-node）').toEqual([])
  expect(arrived.filter((e) => e.op === 'edge-draw'), '全程零 edge-draw 到达').toEqual([])
}

/** 收尾：通过路径只移除触发器；失败路径先放闸 → 逆序还原观测 → 移除触发器 → 清理关窗 */
async function finish(j: T3Journey, completed: boolean): Promise<void> {
  // 通过路径的收尾失败照常红；失败路径的收尾错误只留痕，不遮住原断言
  const step = async (what: string, run: () => Promise<unknown>): Promise<void> => {
    if (completed) await run()
    else await run().catch((e: unknown) => evid('cleanup-error', `${what}: ${String(e)}`))
  }
  if (j.win.isClosed()) {
    // 通过路径（或退出后才失败）：观测层已随进程消亡，只剩移除本例触发器
    await step('移除触发器', () => t3DisarmTrigger(j.userData))
    return
  }
  // 失败清理关窗不作退出证据：其后观测包装已卸，记录只留本标记
  markT3('failure-cleanup')
  evid('FAILURE-CLEANUP-ONLY', { reason: '用例未走完——以下关窗只是清理' })
  await step('放闸', () => releaseAllTopicGate(j.app))
  await step('还原观测器', () => uninstallT3Observer(j.app))
  await step('还原写观测门', () => uninstallTopicGate(j.app))
  await step('移除触发器', () => t3DisarmTrigger(j.userData))
  // Windows 沿 quit-intercept 原路径的 evaluate 窄桩；Linux 排一次确认应答
  await step('排确认', () => process.platform === 'win32'
    ? stubDialogsViaEvaluate(j.app, { messageResponse: 0 })
    : Promise.resolve(scheduleQuitScript(linuxAttemptDir(), [0])))
  await j.app.close().catch(() => undefined)
}
