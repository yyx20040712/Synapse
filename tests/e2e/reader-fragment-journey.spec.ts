/**
 * RW3 片段笔记与原文回查真窗旅程（专项 docs/superpowers/plans/2026-12-23-reading-and-notes.md
 * §RW3；验收 UI04、V08i、V08j；不变量 INV-20/24/34/42/141）。每题独立测试库与 1024×768
 * 首窗；业务变化全部来自真实界面路径，回读只经 reader.listAnnotations 与活库 SELECT。
 * 片段点回原文与点击标注找片段分别核对，后者只允许滚动片段列表。
 */
import { expect, test } from '@playwright/test'
import { seedAnnotation } from './e2e-env'
import { createMultiLinePdf } from '../utils/pdf-factory'
import { createEvidencePdf, leftRows, rightRows } from '../utils/pdf-evidence'
import { deleteAnnotationDirectly } from './helpers/annotation-delete'
import { settleFrames } from './helpers/lineage-b5-fixtures'
import {
  expectCloseConfirmDialog,
  noteBody,
  openNotesPanel,
  readAnnotationRows,
  readNoteRow
} from './helpers/reader-scope-fixture'
import {
  annotationsOf,
  blockRows,
  copyByShortcut,
  dragSelect,
  expectClipboard,
  expectFlashSince,
  folderOwners,
  fragmentIds,
  highlightSelection,
  installFlashTrace,
  jumpFromGraph,
  nativeSelectionText,
  openByVenue,
  openJourney,
  openNoteEditor,
  plantClipboardSentinel,
  readFlashEvents,
  rectOf,
  seedPdf,
  setToolbarToggle,
  tabById,
  type SpanAt
} from './helpers/reader-fragment-journey'
import { readerRedoButton, readerUndoButton, readTopicStack } from './helpers/w11-t-history-controls'
import { saveComment, seedGraph } from './helpers/w8-history-fixture'
import { annotationCommentOf } from './helpers/save-feedback'

const TITLE = 'RW3 同名孪生文献'
const PAPER_A = 'e2e-rw3-twin-a'
const PAPER_B = 'e2e-rw3-twin-b'
const VENUE_A = 'RW3 期刊甲'
const VENUE_B = 'RW3 期刊乙'
/** 两篇 PDF 的标识实字：切篇后页面显示的是哪一篇以此为据。 */
const IDENT_A = 'IDENT A twin paper body'
const IDENT_B = 'IDENT B twin paper body'
const BODY_B = 'Body line of paper B only'
/** 同页两句完全相同的文字；前后两处只由相邻行区分。 */
const SENTENCE = 'Pump station fails at low inlet pressure'
const HEAD = 'HEAD context alpha before the first place'
const MIDDLE = 'MIDDLE context beta between the two places'
const TAIL = 'TAIL context gamma after the second place'
/** 后处那一句的寻址基点（同字第二行），与行内偏移合用。 */
const BACK = { line: SENTENCE, nth: 1 }
/** 选择模式两次跨行拖选：从已有高亮里拖到其后一行、从前一行拖入高亮。端点取词内字界；
 *  text=精确选文（页内文本序逐 span 拼接，行间无分隔符）。 */
const OUT_FROM = SENTENCE.indexOf('let')
const OUT_TO = TAIL.indexOf('mma')
const IN_FROM = MIDDLE.indexOf('wo places')
const IN_TO = SENTENCE.indexOf('ails')
const CROSSING: ReadonlyArray<{ from: SpanAt; to: SpanAt; text: string; copied: string }> = [
  {
    from: { ...BACK, offset: OUT_FROM },
    to: { line: TAIL, offset: OUT_TO },
    text: `${SENTENCE.slice(OUT_FROM)}${TAIL.slice(0, OUT_TO)}`,
    copied: 'let pressure TAIL context ga'
  },
  {
    from: { line: MIDDLE, offset: IN_FROM },
    to: { ...BACK, offset: IN_TO },
    text: `${MIDDLE.slice(IN_FROM)}${SENTENCE.slice(0, IN_TO)}`,
    copied: 'wo places Pump station f'
  }
]
const COMMENT_FIRST = '后句批注：初写'
const COMMENT_CANCEL = '后句批注：点取消前的新稿'
const COMMENT_ESCAPE = '后句批注：按 Escape 前的新稿'
const NOTE_A = '甲文献总评：只属甲'
/** 后句色块所压实字与其后一行实字——前句之后是 MIDDLE，以此区分同字两处。 */
const BACK_ROW = { text: SENTENCE, after: TAIL }

