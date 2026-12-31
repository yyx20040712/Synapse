// @vitest-environment jsdom
/** F-FOLDERFLOW-01 / V02a：无总评行时回到空文。物理写用真实 SQLite 触发器计数。 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  IDLE, beginNoteWorld, createNoteWorld, endNoteWorld, notesGet, notesSave, type NoteWorld
} from './reader-note-reconcile-world'
import { repos } from '../../utils/w4-isolation-fixture'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { bumpReaderAuthorityEpoch } from '../../../src/renderer/shared/history/reader-history-backend'

const paper = 'empty-note'
const text = '粘贴后又清空的文字'
const store = useNotesStore.getState
const draft = () => store().noteByPaper[paper]

beforeEach(beginNoteWorld)
afterEach(endNoteWorld)

/** 粘贴独立成步，随后清空。不能用两次普通输入代替，否则会合成一个零差单元。 */
async function pasteAndClear(w: NoteWorld): Promise<HTMLTextAreaElement> {
  w.open(paper, 'tab-empty')
  await w.pass(0)
  const field = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="笔记正文"]')!
  act(() => {
    field.focus()
    field.dispatchEvent(new Event('paste', { bubbles: true, cancelable: true }))
  })
  w.type(text)
  expect(w.sample(paper).text).toBe(text)
  w.type('')
  expect(w.sample(paper)).toMatchObject({ text: '', draft: '', pending: true, unfinalized: true, writes: 0 })
  return field
}

async function emptyDraft(): Promise<NoteWorld> {
  const w = createNoteWorld({ ui: false })
  w.open(paper, 'tab-empty')
  await store().load(paper)
  store().edit(paper, { contentMd: text })
  store().edit(paper, { contentMd: '' })
  return w
}

function expectNoWrite(w: NoteWorld): void {
  const s = w.sample(paper)
  expect(s).toMatchObject({ writes: 0, dbText: null, past: 0, future: 0, version: 0 })
  expect(draft()?.savedAt).toBeNull()
  expect(notesSave).not.toHaveBeenCalled()
}

describe('V02a 缺行空总评的结算', () => {
  it.each(['停笔', '失焦', '收面板再开', '保存本篇'])('%s：清当前待写，重读不冲突，零写且不代替用户确认', async (step) => {
    const w = createNoteWorld()
    const field = await pasteAndClear(w)
    notesGet.mockClear()
    if (step === '停笔') await w.pass(IDLE)
    if (step === '失焦') act(() => field.blur())
    if (step === '收面板再开') w.closePanel()
    if (step === '保存本篇') w.saveClick()
    await w.pass(0)
    const confirmation = await notesGet.mock.results[0]?.value
    if (step === '收面板再开') w.remountPanel()
    await w.pass(IDLE + 1)
    expectNoWrite(w)
    expect(w.sample(paper)).toMatchObject({
      pending: false, saving: false, failed: false, residualDrafts: false,
      display: '', writeState: 'saved', unfinalized: step !== '保存本篇', rendererUnsettled: false
    })
    expect(w.log.replies).toEqual(['no_change'])
    expect(confirmation).toEqual({ ok: true, data: null })
    expect(w.sample(paper).ack).toBe(w.sample(paper).maxSent)
    expect(draft()?.structureConflict).not.toBe(true)
  })

  it.each(['', '另一份新稿'])('原空稿在途，后续输入变为「%s」：旧回执保留新修订，下一次才确认', async (later) => {
    const w = await emptyDraft()
    w.hold(1)
    const earlier = store().persistNow(paper)
    await w.pass(0)
    expect(w.log.held).toBe(1)
    store().edit(paper, { contentMd: '期间继续输入' })
    store().edit(paper, { contentMd: later })
    w.releaseHeld()
    await earlier
    expect(w.log.replies).toEqual(['no_change'])
    expectNoWrite(w)
    expect(draft()).toMatchObject({ contentMd: later, pending: true, saving: false, saveFailed: false })
    expect(await store().persistNow(paper)).toBe(true)
    expect(draft()).toMatchObject({ contentMd: later, pending: false, saving: false, saveFailed: false })
    expect(w.log.noteSubmits).toEqual([1, 2])
    if (later === '') expectNoWrite(w)
    else expect(w.sample(paper)).toMatchObject({ dbText: later, writes: 1, past: 1, future: 0 })
  })

  it('命令排队期间续写再清空：裸预写按起步而非实际派发的编辑序号确认', async () => {
    const w = await emptyDraft()
    const start = store().captureRawWriteStart(paper)!
    store().edit(paper, { contentMd: '起步后的输入' })
    store().edit(paper, { contentMd: '' })
    expect(await store().persistNowRaw(paper, '', undefined, start)).toMatchObject({ ok: true, row: null, echoUnits: [] })
    expect(draft()).toMatchObject({ contentMd: '', pending: true, saving: false, saveFailed: false })
    const latest = store().captureRawWriteStart(paper)!
    expect(await store().persistNowRaw(paper, '', undefined, latest)).toMatchObject({ ok: true, row: null, echoUnits: [] })
    expect(draft()?.pending).toBe(false)
    expectNoWrite(w)
  })

  it('回读已换代：旧回执不清稿、不记写失败，当前代重试才确认', async () => {
    const w = await emptyDraft()
    notesGet.mockImplementationOnce(async () => {
      bumpReaderAuthorityEpoch()
      return { ok: true, data: null }
    })
    expect(await store().persistNow(paper)).toBe(false)
    expect(w.log.replies).toEqual(['no_change'])
    expect(draft()).toMatchObject({ pending: true, saving: false, saveFailed: false })
    expect(await store().persistNow(paper)).toBe(true)
    expect(draft()?.pending).toBe(false)
    expectNoWrite(w)
  })

  it('主进程无变化但回读失败：明确保稿，本轮不偷重试，下次保存才清待写及灰点', async () => {
    const w = createNoteWorld()
    await pasteAndClear(w)
    notesGet.mockRejectedValueOnce(new Error('权威行读取失败'))
    w.saveClick()
    await w.pass(0)
    expect(w.log.replies).toEqual(['no_change'])
    expect(w.sample(paper)).toMatchObject({ pending: true, failed: true, unfinalized: true, writeState: 'failed', display: '保存失败' })
    expectNoWrite(w)
    w.saveClick()
    await w.pass(0)
    expect(w.log.replies).toEqual(['no_change', 'no_change'])
    expect(w.sample(paper)).toMatchObject({ pending: false, failed: false, unfinalized: false, display: '' })
    expectNoWrite(w)
  })
})

