import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { arrangeDialogs, prepareOpenDialog, readMainDialogCountsVia } from '../utils/controlled-dialog'
import { currentAttemptDirIfLinux } from '../utils/controlled-attempt'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createTinyPdf, PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { bootstrapMigrations, launch, seedPaperRow, seedAnnotation, liveDbScript } from './e2e-env'
import { finalizeTopicS } from './helpers/lineage-finalize-s'
import { installTopicGate, topicGateSnapshot, topicGateTrace } from './helpers/topic-submit-gate'
import { expectAnnotationSaved } from './helpers/save-feedback'

const PAPER = 'e2e-reader-snapshot-paper'
const ANNOTATION = 'e2e-reader-snapshot-annotation'

/** main 侧对话框安排（T3 迁移·返工 r1 F1：受控 main 零原生下探——worker 投递
 * 有界 FIFO、main 调用时消费。attemptDir=所属 app 的受控 attempt 目录——launch
 * 后经 currentAttemptDir 捕获，多实例（源库+接收端）各持各的目录） */

async function installUpdateProbe(app: ElectronApplication): Promise<void> {
  await app.evaluate((electronMod) => {
    const channel = 'reader/update-annotation'
    const ipcMain = (
      electronMod as unknown as {
        ipcMain: {
          removeHandler(channel: string): void
          handle(channel: string, handler: (event: unknown, request: unknown) => Promise<unknown>): void
          _invokeHandlers: Map<string, (event: unknown, request: unknown) => Promise<unknown>>
        }
      }
    ).ipcMain
    const original = ipcMain._invokeHandlers.get(channel)
    if (original === undefined) throw new Error(`未找到已注册 handler：${channel}`)
    ipcMain.removeHandler(channel)
    ipcMain.handle(channel, async (event, request) => {
      const result = await original(event, request) as
        | { ok: true }
        | { ok: false; error?: { code?: string } }
      const probe = (globalThis as unknown as {
        __readerUpdateProbe?: { success: number; conflict: number }
      }).__readerUpdateProbe
      if (probe !== undefined) {
        if (result.ok === true) probe.success += 1
        if (result.ok === false && result.error?.code === 'CONFLICT') probe.conflict += 1
      }
      return result
    })
    ;(globalThis as unknown as {
      __readerUpdateProbe?: { success: number; conflict: number }
    }).__readerUpdateProbe = { success: 0, conflict: 0 }
  })
}

async function updateProbe(app: ElectronApplication): Promise<{ success: number; conflict: number }> {
  return await app.evaluate(() => {
    const probe = (globalThis as unknown as { __readerUpdateProbe?: { success: number; conflict: number } }).__readerUpdateProbe
    if (probe === undefined) throw new Error('回执探针未安装')
    return { ...probe }
  })
}

/** 源库造卷（[§5.7] 参数化：comment/updated_at 可变——晚卷=LWW 更晚 updated_at
 * 的第二独立源库；卷=真实 UI 导出落盘） */