const TITLE_T = 'RW3 交错同起点文献'
const PAPER_T = 'e2e-rw3-same-start'
const COMMENT_T = '同起点长段批注'

test('RW3 同名同夹 A 与 B 重复句片段笔记：选择模式拖选、取消保稿、切篇不串、列表回查、删除撤销与重开落点', async () => {
  test.setTimeout(120_000)
  const { app, win, userData } = await openJourney(async (dir) => {
    await seedPdf(dir, PAPER_A, TITLE, VENUE_A, createMultiLinePdf([IDENT_A, HEAD, SENTENCE, MIDDLE, SENTENCE, TAIL]))
    await seedPdf(dir, PAPER_B, TITLE, VENUE_B, createMultiLinePdf([IDENT_B, BODY_B]))
  })
  try {
    await installFlashTrace(win)
    // B 先开、A 后开：A 为活动标签，B 是已开标签
    await openByVenue(win, VENUE_B, IDENT_B)
    await openByVenue(win, VENUE_A, IDENT_A)
    await setToolbarToggle(win, '展开或收起目录侧栏', false)
    await setToolbarToggle(win, '展开或收起研究面板', true)
    const menu = win.getByTestId('annotation-menu')
    const editorLayer = win.getByTestId('annotation-editor')

    // 后处高亮（整句真实拖选）→ 常规单击开菜单复制引文 → 写中文批注
    await dragSelect(win, { ...BACK, offset: 0 }, { ...BACK, offset: SENTENCE.length })
    await highlightSelection(win)
    await expect.poll(async () => (await annotationsOf(win, PAPER_A)).length).toBe(1)
    const back = (await annotationsOf(win, PAPER_A))[0]!
    expect(back).toMatchObject({ quote: SENTENCE, page: 0, comment: '' })
    expect(back.suffix.startsWith(TAIL.slice(0, 8)), '后句之后是 TAIL 行').toBe(true)
    const backRect = rectOf(win, back.id)
    await backRect.click()
    await expect(menu).toBeVisible()
    await plantClipboardSentinel(app)
    await menu.getByRole('button', { name: '复制引文', exact: true }).click()
    await expectClipboard(app, SENTENCE)
    await saveComment(win, COMMENT_FIRST, PAPER_A)
    const origin = (await annotationsOf(win, PAPER_A))[0]!
    expect(origin.comment).toBe(COMMENT_FIRST)

    // 选择模式（INV-42）：从已有高亮里拖到外、从旁边拖入高亮——原生文字不改，仅 Ctrl+C 补词间空格，
    // 弹层可取消且不改选文，菜单与编辑器不误触
    await setToolbarToggle(win, '选择模式', true)
    const toolbar = win.getByTestId('selection-toolbar')
    for (const { from, to, text, copied } of CROSSING) {
      await dragSelect(win, from, to)
      await expect.poll(() => nativeSelectionText(win)).toBe(text)
      await expect(toolbar).toBeVisible({ timeout: 4000 })
      await copyByShortcut(app, win, copied)
      await win.keyboard.press('Escape')
      await expect(toolbar).toHaveCount(0)
      expect(await nativeSelectionText(win)).toBe(text)
      await expect(menu).toHaveCount(0)
      await expect(editorLayer).toHaveCount(0)
    }
    const cover = (await backRect.boundingBox())!
    await win.mouse.click(cover.x + cover.width / 2, cover.y + cover.height / 2)
    await settleFrames(win)
    await expect(menu).toHaveCount(0)
    await expect(editorLayer).toHaveCount(0)
    expect(await annotationsOf(win, PAPER_A)).toHaveLength(1)
    await setToolbarToggle(win, '选择模式', false)

    // 回常规改批注：有待写时点取消或按 Escape 先落库再收层（INV-141，不是丢弃）；原文不变
    let committed = COMMENT_FIRST
    for (const [close, text] of [['取消', COMMENT_CANCEL], ['Escape', COMMENT_ESCAPE]] as const) {
      const editor = await openNoteEditor(win, backRect)
      const input = editor.getByRole('textbox', { name: '批注内容' })
      await expect(input).toHaveValue(committed)
      await input.fill(text)
      await expect(editor).toHaveAttribute('data-save-state', 'dirty')
      if (close === '取消') await editor.getByRole('button', { name: '取消', exact: true }).click()
      else await input.press('Escape')
      await expect(editor).toHaveCount(0)
      await expect.poll(() => annotationCommentOf(win, PAPER_A, back.id)).toBe(text)
      committed = text
    }
    expect(await annotationsOf(win, PAPER_A)).toEqual([{ ...origin, comment: COMMENT_ESCAPE }])

    // 前处加同一句引文：列表按原文位置排（前处后建却在前），页码与批注分开呈现
    await dragSelect(win, { line: SENTENCE, nth: 0, offset: 0 }, { line: SENTENCE, nth: 0, offset: SENTENCE.length })
    await highlightSelection(win)
    await expect.poll(async () => (await annotationsOf(win, PAPER_A)).length).toBe(2)
    const ordered = [...await annotationsOf(win, PAPER_A)].sort((a, b) => a.start - b.start)
    const front = ordered[0]!
    const kept = ordered[1]!
    expect(front).toMatchObject({ quote: SENTENCE, page: 0, comment: '' })
    expect(front.suffix.startsWith(MIDDLE.slice(0, 8)), '前句之后是 MIDDLE 行').toBe(true)
    expect(kept).toEqual({ ...origin, comment: COMMENT_ESCAPE })
    const panel = await openNotesPanel(win)
    await expect.poll(() => fragmentIds(win)).toEqual([front.id, kept.id])
    const frontEntry = panel.locator(`[data-fragment-id="${front.id}"]`)
    const keptEntry = panel.locator(`[data-fragment-id="${kept.id}"]`)
    for (const entry of [frontEntry, keptEntry]) {
      await expect(entry.getByText('p.1 · 高亮', { exact: true })).toBeVisible()
      await expect(entry.getByText(SENTENCE, { exact: true })).toBeVisible()
    }
    await expect(frontEntry.getByText(COMMENT_ESCAPE, { exact: true })).toHaveCount(0)
    await expect(keptEntry.getByText(COMMENT_ESCAPE, { exact: true })).toBeVisible()

    // A 总评不等保存直接切已开的 B：B 显自己的实字，总评只落 A，两篇仍同夹
    await noteBody(win).fill(NOTE_A)
    const tabA = tabById(win, PAPER_A)
    const tabB = tabById(win, PAPER_B)
    await tabB.click()
    await expect(tabB).toHaveAttribute('aria-selected', 'true')
    await expect(tabA).toHaveAttribute('aria-selected', 'false')
    await expect(win.getByText(IDENT_B, { exact: true }).first()).toBeVisible({ timeout: 20_000 })
    await expect(win.getByText(IDENT_A, { exact: true })).toHaveCount(0)
    await openNotesPanel(win, '')
    await expect(win.getByTestId('fragment-list')).toHaveCount(0)
    await expect(win.getByTestId('annotation-rect')).toHaveCount(0)
    await expect.poll(async () => (await readNoteRow(userData, PAPER_A))?.contentMd ?? null, { timeout: 15_000 }).toBe(NOTE_A)
    expect((await readNoteRow(userData, PAPER_B))?.contentMd ?? '').toBe('')
    expect(await readAnnotationRows(userData, PAPER_B)).toEqual([])
    const owners = await folderOwners(userData, PAPER_A, PAPER_B)
    expect(owners.map((owner) => owner.id)).toEqual([PAPER_A, PAPER_B])
    expect(owners[0]!.folderId).toBeTruthy()
    expect(owners[1]!.folderId).toBe(owners[0]!.folderId)
    // 回 A 核实：实字、总评与两条片段都是 A 的
    await tabA.click()
    await expect(tabA).toHaveAttribute('aria-selected', 'true')
    await expect(win.getByText(IDENT_A, { exact: true }).first()).toBeVisible({ timeout: 20_000 })
    await openNotesPanel(win, NOTE_A)
    await expect.poll(() => fragmentIds(win)).toEqual([front.id, kept.id])
    await expect(win.getByTestId('annotation-rect')).toHaveCount(2)

    // 目标离开视口后从列表点正确条目：只有后句这一 ID 的色块闪烁，所压实字是后句
    await expect(backRect).toBeInViewport()
    const over = await win.locator('[data-page-root="1"]').evaluate((el) => {
      const box = (el.closest('.overflow-auto') as HTMLElement).getBoundingClientRect()
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    })
    await win.mouse.move(over.x, over.y)
    await win.mouse.wheel(0, 800)
    await expect(backRect).not.toBeInViewport()
    const mark = (await readFlashEvents(win)).length
    await keptEntry.locator('button').click({ modifiers: ['Control'] })
    await expectFlashSince(win, mark, { id: kept.id, page: '1', first: true }, BACK_ROW)
    await expect(backRect).toBeInViewport()

    // 菜单删这一条、一次撤销：恢复的是已提交的批注，ID 为重建的新 ID
    await backRect.click()
    await deleteAnnotationDirectly(menu)
    await expect(backRect).toHaveCount(0)
    await expect.poll(async () => (await readTopicStack(win)).past.at(-1)).toBe('annotation-delete')
    await readerUndoButton(win).click()
    await expect.poll(async () => (await annotationsOf(win, PAPER_A)).length).toBe(2)
    const rebuilt = (await annotationsOf(win, PAPER_A)).find((row) => row.id !== front.id)
    if (rebuilt === undefined) throw new Error('撤销后未重建后句标注')
    expect(rebuilt).toEqual({ ...kept, id: expect.any(String), createdAt: expect.any(String) })
    expect(rebuilt.id).not.toBe(kept.id)
    await expect(rectOf(win, rebuilt.id)).toHaveCount(1)
    await expect.poll(async () => (await readTopicStack(win)).future).toEqual(['annotation-delete'])

    // 真关标签再重开：已关闭实例的历史不恢复，内容保留，列表回查落到重建的那一条
    await tabA.locator('.rdr-tab-close').click()
    const confirm = await expectCloseConfirmDialog(win)
    await confirm.close.click()
    await expect(tabA).toHaveCount(0)
    await expect(tabB).toHaveAttribute('aria-selected', 'true')
    await openByVenue(win, VENUE_A, IDENT_A)
    await expect.poll(async () => {
      const stack = await readTopicStack(win)
      return { past: stack.past, future: stack.future }
    }).toEqual({ past: [], future: [] })
    await expect(readerUndoButton(win)).toBeDisabled()
    await expect(readerRedoButton(win)).toBeDisabled()
    const reopened = await openNotesPanel(win, NOTE_A)
    const rebuiltEntry = reopened.locator(`[data-fragment-id="${rebuilt.id}"]`)
    await expect(rebuiltEntry.getByText(COMMENT_ESCAPE, { exact: true })).toBeVisible()
    const reopenMark = (await readFlashEvents(win)).length
    await rebuiltEntry.locator('button').click({ modifiers: ['Control'] })
    await expectFlashSince(win, reopenMark, { id: rebuilt.id, page: '1', first: true }, BACK_ROW)
    await expect(rectOf(win, rebuilt.id)).toBeInViewport()
  } finally {
    await app.close()
  }
})

