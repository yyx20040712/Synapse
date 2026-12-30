// @vitest-environment jsdom
/**
 * [E1 D10/V08m] 总评原生撤销后普通续写：组词中 Ctrl+Z 原生还原组词前值
 * （historyUndo、isComposing=false、无 compositionend——修前真窗两轮在原框显示
 * q、停笔 2.2s 实库缺 q）后，普通输入按 R05 以自身节拍提交一笔。窄判据（组词前
 * 值＋isComposing=false＋historyUndo＋值已接收）负例各只改一格；同值取消无新增
 * 业务历史、无片段提交、不物理写；迟到重复 end 不重置续写节拍。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

const mocks = vi.hoisted(() => ({ notesGet: vi.fn(), notesSave: vi.fn(), updateAnnotation: vi.fn() }))
makeApiStub({ reader: { updateAnnotation: mocks.updateAnnotation }, notes: { get: mocks.notesGet, save: mocks.notesSave } })

import { openRawWorld, type RawWorld } from '../../utils/reader-note-raw-world'
import { end, inputNoComposingField, nativeInput, start } from '../../utils/note-input-events'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'

let seq = 0
let w: RawWorld

beforeEach(async () => {
  vi.useFakeTimers()
  seq += 1
  w = await openRawWorld({ mocks, paperId: `p-native-undo-${seq}`, workspaceId: 'ws-native-undo', mode: 'reader' })
})

afterEach(async () => {
  await w.dispose()
  vi.useRealTimers()
})

/** 公共前奏：挂载→首读就绪→写初稿→停笔落库；返回正文框与初稿后的提交数 */
async function typeBase(): Promise<{ el: HTMLTextAreaElement; n: number }> {
  w.mount()
  await w.tick(0)
  w.typeInto('你好')
  await w.tick(IDLE_FLUSH_MS)
  expect(w.dbNote()).toBe('你好')
  return { el: w.body(), n: w.topicPayloads().length }
}

/** 窄判据负例三格：正向=historyUndo＋false＋组词前值——每格只改一个条件 */
const negativeInputs: Array<[string, (el: HTMLTextAreaElement) => void]> = [
  ['historyUndo 但 isComposing=true', (el) => nativeInput(el, '你好', 'historyUndo', true)],
  ['historyUndo 但缺 isComposing 字段', (el) => inputNoComposingField(el, '你好', 'historyUndo')],
  ['非 historyUndo 的同值输入', (el) => nativeInput(el, '你好', 'insertText', false)]
]

describe('E1 总评原生撤销与普通续写', () => {
  it('原生撤销还原组词前值后，普通续写按自身节拍提交一笔', async () => {
    const { el, n } = await typeBase()
    start(el)
    nativeInput(el, '你好shui', 'insertCompositionText', true)
    await w.tick(IDLE_FLUSH_MS)
    expect(w.topicPayloads().length).toBe(n)
    expect(w.press({ key: 'z', ctrlKey: true, isComposing: true })).toBe(false)
    nativeInput(el, '你好', 'historyUndo', false) // 不派发 compositionend
    nativeInput(el, '你好q', 'insertText', false)
    expect(el.value).toBe('你好q') // 主红点前提：原框已显示续写值
    await w.tick(IDLE_FLUSH_MS - 1)
    expect(w.dbNote()).toBe('你好')
    await w.tick(1)
    expect(w.dbNote()).toBe('你好q')
    expect(w.topicPayloads().slice(n).map(x => x.contentMd)).toEqual(['你好q'])
  })

  it('同值取消后先停笔：无新增业务历史、无片段提交、不物理写；续写仍提交', async () => {
    const { el, n } = await typeBase()
    start(el)
    nativeInput(el, '你好shui', 'insertCompositionText', true)
    nativeInput(el, '你好', 'historyUndo', false)
    const updatedAt = w.repos.notes.findByPaper(w.P)?.updatedAt
    await w.tick(IDLE_FLUSH_MS)
    expect(w.dbNote()).toBe('你好')
    expect(w.topicPayloads().length).toBe(n)
    // 同值取消不物理写：updated_at 不推进——no_change（即便发生）不计为写
    expect(w.repos.notes.findByPaper(w.P)?.updatedAt).toBe(updatedAt)
    nativeInput(el, '你好q', 'insertText', false)
    expect(el.value).toBe('你好q')
    await w.tick(IDLE_FLUSH_MS)
    expect(w.dbNote()).toBe('你好q')
    expect(w.topicPayloads().slice(n).map(x => x.contentMd)).toEqual(['你好q'])
  })

  it('局部撤销（正文≠组词前值）不结束本组：片段保护延续，真组结束仍整组一步', async () => {
    const { el, n } = await typeBase()
    start(el)
    nativeInput(el, '你好shui', 'insertCompositionText', true)
    nativeInput(el, '你', 'historyUndo', false) // 仅值≠组词前值——窄判据负例
    nativeInput(el, '你q', 'insertText', false)
    await w.tick(IDLE_FLUSH_MS)
    expect(w.topicPayloads().length).toBe(n)
    expect(w.dbNote()).toBe('你好')
    end(el, '你q')
    await w.tick(IDLE_FLUSH_MS)
    expect(w.dbNote()).toBe('你q')
    expect(w.topicPayloads().slice(n).map(x => x.contentMd)).toEqual(['你q'])
  })

  it.each(negativeInputs)('负例（%s）：只改正向一格，后续组词片段仍不提交', async (_label, negative) => {
    const { el, n } = await typeBase()
    start(el)
    nativeInput(el, '你好shui', 'insertCompositionText', true) // 先输变化片段——同值直设不派发（受控值去重）
    negative(el) // 退回基线，仅一格与正向不同
    nativeInput(el, '你好shui', 'insertCompositionText', true) // 若上一步误结束本组，此片段将提前成步
    await w.tick(IDLE_FLUSH_MS)
    expect(w.topicPayloads().length).toBe(n)
    end(el, '你好shui')
    await w.tick(IDLE_FLUSH_MS)
    expect(w.topicPayloads().slice(n).map(x => x.contentMd)).toEqual(['你好shui'])
  })

  it('已结束未起新组时迟到重复 end 不重置续写节拍：续写仍在原 1.5s 到期提交', async () => {
    const { el, n } = await typeBase()
    start(el)
    nativeInput(el, '你好shui', 'insertCompositionText', true)
    nativeInput(el, '你好', 'historyUndo', false) // 原生还原已结束本组
    nativeInput(el, '你好q', 'insertText', false)
    expect(el.value).toBe('你好q')
    await w.tick(IDLE_FLUSH_MS - 1)
    end(el, '你好') // 平台迟到补发的组词结束——不得重排续写计时
    await w.tick(1)
    expect(w.dbNote()).toBe('你好q')
    expect(w.topicPayloads().slice(n).map(x => x.contentMd)).toEqual(['你好q'])
  })
})
