import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createTinyPdf, PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { bootstrapMigrations, launch, seedPaperRow, seedAnnotation, liveDbScript } from './e2e-env'
import { installTopicGate, topicGateSnapshot, topicGateTrace, waitForTopicGateEvent } from './helpers/topic-submit-gate'
import { expectAnnotationSaved } from './helpers/save-feedback'

/**
 * [F-CLOSERETRY-01→W12-E3 §4.2 #49／§5.6 D6 已裁] 关闭重试 e2e——触发面按 D6
 * 裁决改「真实目标缺席→恢复相同 ID 原行」：正向 comment 写的端态门=事务内实读行
 * 身份/归属核对（补写语义——色差不作正向拒绝判据，色差对照另证于第二例）。
 * 缺席机制=既有 live DB 测试口原子暂移身份（annotations.id 主键改名；FK 面=仅
 * ai_notes.annotation_id 且本库无该表行——无损可恢复；FTS 触发器只挂
 * quote/comment 列、删除事件触发器只挂 DELETE，id UPDATE 不触）。
 * 断言面（第一例缺席链）：委托前冻结原行副本→缺席期行缺席/副本逐列不变/删除
 * 事件零新增/提交回执全拒零 committed→编辑器失败态＋真实拒因（回执折叠通用码
 * conditional-write-conflict——领域消息折叠面呈报主控）→切 B 卸载残稿→关闭
 * 对话框真实原因→缺席期重复重试零落库→仅复原身份（不填待存正文）→重试经原
 * 写链落库恰一次（committed=1）→重开 A 新文 B 旧文。
 * 第二例色差对照：实读允许时翻色正向补写成功（保新颜色、只改 comment）＋撤重
 * 严格对当前端态（匹配端态撤销成功）＋逆向色差拒绝（期望行色差→HISTORY_STALE
 * 零写）。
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
/** [§5.6] 回执真实拒因：main 端态门拒后由协调器折叠为通用码（ ReaderExpectation
 *  的领域消息不上回执——折叠粒度呈报主控）；renderer 失败面=失败 toast/关闭对
 *  话框携带该真实收到码。 */
const REAL_REASON = 'conditional-write-conflict'
const FAILURE_FLAG = `标注保存失败（${REAL_REASON}）`
const DIALOG_REASON = `有修改未能落库：${FAILURE_FLAG}。请重试保存后再关闭。`
const ABSENT_ID = 'anno-close-retry-a-absent'

async function dbRow(userData: string, id: string): Promise<Record<string, unknown> | null> {
  return (await liveDbScript(userData, 'get', 'SELECT * FROM annotations WHERE id = ?', [id])) as Record<string, unknown> | null
}

async function deletionEventsOfAnnotations(userData: string): Promise<number> {
  const row = (await liveDbScript(userData, 'get', "SELECT COUNT(*) AS c FROM deletion_events WHERE entity = 'annotations'", [])) as { c: number }
  return row.c
}

/** 除 id 外逐列比较（缺席期副本零改动锚——updatedAt 由 id UPDATE 不触） */
function withoutId(row: Record<string, unknown> | null): Record<string, unknown> | null {
  if (row === null) return null
  const { id: _id, ...rest } = row
  void _id
  return rest
}

async function seedTwoAnnotationDb(): Promise<string> {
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
  return userData
}

async function openPaperAndEditor(win: Page, comment: string): Promise<void> {
  await win.getByText(TITLE).first().dblclick()
  await expect(win.getByText(PDF_KNOWN_TEXT).first()).toBeVisible({ timeout: 20_000 })
  await expect(win.getByTestId('annotation-rect')).toHaveCount(2, { timeout: 10_000 })
  await win.getByTestId('annotation-rect').nth(0).click()
  await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
  await win.getByTestId('annotation-editor').getByLabel('批注内容').fill(comment)
}

