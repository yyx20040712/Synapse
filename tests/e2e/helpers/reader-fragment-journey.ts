/**
 * RW3 片段笔记与原文回查旅程共用助手（reader-fragment-journey.spec 消费；专项
 * docs/superpowers/plans/2026-12-23-reading-and-notes.md §RW3，验 UI04、V08i、V08j，
 * 守 INV-20/24/42/141）。
 * - 独立测试库：应用自建迁移→调用方种子→e2e-env 常规启动，1024×768 首窗；
 * - 寻址：同名文献按标题会命中两处——标签按 data-tab-id、文献行按 venue、色块按标注 ID；
 * - 真实拖选：端点取字形插入位置，先滚锚不写死坐标。Linux 私有显示用原生扩选；
 *   其他平台合成鼠标不扩展原生选区，沿 annotation-parts.spec 约定直接设置两端（INV-170）；
 * - 只读回读：reader.listAnnotations 与活库 SELECT（固定语句＋参数绑定），不发写、不注入 store；
 * - 闪烁迹：页内 MutationObserver 只记 locate-flash 类新增时刻的色块身份（标注 ID、页盒、
 *   是否首块；只观察不注入，lineage-note-dom-trace 同型）。该类 1.2 秒即摘除，事后查 DOM 会漏，
 *   也会把上一轮闪烁误当本轮；读数一律取动作之前水位之后的新增事件，所压实字由 blockRows
 *   在查到后按同一位置读出。
 */
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { bootstrapMigrations, launch, liveDbScript, seedPaperRow } from '../e2e-env'
import { nodeG } from './lineage-b5-fixtures'

/** 文本层寻址：整行实字、同字行的序号（0 起，缺省首行）与行内偏移。 */
export interface SpanAt {
  line: string
  nth?: number
  offset: number
}

export interface Journey {
  app: ElectronApplication
  win: Page
  userData: string
}

/** 标注只读投影；parts=同栏多段各段引文（连续选文无该字段）。 */
export interface AnnotationView {
  id: string
  page: number
  quote: string
  prefix: string
  suffix: string
  start: number
  end: number
  comment: string
  createdAt: string
  parts: string[] | undefined
}

/** 一次 locate-flash 的色块身份：标注 ID、所在页盒、是否为该 ID 在页盒内的首个色块。 */
export interface FlashEvent {
  id: string | null
  page: string | null
  first: boolean
}

/** 期望的闪烁目标（同一组色块身份，ID 必有）。 */
export interface FlashTarget {
  id: string
  page: string
  first: boolean
}

/** 一个色块所压实字与其后一行实字（同字句靠 after 区分前后）。 */
export interface BlockRow {
  text: string
  after: string
}

interface FlashWindow {
  __rw3Flash?: FlashEvent[]
}

/** 每例独立测试库：应用自建迁移→调用方种子→常规启动→1024×768 首窗。 */
export async function openJourney(seed: (userData: string) => Promise<void>): Promise<Journey> {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-rw3-fragment-'))
  await bootstrapMigrations(userData)
  await seed(userData)
  const app = await launch(userData)
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1024, height: 768 })
  await expect(win.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  return { app, win, userData }
}

/** PDF 落盘＋papers 行；venue 是同名文献在文献库行上的区分实字。 */
export async function seedPdf(
  userData: string, paperId: string, title: string, venue: string, bytes: Uint8Array
): Promise<void> {
  const sha = createHash('sha256').update(bytes).digest('hex')
  const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
  const abs = join(userData, 'files', ...fileRef.split('/'))
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, bytes)
  await seedPaperRow(userData, fileRef, sha, title, paperId, { venue })
}

/** 从文献库按期刊实字双击打开（同名文献按 venue 区分），等 PDF 标识实字入场。 */
export async function openByVenue(win: Page, venue: string, identity: string): Promise<void> {
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  const row = win.locator('.lib-row', { hasText: venue })
  await expect(row).toBeVisible({ timeout: 10_000 })
  await row.dblclick()
  await expect(win.getByText(identity, { exact: true }).first()).toBeVisible({ timeout: 20_000 })
}

/** 阅读器标签（篇号寻址——同题标签按标题会命中两处）。 */
export function tabById(win: Page, paperId: string): Locator {
  return win.locator(`.rdr-tab[data-tab-id="${paperId}"]`)
}

/** 某条标注的全部色块。 */
export function rectOf(win: Page, annotationId: string): Locator {
  return win.locator(`[data-testid="annotation-rect"][data-annotation-id="${annotationId}"]`)
}

/** 工具栏开关钮（aria-pressed 同源）：目标态已在场则不点，免得把状态切反。 */
export async function setToolbarToggle(win: Page, name: string, pressed: boolean): Promise<void> {
  const button = win.getByRole('button', { name, exact: true })
  if ((await button.getAttribute('aria-pressed') === 'true') !== pressed) await button.click()
  await expect(button).toHaveAttribute('aria-pressed', String(pressed))
}