async function makeSnapshotFile(comment: string, updatedAt: string): Promise<{ file: string; owner: string; syncKey: string }> {
  const sourceData = await mkdtemp(join(tmpdir(), 'synapse-reader-history-source-'))
  await bootstrapMigrations(sourceData)
  await seedPaperRow(sourceData, 'source.pdf', 'sha-reader-snapshot', '来源库文献', PAPER)
  await seedAnnotation(sourceData, {
    id: ANNOTATION,
    paperId: PAPER,
    page: 0,
    kind: 'highlight',
    color: 'yellow',
    quoteText: 'P7BA-MARK',
    prefixText: '',
    suffixText: '',
    startOffset: 0,
    endOffset: 9,
    comment
  })
  await liveDbScript(sourceData, 'run', 'UPDATE annotations SET updated_at = ? WHERE id = ?', [updatedAt, ANNOTATION])
  const sourceApp = await launch(sourceData)
  const sourceDir = currentAttemptDirIfLinux()
  const sourceWin = await sourceApp.firstWindow()
  await expect(sourceWin.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await sourceWin.getByRole('button', { name: '设置', exact: true }).click()
  await sourceWin.getByRole('button', { name: '数据与网络' }).click()
  const snapshotFile = join(sourceData, 'reader-history-source.synsnap')
  await stubSaveDialog(sourceApp, sourceDir, snapshotFile)
  await sourceWin.getByRole('button', { name: '导出快照到文件' }).click()
  await expect(sourceWin.getByText(/快照已导出/)).toBeVisible({ timeout: 20_000 })
  const keyRow = await liveDbScript(sourceData, 'get', "SELECT value FROM app_meta WHERE key = 'sync_key'") as { value: string }
  const ownerRow = await liveDbScript(sourceData, 'get', "SELECT value FROM app_meta WHERE key = 'owner_id'") as { value: string }
  await sourceApp.close()
  return { file: snapshotFile, owner: ownerRow.value, syncKey: keyRow.value }
}

async function stubSaveDialog(app: ElectronApplication, attemptDir: string | null, path: string): Promise<void> {
  await arrangeDialogs(app, attemptDir, { save: path })
}

async function dbComment(userData: string): Promise<string> {
  const row = await liveDbScript(
    userData,
    'get',
    'SELECT comment FROM annotations WHERE id = ?',
    [ANNOTATION]
  ) as { comment?: string } | null
  return row?.comment ?? ''
}

/** 既有 main 导入入口（受控端口：直调真实快照导入 IPC——schema/事务/双播全真；
 *  形态先例=w7-snapshot-isolation importViaService「不是 UI 可绕门」——晚卷注入
 *  面按 D6/#51 双锁法第二证据使用） */
async function importViaService(app: ElectronApplication): Promise<{ outcome: string; noop?: boolean }> {
  return await app.evaluate(async (electronMod) => {
    const ipcMain = (electronMod as unknown as {
      ipcMain: { _invokeHandlers: Map<string, (event: unknown, request: unknown) => Promise<unknown>> }
    }).ipcMain
    const handler = ipcMain._invokeHandlers.get('snapshot/import-from-file')
    if (handler === undefined) throw new Error('未找到 snapshot/import-from-file handler')
    const result = await handler({}, {}) as { ok: true; data: { outcome: string; noop?: boolean } } | { ok: false; error: { message: string } }
    if (!result.ok) throw new Error(result.error.message)
    return { outcome: result.data.outcome, noop: result.data.noop }
  })
}

async function seedImportedPaper(): Promise<{ app: ElectronApplication; win: Page; userData: string; snapshot: { file: string; owner: string; syncKey: string }; attemptDir: string | null }> {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-reader-history-snap-'))
  await bootstrapMigrations(userData)

  const bytes = createTinyPdf(`P7BA-MARK ${PDF_KNOWN_TEXT}`)
  const sha = createHash('sha256').update(bytes).digest('hex')
  const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
  const abs = join(userData, 'files', ...fileRef.split('/'))
  mkdirSync(dirname(abs), { recursive: true })
  await writeFile(abs, bytes)
  await seedPaperRow(userData, fileRef, sha, 'reader 快照历史文献', PAPER)
  await seedAnnotation(userData, {
    id: ANNOTATION,
    paperId: PAPER,
    page: 0,
    kind: 'highlight',
    color: 'yellow',
    quoteText: 'P7BA-MARK',
    prefixText: '',
    suffixText: '',
    startOffset: 0,
    endOffset: 9,
    comment: '初始正文'
  })
  const snapshot = await makeSnapshotFile('快照导入正文', '2027-01-01T00:00:00.000Z')
  await liveDbScript(
    userData,
    'run',
    "INSERT INTO app_meta (key, value, updated_at) VALUES (?, ?, '2026-01-01T00:00:00.000Z') " +
      'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [`peer_sync_key:${snapshot.owner}`, snapshot.syncKey]
  )

  const app = await launch(userData)
  const attemptDir = currentAttemptDirIfLinux()
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  await win.getByText('reader 快照历史文献').first().dblclick()
  const known = win.getByText('P7BA-MARK').first()
  await expect(known).toBeVisible({ timeout: 20_000 })

  await win.getByTestId('annotation-rect').first().click()
  await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
  const editor = win.getByTestId('annotation-editor')
  const textarea = editor.getByRole('textbox', { name: '批注内容' })
  await textarea.fill('本地已落库正文')
  await expectAnnotationSaved(editor, 10_000)
  await textarea.press('Escape')
  await expect(editor).toHaveCount(0)
  await expect.poll(() => dbComment(userData), { timeout: 10_000 }).toBe('本地已落库正文')

  // 第 32/33 版约定：普通保存完成后、快照导入前安装真实 handler 包装。
  await installUpdateProbe(app)

  // 导入前不动历史栈：栈顶就是刚落库的 seeded-annotation comment-edit。
  await win.evaluate(() => { (window as unknown as { __readerNoReload?: string }).__readerNoReload = 'same-document' })

  // [§4.2 #50 迁移] 结构门三段：未定稿拦→仅逐篇 R 仍拦（打开篇无全局凭证——
  // 逐篇保存不签发课题定稿凭证）→显式定稿 S 后放行；文件选择次数=被拦段零打开
  // 框、放行段恰一（main 直读 native-calls 计数）。
  const beforeOpen = await prepareOpenDialog(app, attemptDir, snapshot.file)
  const tabBar = win.getByRole('tablist', { name: '打开的文献' })
  await win.getByRole('button', { name: '设置', exact: true }).click()
  await win.getByRole('button', { name: '数据与网络' }).click()
  await win.getByRole('button', { name: '从文件导入快照' }).click()
  await expect(win.getByText('请先定稿保存，再导入快照')).toBeVisible()
  expect((await readMainDialogCountsVia(app, attemptDir)).open, '未定稿=零打开框').toBe(0)
  expect(await dbComment(userData)).toBe('本地已落库正文')

  // R 完成锚=U 轴灰点 1→0（label 恒「定稿本篇」——旧四态 aria 已随 E2 退役）
  await win.getByRole('button', { name: '阅读器', exact: true }).click()
  await expect(tabBar.getByTestId('tab-dirty-dot')).toHaveCount(1, { timeout: 10_000 })
  const save = win.getByTestId('reader-toolbar-save')
  await save.click()
  await expect(tabBar.getByTestId('tab-dirty-dot')).toHaveCount(0, { timeout: 15_000 })
  await win.getByRole('button', { name: '设置', exact: true }).click()
  await win.getByRole('button', { name: '数据与网络' }).click()
  await win.getByRole('button', { name: '从文件导入快照' }).click()
  await expect(win.getByText('请先定稿保存，再导入快照')).toBeVisible()
  expect((await readMainDialogCountsVia(app, attemptDir)).open, '仅 R=零打开框').toBe(0)
  expect(await dbComment(userData), '仅 R 零应用').toBe('本地已落库正文')

  // S（图主钮定稿）后重新点导入：恰一打开框、导入实字、同文档、权威实读、新文
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await finalizeTopicS(win)
  await win.getByRole('button', { name: '设置', exact: true }).click()
  await win.getByRole('button', { name: '数据与网络' }).click()
  await beforeOpen()
  await win.getByRole('button', { name: '从文件导入快照' }).click()
  await expect(win.getByText(/已导入第 1 卷/)).toBeVisible({ timeout: 20_000 })
  expect((await readMainDialogCountsVia(app, attemptDir)).open, '放行后恰一打开框').toBe(1)
  await expect.poll(() => dbComment(userData), { timeout: 10_000 }).toBe('快照导入正文')
  expect(await win.evaluate(() => (window as unknown as { __readerNoReload?: string }).__readerNoReload)).toBe('same-document')

  await win.getByRole('button', { name: '阅读器', exact: true }).click()
  await expect(known).toBeVisible()
  await win.getByTestId('annotation-rect').first().click()
  await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
  const importedEditor = win.getByTestId('annotation-editor')
  await expect(importedEditor.getByRole('textbox', { name: '批注内容' })).toHaveValue('快照导入正文', { timeout: 10_000 })

  return { app, win, userData, snapshot, attemptDir }
}

test('reader 快照导入后文本框内撤销走冲突零写出口', async () => {
  const { app, win, userData } = await seedImportedPaper()
  const importedEditor = win.getByTestId('annotation-editor')
  await expect(importedEditor.getByRole('textbox', { name: '批注内容' })).toHaveValue('快照导入正文', { timeout: 10_000 })

  const baseline = await updateProbe(app)
  await importedEditor.getByRole('textbox', { name: '批注内容' }).press('Control+z')
  await expect(win.getByText('标注保存失败，撤销/重做未生效')).toBeVisible({ timeout: 10_000 })
  await expect(importedEditor.getByRole('textbox', { name: '批注内容' })).toHaveValue('快照导入正文')
  expect(await updateProbe(app)).toEqual({ ...baseline, conflict: baseline.conflict + 1 })
  await expect.poll(() => dbComment(userData), { timeout: 10_000 }).toBe('快照导入正文')
  await app.close()
})

/** [#51 D6 双锁法] 框外旧操作层两证据：①UI 封口（S 清两侧）后全局键零 submit
 * 零写（空顶——晚卷不包装为 UI 可绕门）；②仅经既有 main 导入入口制造迟到结构
 * 变动（未封口真实顶在场）→逆写实际拒绝、整栈版本不动（w7-snapshot-isolation
 * 两证据法同型——晚卷走真实快照服务端口，非 UI 可绕门）。 */
test('reader 快照导入后框外键空顶零写＋晚卷未封口真实顶逆写拒绝版本不动', async () => {
  // Windows 在业务目录切换前申请单实例锁。先独立制卷并关源库，晚卷仍须等真实顶建立后才配对、导入。
  const late = await makeSnapshotFile('晚卷导入值', '2027-06-01T00:00:00.000Z')
  const { app, win, userData, attemptDir } = await seedImportedPaper()
  await installTopicGate(app)
  // 证据①：UI 封口后全局栈空——框外 Ctrl+Z 零 submit、零业务写、零错误呈现
  await win.keyboard.press('Escape')
  await expect(win.getByTestId('annotation-editor')).toHaveCount(0)
  const traceBefore = (await topicGateTrace(app)).filter((e) => e.where === 'result' && (e.op === 'undo' || e.op === 'redo')).length
  await win.keyboard.press('Control+z')
  await win.waitForTimeout(600)
  expect((await topicGateTrace(app)).filter((e) => e.where === 'result' && (e.op === 'undo' || e.op === 'redo')), '空顶零 submit').toHaveLength(traceBefore)
  expect(await dbComment(userData), '空顶零写').toBe('快照导入正文')
  await expect(win.getByText('撤销失败，请重试')).toHaveCount(0)

  // 证据②前置：真实未封口顶（导入后新编辑一笔 comment-save，不做 S）
  await win.getByTestId('annotation-rect').first().click()
  await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
  const editor = win.getByTestId('annotation-editor')
  await editor.getByRole('textbox', { name: '批注内容' }).fill('晚卷前新正文')
  await expectAnnotationSaved(editor, 15_000)
  await editor.getByRole('textbox', { name: '批注内容' }).press('Escape')
  await expect(editor).toHaveCount(0)
  await expect.poll(() => dbComment(userData), { timeout: 10_000 }).toBe('晚卷前新正文')
  const stackAtTop = await topicGateSnapshot(app)
  expect(stackAtTop.p, '未封口真实顶在场').toHaveLength(1)

  // 迟到结构变动：既有 main 导入入口注入更晚 updated_at 晚卷（独立源库、受信
  // peer 配对——LWW 真应用，双播按篇重读）
  await liveDbScript(
    userData,
    'run',
    "INSERT INTO app_meta (key, value, updated_at) VALUES (?, ?, '2026-01-01T00:00:00.000Z') " +
      'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [`peer_sync_key:${late.owner}`, late.syncKey]
  )
  await arrangeDialogs(app, attemptDir, { open: [late.file] })
  const lateImport = await importViaService(app)
  expect(lateImport.outcome, '晚卷真实应用').toBe('applied')
  expect(lateImport.noop, '非幂等 noop——晚卷真应用').toBeFalsy()
  await expect.poll(() => dbComment(userData), { timeout: 10_000 }).toBe('晚卷导入值')

  // 未封口真实顶的逆写实际拒绝：严格整行 expected（晚卷前库行）≠当前端态→
  // conditional-write-conflict；整栈版本与两侧不动；DB 新文不动
  await win.keyboard.press('Control+z')
  const undoResults = (await topicGateTrace(app)).filter((e) => e.where === 'result' && e.op === 'undo')
  expect(undoResults.length, '逆写真实派发恰一').toBe(1)
  expect(undoResults[0]?.status, '逆写实际拒绝').toBe('rejected')
  expect(undoResults[0]?.reason).toBe('conditional-write-conflict')
  await expect.poll(() => dbComment(userData), { timeout: 10_000 }).toBe('晚卷导入值')
  const stackAfter = await topicGateSnapshot(app)
  expect(stackAfter.v, '整栈版本不动').toBe(stackAtTop.v)
  expect(stackAfter.p, 'past 顶保留（拒绝不消顶）').toEqual(stackAtTop.p)
  expect(stackAfter.f, 'future 不动').toEqual(stackAtTop.f)
  await app.close()
})