/** reader/update-annotation 回执探针（W2 逆写通道 conflict 计数——色差拒绝观测面） */
async function installUpdateProbe(app: ElectronApplication): Promise<void> {
  await app.evaluate((electronMod) => {
    const ipcMain = (
      electronMod as unknown as {
        ipcMain: {
          removeHandler(channel: string): void
          handle(channel: string, handler: (event: unknown, request: unknown) => Promise<unknown>): void
          _invokeHandlers: Map<string, (event: unknown, request: unknown) => Promise<unknown>>
        }
      }
    ).ipcMain
    const channel = 'reader/update-annotation'
    const original = ipcMain._invokeHandlers.get(channel)
    if (original === undefined) throw new Error(`未找到已注册 handler：${channel}`)
    ipcMain.removeHandler(channel)
    ipcMain.handle(channel, async (event, request) => {
      const result = await original(event, request) as { ok: true } | { ok: false; error?: { code?: string } }
      const probe = (globalThis as unknown as { __readerUpdateProbe?: { success: number; conflict: number } }).__readerUpdateProbe
      if (probe !== undefined) {
        if (result.ok === true) probe.success += 1
        if (result.ok === false && result.error?.code === 'CONFLICT') probe.conflict += 1
      }
      return result
    })
    ;(globalThis as unknown as { __readerUpdateProbe?: { success: number; conflict: number } }).__readerUpdateProbe = { success: 0, conflict: 0 }
  })
}

async function updateProbe(app: ElectronApplication): Promise<{ success: number; conflict: number }> {
  return await app.evaluate(() => {
    const probe = (globalThis as unknown as { __readerUpdateProbe?: { success: number; conflict: number } }).__readerUpdateProbe
    if (probe === undefined) throw new Error('回执探针未安装')
    return { ...probe }
  })
}