function lineSpan(win: Page, at: SpanAt): Locator {
  return win.locator('.textLayer').getByText(at.line, { exact: true }).nth(at.nth ?? 0)
}

/** 字形插入位置：该行 offset 处折叠 Range 的 x，与行中线 y。 */
export async function caret(win: Page, at: SpanAt): Promise<{ x: number; y: number }> {
  return lineSpan(win, at).evaluate((el, offset) => {
    const range = document.createRange()
    range.setStart(el.firstChild!, offset)
    range.collapse(true)
    const box = el.getBoundingClientRect()
    return { x: Math.round(range.getBoundingClientRect().x), y: Math.round(box.top + box.height / 2) }
  }, at.offset)
}

/** 真实拖选 from→to：两端先滚锚并确认在视口内。 */
export async function dragSelect(win: Page, from: SpanAt, to: SpanAt): Promise<void> {
  for (const at of [from, to]) {
    const span = lineSpan(win, at)
    await expect(span).toBeAttached({ timeout: 20_000 })
    await span.scrollIntoViewIfNeeded()
    await expect(span).toBeInViewport()
  }
  if (process.platform !== 'linux') {
    // Windows CI 合成鼠标不扩展原生选区，按 INV-170 直接设置两端（寻址与 Linux 同一口径）。
    await win.evaluate(({ from, to }) => {
      const text = (at: SpanAt): Node => Array.from(document.querySelectorAll('.textLayer span'))
        .filter((el) => el.textContent === at.line)[at.nth ?? 0]!.firstChild!
      window.getSelection()!.setBaseAndExtent(text(from), from.offset, text(to), to.offset)
    }, { from, to })
    return
  }
  // 私有显示中用原生扩选。端点取字形插入位置，不用整行宽度估算变宽字符。
  const a = await caret(win, from)
  const b = await caret(win, to)
  await win.mouse.move(a.x, a.y)
  await win.mouse.down()
  try {
    await win.mouse.move(b.x, b.y)
  } finally {
    await win.mouse.up()
  }
}

/** 选区工具条出现后点「高亮」。 */
export async function highlightSelection(win: Page): Promise<void> {
  const toolbar = win.getByTestId('selection-toolbar')
  await expect(toolbar).toBeVisible({ timeout: 4000 })
  await toolbar.getByRole('button', { name: '高亮', exact: true }).click()
}

/** 原生选区文字（行间换行不计——与页内文本序逐 span 拼接同口径）。 */
export function nativeSelectionText(win: Page): Promise<string> {
  return win.evaluate(() => (window.getSelection()?.toString() ?? '').replace(/\n/g, ''))
}

/** 剪贴板哨兵：先盖掉旧值，随后读到的期望文字只能来自本次复制。 */
export async function plantClipboardSentinel(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ clipboard }) => clipboard.writeText('复制前哨兵'))
}

export async function expectClipboard(app: ElectronApplication, expected: string): Promise<void> {
  await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe(expected)
}

/** 阅读器真实 Ctrl+C（焦点不在编辑框）。 */
export async function copyByShortcut(app: ElectronApplication, win: Page, expected: string): Promise<void> {
  await plantClipboardSentinel(app)
  await win.keyboard.press('Control+c')
  await expectClipboard(app, expected)
}

/** 常规单击色块→菜单「添加笔记」→批注编辑器（返回编辑器根，data-save-state 挂其上）。 */
export async function openNoteEditor(win: Page, block: Locator): Promise<Locator> {
  await block.click()
  await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
  const editor = win.getByTestId('annotation-editor')
  await expect(editor).toBeVisible()
  return editor
}

/** 标注只读回读（reader.listAnnotations——主进程读库）。 */
export async function annotationsOf(win: Page, paperId: string): Promise<AnnotationView[]> {
  return win.evaluate(async (pid) => {
    const res = await window.api.reader.listAnnotations({ paperId: pid })
    if (!res.ok) throw new Error(`listAnnotations 失败: ${res.error.message}`)
    return res.data.map((a) => ({
      id: a.id, page: a.page, quote: a.quoteText, prefix: a.prefixText, suffix: a.suffixText,
      start: a.startOffset, end: a.endOffset, comment: a.comment, createdAt: a.createdAt,
      parts: a.multiAnchor?.parts.map((part) => part.quoteText)
    }))
  }, paperId)
}

/** 阅读器笔记面板片段列表的条目 ID 序（INV-24 文档序消费面）。 */
export function fragmentIds(win: Page): Promise<Array<string | null>> {
  return win.getByTestId('fragment-list').locator('[data-fragment-id]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-fragment-id')))
}

