/** F-FOLDERFLOW-01 / D7、V08e：同一笔跨行选文，原始引文与两次系统剪贴板分别核对。 */
import { expect, test, type ElectronApplication } from '@playwright/test'
import { createMultiLinePdf, PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import {
  annotationsOf, dragSelect, highlightSelection, nativeSelectionText, openByVenue, openJourney,
  plantClipboardSentinel, rectOf, seedPdf, setToolbarToggle, type AnnotationView
} from './helpers/reader-fragment-journey'
import { relaunchAndOpen } from './reader-text-shared'

const title = 'D7 单栏跨行复制文献'
const paper = 'e2e-d7-copy-lines'
const venue = 'D7 复制期刊'
// 首行同时供 relaunchAndOpen 核实重开的文献。第二行行首选至末行行末。
const lines = [PDF_KNOWN_TEXT, 'River flow', 'increases in well-', 'known channels.'] as const
const raw = 'River flowincreases in well-known channels.'

/** 哨兵排除旧值。两个入口分别报告不符，不让第一次失败遮住重开后的结果。 */
async function checkCopy(app: ElectronApplication, entry: string) {
  await expect.configure({ soft: true }).poll(() => app.evaluate(({ clipboard }) => clipboard.readText()), {
    message: `${entry}：词之间补空格，保留行末连字符并接续下行`
  }).toBe('River flow increases in well-known channels.')
}

test('D7 单栏跨行：Ctrl+C 与重开菜单复制不粘词，单段高亮保留原串和偏移', async () => {
  test.setTimeout(85_000)
  const { app, win, userData } = await openJourney(async (dir) => {
    await seedPdf(dir, paper, title, venue, createMultiLinePdf(lines))
  })
  let row: AnnotationView
  try {
    await openByVenue(win, venue, PDF_KNOWN_TEXT)
    await setToolbarToggle(win, '展开或收起目录侧栏', false)
    await dragSelect(win, { line: lines[1], offset: 0 }, { line: lines[3], offset: lines[3].length })
    expect(await nativeSelectionText(win)).toBe(raw)
    await plantClipboardSentinel(app)
    await win.keyboard.press('Control+c')
    await checkCopy(app, 'Ctrl+C')

    expect(await annotationsOf(win, paper)).toEqual([])
    await highlightSelection(win)
    await expect.poll(async () => (await annotationsOf(win, paper)).length).toBe(1)
    row = (await annotationsOf(win, paper))[0]!
    expect(row.parts).toBeUndefined()
    expect(row).toMatchObject({ page: 0, quote: raw, start: 20, end: 63, prefix: PDF_KNOWN_TEXT, suffix: '' })
  } finally {
    await app.close()
  }

  const next = await relaunchAndOpen(userData, title)
  try {
    expect(await annotationsOf(next.win, paper)).toEqual([row])
    await rectOf(next.win, row.id).first().click()
    const menu = next.win.getByTestId('annotation-menu')
    await expect(menu).toBeVisible()
    await plantClipboardSentinel(next.app)
    await menu.getByRole('button', { name: '复制引文', exact: true }).click()
    await checkCopy(next.app, '重开后复制引文')
  } finally {
    await next.app.close()
  }
})