test('目标缺席→拒绝呈报→缺席期零写→复原原行→重试经原写链恰一次落库并重开回读', async () => {
  const userData = await seedTwoAnnotationDb()
  const app = await launch(userData)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await openPaperAndEditor(win, A_PENDING)
  // J 写观测门（真实 submit 回执迹线——拒绝/committed 计数与请求实体的单源）
  await installTopicGate(app)

  // 输入后、委托前冻结原行及删除事件基线（idle 1.5s 窗内——委托未发生）
  const frozen = await dbRow(userData, ANNO_A)
  expect(frozen?.comment).toBe(A_ORIGINAL)
  const deletionsBefore = await deletionEventsOfAnnotations(userData)

  // 原子暂移身份（FK 面已核：ai_notes.annotation_id 本库零行——无损可恢复）
  await liveDbScript(userData, 'run', 'UPDATE annotations SET id = ? WHERE id = ?', [ABSENT_ID, ANNO_A])
  expect(await dbRow(userData, ANNO_A), '目标缺席').toBeNull()
  expect(withoutId(await dbRow(userData, ABSENT_ID)), '暂移行逐列不变').toEqual(withoutId(frozen))
  expect(await deletionEventsOfAnnotations(userData), '暂移非删除——删除事件零新增').toBe(deletionsBefore)

  // idle 真实写委托：端态门实读行缺席→HISTORY_MISSING 拒绝（回执折叠为通用码）
  await expect(win.getByTestId('annotation-editor').getByTestId('annotation-saved-flag')).toContainText('保存失败', { timeout: 15_000 })
  const rejected = await waitForTopicGateEvent(app, 'result', 'annotation-comment-save')
  expect(rejected.status, '真实提交回执终态').toBe('rejected')
  expect(rejected.reason, '实际收到拒因').toBe(REAL_REASON)
  await expect(win.getByText(FAILURE_FLAG)).toBeVisible()
  expect(withoutId(await dbRow(userData, ABSENT_ID)), '拒绝零写——副本仍逐列不变').toEqual(withoutId(frozen))
  expect(await dbRow(userData, ANNO_A), '无误写无假重建').toBeNull()

  // 切 B：A 失败草稿卸载残稿（离体留表）；B 编辑器干净、B 行原值不动
  await win.getByTestId('annotation-rect').nth(1).click()
  await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
  await expect(win.getByTestId('annotation-editor').getByLabel('批注内容')).toHaveValue(B_ORIGINAL, { timeout: 10_000 })
  expect(withoutId(await dbRow(userData, ABSENT_ID)), '切 B 零写').toEqual(withoutId(frozen))

  // 关本篇：失败残留呈真实收到拒因；缺席期重试仍拒、零落库、零假重建
  await win.getByRole('tablist', { name: '打开的文献' }).getByRole('tab').first().getByRole('button').click()
  await expect(win.getByText(DIALOG_REASON)).toBeVisible({ timeout: 15_000 })
  await win.getByTestId('close-tab-retry').click()
  await expect(win.getByText(DIALOG_REASON)).toBeVisible({ timeout: 15_000 })
  expect(withoutId(await dbRow(userData, ABSENT_ID)), '缺席期重复重试零写').toEqual(withoutId(frozen))
  expect(await dbRow(userData, ANNO_A)).toBeNull()
  expect(await deletionEventsOfAnnotations(userData)).toBe(deletionsBefore)
  expect((await topicGateTrace(app)).filter((e) => e.where === 'result' && e.op === 'annotation-comment-save' && e.status === 'committed'), '缺席期零 committed').toHaveLength(0)

  // 仅复原身份（不填待存正文）→重试经原写链真实落库恰一次
  await liveDbScript(userData, 'run', 'UPDATE annotations SET id = ? WHERE id = ?', [ANNO_A, ABSENT_ID])
  expect(withoutId(await dbRow(userData, ANNO_A)), '复原行逐列不变').toEqual(withoutId(frozen))
  await win.getByTestId('close-tab-retry').click()
  // 重试成功→整篇复查通过→U=1 确认对话框（R08 真字；数据已先落库）
  await expect(win.getByText('修改已自动保存。关闭后，将无法撤销或重做本次打开期间对该文献批注和笔记的修改。', { exact: true })).toBeVisible({ timeout: 15_000 })
  await expect(win.getByRole('dialog').getByRole('button', { name: '关闭', exact: true })).toBeVisible({ timeout: 15_000 })
  await expect(win.getByTestId('close-tab-confirm-yes')).toBeVisible({ timeout: 15_000 })
  const committedBeforeClose = await dbRow(userData, ANNO_A)
  expect(committedBeforeClose?.comment, '关闭前 A 新文已落库').toBe(A_PENDING)
  expect(committedBeforeClose?.color, '关闭前保现色').toBe('yellow')
  expect((await dbRow(userData, ANNO_B))?.comment, '关闭前 B 原值不动').toBe(B_ORIGINAL)
  // 关页前证明权威 P 含本次真实 committed 写单元；关后按同一精确 unitId 验无（防恒真）
  const committedBeforeCloseEvents = (await topicGateTrace(app)).filter((e) => e.where === 'result' && e.op === 'annotation-comment-save' && e.status === 'committed')
  expect(committedBeforeCloseEvents, '关页前真实 committed 恰一').toHaveLength(1)
  const rawWrittenUnitId = committedBeforeCloseEvents[0]?.unit
  expect(typeof rawWrittenUnitId).toBe('string')
  if (rawWrittenUnitId === undefined) throw new Error('committed 回执缺实际写单元 id')
  const writtenUnitId: string = rawWrittenUnitId
  const hasWrittenUnit = async (side: 'p' | 'f'): Promise<boolean> => {
    const sides = await topicGateSnapshot(app)
    return sides[side].some(([unitId, command]) => unitId === writtenUnitId && command === 'annotation-comment-save')
  }
  expect(await hasWrittenUnit('p'), '关页前 P 含该实际写单元').toBe(true)
  await win.getByTestId('close-tab-confirm-yes').click()
  await expect(win.getByRole('tablist', { name: '打开的文献' }).getByRole('tab')).toHaveCount(0, { timeout: 10_000 })
  // 关后旧实例单元从权威 P/F 两侧移除（旧单元不再可撤）；关后与重开均复用精确 unitId
  await expect.poll(() => hasWrittenUnit('p'), { timeout: 10_000 }).toBe(false)
  await expect.poll(() => hasWrittenUnit('f'), { timeout: 10_000 }).toBe(false)
  const results = (await topicGateTrace(app)).filter((e) => e.where === 'result' && e.op === 'annotation-comment-save')
  expect(results.filter((e) => e.status === 'committed'), '恢复后真实重试落库恰一次').toHaveLength(1)
  // 拒绝三点=实际链（r1 实测）：idle 首写＋关页首次 flush 对已入链写的收敛重发
  // ＋显式重试——三次全部真实拒绝、零落库（前两点的收敛重发=F-CLOSERETRY-01
  // 「照旧收敛挂载句柄/已入链写」既有语义）
  expect(results.filter((e) => e.status === 'rejected')).toHaveLength(3)
  const committedRow = await dbRow(userData, ANNO_A)
  expect(committedRow?.comment).toBe(A_PENDING)
  expect(committedRow?.color, '补写保库行现色').toBe('yellow')
  expect((await dbRow(userData, ANNO_B))?.comment).toBe(B_ORIGINAL)

  // 重开回读：输入框真实值=待存新正文且实库同值；B 原值不动（库+编辑器双面）
  await win.getByRole('button', { name: '文献库' }).click()
  await win.getByText(TITLE).first().dblclick()
  await expect(win.getByText(PDF_KNOWN_TEXT).first()).toBeVisible({ timeout: 20_000 })
  await expect(win.getByTestId('reader-toolbar-undo')).toBeDisabled({ timeout: 5_000 })
  await expect.poll(() => hasWrittenUnit('p'), { timeout: 10_000 }).toBe(false)
  await expect.poll(() => hasWrittenUnit('f'), { timeout: 10_000 }).toBe(false)
  await expect(win.getByTestId('annotation-rect')).toHaveCount(2, { timeout: 10_000 })
  await win.getByTestId('annotation-rect').nth(0).click()
  await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
  await expect(win.getByTestId('annotation-editor').getByLabel('批注内容')).toHaveValue(A_PENDING, { timeout: 10_000 })
  expect((await dbRow(userData, ANNO_A))?.comment).toBe(A_PENDING)
  await win.getByTestId('annotation-rect').nth(1).click()
  await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
  await expect(win.getByTestId('annotation-editor').getByLabel('批注内容')).toHaveValue(B_ORIGINAL, { timeout: 10_000 })
  await app.close()
})

