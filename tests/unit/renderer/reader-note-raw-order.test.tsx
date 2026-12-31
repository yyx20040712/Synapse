// @vitest-environment jsdom
/**
 * [F-NOTESRAW-01 N2/N3] 起步快照结算与物理写序（差距 2/3）：命令起步后、裸写派发
 * 前（或回执前）的新输入 N 不被旧回执清 P、不被吞、不被抢写；提交次序=总评S→批注
 * 逆写→总评N、同篇并发峰值 1；同字新修订（ABA）不清；textarea 文本命令验证 expected
 * 链与反向值；排队期换代旧命令零 IPC；回执期换代迟到回执不结算、旧代排队后继零
 * IPC、导入冲突留待显式定稿。判别红＝N 尚未入库却 P 被清（旧树复现，仓外探针
 * p1-notesraw-20261206T-mnqHc9；本件为固化格）。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

const mocks = vi.hoisted(() => ({ notesGet: vi.fn(), notesSave: vi.fn(), updateAnnotation: vi.fn() }))
makeApiStub({ reader: { updateAnnotation: mocks.updateAnnotation }, notes: { get: mocks.notesGet, save: mocks.notesSave } })

import { blockLane, evCount, evOrder, openRawWorld, TOPIC_NOTE_CALL, until, type RawWorld } from '../../utils/reader-note-raw-world'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { beginNotesAuthorityRead, finishNoteAuthorityRead, noteAuthority } from '../../../src/renderer/features/notes/notes-authority'
import { TextController } from '../../../src/renderer/features/reader/state/reader-text-controller'
import { bumpReaderAuthorityEpoch, currentReaderAuthorityEpoch } from '../../../src/renderer/shared/history/reader-history-backend'
import { peekRedo, stackDepth } from '../../../src/renderer/features/reader/state/annotation-undo'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'

const MODE = 'reader'
const A = 'A基线'
const S = 'S起步待写'
const N = 'N派发前输入'
let seq = 0
let w: RawWorld

beforeEach(async () => {
  vi.useFakeTimers()
  seq += 1
  w = await openRawWorld({ mocks, paperId: `p-raw-ord-${seq}`, workspaceId: 'ws-raw-ord', mode: MODE, withAnnoStack: true })
})

afterEach(async () => {
  await w.dispose()
  vi.useRealTimers()
})

/** 基线：真实输入 A 并普通保存落库（生产回显建好基线；[02b] 正向写经 topic） */
async function baseline(): Promise<void> {
  w.mount()
  await w.tick(0)
  w.typeInto(A)
  await w.tick(IDLE_FLUSH_MS)
  expect(evOrder(w, 'committed')).toEqual([`${TOPIC_NOTE_CALL}(${A})`])
}

describe('F-WINNOTE-01 有正文时输入即撤销', () => {
  it('重开首读建立正向基线；逆写须匹配预写回显，失焦不补交，重做恢复同一行', async () => {
    const row = w.repos.notes.upsert({ paperId: w.P, contentMd: 'river' })
    w.mount()
    await w.tick(0)
    expect(w.body().value).toBe('river')
    w.typeInto('rivers')
    expect(w.press({ key: 'z', ctrlKey: true })).toBe(true)
    await w.tick(0)
    expect(w.topicPayloads().map(p => [p.expectedRowContent, p.contentMd])).toEqual([['river', 'rivers']])
    expect(mocks.notesSave.mock.calls[0]?.[0]?.expected?.row?.contentMd).toBe('rivers')
    expect([w.body().value, w.dbNote(), w.draft()?.pending, w.draft()?.saveFailed]).toEqual(['river', 'river', false, false])
    await act(async () => { w.body().focus(); w.body().blur() })
    await w.tick(IDLE_FLUSH_MS)
    expect([w.dbNote(), w.topicPayloads().length]).toEqual(['river', 1])
    w.press({ key: 'y', ctrlKey: true })
    await w.tick(0)
    expect([w.body().value, w.dbNote(), w.repos.notes.findByPaper(w.P)?.id]).toEqual(['rivers', 'rivers', row.id])
  })

  it('立即撤销尚未回执时追加再退格回同字，后续修订仍留在原框并按停笔保存', async () => {
    w.repos.notes.upsert({ paperId: w.P, contentMd: 'river' })
    w.mount()
    await w.tick(0)
    w.typeInto('rivers')
    const reverse = w.hold('receipt', 'river')
    try {
      w.press({ key: 'z', ctrlKey: true })
      await w.tick(0)
      expect([w.dbNote(), evCount(w, 'committed', 'notes.save', 'river')]).toEqual(['river', 1])
      w.typeInto('riversx')
      w.typeInto('rivers')
    } finally {
      reverse.release()
    }
    await w.tick(0)
    expect([w.body().value, w.dbNote(), w.draft()?.pending]).toEqual(['rivers', 'river', true])
    await w.tick(IDLE_FLUSH_MS)
    expect([w.body().value, w.dbNote(), w.draft()?.pending]).toEqual(['rivers', 'rivers', false])
  })

  it('已保存后撤销，再输入即撤销：正向预写不能沿用上次撤销前的旧行', async () => {
    await baseline()
    w.typeInto('第二次落库')
    await w.tick(IDLE_FLUSH_MS)
    w.press({ key: 'z', ctrlKey: true })
    await w.tick(0)
    expect([w.body().value, w.dbNote()]).toEqual([A, A])
    w.typeInto(S)
    w.press({ key: 'z', ctrlKey: true })
    await w.tick(0)
    expect(w.topicPayloads().at(-1)).toMatchObject({ contentMd: S, expectedRowContent: A })
    expect([w.body().value, w.dbNote(), w.draft()?.pending, w.draft()?.saveFailed]).toEqual([A, A, false, false])
  })
})

