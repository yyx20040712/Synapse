// @vitest-environment jsdom
/**
 * [F-NOTESRAW-01 N4] 失败可见与重试（差距 4）：同代裸预写未取得原号终态时，面板
 * 只显示一次「笔记保存结果待确认」（无叠发 toast、准入拒绝/换代取消不误发）；命令失败、逆写
 * 零、H/R 不移、P/U 保留、savedAt 不前移；跨数个 idle 周期同修订零偷补写（遗留
 * idle 被撤）；用户重按命令/显式定稿才重试成功；失败后新输入按正常 idle 落库。
 * 真实 service/DB 世界见 tests/utils/reader-note-raw-world（gates=reader-note-raw-gates）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, toastSpy } from '../../utils/api-client-mock'

const mocks = vi.hoisted(() => ({ notesGet: vi.fn(), notesSave: vi.fn(), updateAnnotation: vi.fn() }))
makeApiStub({ reader: { updateAnnotation: mocks.updateAnnotation }, notes: { get: mocks.notesGet, save: mocks.notesSave } })

import { blockLane, deferred, evCount, openRawWorld, TOPIC_NOTE_CALL, type RawWorld } from '../../utils/reader-note-raw-world'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { stackDepth, peekRedo } from '../../../src/renderer/features/reader/state/annotation-undo'
import { bumpReaderAuthorityEpoch } from '../../../src/renderer/shared/history/reader-history-backend'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'

const MODE = 'reader'
const A = 'A基线'
const S = 'S起步待写'
const N = 'N后继输入'
let seq = 0
let w: RawWorld

beforeEach(async () => {
  vi.useFakeTimers()
  seq += 1
  w = await openRawWorld({ mocks, paperId: `p-raw-fail-${seq}`, workspaceId: 'ws-raw-fail', mode: MODE, withAnnoStack: true })
})

afterEach(async () => {
  await w.dispose()
  vi.useRealTimers()
})

/** 基线：A 落库后在协调器外返回 ok:false（[02b] 正向写=topic；同号再发也未取得终态） */
async function baselineWithFailure(): Promise<void> {
  w.mount()
  await w.tick(0)
  w.typeInto(A)
  await w.tick(IDLE_FLUSH_MS)
  expect(evCount(w, 'committed', TOPIC_NOTE_CALL, A)).toBe(1)
  w.failNextNoteSave(S)
}

