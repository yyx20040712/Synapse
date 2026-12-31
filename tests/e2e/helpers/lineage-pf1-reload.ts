/**
 * [W12-E3 §1.6 #21/#24] 同代重载专用 J/S 断言。只包装现有真 handler 观测，
 * 不增产品通道：每次动作以事件号为起点，分别锁当次 submit receive/result 与其后的
 * acknowledge receive/result。J 不暴露 ack 内部 ok，本件只核确认顺序；前写确认是否
 * 成功由下一次真实 S 的严格门证明。二次 S 不复用历史中的首次 committed。
 */
import { expect, type ElectronApplication, type Page } from '@playwright/test'
import {
  DEFAULT_LEGACY_CHANNELS,
  installTopicGate,
  topicGateSnapshot,
  topicGateTrace,
  type TopicGateEvent,
  type TopicGateSides
} from './topic-submit-gate'

export const PF1_LEGACY_CHANNELS = [...DEFAULT_LEGACY_CHANNELS, 'lineage/remove-floating-note'] as const

type Pf1Operation = 'floating-note-add' | 'floating-note-edit' | 'floating-note-remove' | 'finalize-folder'

interface Pf1NoteExpectation {
  noteId: string
  content?: string
  expectedContent?: string
}

/** #24 必须把旧 remove 通道并入零到达观测；#21 使用同一集合保持旅程一致。 */
export async function installPf1Gate(app: ElectronApplication): Promise<void> {
  await installTopicGate(app, { legacyChannels: [...PF1_LEGACY_CHANNELS] })
}

/** 动作前事件号；后续断言只接收 n 大于此值的增量。 */
export async function pf1Mark(app: ElectronApplication): Promise<number> {
  return (await topicGateTrace(app)).length
}

function expectReceiptOrder(trace: TopicGateEvent[], result: TopicGateEvent): void {
  const receives = trace.filter((e) => e.ch === 'submit' && e.where === 'receive' && e.id === result.id)
  expect(receives, `${result.op} receive 恰一笔`).toHaveLength(1)
  const receive = receives[0]!
  expect(result.gen, 'submit receive/result 同代').toBe(receive.gen)
  expect(result.id, 'submit receive/result 同请求号').toBe(receive.id)
  expect(result.unit, 'submit receive/result 同单元').toBe(receive.unit)
  expect(result.origin, 'submit receive/result 同来源实例').toBe(receive.origin)
  expect(result.fwd, 'submit receive/result 同 forward').toEqual(receive.fwd)
  expect(result.n, '真实结果在 receive 后').toBeGreaterThan(receive.n)

  const ackReceives = trace.filter((e) => e.ch === 'acknowledge' && e.where === 'receive' && e.id === result.id)
  const ackResults = trace.filter((e) => e.ch === 'acknowledge' && e.where === 'result' && e.id === result.id)
  expect(ackReceives, `${result.op} ack receive 恰一笔`).toHaveLength(1)
  expect(ackResults, `${result.op} ack result 恰一笔`).toHaveLength(1)
  expect(ackReceives[0]!.gen, 'ack 与 submit 同代').toBe(result.gen)
  expect(ackResults[0]!.gen, 'ack result 与 submit 同代').toBe(result.gen)
  expect(ackReceives[0]!.n, '确认在真实 submit result 后发起').toBeGreaterThan(result.n)
  expect(ackResults[0]!.n, '确认结果在确认 receive 后').toBeGreaterThan(ackReceives[0]!.n)
}

function expectForward(result: TopicGateEvent, note?: Pf1NoteExpectation): void {
  if (note === undefined) return
  const fwd = result.fwd as {
    kind?: unknown
    noteId?: unknown
    content?: unknown
    expected?: { id?: unknown; content?: unknown }
  } | undefined
  expect(fwd?.kind, 'forward 命令').toBe(result.op)
  expect(fwd?.noteId, 'forward 精确笔记 ID').toBe(note.noteId)
  if (note.content !== undefined) expect(fwd?.content, 'forward 定案正文').toBe(note.content)
  if (note.expectedContent !== undefined) {
    expect(fwd?.expected?.id, 'remove expected 精确笔记 ID').toBe(note.noteId)
    expect(fwd?.expected?.content, 'remove expected 冻结正文').toBe(note.expectedContent)
  }
}

