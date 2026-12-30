/** P5 / UI04：Linux 私有真窗从实字起拖。程序写原生端点不能证明入栏，其他平台不代签。 */
import { expect, test, type Page } from '@playwright/test'
import { readMarkFrame, underlineCoverage } from './helpers/selection-flow-mark'
import { createFlowPdf, type FlowOrder } from '../utils/pdf-flow'
import { flowCases, flowClipboard, flowItems, flowPoints } from '../utils/pdf-flow-reference'
import { relaunchAndOpen, seedAndLaunch } from './reader-text-shared'
import { deleteAnnotationDirectly } from './helpers/annotation-delete'
import { readerUndoButton, readTopicStack } from './helpers/w11-t-history-controls'
import {
  annotationsOf, caret, copyByShortcut, expectClipboard, expectFlashSince, installFlashTrace,
  openNoteEditor, plantClipboardSentinel, rectOf, setToolbarToggle, type SpanAt
} from './helpers/reader-fragment-journey'

type Example = (typeof flowCases)[number]
type Direction = 'forward' | 'reverse'
const paper = 'e2e-seed-paper'
const layer = '[data-page-root="2"] .textLayer'
const example = (name: string): Example => flowCases.find(c => c.name === name)!

/** 两种内容流的页内位置及插入空白来自 P0 手标，不读取应用的范围、版面或锚。 */
function reference(order: FlowOrder, ref: Example) {
  const lines = flowItems.map(([text, a, b]) => ({ text, start: order === 'columns' ? a : b }))
    .sort((a, b) => a.start - b.start)
  const raw = lines.reduce((s, row) => s.padEnd(row.start) + row.text, '')
  const { left, right } = ref[order]
  const parts = [...left, ...right].map(([startOffset, endOffset]) => ({
    startOffset, endOffset, quoteText: raw.slice(startOffset, endOffset),
    prefixText: raw.slice(Math.max(0, startOffset - 32), startOffset), suffixText: raw.slice(endOffset, endOffset + 32)
  }))
  expect(parts.map(p => p.quoteText).join('')).toBe(ref.quote)
  const grouped = left.length && right.length
    ? { version: 2, columnBreak: left.length, parts }
    : parts.length > 1 ? { version: 1, parts } : undefined
  const visibleLines = lines.filter(row => row.text.trim())
  const first = visibleLines.findIndex(row => row.start <= parts[0]!.startOffset && row.start + row.text.length > parts[0]!.startOffset)
  const selected = visibleLines.map(({ text, start }) => [...text].filter((ch, i) =>
    ch.trim() && parts.some(p => p.startOffset <= start + i && start + i < p.endOffset)).join(''))
  return {
    first: { text: visibleLines[first]!.text, after: visibleLines[first + 1]!.text },
    rows: visibleLines.map(row => row.text), selected,
    anchor: { ...parts[0]!, quoteText: ref.quote, multiAnchor: grouped }
  }
}

type Expected = ReturnType<typeof reference>

/** 按实字中心读灰块和标注。首末行只比实际覆盖到的字，不把部分选择扩大成整行。 */
async function covered(win: Page, kind: 'selection-rect' | 'annotation-rect', expected: Expected) {
  return win.locator('[data-page-root="2"]').evaluate((page, args) => {
    const rects = Array.from(page.querySelectorAll(`[data-testid="${args.kind}"]`), el => el.getBoundingClientRect())
    const spans = Array.from(page.querySelectorAll('.textLayer span'))
    const range = document.createRange()
    return args.rows.map(text => {
      const node = spans.find(s => s.textContent === text)?.firstChild
      if (!(node instanceof Text)) throw new Error(`样本行未呈现：${text}`)
      return [...text].filter((ch, i) => {
        if (!ch.trim()) return false
        range.setStart(node, i)
        range.setEnd(node, i + 1)
        const letter = range.getBoundingClientRect()
        const x = (letter.left + letter.right) / 2, y = (letter.top + letter.bottom) / 2
        return rects.some(r => r.left <= x && x <= r.right && r.top <= y && y <= r.bottom)
      }).join('')
    })
  }, { kind, rows: expected.rows })
}

