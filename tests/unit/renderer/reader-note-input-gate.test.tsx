// @vitest-environment jsdom
/**
 * [flw-C 2026-12-13 先读后写] 总评输入门 8 格（plan-v2 §5 第 122、124 段逐格合同；
 * 真实 service/DB 世界=reader-note-raw-world，夹具合成事件不因只读跳过）：
 * 1 非空原文未准入：试输/粘贴/组词起止零效果；成功读开放后正常起笔
 * 2 已有 L 后普通失败：有稿只读复制；扣重试在途不可写；实读成功才恢复
 * 3 换篇旧成败：旧篇迟到结算不解锁、不报错新篇；新篇实读成功才开放
 * 4 已有 L 残稿重读在途仍可编（r2-F1 正向对照）：续写采纳、待写保留、读回不回退
 * 5 权威接管读到缺行：结算即开放；迟到旧普通读不撤就绪
 * 6 尚无 L 而权威读失败：现有失败/重试位置提示；重试只读到真成功；不自动循环
 * 7 前置 annotations 失败未读到 notes：released 保只读并给重读入口，不报读失败
 * 8 组词中同篇重读返回（r2-F2 三时序）：失败不中途硬禁；成功读回按实际输入两分支
 * 9 换篇失组（B1 回炉 2026-12-13）：A 组词中切 B——B 首读正文即时落地；A 迟到
 *   尾事件（input/paste/compositionend）一律丢弃零写入
 * 10 换篇失组·组身份（B1-r2 回炉 2026-12-13）：A 延后账不得经 B 新组消费——
 *   A 尾事件永不到达、B 开新组收场后 A 旧值不串显为 B 可见稿
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, toastSpy } from '../../utils/api-client-mock'

const mocks = vi.hoisted(() => ({
  notesGet: vi.fn(),
  notesSave: vi.fn(),
  updateAnnotation: vi.fn(),
  listAnnotations: vi.fn()
}))
makeApiStub({
  reader: { updateAnnotation: mocks.updateAnnotation, listAnnotations: mocks.listAnnotations },
  notes: { get: mocks.notesGet, save: mocks.notesSave }
})

import { evCount, openRawWorld, TOPIC_NOTE_CALL, type RawWorld } from '../../utils/reader-note-raw-world'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { beginNotesAuthorityRead } from '../../../src/renderer/features/notes/notes-authority'
import { loadAuthoritativeNote } from '../../../src/renderer/features/notes/notes-authoritative-load'
import { reconcileReaderStructure } from '../../../src/renderer/features/reader/state/reader-structure-reconcile'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { TextController } from '../../../src/renderer/features/reader/state/reader-text-controller'
import { peekTextUndo, textGeneration } from '../../../src/renderer/features/reader/state/reader-text-history'
import { TextUnitMachine } from '../../../src/renderer/features/reader/state/reader-text-unit'
import { bumpReaderAuthorityEpoch, currentReaderAuthorityEpoch } from '../../../src/renderer/shared/history/reader-history-backend'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'

/** 读剧本：按次序消费（held=扣住返回 release；fail=拒绝；open=放行空行/null） */
type Step = 'held' | 'fail' | 'open'

function scriptNotesGet(w: RawWorld, script: Step[]): { release(v?: unknown): void } {
  let release!: (v?: unknown) => void
  mocks.notesGet.mockImplementation(async (request: { paperId: string }) => {
    if (request.paperId !== w.P) return { ok: true as const, data: null }
    const step = script.shift() ?? 'open'
    if (step === 'held') {
      return new Promise<unknown>((resolve) => {
        release = (v) => resolve(v ?? { ok: true as const, data: null })
      })
    }
    if (step === 'fail') throw new Error('总评读失败（剧本注入）')
    return { ok: true as const, data: w.repos.notes.findByPaper(request.paperId) }
  })
  return { release: (v) => release(v) }
}

const compositionEvent = (type: 'compositionstart' | 'compositionend'): CompositionEvent =>
  new CompositionEvent(type, { bubbles: true })