describe('V02a 清空未落库粘贴后的局部文本历史', () => {
  it.each(['立即', '停笔后', '保存本篇后', '在途时'])('%s撤销恢复粘贴原文，再重做清空保留同一行', async (step) => {
    const w = createNoteWorld()
    await pasteAndClear(w)
    if (step === '保存本篇后') w.saveClick()
    if (step === '在途时') w.hold(1)
    await w.pass(step === '停笔后' || step === '在途时' ? IDLE : 0)
    expectNoWrite(w)
    w.pressKey('z')
    if (step === '在途时') {
      await w.pass(0)
      expect(w.log.held).toBe(1)
      expectNoWrite(w)
      w.releaseHeld()
    }
    await w.pass(0)
    expect(w.sample(paper)).toMatchObject({ text, dbText: text, writes: 1, pending: false, past: 0, future: 0, version: 0 })
    expect(notesSave.mock.calls[0]?.[0].expected?.row).toBeNull()
    const restored = repos.notes.findByPaper(paper)!
    w.pressKey('y')
    await w.pass(IDLE + 1)
    expect(w.sample(paper)).toMatchObject({ text: '', dbText: '', writes: 2, pending: false, past: 0, future: 0, version: 0 })
    expect(repos.notes.findByPaper(paper)?.id).toBe(restored.id)
    expect(notesSave.mock.calls[1]?.[0].expected?.row).toEqual(restored)
    expect(w.log.replies).toEqual(['no_change'])
  })

  it('确认缺行后库内已有记录：严格缺行逆写拒绝，不覆盖外部值、不消耗撤销', async () => {
    const w = createNoteWorld()
    await pasteAndClear(w)
    await w.pass(IDLE)
    expect(w.log.replies).toEqual(['no_change'])
    const other = repos.notes.upsert({ paperId: paper, contentMd: '其他来源正文' })
    w.pressKey('z')
    await w.pass(0)
    expect(notesSave.mock.calls[0]?.[0].expected?.row).toBeNull()
    expect(w.sample(paper)).toMatchObject({ text: '', dbText: other.contentMd, writes: 1, past: 0, future: 0 })
    w.pressKey('z')
    await w.pass(0)
    expect(notesSave).toHaveBeenCalledTimes(2)
    expect(notesSave.mock.calls[1]?.[0].expected?.row).toBeNull()
    expect(repos.notes.findByPaper(paper)).toEqual(other)
  })
})
