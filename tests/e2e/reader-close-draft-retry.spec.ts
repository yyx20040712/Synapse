import { test, expect } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createTinyPdf, PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { bootstrapMigrations, launch, seedPaperRow, seedAnnotation, liveDbScript } from './e2e-env'

/**
 * [F-CLOSERETRY-01] 关闭重试 e2e：已卸载失败草稿的关闭重试经原写链真实落库。
 * 真实条件写失败=测试库翻转 A 的条件基线（color——指纹字段，e2e-env.liveDbScript
 * 直写运行库；不发结构事件、不写待存正文）；复原=仅还原基线字段。断言面：
 * 关闭对话框呈真实失败原因（可见文本）、冲突在时重试仍失败零落库、复原后重试
 * 落库＋按 U 确认关闭、重开输入框真实值=待存正文且实库同值、B 原值不动。
 */
const TITLE = '智慧水务 e2e 关闭重试文献'
const PAPER = 'paper-close-retry'
const ANNO_A = 'anno-close-retry-a'
const ANNO_B = 'anno-close-retry-b'
/** 引文=页内真实 ASCII 文本片段（tiny pdf 文本层为 Helvetica/WinAnsi——中文
 *  不入提取文本，引文重锚必须逐字命中页内串；库面标题仍可用中文） */
const QUOTE_A = 'SMART WATER TEST DOC'
const QUOTE_B = 'SECOND LINE TEXT'
const A_ORIGINAL = '甲标注原值'
const B_ORIGINAL = '乙标注原值'
const A_PENDING = '关闭重试待存新正文'
const REAL_REASON = '条件写标注端态已变化'
const DIALOG_REASON = `有修改未能落库：${REAL_REASON}。请重试保存后再关闭。`

async function dbComment(userData: string, id: string): Promise<string> {
  const row = await liveDbScript(userData, 'get', 'SELECT comment, color FROM annotations WHERE id = ?', [id]) as { comment?: string } | null
  return row?.comment ?? ''
}

async function dbColor(userData: string, id: string): Promise<string> {
  const row = await liveDbScript(userData, 'get', 'SELECT color FROM annotations WHERE id = ?', [id]) as { color?: string } | null
  return row?.color ?? ''
}