let seq = 0
let w: RawWorld

beforeEach(async () => {
  vi.useFakeTimers()
  seq += 1
  w = await openRawWorld({
    mocks, paperId: `p-gate-${seq}`, workspaceId: 'ws-note-gate', mode: 'reader', withAnnoStack: false
  })
})

afterEach(async () => {
  await w.dispose()
  vi.useRealTimers()
})

describe('flw-C 先读后写：总评输入门', () => {
  it('1 非空原文未准入：试输/粘贴/组词起止零效果；成功读开放后正常起笔', async () => {
    const row = w.repos.notes.upsert({ paperId: w.P, contentMd: '库中原文' })
    const gate = scriptNotesGet(w, ['held'])
    w.mount()
    await w.tick(0)
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(false)
    expect(w.body().readOnly).toBe(true)
    expect(w.body().disabled).toBe(false)
    // 试输零效果（合成事件穿透只读属性——夹具不跳过）
    w.typeInto('抢跑输入')
    expect(w.body().value).toBe('')
    expect(w.draft()).toBeNull()
    // 粘贴标志与组词起止共用一套许可：未准入一律丢弃
    const el = w.body()
    act(() => { el.dispatchEvent(new Event('paste', { bubbles: true, cancelable: true })) })
    act(() => { el.dispatchEvent(compositionEvent('compositionstart')) })
    act(() => { el.dispatchEvent(compositionEvent('compositionend')) })
    expect(w.draft()).toBeNull()
    expect(evCount(w, 'request', 'notes.save', '')).toBe(0)
    expect(evCount(w, 'request', TOPIC_NOTE_CALL, '')).toBe(0)
    // 释放读取：库中原文落地、开放输入；正常起笔（组词泄漏会吞 idle 落库→此断言判红）
    gate.release({ ok: true as const, data: row })
    await w.tick(0)
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(true)
    expect(w.body().readOnly).toBe(false)
    expect(w.body().value).toBe('库中原文')
    w.typeInto('库中原文续')
    await w.tick(IDLE_FLUSH_MS)
    expect(w.dbNote()).toBe('库中原文续')
    expect(w.draft()?.pending).toBe(false)
  })

  it('2 已有 L 后普通失败：有稿只读复制；扣重试在途不可写；实读成功才恢复', async () => {
    const row = w.repos.notes.upsert({ paperId: w.P, contentMd: '已读正文' })
    w.mount()
    await w.tick(0)
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(true)
    // 重挂：新一轮普通读失败（已有 L 不免疫最新失败）
    mocks.notesGet.mockRejectedValueOnce(new Error('复读失败'))
    w.unmount()
    w.mount()
    await w.tick(0)
    await w.tick(0)
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(false)
    expect(w.body().value).toBe('已读正文')
    expect(w.body().readOnly).toBe(true)
    expect(w.body().disabled).toBe(false)
    expect(document.body.textContent).toContain('笔记加载失败')
    // 扣重试：在途仍不可新写入文本，已有 L 也不因点重试假就绪
    const gate = scriptNotesGet(w, ['held'])
    const retry = document.body.querySelector('button[aria-label="重试"]') as HTMLButtonElement | null
    expect(retry).not.toBeNull()
    await act(async () => { retry?.click(); await Promise.resolve() })
    await w.tick(0)
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(false)
    w.typeInto('重试期抢跑')
    expect(w.body().value).toBe('已读正文')
    expect(w.draft()?.contentMd).toBe('已读正文')
    // 最新实读成功才恢复
    gate.release({ ok: true as const, data: row })
    await w.tick(0)
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(true)
    expect(w.body().readOnly).toBe(false)
    expect(w.body().value).toBe('已读正文')
  })

  it('3 换篇旧成败：旧篇迟到结算不解锁、不报错新篇；新篇实读成功才开放', async () => {
    const p2 = 'p2-gate-c3'
    await w.dispose()
    w = await openRawWorld({
      mocks, paperId: `p-gate-c3-${seq}`, workspaceId: 'ws-note-gate', mode: 'reader',
      withAnnoStack: false, extraPapers: [p2]
    })
    const held = new Map<string, (v: unknown) => void>()
    mocks.notesGet.mockImplementation(async (request: { paperId: string }) => {
      return new Promise((resolve) => { held.set(request.paperId, resolve) })
    })
    w.mount()
    await w.tick(0)
    // 换入新篇（旧篇读在途扣住）
    act(() => { useReaderStore.setState({ activeId: p2 }) })
    await w.tick(0)
    expect(useNotesStore.getState().notesRawReady(p2)).toBe(false)
    // 旧篇迟到成功：自身就绪，但不解锁、不报错新篇
    const toastBefore = toastSpy.mock.calls.length
    held.get(w.P)!({ ok: true as const, data: null })
    await w.tick(0)
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(true)
    expect(useNotesStore.getState().notesRawReady(p2)).toBe(false)
    expect(w.body().value).toBe('')
    expect(w.body().readOnly).toBe(true)
    expect(toastSpy.mock.calls.length).toBe(toastBefore)
    // 新篇试输仍被拒（抢跑不入账）
    w.typeInto('新篇抢跑')
    expect(useNotesStore.getState().noteByPaper[p2]).toBeUndefined()
    // 旧篇再发一轮迟到失败（面板已离场——现值丢弃）：新篇仍不受扰
    act(() => { useReaderStore.setState({ activeId: w.P }) })
    await w.tick(0)
    act(() => { useReaderStore.setState({ activeId: p2 }) })
    await w.tick(0)
    const toastAfterSwitch = toastSpy.mock.calls.length
    held.get(w.P)!({ ok: false as const, error: { code: 'E_NOTES', message: '旧篇迟到失败' } })
    await w.tick(0)
    expect(useNotesStore.getState().notesRawReady(p2)).toBe(false)
    expect(toastSpy.mock.calls.length).toBe(toastAfterSwitch)
    // 新篇自己的读成功才开放
    held.get(p2)!({ ok: true as const, data: null })
    await w.tick(0)
    expect(useNotesStore.getState().notesRawReady(p2)).toBe(true)
    w.typeInto('新篇实字')
    expect(useNotesStore.getState().noteByPaper[p2]?.contentMd).toBe('新篇实字')
  })

  it('4 已有 L 残稿重读在途仍可编：续写采纳、待写保留、释放读后不回退', async () => {
    w.repos.notes.upsert({ paperId: w.P, contentMd: '基线正文' })
    w.mount()
    await w.tick(0)
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(true)
    w.typeInto('基线正文待写')
    expect([w.draft()?.pending, w.draft()?.contentMd]).toEqual([true, '基线正文待写'])
    // 带待写卸载（离场收口写落定）→ 重挂 → 扣住普通重读
    w.unmount()
    await w.tick(0)
    const gate = scriptNotesGet(w, ['held'])
    w.mount()
    await w.tick(0)
    // 原稿仍在、框非只读非禁用——重读在途即可续写
    expect(w.body().value).toBe('基线正文待写')
    expect(w.body().readOnly).toBe(false)
    expect(w.body().disabled).toBe(false)
    const revisionBefore = useReaderStore.getState().tabs[w.P]?.editRevision
    w.typeInto('基线正文待写续')
    expect([w.draft()?.pending, w.draft()?.contentMd]).toEqual([true, '基线正文待写续'])
    // 修订推进（U/编辑修订随续写前进——非冻结窗内静默吞输入）
    expect((useReaderStore.getState().tabs[w.P]?.editRevision ?? 0)).toBeGreaterThan(revisionBefore ?? 0)
    // 释放读（服务器仍为收口写后的行）：合并保本地新正文——不回退
    gate.release({ ok: true as const, data: w.repos.notes.findByPaper(w.P) })
    await w.tick(0)
    expect([w.draft()?.pending, w.draft()?.contentMd]).toEqual([true, '基线正文待写续'])
    expect(w.body().value).toBe('基线正文待写续')
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(true)
  })

  it('5 权威接管读到缺行：结算即开放；迟到旧普通读不撤就绪不误报', async () => {
    let ordinaryHeld = true
    let releaseOrdinary!: (v: unknown) => void
    mocks.notesGet.mockImplementation(async (request: { paperId: string }) => {
      if (request.paperId === w.P && ordinaryHeld) {
        return new Promise((resolve) => { releaseOrdinary = resolve })
      }
      return { ok: true as const, data: null }
    })
    w.mount()
    await w.tick(0)
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(false)
    expect(w.body().readOnly).toBe(true)
    // 权威请求接管首次读（结构事件代际＋begin 冻结）
    ordinaryHeld = false
    bumpReaderAuthorityEpoch()
    beginNotesAuthorityRead([w.P], currentReaderAuthorityEpoch())
    await act(async () => { await loadAuthoritativeNote(w.P) })
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(true)
    expect(w.body().readOnly).toBe(false)
    w.typeInto('接管后实字')
    expect([w.draft()?.pending, w.draft()?.contentMd]).toEqual([true, '接管后实字'])
    // 迟到旧普通读（旧代）：不撤就绪、不误报、不清正文
    releaseOrdinary({ ok: true as const, data: null })
    await w.tick(0)
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(true)
    expect([w.draft()?.pending, w.draft()?.contentMd]).toEqual([true, '接管后实字'])
    await w.tick(IDLE_FLUSH_MS)
    expect(w.dbNote()).toBe('接管后实字')
    expect(evCount(w, 'committed', TOPIC_NOTE_CALL, '接管后实字')).toBe(1)
  })

  it('6 尚无 L 而权威读失败：现有失败/重试位置提示；重试在途不可写、实读成功才恢复；不自动循环', async () => {
    const gate = scriptNotesGet(w, ['held', 'fail', 'held'])
    w.mount()
    await w.tick(0)
    // 权威读接管（失败路）：非迟到失败
    bumpReaderAuthorityEpoch()
    beginNotesAuthorityRead([w.P], currentReaderAuthorityEpoch())
    await act(async () => { await expect(loadAuthoritativeNote(w.P)).rejects.toThrow() })
    // 现有失败/重试位置提示；无稿失败保持只读聚焦面（不禁用）
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(false)
    expect(document.body.textContent).toContain('笔记加载失败')
    expect(w.body().readOnly).toBe(true)
    expect(w.body().disabled).toBe(false)
    // 重试（普通读）扣住：在途不可写、不假就绪
    const retry = document.body.querySelector('button[aria-label="重试"]') as HTMLButtonElement | null
    expect(retry).not.toBeNull()
    await act(async () => { retry?.click(); await Promise.resolve() })
    await w.tick(0)
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(false)
    w.typeInto('重试在途抢跑')
    expect(w.body().value).toBe('')
    expect(w.draft()).toBeNull()
    // 实读成功才恢复；不自动循环（读次数=剧本消费数，无重试风暴）
    gate.release({ ok: true as const, data: null })
    await w.tick(0)
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(true)
    expect(w.body().readOnly).toBe(false)
    expect(mocks.notesGet).toHaveBeenCalledTimes(3)
    w.typeInto('重读后实字')
    expect(w.draft()?.contentMd).toBe('重读后实字')
  })

  it('7 前置 annotations 失败未读到 notes：released 保只读并给重读入口，不报读失败不报写失败', async () => {
    scriptNotesGet(w, ['held', 'open'])
    mocks.listAnnotations.mockRejectedValueOnce(new Error('annotations 前置失败'))
    w.mount()
    await w.tick(0)
    // 结构事件权威和解：annotations 前置失败 → notes 根本未读 → finally 同代释放
    await act(async () => { await expect(reconcileReaderStructure()).rejects.toThrow() })
    // 未读到 notes：无 L 未就绪；released 只给重读入口，不报读失败/写失败
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(false)
    expect(w.body().readOnly).toBe(true)
    expect(w.body().disabled).toBe(false)
    expect(document.body.textContent).not.toContain('笔记加载失败')
    expect(document.body.textContent).not.toContain('保存失败')
    expect(document.body.querySelector('button[aria-label="重试"]')).not.toBeNull()
    // 重读（普通读）成功才开放
    const retry = document.body.querySelector('button[aria-label="重试"]') as HTMLButtonElement | null
    expect(retry).not.toBeNull()
    await act(async () => { retry?.click(); await Promise.resolve() })
    await w.tick(0)
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(true)
    expect(w.body().readOnly).toBe(false)
    w.typeInto('重读开放实字')
    expect([w.draft()?.pending, w.draft()?.contentMd]).toEqual([true, '重读开放实字'])
  })

  it('8 组词中同篇重读返回：失败不中途硬禁；成功读回按实际输入两分支（r2-F2）', async () => {
    const resetSpy = vi.spyOn(TextUnitMachine.prototype, 'reset')
    const syncSpy = vi.spyOn(TextController.prototype, 'syncExternal')
    w.mount()
    await w.tick(0)
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(true)
    const el = w.body()

    // ── 时序 A：组词中普通重读失败——结束前不硬禁、不复位；结束才应用失准入 ──
    act(() => { el.dispatchEvent(compositionEvent('compositionstart')) })
    resetSpy.mockClear(); syncSpy.mockClear()
    w.typeInto('组词字')
    expect(w.body().value).toBe('组词字')
    mocks.notesGet.mockRejectedValueOnce(new Error('组词中重读失败'))
    await act(async () => { await expect(useNotesStore.getState().load(w.P)).rejects.toThrow() })
    expect(w.body().readOnly).toBe(false)
    expect(w.body().disabled).toBe(false)
    expect(w.body().value).toBe('组词字')
    expect(resetSpy.mock.calls.length).toBe(0)
    expect(syncSpy.mock.calls.length).toBe(0)
    act(() => { el.dispatchEvent(compositionEvent('compositionend')) })
    expect(w.body().readOnly).toBe(true)
    expect(w.body().value).toBe('组词字')
    expect([w.draft()?.pending, w.draft()?.contentMd]).toEqual([true, '组词字'])
    // 空闲落库清段（下一段干净起步）：失败态实字仍可自动写（F 不是全域写门）
    await w.tick(IDLE_FLUSH_MS)
    expect(w.draft()?.pending).toBe(false)

    // ── 时序 B：组词中成功读回外部正文、尚无实际输入——结束后才采用读回原文 ──
    const rowB = w.repos.notes.upsert({ paperId: w.P, contentMd: '外部原文B' })
    mocks.notesGet.mockResolvedValueOnce({ ok: true as const, data: rowB })
    await act(async () => { await useNotesStore.getState().load(w.P) })
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(true)
    expect(w.body().value).toBe('外部原文B')
    act(() => { el.dispatchEvent(compositionEvent('compositionstart')) })
    resetSpy.mockClear(); syncSpy.mockClear()
    mocks.notesGet.mockResolvedValueOnce({ ok: true as const, data: { ...rowB, contentMd: '外部原文C', updatedAt: `${rowB.updatedAt}c` } })
    await act(async () => { await useNotesStore.getState().load(w.P) })
    // 结束前：不切只读/禁用、受控值不被回填复位（syncExternal/machine.reset 零调用）
    expect(w.body().readOnly).toBe(false)
    expect(w.body().disabled).toBe(false)
    expect(w.body().value).toBe('外部原文B')
    expect(resetSpy.mock.calls.length).toBe(0)
    expect(syncSpy.mock.calls.length).toBe(0)
    act(() => { el.dispatchEvent(compositionEvent('compositionend')) })
    expect(w.body().value).toBe('外部原文C')
    expect(w.body().readOnly).toBe(false)
    expect([w.draft()?.pending, w.draft()?.contentMd]).toEqual([false, '外部原文C'])

    // ── 时序 C：组词中成功读回、已有实际输入——保本地终值与待写，不用原文覆盖 ──
    act(() => { el.dispatchEvent(compositionEvent('compositionstart')) })
    resetSpy.mockClear(); syncSpy.mockClear()
    w.typeInto('外部原文C组')
    expect(w.body().value).toBe('外部原文C组')
    const rowD = w.repos.notes.upsert({ paperId: w.P, contentMd: '外部原文D' })
    mocks.notesGet.mockResolvedValueOnce({ ok: true as const, data: rowD })
    await act(async () => { await useNotesStore.getState().load(w.P) })
    expect(w.body().readOnly).toBe(false)
    expect(w.body().value).toBe('外部原文C组')
    expect(resetSpy.mock.calls.length).toBe(0)
    act(() => { el.dispatchEvent(compositionEvent('compositionend')) })
    expect(w.body().value).toBe('外部原文C组')
    expect([w.draft()?.pending, w.draft()?.contentMd]).toEqual([true, '外部原文C组'])
  })

  it('9 换篇失组（B1 回炉）：A 组词中切 B——B 首读正文即时落地；A 迟到尾事件零写入', async () => {
    const p2 = 'p2-gate-b1'
    await w.dispose()
    w = await openRawWorld({
      mocks, paperId: `p-gate-b1-${seq}`, workspaceId: 'ws-note-gate', mode: 'reader',
      withAnnoStack: false, extraPapers: [p2]
    })
    // B：从未读过、库中有非空总评
    w.repos.notes.upsert({ paperId: p2, contentMd: 'B篇库中原文' })
    // A 首读成功 → 就绪起组词（有实际输入）
    w.mount()
    await w.tick(0)
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(true)
    act(() => { w.body().dispatchEvent(compositionEvent('compositionstart')) })
    w.typeInto('A组词字')
    expect(w.body().value).toBe('A组词字')
    // 切到 B：首读成功、正文经外部值同步落地（旧组词不得延后新篇正文同步）
    act(() => { useReaderStore.setState({ activeId: p2 }) })
    await w.tick(0)
    expect(useNotesStore.getState().notesRawReady(p2)).toBe(true)
    const bodyB = w.body()
    expect(bodyB.value).toBe('B篇库中原文')
    expect(bodyB.readOnly).toBe(false)
    expect(bodyB.disabled).toBe(false)
    // A 迟到尾事件（input/paste/compositionend）：一律丢弃——零写入
    // （正文/U/编辑修订/文本历史四面全同尾事件前；旧尾事件不可归属，不查新篇准入）
    const histKey = { paperId: p2, kind: 'paper-note' as const }
    const snap = {
      draft: useNotesStore.getState().noteByPaper[p2] ?? null,
      unfinalized: useReaderStore.getState().tabs[p2]?.unfinalized,
      revision: useReaderStore.getState().tabs[p2]?.editRevision,
      history: [textGeneration(histKey), peekTextUndo(histKey)]
    }
    w.typeInto('A尾字')
    act(() => { bodyB.dispatchEvent(new Event('paste', { bubbles: true, cancelable: true })) })
    act(() => { bodyB.dispatchEvent(compositionEvent('compositionend')) })
    expect(w.body().value).toBe('B篇库中原文')
    expect(w.body().readOnly).toBe(false)
    expect(w.body().disabled).toBe(false)
    expect(useNotesStore.getState().noteByPaper[p2] ?? null).toEqual(snap.draft)
    expect(useReaderStore.getState().tabs[p2]?.unfinalized).toBe(snap.unfinalized)
    expect(useReaderStore.getState().tabs[p2]?.editRevision).toBe(snap.revision)
    expect([textGeneration(histKey), peekTextUndo(histKey)]).toEqual(snap.history)
    expect(evCount(w, 'request', TOPIC_NOTE_CALL, 'A尾字')).toBe(0)
    expect(evCount(w, 'request', 'notes.save', 'A尾字')).toBe(0)
    // 跨 idle：B 库值不被尾事件污染（尾事件若漏入即 pending 落库——此处判红）
    await w.tick(IDLE_FLUSH_MS)
    expect(w.repos.notes.findByPaper(p2)?.contentMd).toBe('B篇库中原文')
    // 正向对照：旧组以尾事件收场后 B 正常起笔（失组不阻新篇合法输入——防过宽丢弃）
    w.typeInto('B篇库中原文续')
    expect(w.body().value).toBe('B篇库中原文续')
    await w.tick(IDLE_FLUSH_MS)
    expect(w.repos.notes.findByPaper(p2)?.contentMd).toBe('B篇库中原文续')
  })

  it('10 换篇失组·组身份（B1-r2）：A 延后账不得经 B 新组消费——A 旧值不串显为 B 可见稿', async () => {
    const p2 = 'p2-gate-b1r2'
    await w.dispose()
    w = await openRawWorld({
      mocks, paperId: `p-gate-b1r2-${seq}`, workspaceId: 'ws-note-gate', mode: 'reader',
      withAnnoStack: false, extraPapers: [p2]
    })
    w.repos.notes.upsert({ paperId: p2, contentMd: 'B篇库中原文' })
    w.mount()
    await w.tick(0)
    expect(useNotesStore.getState().notesRawReady(w.P)).toBe(true)
    // A 组词中发布 A 外部值：延后账持有 A 值（组词中不回填复位受控值）
    act(() => { w.body().dispatchEvent(compositionEvent('compositionstart')) })
    w.typeInto('A组词字')
    act(() => { useNotesStore.getState().edit(w.P, { contentMd: 'A旧延后值' }) })
    await w.tick(0)
    expect(w.body().value).toBe('A组词字')
    // 切 B（A 尾事件永不到达——旧组与其延后账留存）：B 首读成功直同步；
    // 先冲净 A 侧在途写（换篇 flush/idle），此后事件账窗口内只观察 B 面新事件
    act(() => { useReaderStore.setState({ activeId: p2 }) })
    await w.tick(0)
    await w.tick(0)
    expect(useNotesStore.getState().notesRawReady(p2)).toBe(true)
    expect(w.body().value).toBe('B篇库中原文')
    await w.tick(IDLE_FLUSH_MS)
    const bodyB = w.body()
    const histKey = { paperId: p2, kind: 'paper-note' as const }
    const snap = {
      draft: useNotesStore.getState().noteByPaper[p2] ?? null,
      unfinalized: useReaderStore.getState().tabs[p2]?.unfinalized,
      revision: useReaderStore.getState().tabs[p2]?.editRevision,
      history: [textGeneration(histKey), peekTextUndo(histKey)],
      ledger: w.events.length
    }
    // B 经准入开新组、无输入结束：延后账只由同组消费（组身份不匹配＋新组开始已作废旧账）
    act(() => { bodyB.dispatchEvent(compositionEvent('compositionstart')) })
    act(() => { bodyB.dispatchEvent(compositionEvent('compositionend')) })
    // A 值不得进入 B：正文/draft/U/修订/历史四面全同新组前；旧值零新请求
    expect(w.body().value).toBe('B篇库中原文')
    expect(useNotesStore.getState().noteByPaper[p2] ?? null).toEqual(snap.draft)
    expect(useReaderStore.getState().tabs[p2]?.unfinalized).toBe(snap.unfinalized)
    expect(useReaderStore.getState().tabs[p2]?.editRevision).toBe(snap.revision)
    expect([textGeneration(histKey), peekTextUndo(histKey)]).toEqual(snap.history)
    expect(w.events.slice(snap.ledger).some((e) => e.text === 'A旧延后值')).toBe(false)
    // 跨 idle：B 库值不被旧值污染
    await w.tick(IDLE_FLUSH_MS)
    expect(w.repos.notes.findByPaper(p2)?.contentMd).toBe('B篇库中原文')
    // 正向对照：收场后 B 正常起笔落库（组身份作废旧账不阻新组合法输入）
    w.typeInto('B篇库中原文续')
    expect(w.body().value).toBe('B篇库中原文续')
    await w.tick(IDLE_FLUSH_MS)
    expect(w.repos.notes.findByPaper(p2)?.contentMd).toBe('B篇库中原文续')
  })
})