async function realPoint(win: Page, at: SpanAt) {
  const point = await caret(win, at)
  const actual = await win.evaluate(({ x, y }) => {
    const target = document.elementFromPoint(x, y)?.closest('span')
    const hit = document.caretRangeFromPoint(x, y)
    return { line: target?.textContent, offset: hit?.startContainer === target?.firstChild ? hit?.startOffset : null }
  }, point)
  expect(actual, '字形插入位置和真实命中都须与手标相符').toEqual(at)
  return point
}

async function drag(win: Page, order: FlowOrder, ref: Example, direction: Direction, final: Expected) {
  const [a, b] = ref[direction].map(key => flowPoints[key])
  const back = direction === 'forward' ? flowPoints.c2 : flowPoints.d1
  const fold = ref.name === 'S3'
  const targets = fold ? [a!, b!, back] : [a!, b!]
  for (const at of targets) {
    const line = win.locator(layer).getByText(at.line, { exact: true })
    await expect(line).toBeAttached({ timeout: 20_000 })
    await line.scrollIntoViewIfNeeded()
  }
  const from = await realPoint(win, a!), to = await realPoint(win, b!)
  const last = fold ? await realPoint(win, back) : null
  const entered = fold ? reference(order, ref) : final
  const toolbar = win.getByTestId('selection-toolbar')
  await win.mouse.move(from.x, from.y)
  await win.mouse.down()
  try {
    await win.mouse.move(to.x, to.y)
    await expect(win.getByTestId('selection-rect').first()).toBeVisible()
    expect(await covered(win, 'selection-rect', entered), '按住时的逐字灰块').toEqual(entered.selected)
    await expect(toolbar).toBeVisible()
    expect(await covered(win, 'selection-rect', entered), '停顿不得换字').toEqual(entered.selected)
    if (last) {
      // P0 原件两栏净空在 150pt 处。退缝后仍保留对栏，再扫回原栏的另一段。
      const gapX = await win.locator(layer).evaluate(el => {
        const box = el.getBoundingClientRect()
        return box.left + box.width * 150 / 306
      })
      await win.mouse.move(gapX, to.y)
      await win.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
      expect(await covered(win, 'selection-rect', entered), '退缝保持最近有效端点').toEqual(entered.selected)
      await win.mouse.move(last.x, last.y)
      await expect.poll(() => covered(win, 'selection-rect', final)).toEqual(final.selected)
    }
  } finally {
    await win.mouse.up()
  }
  await expect(toolbar).toBeVisible()
  expect(await covered(win, 'selection-rect', final), '松手保留最终灰块').toEqual(final.selected)
}

type Release = Awaited<ReturnType<typeof readMarkFrame>>

async function checkRecord(win: Page, expected: Expected, comment: string, kind: 'highlight' | 'underline', release: Release) {
  await expect.poll(async () => (await annotationsOf(win, paper)).length).toBe(1)
  const row = await win.evaluate(async paperId => {
    const result = await window.api.reader.listAnnotations({ paperId })
    if (!result.ok) throw new Error(result.error.message)
    const a = result.data[0]!
    return { id: a.id, page: a.page, kind: a.kind, comment: a.comment, anchor: {
      startOffset: a.startOffset, endOffset: a.endOffset, prefixText: a.prefixText,
      suffixText: a.suffixText, quoteText: a.quoteText, multiAnchor: a.multiAnchor
    } }
  }, paper)
  expect(row).toEqual({ id: row.id, page: 1, kind, comment, anchor: expected.anchor })
  if (kind === 'highlight') {
    await expect.poll(() => covered(win, 'annotation-rect', expected)).toEqual(expected.selected)
  } else {
    await expect.poll(async () => underlineCoverage(release, await readMarkFrame(win, expected.rows, row.id))).toEqual(expected.selected)
  }
  return row.id
}

