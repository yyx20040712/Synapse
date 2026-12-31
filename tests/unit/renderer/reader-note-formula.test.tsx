// @vitest-environment jsdom
/**
 * [F-FOLDERFLOW-01 RW6.3] reader-note-formula —— 阅读器总评公式接入的组件级合约
 * （专项 docs/superpowers/plans/2026-12-23-reading-and-notes.md RW6.3「先接总评」）。
 * 真实 ReaderNotesPanel＋notes.store/共享草稿控制器＋真桥世界（tests/utils/
 * reader-note-raw-world——先读后写准入与既有总评测试同一装配）；公式面用现有
 * NoteFormulaPreview（编辑钮可读名「编辑公式：\\(Q\\)」）与 NoteFormulaTools
 * （工具组「公式工具」、插入钮「插入行内公式/插入独立公式/插入分式」）的可访
 * 问名，不 mock 公式组件。覆盖：
 * 1 读取后点第二个同式只选中第二式内文：转义界符不成式，控件坐标按 CRLF 换算。
 * 2 鼠标/键盘进入插入工具不构成真正离场：不提前交稿、选区保留；插入经输入门
 *   落草稿，空闲落库，Ctrl+Z 走文本层撤销。
 * 3 切篇后在途旧写回执与迟到读回不动新篇选区；重开默认回预览不自动编辑，
 *   经预览键盘容器「编辑笔记正文」Enter 进入后选区塌缩。
 * 4 未准入（只读面）无插入入口；组词中插入零效果，收场后同一点击恢复插入。
 * 5 空文与普通文直接聚焦；初始面不驻留工具，随聚焦显示、真正失焦隐藏。
 * 6 交稿结果待确认时预览保留当前稿，不代替用户重试。
 * 断言只取布尔/数字/字符串标量，不深比较 DOM：涉及 DOM 或 DOM 数组的 expect 一律
 * 先转布尔或 length；每例在未接入状态因缺预览、工具与选区接线先红。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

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

import { openRawWorld, type RawWorld } from '../../utils/reader-note-raw-world'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'

/** 样例：`\\(字面\\)` 是转义文本不成式；CRLF 在原串占两位、控件里归一为一位 */
const FORMULA_SRC = String.raw`\\(字面\\)` + '\r\n' + String.raw`水\(Q\) 与 \(Q\)`

const compositionEvent = (type: 'compositionstart' | 'compositionend'): CompositionEvent =>
  new CompositionEvent(type, { bubbles: true })

/** 按可读名取按钮（aria-label 优先，回退按钮文字——公式钮与工具钮共用此法） */
function named(label: string): HTMLButtonElement[] {
  return Array.from(document.querySelectorAll('button')).filter(
    (b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim() === label
  )
}
const formulaBtns = (inner: string): HTMLButtonElement[] =>
  named('编辑公式：' + String.raw`\(${inner}\)`)
const toolBtn = (label: string): HTMLButtonElement | null => named(label)[0] ?? null
const toolsGroup = (): Element | null => document.querySelector('[aria-label="公式工具"]')

function click(el: HTMLButtonElement): void {
  act(() => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  })
}

let seq = 0
let w: RawWorld

beforeEach(async () => {
  vi.useFakeTimers()
  seq += 1
  w = await openRawWorld({
    mocks, paperId: `p-fn-${seq}`, workspaceId: 'ws-note-formula', mode: 'reader', withAnnoStack: false
  })
})

afterEach(async () => {
  await w.dispose()
  vi.useRealTimers()
})