describe('F-NOTESRAW-01 N2 起步快照结算与写序', () => {
  it('M1 判别主格：起步后派发前输入 N——P 不被旧回执清、后继正常落库、峰值 1', async () => {
    await baseline()
    const releaseBlocker = await blockLane(w.P)
    w.typeInto(S)
    const undoing = w.undoOp()
    // 起步见证：命令任务入链（blocker+1），此刻零保存（[02b] 正向写=topic＋逆写=notes.save 双路零请求）
    expect(await until(() => w.laneDepth() === 2)).toBe(true)
    expect(evCount(w, 'request', 'notes.save', S)).toBe(0)
    expect(evCount(w, 'request', TOPIC_NOTE_CALL, S)).toBe(0)
    w.typeInto(N)
    expect([w.body().value, w.draft()?.pending, w.dbNote()]).toEqual([N, true, A])
    const reverseHold = w.hold('reverse')
    releaseBlocker()
    expect(await until(() => evCount(w, 'committed', 'reader.updateAnnotation', 'old') === 1)).toBe(true)
    // T2（判别点）：S 已落库回包、逆写回执扣住——P 必须仍 true（旧树在此翻 false）
    expect(w.dbNote()).toBe(S)
    expect(w.draft()?.pending).toBe(true)
    expect(w.draft()?.contentMd).toBe(N)
    expect(w.body().value).toBe(N)
    expect(evCount(w, 'request', 'notes.save', N)).toBe(0)
    expect(evCount(w, 'request', TOPIC_NOTE_CALL, N)).toBe(0)
    expect(w.peak()).toBe(1)
    reverseHold.release()
    expect(await undoing).toBe(true)
    expect([w.draft()?.pending, w.dbNote()]).toEqual([true, S])
    await w.tick(IDLE_FLUSH_MS)
    expect(evOrder(w, 'committed')).toEqual([`${TOPIC_NOTE_CALL}(${A})`, `${TOPIC_NOTE_CALL}(${S})`, 'reader.updateAnnotation(old)', `${TOPIC_NOTE_CALL}(${N})`])
    expect([w.dbNote(), w.draft()?.pending, w.draft()?.saveFailed, w.peak()]).toEqual([N, false, false, 1])
  })

  it('M2 变体：blur 使后继入链排队——回显因果基线使后继成功落库（零 CONFLICT）', async () => {
    await baseline()
    const releaseBlocker = await blockLane(w.P)
    w.typeInto(S)
    const undoing = w.undoOp()
    expect(await until(() => w.laneDepth() === 2)).toBe(true)
    w.typeInto(N)
    await act(async () => { w.body().focus(); w.body().blur(); await Promise.resolve() })
    expect(w.laneDepth()).toBe(3)
    expect(evCount(w, 'request', 'notes.save', N)).toBe(0)
    expect(evCount(w, 'request', TOPIC_NOTE_CALL, N)).toBe(0)
    const reverseHold = w.hold('reverse')
    releaseBlocker()
    expect(await until(() => evCount(w, 'committed', TOPIC_NOTE_CALL, S) === 1)).toBe(true)
    // T2（判别点，逆写回执扣住冻结）：P 仍 true（旧树在此被清，后继 N 被吞）
    expect(w.draft()?.pending).toBe(true)
    reverseHold.release()
    expect(await undoing).toBe(true)
    await w.tick(0)
    await w.tick(IDLE_FLUSH_MS)
    expect(w.dbNote()).toBe(N)
    expect(w.draft()?.pending).toBe(false)
    expect(evCount(w, 'failed', 'notes.save', N)).toBe(0)
    expect(evCount(w, 'failed', TOPIC_NOTE_CALL, N)).toBe(0)
    expect(evOrder(w, 'committed')).toEqual([`${TOPIC_NOTE_CALL}(${A})`, `${TOPIC_NOTE_CALL}(${S})`, 'reader.updateAnnotation(old)', `${TOPIC_NOTE_CALL}(${N})`])
    // reader 档：后继写以本命令已因果确认的物理回显为基线（严格条件写不放宽）
    if (MODE === 'reader') {
      const nPayload = w.topicPayloads().find((p) => p.contentMd === N)
      expect(nPayload?.expectedRowContent).toBe(S)
    }
  })

  it('C3 对照：N→S 同字回改（派发前）——旧回执不清未来修订、零等值补写', async () => {
    await baseline()
    const releaseBlocker = await blockLane(w.P)
    w.typeInto(S)
    const undoing = w.undoOp()
    expect(await until(() => w.laneDepth() === 2)).toBe(true)
    w.typeInto(N)
    w.typeInto(S)
    expect(w.draft()?.pending).toBe(true)
    const reverseHold = w.hold('reverse')
    releaseBlocker()
    expect(await until(() => evCount(w, 'committed', 'reader.updateAnnotation', 'old') === 1)).toBe(true)
    expect([w.dbNote(), w.draft()?.pending]).toEqual([S, true])
    reverseHold.release()
    expect(await undoing).toBe(true)
    await w.tick(IDLE_FLUSH_MS)
    expect(w.dbNote()).toBe(S)
    expect(evCount(w, 'request', TOPIC_NOTE_CALL, S)).toBe(1)
    expect(evCount(w, 'committed', TOPIC_NOTE_CALL, S)).toBe(1)
  })

  it('textarea 文本命令：预写按起步凭据结算，expected 链与反向值正确', async () => {
    await baseline()
    w.typeInto(S)
    w.press({ key: 'z', ctrlKey: true })
    await w.tick(0)
    await w.tick(0)
    await w.tick(IDLE_FLUSH_MS)
    // [02b] 物理写序混合单数组：正向 A→裸预写 S（topic）→反向 A（strict notes.save）
    expect([...w.topicPayloads().map((p) => p.contentMd), ...mocks.notesSave.mock.calls.map((c) => c[0]?.contentMd)]).toEqual([A, S, A])
    expect([w.body().value, w.dbNote(), w.draft()?.pending]).toEqual([A, A, false])
    if (MODE === 'reader') {
      expect(w.topicPayloads()[1]?.expectedRowContent).toBe(A)
      expect(mocks.notesSave.mock.calls[0]?.[0]?.expected?.row?.contentMd).toBe(S)
    }
  })
})