/** 两篇文献的归属夹只读回读（固定语句＋参数绑定，按 id 升序）。 */
export async function folderOwners(
  userData: string, paperA: string, paperB: string
): Promise<Array<{ id: string; folderId: string }>> {
  return await liveDbScript(userData, 'all',
    'SELECT id, folder_id AS folderId FROM papers WHERE id IN (?, ?) ORDER BY id', [paperA, paperB]) as Array<{ id: string; folderId: string }>
}

/** 安装闪烁迹（先于任何回查动作；重装即清空旧迹）。 */
export async function installFlashTrace(win: Page): Promise<void> {
  await win.evaluate(() => {
    const events: FlashEvent[] = []
    ;(window as unknown as FlashWindow).__rw3Flash = events
    new MutationObserver((records) => {
      for (const record of records) {
        const el = record.target
        if (!(el instanceof Element) || !el.classList.contains('locate-flash')) continue
        if (typeof record.oldValue === 'string' && record.oldValue.split(/\s+/).includes('locate-flash')) continue
        const root = el.closest('[data-page-root]')
        const id = el.getAttribute('data-annotation-id')
        events.push({
          id,
          page: root?.getAttribute('data-page-root') ?? null,
          first: id !== null && el === root?.querySelector(`[data-annotation-id="${id}"]`)
        })
      }
    }).observe(document.body, { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['class'] })
  })
}

export function readFlashEvents(win: Page): Promise<FlashEvent[]> {
  return win.evaluate(() => (window as unknown as FlashWindow).__rw3Flash ?? [])
}

/** 某条标注全部色块所压实字，按页内位置自上而下（首块即下标 0）。取字：竖向中心落在色块内
 *  且横向相交的 span 按文档序拼接（空白项不算文字）；after=最后一个所压 span 之后的下一个 span。
 * 下划线只画在行底，按实测线底和松手灰块的相对行高还原对应行带，不从期望行文本推位置。 */
export async function blockRows(win: Page, annotationId: string, underlineHeights?: number[]): Promise<BlockRow[]> {
  return win.evaluate(({ id, heights }) => {
    const rowOf = (el: Element, index: number): BlockRow => {
      const spans = Array.from(el.closest('[data-page-root]')?.querySelectorAll<HTMLElement>('.textLayer span') ?? [])
        .filter((span) => (span.textContent ?? '').trim() !== '')
      const box = el.getBoundingClientRect()
      const height = heights?.[index]
      const top = height === undefined ? box.top
        : box.bottom - height * el.closest('[data-page-root]')!.querySelector('.textLayer')!.getBoundingClientRect().height
      const under = spans.filter((span) => {
        const b = span.getBoundingClientRect()
        const mid = (b.top + b.bottom) / 2
        return mid >= top - 1 && mid <= box.bottom + 1 && b.left < box.right && b.right > box.left
      })
      const last = under[under.length - 1]
      const next = last === undefined ? undefined : spans[spans.indexOf(last) + 1]
      return { text: under.map((span) => span.textContent ?? '').join(''), after: next?.textContent ?? '' }
    }
    return Array.from(document.querySelectorAll('[data-testid="annotation-rect"]'))
      .filter((el) => el.getAttribute('data-annotation-id') === id)
      .map(rowOf)
  }, { id: annotationId, heights: underlineHeights })
}

/** 自 mark 之后只发生一次闪烁，且正是 target 这一块（轮询到齐；多一条、换一块即红）；
 *  随后经 blockRows 读首块（下标 0）所压实字与其后一行实字。 */
export async function expectFlashSince(win: Page, mark: number, target: FlashTarget, row: BlockRow, underlineHeights?: number[]): Promise<void> {
  await expect.poll(async () => (await readFlashEvents(win)).slice(mark), { timeout: 15_000 }).toEqual([target])
  expect((await blockRows(win, target.id, underlineHeights))[0], '闪烁色块所压实字').toEqual(row)
}

/** 图侧回跳：进脉络→选卡→核片段条目的页码与引文→确认阅读器未挂载（无旧色块可冒充）→
 *  Ctrl＋左键点击条目→等目标页文字入场。返回点击前的闪烁迹水位。 */
export async function jumpFromGraph(win: Page, target: {
  title: string; id: string; quote: string; pageLabel: string; readyText: string
}): Promise<number> {
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await nodeG(win, target.title).click()
  const entry = win.getByTestId('lineage-side-fragments').locator(`[data-fragment-id="${target.id}"]`)
  await expect(entry).toContainText(target.pageLabel, { timeout: 10_000 })
  await expect(entry).toContainText(target.quote.trim())
  await expect(win.getByTestId('annotation-rect')).toHaveCount(0)
  const mark = (await readFlashEvents(win)).length
  await entry.locator('button').click({ modifiers: ['Control'] })
  await expect(win.getByText(target.readyText, { exact: true }).first()).toBeVisible({ timeout: 20_000 })
  return mark
}