test('色差对照：实读允许时翻色正向补写保新颜色只改 comment；撤销严格对当前端态；逆向色差拒绝零写', async () => {
  const userData = await seedTwoAnnotationDb()
  const app = await launch(userData)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await openPaperAndEditor(win, A_PENDING)
  await installUpdateProbe(app)
  await installTopicGate(app)

  // 实读允许（身份在场）＋外改色：正向补写成功——保新颜色、只改 comment。
  // [UX6-A/R21] 成功无标记：落定=编辑器自身 data-save-state=saved 且旗标不在场（旗标
  // 现只承载失败态——上方失败例不动）；库值由下读回
  await liveDbScript(userData, 'run', 'UPDATE annotations SET color = ? WHERE id = ?', ['green', ANNO_A])
  await expectAnnotationSaved(win.getByTestId('annotation-editor'), 15_000)
  const savedRow = await dbRow(userData, ANNO_A)
  expect(savedRow?.comment).toBe(A_PENDING)
  expect(savedRow?.color, '补写保新颜色').toBe('green')
  expect(savedRow?.quote_text, '只改 comment——业务字段不动').toBe(QUOTE_A)
  await win.getByTestId('annotation-editor').getByLabel('批注内容').press('Escape')
  await expect(win.getByTestId('annotation-editor')).toHaveCount(0)

  // 撤销严格对当前端态：三键唯一拥有者=topic-history-global（B8 操作层键面退役
  // ——ReaderShortcuts 零注册）→全局 Ctrl+Z 经课题链逆向：结算前值=事务内实读
  // 行（翻转后绿色）→撤销成功写回原 comment 且保绿；操作层 IPC 零到达
  await win.keyboard.press('Control+z')
  const undoResult = await waitForTopicGateEvent(app, 'result', 'undo')
  expect(undoResult.status, '撤销经课题链真实逆向 committed').toBe('committed')
  await expect.poll(async () => (await dbRow(userData, ANNO_A))?.comment, { timeout: 10_000 }).toBe(A_ORIGINAL)
  expect((await dbRow(userData, ANNO_A))?.color, '撤销写回实读前值——保绿').toBe('green')
  expect(await updateProbe(app), '操作层 reader/update-annotation 零到达').toEqual({ success: 0, conflict: 0 })

  // 逆向色差拒绝：外改色后重做——期望行（撤销前库行绿色）与当前端态蓝差→
  // HISTORY_STALE 拒绝（命令级零提示面=键面唯一拥有者语义；证据=真实提交回
  // 执 rejected＋零写）；旧「撤销失败，请重试」toast=OP 层键面退役前提
  const postUndo = await dbRow(userData, ANNO_A)
  await liveDbScript(userData, 'run', 'UPDATE annotations SET color = ? WHERE id = ?', ['blue', ANNO_A])
  await win.keyboard.press('Control+y')
  const redoResult = await waitForTopicGateEvent(app, 'result', 'redo')
  expect(redoResult.status, '色差拒绝真实回执').toBe('rejected')
  expect(redoResult.reason).toBe(REAL_REASON)
  const rejectedRow = await dbRow(userData, ANNO_A)
  expect(rejectedRow?.comment, '拒绝零写——comment 保持').toBe(A_ORIGINAL)
  expect(rejectedRow?.color, '拒绝零写——外改色保持').toBe('blue')
  expect(rejectedRow?.page).toBe(postUndo?.page)
  expect(await updateProbe(app)).toEqual({ success: 0, conflict: 0 })
  await app.close()
})