describe('F-NOTESRAW-01 N3 换代判废', () => {
  it('①排队期换代：放链前推进权威代际——旧命令零裸写零逆写零移栈', async () => {
    await baseline()
    const releaseBlocker = await blockLane(w.P)
    w.typeInto(S)
    const undoing = w.undoOp()
    expect(await until(() => w.laneDepth() === 2)).toBe(true)
    bumpReaderAuthorityEpoch()
    releaseBlocker()
    expect(await undoing).toBe(false)
    // [回炉 B2] 过期裸写不得先翻转新态：saving 保持 false（不 onDispatch）、saveFailed 不置位
    expect([w.draft()?.saving, w.draft()?.saveFailed]).toEqual([false, false])
    expect(evCount(w, 'request', 'notes.save', S)).toBe(0)
    expect(evCount(w, 'request', TOPIC_NOTE_CALL, S)).toBe(0)
    expect(evCount(w, 'request', 'reader.updateAnnotation', 'old')).toBe(0)
    expect([stackDepth(w.P), peekRedo(w.P)]).toEqual([1, null])
    expect(w.draft()?.pending).toBe(true)
    expect(w.dbNote()).toBe(A)
  })

  it('②回执期换代：迟到回执不结算、旧代排队后继零 IPC、冲突留待显式定稿', async () => {
    await baseline()
    const receiptHold = w.hold('receipt', S)
    w.typeInto(S)
    const undoing = w.undoOp()
    expect(await until(() => evCount(w, 'committed', TOPIC_NOTE_CALL, S) === 1)).toBe(true)
    // 已有排队后继：输入 N 并 blur 入链（排在命令任务之后——入链见证后再换代）
    w.typeInto(N)
    await act(async () => { w.body().focus(); w.body().blur(); await Promise.resolve() })
    expect(await until(() => w.laneDepth() === 2)).toBe(true)
    // 换代＝结构事件配对权威读（reader-structure-reconcile 同构）：读中写门封锁
    bumpReaderAuthorityEpoch()
    beginNotesAuthorityRead([w.P], currentReaderAuthorityEpoch())
    const savedAtBeforeReceipt = w.draft()?.savedAt
    const authorityBeforeReceipt = noteAuthority(w.P)?.contentMd ?? null
    const settleSpy = vi.spyOn(TextController.prototype as unknown as { settleWrite: (v: string, ok: boolean) => unknown }, 'settleWrite')
    const settleCallsBefore = settleSpy.mock.calls.length
    receiptHold.release()
    // 迟到回执：不记新权威行/回显/savedAt/错误；不继续逆写、不移栈（实库事实保留）
    expect(await undoing).toBe(false)
    expect(w.draft()?.saveFailed).toBe(false)
    // [回炉 B3] 过期结果不进 settleWrite(false)——控制器视图/timer 留给新代
    expect(settleSpy.mock.calls.slice(settleCallsBefore).some((call) => call[0] === S && call[1] === false)).toBe(false)
    settleSpy.mockRestore()
    expect(w.draft()?.savedAt).toBe(savedAtBeforeReceipt)
    expect(noteAuthority(w.P)?.contentMd ?? null).toBe(authorityBeforeReceipt)
    expect(evCount(w, 'request', 'reader.updateAnnotation', 'old')).toBe(0)
    expect([stackDepth(w.P), peekRedo(w.P)]).toEqual([1, null])
    await w.tick(IDLE_FLUSH_MS)
    // [回炉 B2] 全部在途排空后 in-flight 旗标复位（过期回执落定钩子，saving 不卡 true）
    expect(w.draft()?.saving).toBe(false)
    if (MODE === 'reader') {
      // 保留实库事实 S；旧代排队后继零 IPC；P 保留
      expect(w.dbNote()).toBe(S)
      expect(w.draft()?.pending).toBe(true)
      expect(evCount(w, 'request', 'notes.save', N)).toBe(0)
      expect(evCount(w, 'request', TOPIC_NOTE_CALL, N)).toBe(0)
      await w.tick(IDLE_FLUSH_MS)
      expect(evCount(w, 'request', 'notes.save', N)).toBe(0)
      expect(evCount(w, 'request', TOPIC_NOTE_CALL, N)).toBe(0)
      // 真实权威重读（读毕释放标记后 load）：导入冲突 N 留 P/U，idle 不自动覆盖
      finishNoteAuthorityRead(w.P, currentReaderAuthorityEpoch())
      await act(async () => { await useNotesStore.getState().load(w.P) })
      expect(w.draft()?.pending).toBe(true)
      expect(w.draft()?.structureConflict).toBe(true)
      await w.tick(IDLE_FLUSH_MS)
      expect(evCount(w, 'request', 'notes.save', N)).toBe(0)
      expect(evCount(w, 'request', TOPIC_NOTE_CALL, N)).toBe(0)
      // 显式定稿：N 落库
      expect(w.press({ key: 's', ctrlKey: true })).toBe(true)
      await w.tick(0)
      await w.tick(0)
      expect(w.dbNote()).toBe(N)
    } else {
      // off：迟到回执不结算（无回显/错误置位）；旧代后继沿普通链随后落 N
      expect(w.dbNote()).toBe(N)
      expect(w.draft()?.pending).toBe(false)
      expect(w.draft()?.saveFailed).toBe(false)
    }
  })
})