test('卸载失败草稿的关闭重试：真实原因呈报、冲突在时零落库、复原后经原写链落库并重开回读', async () => {
  // 独立临时库：单篇两标注（引文=页内真实文本片段——rects 由引文三元组在文本层重锚）
  const userData = await mkdtemp(join(tmpdir(), 'synapse-close-retry-'))
  await bootstrapMigrations(userData)
  const bytes = createTinyPdf(`${QUOTE_A} ${QUOTE_B}`)
  const sha = createHash('sha256').update(bytes).digest('hex')
  const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
  const abs = join(userData, 'files', ...fileRef.split('/'))
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, bytes)
  await seedPaperRow(userData, fileRef, sha, TITLE, PAPER)
  await seedAnnotation(userData, {
    id: ANNO_A, paperId: PAPER, page: 0, kind: 'highlight', color: 'yellow',
    quoteText: QUOTE_A, prefixText: '', suffixText: '', startOffset: 0,
    endOffset: QUOTE_A.length, comment: A_ORIGINAL
  })
  await seedAnnotation(userData, {
    id: ANNO_B, paperId: PAPER, page: 0, kind: 'highlight', color: 'yellow',
    quoteText: QUOTE_B, prefixText: '', suffixText: '',
    startOffset: QUOTE_A.length + 1, endOffset: QUOTE_A.length + 1 + QUOTE_B.length,
    comment: B_ORIGINAL
  })

  const app = await launch(userData)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await win.getByText(TITLE).first().dblclick()
  await expect(win.getByText(PDF_KNOWN_TEXT).first()).toBeVisible({ timeout: 20_000 })
  const rects = win.getByTestId('annotation-rect')
  await expect(rects).toHaveCount(2, { timeout: 10_000 })

  // A 挂载→输入→翻转 A 的库内条件基线（指纹字段；运行库直写、零结构事件）
  await rects.nth(0).click()
  await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
  const editor = win.getByTestId('annotation-editor')
  await editor.getByLabel('批注内容').fill(A_PENDING)
  await liveDbScript(userData, 'run', 'UPDATE annotations SET color = ? WHERE id = ?', ['green', ANNO_A])
  // idle 真实写：expected（黄基线）≠库行（绿）→条件写拒绝→编辑器进失败态、零落库
  await expect(editor.getByTestId('annotation-saved-flag')).toContainText('保存失败', { timeout: 15_000 })
  expect(await dbComment(userData, ANNO_A)).toBe(A_ORIGINAL)

  // 切 B 使 A 确实卸载（切目标 fire-first flush 复败→残留入表+离体交接；B 编辑器干净）
  await rects.nth(1).click()
  await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
  const editorB = win.getByTestId('annotation-editor')
  await expect(editorB.getByLabel('批注内容')).toHaveValue(B_ORIGINAL, { timeout: 10_000 })

  // 关本篇：首次 flush 收敛后呈真实失败原因（优先于通用 dirty 文字、可见文本断言）
  await win.getByRole('tablist', { name: '打开的文献' }).getByRole('tab').first().getByRole('button').click()
  await expect(win.getByText(DIALOG_REASON)).toBeVisible({ timeout: 15_000 })
  expect(await dbComment(userData, ANNO_A)).toBe(A_ORIGINAL)

  // 冲突尚在时点重试：经原写链派发→仍真实拒绝（零落库），错误相保留可再重试
  await win.getByTestId('close-tab-retry').click()
  await expect(win.getByText(DIALOG_REASON)).toBeVisible({ timeout: 15_000 })
  expect(await dbComment(userData, ANNO_A)).toBe(A_ORIGINAL)

  // 仅复原阻断条件（还原基线字段，不写待存新正文）→重试经原写链真实落库
  await liveDbScript(userData, 'run', 'UPDATE annotations SET color = ? WHERE id = ?', ['yellow', ANNO_A])
  expect(await dbColor(userData, ANNO_A)).toBe('yellow')
  await win.getByTestId('close-tab-retry').click()
  // 重试成功→整篇复查通过→U=1 二选（待存正文已入库；确认关闭清史）
  await expect(win.getByText('当前文件未被标记为已保存，是否确认关闭？')).toBeVisible({ timeout: 15_000 })
  await win.getByTestId('close-tab-confirm-yes').click()
  await expect(win.getByRole('tablist', { name: '打开的文献' }).getByRole('tab')).toHaveCount(0, { timeout: 10_000 })
  expect(await dbComment(userData, ANNO_A)).toBe(A_PENDING)
  expect(await dbComment(userData, ANNO_B)).toBe(B_ORIGINAL)

  // 重开回读：输入框真实值=待存新正文且实库同值；B 原值不动（库+编辑器双面）
  await win.getByRole('button', { name: '文献库' }).click()
  await win.getByText(TITLE).first().dblclick()
  await expect(win.getByText(PDF_KNOWN_TEXT).first()).toBeVisible({ timeout: 20_000 })
  await expect(win.getByTestId('annotation-rect')).toHaveCount(2, { timeout: 10_000 })
  await win.getByTestId('annotation-rect').nth(0).click()
  await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
  await expect(win.getByTestId('annotation-editor').getByLabel('批注内容')).toHaveValue(A_PENDING, { timeout: 10_000 })
  expect(await dbComment(userData, ANNO_A)).toBe(A_PENDING)
  await win.getByTestId('annotation-rect').nth(1).click()
  await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
  await expect(win.getByTestId('annotation-editor').getByLabel('批注内容')).toHaveValue(B_ORIGINAL, { timeout: 10_000 })
  await app.close()
})