describe('F-NOTESRAW-01 N4 失败可见与重试', () => {
  it('textarea 触发：裸预写失败——面板报告结果待确认、零逆写、P/U 保留、savedAt 不前移、零偷补写', async () => {
    await baselineWithFailure()
    w.typeInto(S)
    const savedAtBefore = w.draft()?.savedAt
    const toastBefore = toastSpy.mock.calls.length
    w.press({ key: 'z', ctrlKey: true })
    await w.tick(0)
    await w.tick(0)
    // 命令失败、预写失败可见：saveFailed 置位、P 保留、savedAt 不推进
    expect([w.draft()?.saveFailed, w.draft()?.pending]).toEqual([true, true])
    expect(w.draft()?.savedAt).toBe(savedAtBefore)
    expect(w.body().value).toBe(S)
    // R21：传输失败不等于已确认回滚。原件仍在，正文和重试入口必须保留。
    expect(useNotesStore.getState().noteSaveAwaitingVerify(w.P)).toBe(true)
    expect(w.dbNote()).toBe(A)
    const feedback = document.querySelectorAll('[data-testid="reader-notes-panel"] [aria-live="polite"]')
    expect(Array.from(feedback, (node) => node.textContent)).toEqual(['笔记保存结果待确认'])
    expect(document.body.textContent).not.toContain('保存失败')
    expect(toastSpy.mock.calls.length).toBe(toastBefore)
    // 零逆写（反向写与重复预写均为零）
    expect(evCount(w, 'request', 'reader.updateAnnotation', 'old')).toBe(0)
    expect(evCount(w, 'request', TOPIC_NOTE_CALL, S)).toBe(1)
    // 失败请求的物理写总量（[02b] 正向=topic＋逆写=notes.save 双路合计——零偷补写判据）
    const totalSavesAtFailure = w.events.filter((e) => (e.call === 'notes.save' || e.call === TOPIC_NOTE_CALL) && e.phase === 'request').length
    // 跨数个 idle 周期同修订零偷补写（遗留 idle 被撤，重试只归用户/收口）
    await w.tick(3 * IDLE_FLUSH_MS)
    expect(evCount(w, 'request', TOPIC_NOTE_CALL, S)).toBe(1)
    expect(w.events.filter((e) => (e.call === 'notes.save' || e.call === TOPIC_NOTE_CALL) && e.phase === 'request').length).toBe(totalSavesAtFailure)
    // 文本栈不动（失败两栈不变）
    expect(w.draft()?.pending).toBe(true)
    // 用户重按命令重试成功：预写＋反向写落地
    w.press({ key: 'z', ctrlKey: true })
    await w.tick(0)
    await w.tick(0)
    await w.tick(IDLE_FLUSH_MS)
    expect(evCount(w, 'committed', TOPIC_NOTE_CALL, S)).toBe(1)
    expect(w.dbNote()).toBe(A)
    expect(useNotesStore.getState().noteSaveAwaitingVerify(w.P)).toBe(false)
    expect([w.body().value, w.draft()?.pending, w.draft()?.saveFailed]).toEqual([A, false, false])
  })

  it('操作层触发：裸预写失败——write-failed、零逆写、H/R 不移；重按命令重试成功恰一笔', async () => {
    await baselineWithFailure()
    w.typeInto(S)
    expect(await w.undoOp()).toBe(false)
    // 失败可见（面板）＋零逆写＋H/R 不移
    expect([w.draft()?.saveFailed, w.draft()?.pending]).toEqual([true, true])
    expect(evCount(w, 'request', 'reader.updateAnnotation', 'old')).toBe(0)
    expect([stackDepth(w.P), peekRedo(w.P)]).toEqual([1, null])
    // 跨数个 idle 周期零偷补写
    await w.tick(3 * IDLE_FLUSH_MS)
    expect(evCount(w, 'request', TOPIC_NOTE_CALL, S)).toBe(1)
    // 用户重按命令：预写重试成功，随后逆写恰一笔
    expect(await w.undoOp()).toBe(true)
    expect(evCount(w, 'committed', TOPIC_NOTE_CALL, S)).toBe(1)
    expect(evCount(w, 'request', 'reader.updateAnnotation', 'old')).toBe(1)
    expect(w.dbAnno()).toBe('old')
    expect([w.draft()?.pending, w.draft()?.saveFailed]).toEqual([false, false])
  })

  it('失败后新输入走正常 idle 落库（不全禁）；显式定稿收口重试成功', async () => {
    await baselineWithFailure()
    w.typeInto(S)
    expect(await w.undoOp()).toBe(false)
    expect(w.draft()?.saveFailed).toBe(true)
    // 新输入 N 是新修订：edit 清错误态，正常 idle 落库
    w.typeInto(N)
    expect(w.draft()?.saveFailed).toBe(false)
    await w.tick(IDLE_FLUSH_MS)
    expect(evCount(w, 'committed', TOPIC_NOTE_CALL, N)).toBe(1)
    expect([w.dbNote(), w.draft()?.pending]).toEqual([N, false])
    // 另起一次失败：显式定稿（Ctrl+S）经收口重试成功，retryFailed 语义不混
    w.failNextNoteSave('定稿前输入')
    w.typeInto('定稿前输入')
    expect(w.press({ key: 's', ctrlKey: true })).toBe(true)
    await w.tick(0)
    await w.tick(0)
    expect(w.draft()?.saveFailed).toBe(true)
    expect(evCount(w, 'committed', TOPIC_NOTE_CALL, '定稿前输入')).toBe(0)
    expect(w.press({ key: 's', ctrlKey: true })).toBe(true)
    await w.tick(0)
    await w.tick(0)
    expect(evCount(w, 'committed', TOPIC_NOTE_CALL, '定稿前输入')).toBe(1)
    expect(w.dbNote()).toBe('定稿前输入')
  })

  it('B4 在途失败 ABA：S→N→S 同字回改后，旧失败回执不撤新修订的 idle 调度', async () => {
    w.mount()
    await w.tick(0)
    w.typeInto(A)
    await w.tick(IDLE_FLUSH_MS)
    const failHold = deferred()
    w.failNextNoteSave(S, failHold)
    w.typeInto(S)
    w.press({ key: 'z', ctrlKey: true }) // 裸写 S 派发（真实失败，回执扣持）
    await w.tick(0)
    await w.tick(0)
    w.typeInto(N)
    w.typeInto(S) // 同字回改：新修订（editSeq 前进）idle 已排
    failHold.release() // 旧失败回执放行
    await w.tick(0)
    await w.tick(0)
    // 新修订的 idle 调度不被旧回执偷走：同值普通写照常落库（当前树 cancelIdle 只比正文→红）
    await w.tick(2 * IDLE_FLUSH_MS)
    expect(evCount(w, 'committed', TOPIC_NOTE_CALL, S)).toBeGreaterThanOrEqual(1)
    expect(w.dbNote()).toBe(S)
    expect(evCount(w, 'request', 'reader.updateAnnotation', 'old')).toBe(0)
  })

  it('B4 入队后执行前 ABA：排队命令的旧失败回执不撤新修订的 idle 调度', async () => {
    await baselineWithFailure()
    // 命令①扣住逆写回执占用 historyTail（起步无待写→零裸写，不消费 S 失败注入）
    const revReceiptHold = w.hold('receipt', '')
    w.press({ key: 'z', ctrlKey: true })
    await w.tick(0)
    await w.tick(0)
    // 命令②入队（起步刻待写=S、修订=k）——裸写 S 的真实失败注入归②
    w.typeInto(S)
    w.press({ key: 'z', ctrlKey: true })
    // ②入队后、执行前 S→N→S：新修订（editSeq 前进）idle 已排——失败判据须取入队刻修订（当前树红）
    w.typeInto(N)
    w.typeInto(S)
    revReceiptHold.release()
    await w.tick(0)
    await w.tick(0)
    // ②轮到：裸写 S 恰一笔真实失败（失败可见）；新修订 idle 不被旧回执撤（缺陷树 committed=0→红）
    expect(w.draft()?.saveFailed).toBe(true)
    expect(evCount(w, 'request', TOPIC_NOTE_CALL, S)).toBe(1)
    await w.tick(2 * IDLE_FLUSH_MS)
    expect(evCount(w, 'committed', TOPIC_NOTE_CALL, S)).toBe(1)
    expect(w.dbNote()).toBe(S)
    expect(evCount(w, 'request', 'reader.updateAnnotation', 'old')).toBe(0)
  })

  it('B2 附加面：排队期换代后过期裸写不得清除既有失败标记', async () => {
    w.mount()
    await w.tick(0)
    w.typeInto(A)
    await w.tick(IDLE_FLUSH_MS)
    // 既有真实失败：B 写失败 → saveFailed=true、P 保留
    w.failNextNoteSave('B写入')
    w.typeInto('B写入')
    await w.tick(IDLE_FLUSH_MS)
    expect([w.draft()?.saveFailed, w.draft()?.pending]).toEqual([true, true])
    // 排队裸写（载荷=B）＋排队期换代：放行后过期裸写不得经 onDispatch 清失败标记
    const releaseBlocker = await blockLane(w.P)
    const undoing = w.undoOp()
    await w.tick(0)
    bumpReaderAuthorityEpoch()
    releaseBlocker()
    expect(await undoing).toBe(false)
    expect(w.draft()?.saveFailed).toBe(true)
    expect(w.draft()?.pending).toBe(true)
    expect(evCount(w, 'request', 'reader.updateAnnotation', 'old')).toBe(0)
  })

  it('准入拒绝与换代取消不误发写失败 toast；失败后卸载收口仍能落库', async () => {
    await baselineWithFailure()
    w.typeInto(S)
    expect(await w.undoOp()).toBe(false)
    const toastAfterFailure = toastSpy.mock.calls.length
    // 卸载收口（关闭面 flushNow 链）：失败修订经收口重试落库，P 清、错误态清
    w.unmount()
    await w.tick(0)
    await w.tick(0)
    await w.tick(IDLE_FLUSH_MS)
    expect(evCount(w, 'committed', TOPIC_NOTE_CALL, S)).toBe(1)
    expect(w.dbNote()).toBe(S)
    const draft = useNotesStore.getState().noteByPaper[w.P]
    expect([draft?.pending, draft?.saveFailed]).toEqual([false, false])
    // 全程仅加载/命令面自身错误，无预写失败 toast（写端报告不叠通用 toast）
    expect(toastSpy.mock.calls.length).toBe(toastAfterFailure)
  })
})