describe('RW6.3 阅读器总评公式接入', () => {
  it('加载后点第二个同式：只选中第二式内文，转义界符不成式，选区落在控件坐标的第二枚 Q', async () => {
    w.repos.notes.upsert({ paperId: w.P, contentMd: FORMULA_SRC })
    w.mount()
    await w.tick(0)
    expect(toolsGroup() === null).toBe(true) // 初始面不放常驻工具
    await act(async () => { await vi.dynamicImportSettled() })
    const buttons = formulaBtns('Q')
    expect(buttons).toHaveLength(2) // 转义界符不产生第三枚按钮
    click(buttons[1]!) // 点第二枚同式
    await w.tick(0)
    const box = w.body()
    expect(box.readOnly).toBe(false)
    expect(document.activeElement === box).toBe(true) // 进入编辑即聚焦输入框
    const secondQ = box.value.lastIndexOf('Q') // 控件坐标下的第二式内文（CRLF 已归一）
    expect(box.selectionStart).toBe(secondQ)
    expect(box.selectionEnd).toBe(secondQ + 1)
  })

  it('鼠标点插入分式：mousedown 不夺焦、不提前交稿，经草稿空闲落库，Ctrl+Z 撤销还原', async () => {
    w.repos.notes.upsert({ paperId: w.P, contentMd: 'AB' })
    w.mount()
    await w.tick(0)
    const box = w.body()
    act(() => { box.focus() })
    expect(toolsGroup() !== null).toBe(true) // 普通文编辑工具随聚焦显示
    act(() => { box.setSelectionRange(0, 1) }) // 选中 A
    const insert = toolBtn('插入分式')
    expect(insert !== null).toBe(true)
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    act(() => { insert!.dispatchEvent(down) })
    expect(down.defaultPrevented).toBe(true) // 鼠标按下保焦
    click(insert!)
    expect(document.activeElement === box).toBe(true) // 焦点仍在输入框
    expect(box.value).toBe(String.raw`\(\frac{A}{}\)B`) // 分式只算一次替换：A 进分子
    expect(box.selectionStart).toBe(11) // 光标落分母花括号内
    expect(box.selectionEnd).toBe(11)
    expect(w.topicPayloads()).toHaveLength(0) // 点工具不触发提前交稿
    await w.tick(IDLE_FLUSH_MS)
    expect(w.topicPayloads().map((p) => p.contentMd)).toEqual([String.raw`\(\frac{A}{}\)B`])
    expect(w.dbNote()).toBe(String.raw`\(\frac{A}{}\)B`)
    act(() => { box.focus() })
    w.press({ key: 'z', ctrlKey: true })
    await w.tick(0)
    expect(box.value).toBe('AB') // 插入进了文本层历史：撤销经草稿还原
    expect(w.dbNote()).toBe('AB')
  })

  it('键盘移入插入工具：焦点转移不构成真正离场——待写不提前交稿、选区保留，插入仍走草稿保存与撤销', async () => {
    w.mount() // 空文
    await w.tick(0)
    const box = w.body()
    act(() => { box.focus() })
    // 粘贴打标与 input 同任务：'草稿' 落为独立文本单元，随后插入不再与其相邻合并
    act(() => { box.dispatchEvent(new Event('paste', { bubbles: true, cancelable: true })) })
    w.typeInto('草稿')
    act(() => { box.setSelectionRange(2, 2) })
    const insert = toolBtn('插入行内公式')
    expect(insert !== null).toBe(true)
    act(() => { insert!.focus() }) // 真实焦点转移＝键盘进入工具
    expect(toolsGroup() !== null).toBe(true) // 工具不因焦点移入而拆挂
    await w.tick(0)
    expect(w.topicPayloads()).toHaveLength(0) // 不触发真正离场：无提前交稿
    expect(box.selectionStart).toBe(2) // 选区保留
    expect(box.selectionEnd).toBe(2)
    click(insert!)
    expect(box.value).toBe('草稿' + String.raw`\(\)`) // 光标处插入，不接管输入框
    expect(box.selectionStart).toBe(4)
    expect(box.selectionEnd).toBe(4)
    await w.tick(IDLE_FLUSH_MS)
    expect(w.topicPayloads().map((p) => p.contentMd)).toEqual(['草稿' + String.raw`\(\)`])
    act(() => { box.focus() })
    w.press({ key: 'z', ctrlKey: true })
    await w.tick(0)
    expect(box.value).toBe('草稿') // 插入是独立单元（不并入粘贴单元）：Ctrl+Z 回退插入单元还原草稿
  })

  it('切篇后在途旧写回执不移动新篇选区：迟到落库与新篇读回都不改新篇光标，重开回预览不自动编辑、键盘进入后选区塌缩', async () => {
    await w.dispose()
    const p2 = 'p-fn-switch-b'
    w = await openRawWorld({
      mocks, paperId: 'p-fn-switch-a', workspaceId: 'ws-note-formula', mode: 'reader',
      withAnnoStack: false, extraPapers: [p2]
    })
    w.repos.notes.upsert({ paperId: w.P, contentMd: FORMULA_SRC })
    w.repos.notes.upsert({ paperId: p2, contentMd: 'B篇正文' })
    const heldReads = new Map<string, (v: unknown) => void>()
    mocks.notesGet.mockImplementation(async (request: { paperId: string }) => {
      if (request.paperId === p2) {
        return new Promise<unknown>((resolve) => { heldReads.set(request.paperId, resolve) })
      }
      return { ok: true as const, data: w.repos.notes.findByPaper(request.paperId) }
    })
    w.mount()
    await w.tick(0)
    await act(async () => { await vi.dynamicImportSettled() })
    const buttons = formulaBtns('Q')
    expect(buttons).toHaveLength(2)
    click(buttons[1]!) // 原篇进入编辑并选中第二式
    await w.tick(0)
    const picked = w.body()
    expect(picked.selectionStart).toBe(picked.value.lastIndexOf('Q'))
    expect(picked.selectionEnd).toBe(picked.selectionStart + 1)
    // 扣住的写内容取输入框当前实值（CRLF 是否已被控件归一不影响匹配）
    const typed = picked.value + '!'
    w.typeInto(typed) // 原篇产生待写
    const flight = w.hold('commit', typed) // 扣住原篇写：在途
    await w.tick(IDLE_FLUSH_MS)
    expect(w.topicPayloads()).toHaveLength(1)
    act(() => { useReaderStore.setState({ activeId: p2 }) }) // 切篇：原篇写在途、新篇读扣住
    await w.tick(0)
    await w.tick(0)
    const fresh = w.body()
    expect(fresh.value).toBe('') // 新篇尚未读取
    expect(fresh.readOnly).toBe(true)
    expect(fresh.selectionStart).toBe(0) // 旧待选范围不对新篇生效
    expect(fresh.selectionEnd).toBe(0)
    flight.release() // 原篇写回执迟到
    await w.tick(0)
    expect(w.topicPayloads()).toHaveLength(1) // 回执不重放、不串写新篇
    expect(w.body().value).toBe('')
    expect(w.body().selectionStart).toBe(0)
    expect(w.body().selectionEnd).toBe(0)
    heldReads.get(p2)!( // 新篇自己的读返回：读回同样不移动选区
      { ok: true as const, data: w.repos.notes.findByPaper(p2) }
    )
    await w.tick(0)
    const loaded = w.body()
    expect(loaded.value).toBe('B篇正文')
    expect(loaded.readOnly).toBe(false)
    expect(loaded.selectionStart).toBe(loaded.selectionEnd)
    act(() => { useReaderStore.setState({ activeId: w.P }) }) // 重开原篇：默认回预览，不自动编辑
    await w.tick(0)
    expect(document.querySelector('textarea[aria-label="笔记正文"]') === null).toBe(true)
    const preview = document.querySelector('.note-formula-preview')
    expect(preview !== null).toBe(true)
    expect((preview?.textContent ?? '').endsWith('!')).toBe(true) // A 实际稿件尾 !
    expect(formulaBtns('Q').length).toBe(2) // 两枚公式按钮仍在
    const entry = document.querySelector('[aria-label="编辑笔记正文"]')
    expect(entry !== null).toBe(true) // 预览正文的可键盘容器
    act(() => {
      entry!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    })
    await w.tick(0)
    const back = w.body()
    expect(back.value.endsWith('!')).toBe(true)
    expect(back.selectionStart).toBe(back.selectionEnd) // 键盘进入编辑：不恢复旧选区，选区塌缩
  })

  it('失焦后总评结果待确认：预览仍显示当前稿，点公式不重试，主动保存原文', async () => {
    const source = String.raw`保留 \(Q\)`
    w.mount()
    await w.tick(0)
    w.failNextNoteSave(source)
    act(() => { w.body().focus() })
    w.typeInto(source)
    act(() => { w.body().blur() })
    await w.tick(0)
    await w.tick(0)
    expect(document.querySelector('[aria-live="polite"]')?.textContent).toBe('笔记保存结果待确认')
    expect(w.dbNote()).toBeNull()
    expect(formulaBtns('Q').length).toBe(1)
    // 普通失焦不撤销原输入已排的空闲计时（不同于 INV-04 命令预写）。让它同样失败，
    // 再单独核对进入预览编辑既不立刻写，也不安排下一轮自动写。
    w.failNextNoteSave(source)
    await w.tick(IDLE_FLUSH_MS)
    expect(w.dbNote()).toBeNull()
    const writes = w.topicPayloads().length
    click(formulaBtns('Q')[0]!)
    expect(w.body().value).toBe(source)
    await w.tick(IDLE_FLUSH_MS)
    expect(w.topicPayloads().length).toBe(writes)
    expect(w.dbNote()).toBeNull()
    expect(w.draft()?.saveFailed).toBe(true)
    expect(w.press({ key: 's', ctrlKey: true })).toBe(true)
    await w.tick(0)
    await w.tick(0)
    expect(w.dbNote()).toBe(source)
    expect(w.draft()?.pending).toBe(false)
    expect(w.draft()?.saveFailed).toBe(false)
  })

  it('未准入与组词中不插入：只读面无插入入口，组词收场后同一点击才插入', async () => {
    let releaseRead: ((v?: unknown) => void) | undefined
    mocks.notesGet.mockImplementation(async (request: { paperId: string }) => {
      if (request.paperId !== w.P) return { ok: true as const, data: null }
      if (releaseRead === undefined) {
        return new Promise<unknown>((resolve) => {
          releaseRead = (v) => resolve(v ?? { ok: true as const, data: null })
        })
      }
      return { ok: true as const, data: w.repos.notes.findByPaper(request.paperId) }
    })
    w.mount() // 空文，首读扣住
    await w.tick(0)
    const box = w.body()
    expect(box.readOnly).toBe(true) // 首读未就绪：只读
    expect(named('插入行内公式')).toHaveLength(0) // 只读面不获得写权：无插入入口
    expect(named('插入独立公式')).toHaveLength(0)
    expect(named('插入分式')).toHaveLength(0)
    releaseRead!()
    await w.tick(0)
    expect(box.readOnly).toBe(false)
    act(() => { box.focus() })
    expect(toolBtn('插入行内公式') !== null).toBe(true) // 准入＋聚焦后入口出现
    act(() => { box.dispatchEvent(compositionEvent('compositionstart')) })
    expect(toolBtn('插入行内公式') !== null).toBe(true) // 组词中按钮保留
    click(toolBtn('插入行内公式')!) // 组词中点击无效
    expect(box.value).toBe('') // 组词中不插入
    expect(w.topicPayloads()).toHaveLength(0)
    act(() => { box.dispatchEvent(compositionEvent('compositionend')) })
    click(toolBtn('插入行内公式')!)
    expect(box.value).toBe(String.raw`\(\)`) // 收场后同一点击恢复插入
    expect(box.selectionStart).toBe(2)
    expect(box.selectionEnd).toBe(2)
  })

  it('空文与普通文直接聚焦且工具不常驻：初始面无工具，随聚焦显示、真正失焦隐藏', async () => {
    w.mount() // 空文（无库行）
    await w.tick(0)
    expect(toolsGroup() === null).toBe(true) // 初始面不驻留工具
    const blank = w.body()
    expect(blank.readOnly).toBe(false)
    act(() => { blank.focus() })
    expect(document.activeElement === blank).toBe(true) // 空文仍能直接聚焦
    expect(toolsGroup() !== null).toBe(true) // 随聚焦显示
    act(() => { blank.blur() })
    expect(toolsGroup() === null).toBe(true) // 真正失焦隐藏
    w.unmount()
    w.repos.notes.upsert({ paperId: w.P, contentMd: '普通正文' })
    w.mount()
    await w.tick(0)
    expect(toolsGroup() === null).toBe(true)
    const box = w.body()
    expect(box.readOnly).toBe(false)
    act(() => { box.focus() })
    expect(document.activeElement === box).toBe(true) // 普通文仍能直接聚焦
    expect(toolsGroup() !== null).toBe(true)
    act(() => { box.blur() })
    expect(toolsGroup() === null).toBe(true)
    expect(w.topicPayloads()).toHaveLength(0) // 聚焦/离场全程零写入
  })
})