/** 当前动作的目标命令首次即 committed；同段不得有第二个 receive/result。 */
export async function expectPf1Committed(
  app: ElectronApplication,
  from: number,
  op: Pf1Operation,
  note?: Pf1NoteExpectation
): Promise<TopicGateEvent> {
  const resultsAfterMark = async (): Promise<TopicGateEvent[]> =>
    (await topicGateTrace(app)).filter((e) => e.n > from && e.ch === 'submit' && e.where === 'result' && e.op === op)
  await expect.poll(async () => (await resultsAfterMark()).length, { timeout: 12_000 }).toBeGreaterThan(0)
  const result = (await resultsAfterMark())[0]!
  await expect
    .poll(async () => (await topicGateTrace(app)).filter(
      (e) => e.n > from && e.ch === 'acknowledge' && e.where === 'result' && e.id === result.id
    ).length, { timeout: 12_000 })
    .toBeGreaterThan(0)
  const delta = (await topicGateTrace(app)).filter((e) => e.n > from)
  expect(delta.filter((e) => e.ch === 'submit' && e.where === 'receive' && e.op === op), `${op} receive 增量恰一笔`).toHaveLength(1)
  expect(delta.filter((e) => e.ch === 'submit' && e.where === 'result' && e.op === op), `${op} result 增量恰一笔`).toHaveLength(1)
  expect(result.status, `${op} 首次真实终态`).toBe('committed')
  expect(result.reason, 'committed 无拒绝原因').toBeUndefined()
  expect(result.gen, '提交代际非空').toEqual(expect.any(String))
  expect(result.id, '请求号为正整数').toEqual(expect.any(Number))
  expect(result.id!).toBeGreaterThan(0)
  if (op !== 'finalize-folder') {
    expect(result.unit, '笔记历史单元 ID 非空').toEqual(expect.any(String))
    expect(result.unit!).not.toBe('')
  }
  expectReceiptOrder(delta, result)
  expectForward(result, note)
  return result
}

/** 真实点击本次 S，等待本段新增 committed 与两侧清空，不复用旧结果行。 */
export async function finalizePf1S(app: ElectronApplication, win: Page): Promise<TopicGateEvent> {
  const from = await pf1Mark(app)
  const button = win.getByTestId('lineage-save-btn')
  await expect(button).toBeEnabled({ timeout: 15_000 })
  expect(await button.textContent()).toContain('定稿当前文件夹')
  await button.click()
  const result = await expectPf1Committed(app, from, 'finalize-folder')
  await expect(win.getByTestId('lineage-finalize-result')).toContainText('当前文件夹已定稿', { timeout: 15_000 })
  const sides = await topicGateSnapshot(app)
  expect(sides.p, '本次 S 后 past 空').toEqual([])
  expect(sides.f, '本次 S 后 future 空').toEqual([])
  return result
}

/** S1 清史后只有本次写可成为权威顶；该断言必须发生在 S2 前。 */
export async function expectPf1WriteTop(app: ElectronApplication, result: TopicGateEvent): Promise<TopicGateSides> {
  const sides = await topicGateSnapshot(app)
  expect(sides.p, '未封口时本次写为唯一权威顶').toEqual([[result.unit, result.op]])
  expect(sides.f, '未封口时 future 空').toEqual([])
  return sides
}

/** 全旅程命令闭账：无第三笔写，请求号连续且重载前后同代。 */
export async function expectPf1SubmitSequence(app: ElectronApplication, operations: Pf1Operation[]): Promise<void> {
  const trace = await topicGateTrace(app)
  const results = trace.filter((e) => e.ch === 'submit' && e.where === 'result')
  const receives = trace.filter((e) => e.ch === 'submit' && e.where === 'receive')
  expect(results.map((e) => e.op), '全部 submit result 精确序列').toEqual(operations)
  expect(receives.map((e) => e.op), '全部 submit receive 精确序列').toEqual(operations)
  results.forEach((result, index) => {
    expect(result.status, `${result.op} 全旅程真实终态`).toBe('committed')
    expectReceiptOrder(trace, result)
    if (index > 0) {
      expect(result.id, '无插入命令时请求号连续').toBe(results[index - 1]!.id! + 1)
      expect(result.gen, '同代重载不换 generation').toBe(results[0]!.gen)
    }
  })
}

export async function expectPf1NoLegacy(app: ElectronApplication): Promise<void> {
  const trace = await topicGateTrace(app)
  const legacy = PF1_LEGACY_CHANNELS as readonly string[]
  expect(trace.filter((e) => e.where === 'receive' && legacy.includes(e.ch)), '旧 upsert/remove/history 通道零到达').toEqual([])
}
