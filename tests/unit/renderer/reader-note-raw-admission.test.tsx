// @vitest-environment jsdom
/**
 * [F-NOTESRAW-01 N1] 准入与无变化（差距 1）：首载未就绪/最新加载失败时总评键命令
 * （Ctrl+Z/Y/Shift+Z/Ctrl+S）在调用 undoEdit/redoEdit/finalizeActiveTab 之前拒绝且
 * 不漏给浏览器。[flw-C 2026-12-13 先读后写] 首读等待期不再接受新输入（取代 p1
 * 「等待期可输入」——plan-v2 §5 迁移格 1）：试输零效果，不产生正文、待写、U/修订
 * 和历史；成功读（含合法 null）才开放输入。无基线残稿只读保留（迁移格 2：可聚焦
 * 选取、合成试输零效果、操作层准入原样）。操作层入队前查准入、排队项起步复核；
 * ready clean 零总评预写不阻合法逆写；输入回原值（同 G、无在途前驱、权威行确已
 * 等于草稿）时命令起步清该修订 P、零等值写。
 * 真实 service/DB 世界见 tests/utils/reader-note-raw-world（gates=reader-note-raw-gates）。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, toastSpy } from '../../utils/api-client-mock'

const mocks = vi.hoisted(() => ({ notesGet: vi.fn(), notesSave: vi.fn(), updateAnnotation: vi.fn() }))
makeApiStub({ reader: { updateAnnotation: mocks.updateAnnotation }, notes: { get: mocks.notesGet, save: mocks.notesSave } })

import { blockLane, evCount, evOrder, openRawWorld, TOPIC_NOTE_CALL, type RawWorld } from '../../utils/reader-note-raw-world'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { beginNotesAuthorityRead, finishNoteAuthorityRead } from '../../../src/renderer/features/notes/notes-authority'
import { TextController } from '../../../src/renderer/features/reader/state/reader-text-controller'
import { peekTextUndo, textGeneration } from '../../../src/renderer/features/reader/state/reader-text-history'
import { bumpReaderAuthorityEpoch, currentReaderAuthorityEpoch } from '../../../src/renderer/shared/history/reader-history-backend'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'

const MODE = 'reader'
const A = 'A草稿'
let seq = 0
let w: RawWorld

beforeEach(async () => {
  vi.useFakeTimers()
  seq += 1
  w = await openRawWorld({
    mocks, paperId: `p-raw-adm-${seq}`, workspaceId: 'ws-raw-adm', mode: MODE, withAnnoStack: true
  })
})

afterEach(async () => {
  await w.dispose()
  vi.useRealTimers()
})

describe('F-NOTESRAW-01 N1 准入与无变化', () => {
  it('首载等待期拒绝总评键命令（不漏浏览器）；试输零效果；成功读（合法 null）开放后实字定稿恰一笔', async () => {
    let releaseGet!: () => void
    mocks.notesGet.mockImplementationOnce(() => new Promise<{ ok: true; data: null }>((resolve) => { releaseGet = () => resolve({ ok: true, data: null }) }))
    const undoSpy = vi.spyOn(TextController.prototype, 'undo')
    const redoSpy = vi.spyOn(TextController.prototype, 'redo')
    const flushSpy = vi.spyOn(TextController.prototype, 'flush')
    const tabBefore = useReaderStore.getState().tabs[w.P]
    const trialKey = { paperId: w.P, kind: 'paper-note' as const }
    const historyBefore = [textGeneration(trialKey), peekTextUndo(trialKey)]
    w.mount()
    await w.tick(0)
    // 未就绪（首载在途）：入口拒绝、preventDefault 不漏浏览器；
    // [flw-C 先读后写] 等待期试输零效果：不产生正文、待写、U/修订和历史
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(false)
    w.typeInto('抢跑输入')
    expect(w.body().value).toBe('')
    expect(w.draft()).toBeNull()
    const tabAfterType = useReaderStore.getState().tabs[w.P]
    expect([tabAfterType?.unfinalized, tabAfterType?.editRevision]).toEqual([tabBefore?.unfinalized, tabBefore?.editRevision])
    // 文本历史直断（r2-F1 冻结合同「历史不变」——零历史项跟随试输）
    expect([textGeneration(trialKey), peekTextUndo(trialKey)]).toEqual(historyBefore)
    for (const init of [{ key: 'z', ctrlKey: true }, { key: 'y', ctrlKey: true }, { key: 'z', ctrlKey: true, shiftKey: true }, { key: 's', ctrlKey: true }]) {
      expect(w.press(init)).toBe(true)
    }
    await w.tick(0)
    expect([undoSpy.mock.calls.length, redoSpy.mock.calls.length, flushSpy.mock.calls.length]).toEqual([0, 0, 0])
    expect(evCount(w, 'request', 'notes.save', '')).toBe(0)
    expect(evCount(w, 'request', TOPIC_NOTE_CALL, '')).toBe(0)
    // 成功读（合法 null）恢复准入并开放输入；空库=合法缺行净稿起步
    releaseGet()
    await w.tick(0)
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(true)
    w.typeInto('实字草稿')
    expect([w.draft()?.pending, w.draft()?.contentMd]).toEqual([true, '实字草稿'])
    // 阳性对照：就绪后 Ctrl+S 定稿把实字落库（恰一笔；跨 idle 无重复）
    expect(w.press({ key: 's', ctrlKey: true })).toBe(true)
    await w.tick(0)
    await w.tick(IDLE_FLUSH_MS)
    expect(evCount(w, 'committed', TOPIC_NOTE_CALL, '实字草稿')).toBe(1)
    expect(w.dbNote()).toBe('实字草稿')
    expect(w.draft()?.pending).toBe(false)
  })

  it('最新加载失败拒绝准入；只读重试成功（含合法 null）恢复', async () => {
    mocks.notesGet.mockRejectedValueOnce(new Error('加载失败'))
    w.mount()
    await w.tick(0)
    await w.tick(0)
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(false)
    expect(w.body().disabled).toBe(true)
    expect(document.body.textContent).toContain('笔记加载失败')
    // 面板重试钮＝只读重试：成功读（合法 null）恢复准入与输入
    const retry = document.body.querySelector('button[aria-label="重试"]') as HTMLButtonElement
    expect(retry).not.toBeNull()
    await act(async () => { retry.click(); await Promise.resolve() })
    await w.tick(0)
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(true)
    expect(w.body().disabled).toBe(false)
  })

  it('无基线残稿只读门（plan-v2 §5 迁移格 2）：readOnly 非禁用、可聚焦选取、试输零效果；操作层准入原样；释放读取残稿未丢', async () => {
    let releaseGet!: () => void
    mocks.notesGet.mockImplementationOnce(() => new Promise<{ ok: true; data: null }>((resolve) => { releaseGet = () => resolve({ ok: true, data: null }) }))
    // 挂载前经 store edit 预置本篇未落库稿（同会话残稿——非跨进程恢复）
    useNotesStore.getState().edit(w.P, { contentMd: '残稿原文' })
    const prepareSpy = vi.spyOn(TextController.prototype, 'flushPendingRaw')
    w.mount()
    await w.tick(0)
    // 无 L、未就绪、待写为真、原稿可见
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(false)
    const draftBefore = w.draft()
    expect([draftBefore?.pending, draftBefore?.contentMd]).toEqual([true, '残稿原文'])
    expect(w.body().value).toBe('残稿原文')
    // r2-F1 四面：只读保留（readOnly=true、disabled=false），实际聚焦并选取原文
    expect(w.body().readOnly).toBe(true)
    expect(w.body().disabled).toBe(false)
    w.body().focus()
    expect(document.activeElement).toBe(w.body())
    w.body().setSelectionRange(0, 2)
    // 选取位置直断（选取失败可红——不只值前缀巧合）
    expect([w.body().selectionStart, w.body().selectionEnd]).toEqual([0, 2])
    expect(w.body().value.slice(0, 2)).toBe('残稿')
    // 合成试输穿透只读属性（夹具不跳过只读）：断试输零效果——框内、store 草稿、
    // U、编辑修订、文本历史全同试输前（r2-F1 冻结合同「正文 P/U 修订历史不变」）
    const residualKey = { paperId: w.P, kind: 'paper-note' as const }
    const residualBefore = {
      unfinalized: useReaderStore.getState().tabs[w.P]?.unfinalized,
      revision: useReaderStore.getState().tabs[w.P]?.editRevision,
      history: [textGeneration(residualKey), peekTextUndo(residualKey)]
    }
    w.typeInto('异文试输')
    expect(w.body().value).toBe('残稿原文')
    expect(w.draft()).toEqual(draftBefore)
    expect(useReaderStore.getState().tabs[w.P]?.unfinalized).toBe(residualBefore.unfinalized)
    expect(useReaderStore.getState().tabs[w.P]?.editRevision).toBe(residualBefore.revision)
    expect([textGeneration(residualKey), peekTextUndo(residualKey)]).toEqual(residualBefore.history)
    // 再触发操作：操作层准入原样（undo=false、laneDepth=0、prepare=0、零请求、零提示增量）
    const toastBefore = toastSpy.mock.calls.length
    expect(await w.undoOp()).toBe(false)
    expect(w.laneDepth()).toBe(0)
    expect(prepareSpy.mock.calls.length).toBe(0)
    expect(w.events.filter((e) => e.phase === 'request')).toEqual([])
    expect(toastSpy.mock.calls.length).toBe(toastBefore)
    // 释放读取：合并保护保用户字段——残稿未丢
    releaseGet()
    await w.tick(0)
    expect([w.draft()?.pending, w.draft()?.contentMd]).toEqual([true, '残稿原文'])
  })

  it('排队项起步复核：opChains 排队期间宿主失就绪，轮到时拒且不提交打开单元', async () => {
    w.mount()
    await w.tick(0)
    w.typeInto('排队草稿')
    const prepareSpy = vi.spyOn(TextController.prototype, 'flushPendingRaw')
    const releaseBlocker = await blockLane(w.P)
    // #1 起步（就绪时准入通过：prepare 已捕获、链任务占 lane）；随后补输入 N 使宿主
    // 修订前进（#1 的裸预写按起步凭据结算保留 P）；#2 排队 opChains
    const undoing1 = w.undoOp()
    await w.tick(0)
    expect(prepareSpy.mock.calls.length).toBe(1)
    w.typeInto('排队期新输入')
    const undoing2 = w.undoOp()
    await w.tick(0)
    // 排队期间经真实 load 失败失就绪（非迟到）
    mocks.notesGet.mockRejectedValueOnce(new Error('reload failed'))
    await act(async () => { await expect(useNotesStore.getState().load(w.P)).rejects.toThrow() })
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(false)
    releaseBlocker()
    // #1 按起步时凭据正常完成；#2 起步复核拒绝——零 prepare、零建复合任务、零 IPC
    expect(await undoing1).toBe(true)
    expect(await undoing2).toBe(false)
    expect(prepareSpy.mock.calls.length).toBe(1)
    expect(w.draft()?.pending).toBe(true)
    expect(w.events.filter((e) => e.call === 'reader.updateAnnotation' && e.phase === 'request').length).toBe(1)
    expect(evCount(w, 'committed', TOPIC_NOTE_CALL, '排队草稿')).toBe(1)
    expect(evCount(w, 'request', 'notes.save', '排队期新输入')).toBe(0)
    expect(evCount(w, 'request', TOPIC_NOTE_CALL, '排队期新输入')).toBe(0)
  })

  it('B5 换代权威读期间等值清被抑制：旧权威行不提前清 P，冲突草稿保留', async () => {
    w.mount()
    await w.tick(0)
    w.typeInto(A)
    await w.tick(IDLE_FLUSH_MS)
    expect([w.dbNote(), w.draft()?.pending]).toEqual([A, false])
    // 换代（配对权威读——读进行中写门封锁）；服务器换代行 C 带外直写
    bumpReaderAuthorityEpoch()
    beginNotesAuthorityRead([w.P], currentReaderAuthorityEpoch())
    w.repos.notes.upsert({ paperId: w.P, contentMd: 'C换代行' })
    // 本地回改到旧权威同字 A：pendingEdit 置位、内容=旧权威行内容
    w.typeInto('X中转')
    w.typeInto(A)
    expect([w.draft()?.pending, w.draft()?.contentMd]).toEqual([true, A])
    // 权威读完成（标记清除；行仍为旧 G 的 A——未真实重读）→命令起步：
    // 等值清须因「权威行非当前 G」被抑制（当前树按正文等值清 P→红）
    finishNoteAuthorityRead(w.P, currentReaderAuthorityEpoch())
    expect(await w.undoOp()).toBe(true)
    expect(w.draft()?.pending).toBe(true)
    // 真实权威重读（读到 C）→load 合并：冲突草稿保留（不把本地回改当 clean 采用新服务器值）
    await act(async () => { await useNotesStore.getState().load(w.P) })
    // 合并保留本地回改（off 无结构冲突标记；reader 标记冲突门）
    expect([w.draft()?.pending, w.draft()?.contentMd]).toEqual([true, A])
    if (MODE === 'reader') expect(w.draft()?.structureConflict).toBe(true)
  })

  it('ready clean：无待写总评的操作零总评预写、合法逆写照常执行', async () => {
    w.mount()
    await w.tick(0)
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(true)
    expect(await w.undoOp()).toBe(true)
    expect(evOrder(w, 'committed')).toEqual(['reader.updateAnnotation(old)'])
    expect(evCount(w, 'request', 'notes.save', '')).toBe(0)
    expect(evCount(w, 'request', TOPIC_NOTE_CALL, '')).toBe(0)
    expect(w.dbAnno()).toBe('old')
    expect(w.draft()?.pending).toBe(false)
  })

  it('输入回原值且无有效单元：命令起步按已落库回显清该修订 P、零等值写', async () => {
    w.mount()
    await w.tick(0)
    w.typeInto(A)
    await w.tick(IDLE_FLUSH_MS)
    expect(evCount(w, 'committed', TOPIC_NOTE_CALL, A)).toBe(1)
    w.typeInto('B草稿')
    w.typeInto(A)
    expect(w.draft()?.pending).toBe(true)
    expect(w.draft()?.savedAt).not.toBeNull()
    const savedAtBefore = w.draft()?.savedAt
    // 操作层命令起步（captureRawWriteStart）：同 G、无在途前驱、权威行=A=草稿 → 清 P
    expect(await w.undoOp()).toBe(true)
    expect(w.draft()?.pending).toBe(false)
    expect(w.draft()?.contentMd).toBe(A)
    expect(w.draft()?.savedAt).toBe(savedAtBefore)
    // 零等值写：全程只有 idle 落库 A 一笔物理写（[02b] 正向=topic；逆写面 notes.save 零请求）
    expect(evCount(w, 'request', TOPIC_NOTE_CALL, '')).toBe(1)
    expect(evCount(w, 'request', 'notes.save', '')).toBe(0)
    expect(evOrder(w, 'committed')).toEqual([`${TOPIC_NOTE_CALL}(${A})`, 'reader.updateAnnotation(old)'])
    expect(w.dbNote()).toBe(A)
  })
})
