// @vitest-environment jsdom
/**
 * [F-NOTESRAW-01 回炉 B1] 票据捕获时点：{G,S,r} 与待写证据在用户命令准入同步段
 * （交给 historyTail / opChains 之前）一次捕获、每请求不可变、随链传递——第二命令
 * 发起后再输入 N 不得被排队中的首命令当作起步载荷；操作层排队期换代时旧命令按
 * 入队时代际判废（零裸写零逆写）。当前树（捕获在轮到时）上本件语义红。
 * [R3-B1-ABA] 采纳判据补格：第二命令入队后执行前 S→N→S 同字回改（裸写逆写均成功）
 * 时，采纳须另要求无起步后新修订——否则等值误采纳清 P、正文回退（§2:42）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

const mocks = vi.hoisted(() => ({ notesGet: vi.fn(), notesSave: vi.fn(), updateAnnotation: vi.fn() }))
makeApiStub({ reader: { updateAnnotation: mocks.updateAnnotation }, notes: { get: mocks.notesGet, save: mocks.notesSave } })

import { blockLane, evCount, openRawWorld, TOPIC_NOTE_CALL, type RawWorld } from '../../utils/reader-note-raw-world'
import { beginNotesAuthorityRead, finishNoteAuthorityRead } from '../../../src/renderer/features/notes/notes-authority'
import { bumpReaderAuthorityEpoch, currentReaderAuthorityEpoch } from '../../../src/renderer/shared/history/reader-history-backend'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'

const MODE = 'reader'
const A = 'A基线'
const B = 'B写入'
const S = 'S起步待写'
const N = 'N派发前输入'
let seq = 0
let w: RawWorld

beforeEach(async () => {
  vi.useFakeTimers()
  seq += 1
  w = await openRawWorld({ mocks, paperId: `p-raw-req-${seq}`, workspaceId: 'ws-raw-req', mode: MODE, withAnnoStack: true })
})

afterEach(async () => {
  await w.dispose()
  vi.useRealTimers()
})

describe('F-NOTESRAW-01 回炉 B1 票据捕获时点', () => {
  it('文本层双命令：第二命令发起后输入 N——排队命令②轮到时不另取 N 裸写', async () => {
    w.mount()
    await w.tick(0)
    w.typeInto(A)
    await w.tick(IDLE_FLUSH_MS)
    w.typeInto(B)
    await w.tick(IDLE_FLUSH_MS)
    // 命令①起步：无待写→零裸写；逆写 A（回执扣住——historyTail 占用至②发起与输入 N 之后）
    const revReceiptHold = w.hold('receipt', A)
    w.press({ key: 'z', ctrlKey: true })
    await w.tick(0)
    await w.tick(0)
    // [02b] A 物理写两笔：idle 正向（topic）＋①逆写（strict notes.save）
    expect(evCount(w, 'committed', TOPIC_NOTE_CALL, A) + evCount(w, 'committed', 'notes.save', A)).toBe(2)
    w.press({ key: 'z', ctrlKey: true }) // 命令②：排队 historyTail（起步刻无待写→票据 pendingValue=null）
    await w.tick(0)
    w.typeInto(N) // ②发起后输入——N 属后继周期
    revReceiptHold.release()
    await w.tick(0)
    await w.tick(0)
    // 排队命令②轮到时不按轮到时状态另取 N 裸写（当前树/变异树：此处出现 notes.save(N)→红）
    expect(evCount(w, 'request', 'notes.save', N)).toBe(0)
    expect(evCount(w, 'request', TOPIC_NOTE_CALL, N)).toBe(0)
    // [R2-B1 强化] ②结算后：DOM=N、P 保留——缺陷树按执行时值当②基线，逆写成功
    // 采纳反向值清除 N（假绿窗口：吞掉 N 的树同样通过旧断言）
    expect(w.body().value).toBe(N)
    expect(w.draft()?.pending).toBe(true)
    // 正常后继最终落库 N：请求数恰 1、实库=N（旧断言允许请求数 0/1 两可——必须消除）
    await w.tick(IDLE_FLUSH_MS)
    expect(evCount(w, 'request', TOPIC_NOTE_CALL, N)).toBe(1)
    expect(evCount(w, 'committed', TOPIC_NOTE_CALL, N)).toBe(1)
    expect(w.body().value).toBe(N)
    expect(w.dbNote()).toBe(N)
  })

  it('第二命令入队后执行前 ABA：S→N→S 同字回改（裸写逆写均成功）——有起步后新修订不采纳', async () => {
    w.mount()
    await w.tick(0)
    w.typeInto(A)
    await w.tick(IDLE_FLUSH_MS)
    expect(evCount(w, 'committed', TOPIC_NOTE_CALL, A)).toBe(1)
    // 命令①（undo A→逆写 ''）逆写回执扣住占用 historyTail；起步无待写零裸写
    const revReceiptHold = w.hold('receipt', '')
    w.press({ key: 'z', ctrlKey: true })
    await w.tick(0)
    await w.tick(0)
    // ①在途窗内输入 S；命令②入队（起步刻正文=S、待写=S、修订=k）；排队期 S→N→S
    w.typeInto(S)
    w.press({ key: 'z', ctrlKey: true })
    w.typeInto(N)
    w.typeInto(S)
    revReceiptHold.release()
    await w.tick(0)
    await w.tick(0)
    // [R3-B1-ABA] 缺陷树以入队刻 S 与回改后 S 等值误采纳：DOM 回退 ''、adoptPersisted
    // 清 P——§2:42 同字新修订不清 P、正文不回退。红证档=off（②裸写 S 与逆写 '' 均真实
    // 落库后仍误采纳）；reader 档②经共享门中止逆写（零逆写）本就绿——同 R2-B1 判例
    expect(w.body().value).toBe(S)
    expect(w.draft()?.pending).toBe(true)
    // 新修订 idle 照常落库（②结算不清账、不吞后续调度）：实库终值=S
    await w.tick(IDLE_FLUSH_MS)
    expect(evCount(w, 'committed', TOPIC_NOTE_CALL, S)).toBeGreaterThanOrEqual(1)
    expect(w.dbNote()).toBe(S)
    expect(w.body().value).toBe(S)
  })

  it('操作层排队期换代：第二命令按入队时代际判废零 IPC', async () => {
    w.mount()
    await w.tick(0)
    w.typeInto(S)
    const releaseBlocker = await blockLane(w.P)
    const undoing1 = w.undoOp()
    await w.tick(0)
    const undoing2 = w.undoOp() // 排队 opChains——其票据/代际须取入队刻
    await w.tick(0)
    // 排队期换代（读标记即开即关：只留代际前进，不阻本场景写门）
    bumpReaderAuthorityEpoch()
    beginNotesAuthorityRead([w.P], currentReaderAuthorityEpoch())
    finishNoteAuthorityRead(w.P, currentReaderAuthorityEpoch())
    releaseBlocker()
    // ①票据为入队刻 E0，换代后判废（gap-3 既有语义）
    expect(await undoing1).toBe(false)
    // ②按入队时代际判废：零裸写零逆写（当前树在轮到时取新代际→照常执行→红）
    expect(await undoing2).toBe(false)
    expect(evCount(w, 'committed', TOPIC_NOTE_CALL, S)).toBe(0)
    expect(evCount(w, 'committed', 'notes.save', S)).toBe(0)
    expect(evCount(w, 'request', 'reader.updateAnnotation', 'old')).toBe(0)
  })
})