test('RW3 交错同起点两笔标注：同起点按创建次序、菜单删除一次撤销重建并定位、图侧片段 Ctrl＋左键回跳定位实际目标', async () => {
  test.setTimeout(120_000)
  const longParts = [leftRows[0].slice(2), leftRows[1], leftRows[2], leftRows[3].slice(0, 7)]
  const shortParts = [leftRows[0].slice(2), leftRows[1].slice(0, 5)]
  const longQuote = longParts.join('')
  const shortQuote = shortParts.join('')
  /** 两笔首块同在 L1 行：目标首块所压实字与紧随其后的对栏行。 */
  const firstRow = { text: leftRows[0], after: rightRows[0] }
  const { app, win } = await openJourney(async (dir) => {
    await seedPdf(dir, PAPER_T, TITLE_T, 'RW3 期刊丙', createEvidencePdf('interleaved'))
    await seedGraph(dir, { nodes: [{ paperId: PAPER_T, title: TITLE_T, year: 2026, month: 1, slot: 0 }], edges: [] })
  })
  try {
    await installFlashTrace(win)
    await win.getByText(TITLE_T, { exact: true }).first().dblclick()
    await setToolbarToggle(win, '展开或收起目录侧栏', false)
    await setToolbarToggle(win, '展开或收起研究面板', true)
    /** 某条标注各段所压实字（自上而下）。 */
    const textsOf = async (id: string): Promise<string[]> => (await blockRows(win, id)).map((row) => row.text)

    // 第一笔：左栏正拖，跨对栏文字仍是一条同栏多段标注，带已提交批注。写完即记下它的 ID
    await dragSelect(win, { line: leftRows[0], offset: 2 }, { line: leftRows[3], offset: 7 })
    await highlightSelection(win)
    await expect.poll(async () => (await annotationsOf(win, PAPER_T)).length).toBe(1)
    const first = (await annotationsOf(win, PAPER_T))[0]!
    expect(first).toMatchObject({ page: 1, quote: longQuote, parts: longParts, comment: '' })
    await saveComment(win, COMMENT_T, PAPER_T)
    const committed = { ...first, comment: COMMENT_T }
    expect(await annotationsOf(win, PAPER_T)).toEqual([committed])
    // 第二笔：显式选择模式（INV-42 矩形穿透）从同一处起拖、终点不同。原生选区含对栏文字，
    // 复制结果只含本栏各段
    await setToolbarToggle(win, '选择模式', true)
    await dragSelect(win, { line: leftRows[0], offset: 2 }, { line: leftRows[1], offset: 5 })
    const native = await nativeSelectionText(win)
    for (const piece of [shortParts[0], rightRows[0], shortParts[1]]) expect(native).toContain(piece)
    await copyByShortcut(app, win, ' flow upstream L2 wa')
    await highlightSelection(win)
    await setToolbarToggle(win, '选择模式', false)
    // 第二笔＝与第一笔 ID 不同的那一行
    await expect.poll(async () => (await annotationsOf(win, PAPER_T)).length).toBe(2)
    const both = await annotationsOf(win, PAPER_T)
    const second = both.find((row) => row.id !== first.id)
    if (second === undefined) throw new Error('第二笔未落库')
    expect(both).toEqual(expect.arrayContaining([committed, second]))
    expect(second).toMatchObject({ page: 1, quote: shortQuote, parts: shortParts, comment: '' })
    expect(second.start, '两笔同一起点').toBe(first.start)
    await expect(rectOf(win, first.id)).toHaveCount(longParts.length)
    await expect(rectOf(win, second.id)).toHaveCount(shortParts.length)
    // 同起点按创建次序
    await openNotesPanel(win)
    await expect.poll(() => fragmentIds(win)).toEqual([first.id, second.id])
    expect((await readTopicStack(win)).past)
      .toEqual(['annotation-create', 'annotation-comment-save', 'annotation-create'])

    // 两笔首块重叠：点先建一笔独有的末块开菜单删除
    await rectOf(win, first.id).last().click()
    await deleteAnnotationDirectly(win.getByTestId('annotation-menu'))
    await expect(rectOf(win, first.id)).toHaveCount(0)
    await expect.poll(async () => (await readTopicStack(win)).past.at(-1)).toBe('annotation-delete')
    // 一次撤销：历史结算后定位到重建目标（新 ID，各段与批注还原）——只有它的首块闪，各段落回原行
    const undoMark = (await readFlashEvents(win)).length
    await readerUndoButton(win).click()
    await expect.poll(async () => (await annotationsOf(win, PAPER_T)).length).toBe(2)
    const rebuilt = (await annotationsOf(win, PAPER_T)).find((row) => row.id !== first.id && row.id !== second.id)
    if (rebuilt === undefined) throw new Error('撤销后未重建多段标注')
    expect(rebuilt).toEqual({ ...committed, id: expect.any(String), createdAt: expect.any(String) })
    expect(rebuilt.id).not.toBe(first.id)
    await expect(rectOf(win, rebuilt.id)).toHaveCount(longParts.length)
    await expectFlashSince(win, undoMark, { id: rebuilt.id, page: '2', first: true }, firstRow)
    expect(await textsOf(rebuilt.id)).toEqual(leftRows.slice(0, longParts.length))
    await expect.poll(async () => (await readTopicStack(win)).future).toEqual(['annotation-delete'])

    // 图侧片段 Ctrl＋左键回跳：阅读器重挂后只认本次水位之后新增的闪烁；首块闪（现行合同），其余段不闪
    const side = { title: TITLE_T, pageLabel: 'p.2 · 高亮', readyText: leftRows[0] }
    const longMark = await jumpFromGraph(win, { ...side, id: rebuilt.id, quote: longQuote })
    await expectFlashSince(win, longMark, { id: rebuilt.id, page: '2', first: true }, firstRow)
    expect(await textsOf(rebuilt.id)).toEqual(leftRows.slice(0, longParts.length))
    expect(await textsOf(second.id)).toEqual(leftRows.slice(0, shortParts.length))
    const shortMark = await jumpFromGraph(win, { ...side, id: second.id, quote: shortQuote })
    await expectFlashSince(win, shortMark, { id: second.id, page: '2', first: true }, firstRow)
  } finally {
    await app.close()
  }
})