function journey(order: FlowOrder, name: string, direction: Direction) {
  const ref = example(name)
  const end = name === 'S3' ? example(direction === 'forward' ? 'S3-back-left' : 'S3-back-right') : ref
  const action = direction === 'forward' ? '高亮' : '下划线'
  const kind = direction === 'forward' ? 'highlight' : 'underline'
  const title = `页内接续 ${order} ${name} ${direction}`
  test(`P5 ${title}：停顿${name === 'S3' ? '、退缝与折返' : ''}、复制、${action}、撤删、重开和回查`, async () => {
    const expected = reference(order, end)
    const copied = flowClipboard[end.name]!
    const comment = `多段批注：${title}`
    const { app, userData } = await seedAndLaunch(title, createFlowPdf(order))
    let restored: string
    let release: Release
    try {
      const win = await app.firstWindow()
      await win.getByText(title, { exact: true }).first().dblclick()
      await setToolbarToggle(win, '展开或收起目录侧栏', false)
      await setToolbarToggle(win, '展开或收起研究面板', false)
      await drag(win, order, ref, direction, expected)
      release = await readMarkFrame(win, [])
      expect(release.correctSource && release.boxes.length > 0).toBe(true)
      await copyByShortcut(app, win, copied)
      await win.getByTestId('selection-toolbar').getByRole('button', { name: action, exact: true }).click()
      const original = await checkRecord(win, expected, '', kind, release)
      const editor = await openNoteEditor(win, rectOf(win, original).first())
      await editor.getByRole('textbox', { name: '批注内容' }).fill(comment)
      await expect.poll(async () => (await readTopicStack(win)).past).toEqual(['annotation-create', 'annotation-comment-save'])
      await deleteAnnotationDirectly(editor)
      await expect(win.getByTestId('annotation-rect')).toHaveCount(0)
      expect((await annotationsOf(win, paper)).length).toBe(0)
      await readerUndoButton(win).click()
      restored = await checkRecord(win, expected, comment, kind, release)
      expect(restored).not.toBe(original)
    } finally {
      await app.close()
    }
    const next = await relaunchAndOpen(userData, title)
    try {
      const win = next.win
      await setToolbarToggle(win, '展开或收起研究面板', true)
      await win.getByTestId('reader-research').getByRole('tab', { name: '笔记' }).click()
      const entry = win.getByTestId('fragment-list').getByRole('listitem')
      await expect(entry).toHaveCount(1)
      await expect(entry).toHaveAttribute('data-fragment-id', restored)
      const fragment = entry.locator('button[aria-keyshortcuts="Enter"]')
      await expect(fragment).toHaveCount(1)
      const expand = entry.getByRole('button', { name: '展开引文', exact: true })
      const summary = `${end.quote.slice(0, 60)}…`
      if (end.quote.length > 60) {
        await expect(fragment.getByText(summary, { exact: true })).toBeVisible()
        expect(await fragment.getByText(summary, { exact: true }).textContent()).toBe(summary)
        await expand.click()
      } else {
        await expect(expand).toHaveCount(0)
      }
      await expect(fragment.getByText(end.quote, { exact: true })).toBeVisible()
      expect(await fragment.getByText(end.quote, { exact: true }).textContent()).toBe(end.quote)
      if (end.quote.length > 60) {
        await entry.getByRole('button', { name: '收起引文', exact: true }).click()
        await expect(fragment.getByText(summary, { exact: true })).toBeVisible()
      }
      await expect(fragment.getByText(comment, { exact: true })).toBeVisible()
      await installFlashTrace(win)
      await fragment.click({ modifiers: ['Control'] })
      const heights = kind === 'underline' ? release.boxes.map(r => (r.bottom - r.top) / release.height) : undefined
      await expectFlashSince(win, 0, { id: restored, page: '2', first: true }, expected.first, heights)
      expect(await checkRecord(win, expected, comment, kind, release)).toBe(restored)
      await rectOf(win, restored).first().click()
      await plantClipboardSentinel(next.app)
      await win.getByRole('button', { name: '复制引文', exact: true }).click()
      await expectClipboard(next.app, copied)
    } finally {
      await next.app.close()
    }
  })
}

if (process.platform === 'linux') {
  for (const order of ['columns', 'interleaved'] as const) {
    for (const name of ['S2', 'S5-B-E', 'S3']) {
      journey(order, name, 'forward')
      journey(order, name, 'reverse')
    }
  }
}
