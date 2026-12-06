// @vitest-environment jsdom
/**
 * [F-NOTESRAW-01 N1] 准入与无变化（差距 1）：首载未就绪/最新加载失败时总评键命令
 * （Ctrl+Z/Y/Shift+Z/Ctrl+S）在调用 undoEdit/redoEdit/finalizeActiveTab 之前拒绝且
 * 不漏给浏览器；等待期输入照常保 P/U 并经合并保护；成功读（含合法 null）恢复准入。
 * 操作层入队前查准入、排队项起步复核；ready clean 零总评预写不阻合法逆写；输入回
 * 原值（同 G、无在途前驱、权威行确已等于草稿）时命令起步清该修订 P、零等值写。
 * 真实 service/DB 世界见 tests/utils/reader-note-raw-world（gates=reader-note-raw-gates）。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, toastSpy } from '../../utils/api-client-mock'

const mocks = vi.hoisted(() => ({ notesGet: vi.fn(), notesSave: vi.fn(), updateAnnotation: vi.fn() }))
makeApiStub({ reader: { updateAnnotation: mocks.updateAnnotation }, notes: { get: mocks.notesGet, save: mocks.notesSave } })

import { blockLane, evCount, evOrder, openRawWorld, type RawWorld } from '../../utils/reader-note-raw-world'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { beginNotesAuthorityRead, finishNoteAuthorityRead } from '../../../src/renderer/features/notes/notes-authority'
import { TextController } from '../../../src/renderer/features/reader/state/reader-text-controller'
import { bumpReaderAuthorityEpoch, currentReaderAuthorityEpoch } from '../../../src/renderer/shared/history/reader-history-backend'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'

const MODE = process.env.SYNAPSE_TEST_UNDO_ROLLOUT === 'reader' ? 'reader' : 'off'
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
  it('首载等待期拒绝总评键命令（不漏浏览器）；成功读恢复准入并保等待期输入', async () => {
    let releaseGet!: () => void
    mocks.notesGet.mockImplementationOnce(() => new Promise<{ ok: true; data: null }>((resolve) => { releaseGet = () => resolve({ ok: true, data: null }) }))
    const undoSpy = vi.spyOn(TextController.prototype, 'undo')
    const redoSpy = vi.spyOn(TextController.prototype, 'redo')
    const flushSpy = vi.spyOn(TextController.prototype, 'flush')
    w.mount()
    await w.tick(0)
    // 未就绪（首载在途）：入口拒绝、preventDefault 不漏浏览器；等待期输入照常保 P
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(false)
    w.typeInto('等待期输入')
    expect([w.draft()?.pending, w.draft()?.contentMd]).toEqual([true, '等待期输入'])
    for (const init of [{ key: 'z', ctrlKey: true }, { key: 'y', ctrlKey: true }, { key: 'z', ctrlKey: true, shiftKey: true }, { key: 's', ctrlKey: true }]) {
      expect(w.press(init)).toBe(true)
    }
    await w.tick(0)
    expect([undoSpy.mock.calls.length, redoSpy.mock.calls.length, flushSpy.mock.calls.length]).toEqual([0, 0, 0])
    expect(evCount(w, 'request', 'notes.save', '')).toBe(0)
    // 成功读（合法 null）恢复准入；等待期输入经合并保护仍在
    releaseGet()
    await w.tick(0)
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(true)
    expect(w.draft()?.contentMd).toBe('等待期输入')
    // 阳性对照：就绪后 Ctrl+S 定稿把等待期输入落库（reader 档合并态带结构门，定稿可写）
    expect(w.press({ key: 's', ctrlKey: true })).toBe(true)
    await w.tick(0)
    await w.tick(IDLE_FLUSH_MS)
    expect(evCount(w, 'committed', 'notes.save', '等待期输入')).toBe(1)
    expect(w.dbNote()).toBe('等待期输入')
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

  it('操作层入队前准入：本篇挂载总评有待写且未就绪即拒（零入链零 prepare 零 IPC 零 toast）', async () => {
    let releaseGet!: () => void
    mocks.notesGet.mockImplementationOnce(() => new Promise<{ ok: true; data: null }>((resolve) => { releaseGet = () => resolve({ ok: true, data: null }) }))
    const prepareSpy = vi.spyOn(TextController.prototype, 'flushPendingRaw')
    w.mount()
    await w.tick(0)
    w.typeInto('未就绪草稿')
    const toastBefore = toastSpy.mock.calls.length
    expect(await w.undoOp()).toBe(false)
    expect(w.laneDepth()).toBe(0)
    expect(prepareSpy.mock.calls.length).toBe(0)
    expect(w.events.filter((e) => e.phase === 'request')).toEqual([])
    expect(toastSpy.mock.calls.length).toBe(toastBefore)
    releaseGet()
    await w.tick(0)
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
    expect(evCount(w, 'committed', 'notes.save', '排队草稿')).toBe(1)
    expect(evCount(w, 'request', 'notes.save', '排队期新输入')).toBe(0)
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
    expect(w.dbAnno()).toBe('old')
    expect(w.draft()?.pending).toBe(false)
  })

  it('输入回原值且无有效单元：命令起步按已落库回显清该修订 P、零等值写', async () => {
    w.mount()
    await w.tick(0)
    w.typeInto(A)
    await w.tick(IDLE_FLUSH_MS)
    expect(evCount(w, 'committed', 'notes.save', A)).toBe(1)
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
    expect(evCount(w, 'request', 'notes.save', '')).toBe(1)
    expect(evOrder(w, 'committed')).toEqual([`notes.save(${A})`, 'reader.updateAnnotation(old)'])
    expect(w.dbNote()).toBe(A)
  })
})