test('RW3 点击 PDF 标注：可见片段不滚，视野外的引文只滚入片段列表', async () => {
  const paperId = 'rw3-scroll'
  const lines = Array.from({ length: 10 }, (_, i) => `Flow sample ${10 + i}`)
  const { app, win } = await openJourney(async (dir) => {
    await seedPdf(dir, paperId, '片段反向定位', VENUE_A, createMultiLinePdf(lines))
    let startOffset = 0
    for (const [i, quoteText] of lines.entries()) {
      await seedAnnotation(dir, {
        id: `flow-${i}`, paperId, page: 0, kind: 'highlight', color: 'yellow',
        quoteText, prefixText: '', suffixText: '', startOffset, endOffset: startOffset + quoteText.length, comment: ''
      })
      startOffset += quoteText.length
    }
  })
  try {
    await openByVenue(win, VENUE_A, lines[0]!)
    const panel = await openNotesPanel(win)
    const listTop = () => panel.getByTestId('fragment-list').evaluate((el) => el.parentElement!.scrollTop)
    const outside = () => win.evaluate(() => {
      const pdf = document.querySelector('[data-page-column="ready"]')!.closest('.overflow-auto')!
      const boxes = [pdf, document.querySelector('.rdr-research-body')!, document.querySelector('main')!, document.scrollingElement!]
      return {
        positions: boxes.map((el) => [el.scrollLeft, el.scrollTop]),
        tabTop: document.querySelector('.rdr-tab')!.getBoundingClientRect().top
      }
    })
    for (const i of [0, lines.length - 1]) {
      const block = rectOf(win, `flow-${i}`)
      const fragment = panel.locator(`[data-fragment-id="flow-${i}"]`)
      const quote = fragment.getByText(lines[i]!, { exact: true })
      await block.scrollIntoViewIfNeeded()
      await expect(block).toBeInViewport({ ratio: 1 })
      await expect(quote).toBeVisible()
      if (i === 0) await expect(fragment).toBeInViewport({ ratio: 1 })
      else await expect(fragment).not.toBeInViewport()
      const before = await outside()
      const top = await listTop()
      await block.click()
      await expect(fragment).toHaveAttribute('data-highlight', 'true')
      await expect(quote).toBeInViewport({ ratio: 1 })
      await settleFrames(win)
      if (i === 0) expect(await listTop()).toBe(top)
      else expect(await listTop()).toBeGreaterThan(top)
      expect(await outside()).toEqual(before)
      await win.getByTestId('annotation-menu').getByRole('button', { name: '取消', exact: true }).click()
    }

    // RW3 同一标注重新定位（UI04 定位条款＋INV-34 nearest）：同一末条被用户滚出
    // 列表视口后，再次单击同一色块——同 ID 新序号必须重发滚动信号。核对同一片段
    // 高亮、引文实字可见、列表滚回刚好可见位、PDF 与外层零位移、菜单照常可取消。
    // 同位比较只验证重发（两次同从滚动位 0 起步、内容几何不变，逐位复现同一收敛
    // 值，不造像素常数）；最小量由单测几何另证。手滚准备写列表内部滚动面
    // （fragment-list 父容器=生产有效滚动容器）
    const lastIndex = lines.length - 1
    const fragmentLast = panel.locator(`[data-fragment-id="flow-${lastIndex}"]`)
    const blockLast = rectOf(win, `flow-${lastIndex}`)
    const converged = await listTop()
    await panel.getByTestId('fragment-list').evaluate((el) => {
      const scroller = el.parentElement
      if (scroller instanceof HTMLElement) scroller.scrollTop = 0
    })
    await expect(fragmentLast).not.toBeInViewport()
    const beforeRe = await outside()
    await expect(blockLast).toBeInViewport()
    await blockLast.click()
    await expect(fragmentLast).toHaveAttribute('data-highlight', 'true')
    await expect(fragmentLast.getByText(lines[lastIndex]!, { exact: true })).toBeInViewport({ ratio: 1 })
    await settleFrames(win)
    expect(await listTop(), '同一 ID 新序号滚回同一收敛位').toBe(converged)
    expect(await outside(), 'PDF 与外层滚动面零位移').toEqual(beforeRe)
    await win.getByTestId('annotation-menu').getByRole('button', { name: '取消', exact: true }).click()
  } finally {
    await app.close()
  }
})
