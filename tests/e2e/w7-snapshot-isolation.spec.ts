/**
 * [F-UNDOHIST-02 W7b] 快照隔离 e2e（b 旅程＋四格核心路径；F5 纪律：逐例独立
 * test、独立 setupStage、1024×768 真实 UI）。四格完整物理时序在真实 SQLite
 * 单测（w7-topic-snapshot-interleavings/crosscut）——本 spec 覆盖计划要求核心
 * 路径：触及拒绝/未触及可撤、迟到回显（D）与已提交可确认；C 的物理间隔
 * （篇链闸挂起×导入窗）e2e 不能稳定构造，由单测两径承载（缺口已申报）。
 *
 * 「已定稿且携旧 W1 栈」的前置造不出（W5 定稿必清两侧）——D/A/B 前置按计划
 * 以**受控端口注入**：真实快照服务 IPC 直调（schema/广播/库写全真），显式
 * 标注「经现有快照服务注入，不是 UI 可绕门」。topic-history/submit 只包装原
 * handler（回执扣留），不伪造提交。
 */
import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { liveDbScript, seedAnnotation } from './e2e-env'
import { launchIsolation, seedPaperPdf, setupStage } from './w7-lifecycle-env'

const PAPER = 'w7b-paper'
const TITLE = 'W7B 快照文献'
const ANNO_D = 'w7b-anno-d'
const ANNO_KEEP = 'w7b-anno-keep'

/** 打开框记录桩：返回卷路径并记录调用（零打开框=记录器 false）。 */
async function stubOpenDialogRecorder(app: ElectronApplication, path: string): Promise<void> {
  await app.evaluate((electronMod, fixed) => {
    ;(electronMod.dialog as unknown as {
      showOpenDialog: () => Promise<{ canceled: boolean; filePaths: string[] }>
    }).showOpenDialog = async () => {
      const probe = (globalThis as unknown as { __w7bDialogOpened?: boolean }).__w7bDialogOpened
      if (probe !== undefined) (globalThis as unknown as { __w7bDialogOpened: boolean }).__w7bDialogOpened = true
      return { canceled: false, filePaths: [fixed] }
    }
    ;(globalThis as unknown as { __w7bDialogOpened?: boolean }).__w7bDialogOpened = false
  }, path)
}

async function dialogOpened(app: ElectronApplication): Promise<boolean> {
  return await app.evaluate(() => {
    return (globalThis as unknown as { __w7bDialogOpened?: boolean }).__w7bDialogOpened === true
  })
}

/** 真实签名卷：独立源库实例经真实导出 UI 落盘（reader-history-snapshot 同法）。
 *  W7 返工 F10：源库第一跳迁移用**本阶段已构建的隔离产物**（launchIsolation=
 *  runner 隔离 outDir——消除对默认 out/main/index.js 的隐含依赖，干净副本
 *  无默认产物时 runner 自洽）。 */
async function makeSnapshotFile(
  annoId: string,
  comment: string,
  updatedAt: string
): Promise<{ file: string; owner: string; syncKey: string }> {
  const sourceData = await mkdtemp(join(tmpdir(), 'synapse-w7b-source-'))
  const migrationApp = await launchIsolation(sourceData)
  const migrationWin = await migrationApp.firstWindow()
  await expect(migrationWin.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  await migrationApp.close()
  const { createTinyPdf } = await import('../utils/pdf-factory')
  const { createHash } = await import('node:crypto')
  const bytes = createTinyPdf(`W7B SOURCE ${PDF_KNOWN_TEXT}`)
  const sha = createHash('sha256').update(bytes).digest('hex')
  const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
  const { mkdirSync, writeFileSync } = await import('node:fs')
  const abs = join(sourceData, 'files', ...fileRef.split('/'))
  mkdirSync(join(abs, '..'), { recursive: true })
  writeFileSync(abs, bytes)
  await liveDbScript(sourceData, 'run',
    "INSERT INTO papers (id, file_ref, sha256, title, added_at, updated_at, folder_id) VALUES (?, ?, ?, ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', '__main__')",
    [PAPER, fileRef, sha, TITLE])
  await seedAnnotation(sourceData, {
    id: annoId, paperId: PAPER, page: 0, kind: 'highlight', color: 'yellow',
    quoteText: 'W7B-MARK', prefixText: '', suffixText: '', startOffset: 0, endOffset: 9,
    comment
  })
  await seedAnnotation(sourceData, {
    id: ANNO_KEEP, paperId: PAPER, page: 0, kind: 'highlight', color: 'yellow',
    quoteText: 'SMART WATE', prefixText: '', suffixText: '', startOffset: 10, endOffset: 19,
    comment: 'K原值'
  })
  await liveDbScript(sourceData, 'run', 'UPDATE annotations SET updated_at = ? WHERE id = ?', [updatedAt, annoId])
  const sourceApp = await launchIsolation(sourceData)
  const sourceWin = await sourceApp.firstWindow()
  await sourceWin.getByRole('button', { name: '文献库', exact: true }).waitFor({ timeout: 20_000 })
  await sourceWin.getByRole('button', { name: '设置', exact: true }).click()
  await sourceWin.getByRole('button', { name: '数据与网络' }).click()
  const file = join(sourceData, 'w7b-source.synsnap')
  await sourceApp.evaluate((electronMod, fixed) => {
    ;(electronMod.dialog as unknown as { showSaveDialog: () => Promise<{ canceled: boolean; filePath: string }> })
      .showSaveDialog = async () => ({ canceled: false, filePath: fixed })
  }, file)
  await sourceWin.getByRole('button', { name: '导出快照到文件' }).click()
  await expect(sourceWin.getByText(/快照已导出/)).toBeVisible({ timeout: 20_000 })
  const keyRow = await liveDbScript(sourceData, 'get', "SELECT value FROM app_meta WHERE key = 'sync_key'") as { value: string }
  const ownerRow = await liveDbScript(sourceData, 'get', "SELECT value FROM app_meta WHERE key = 'owner_id'") as { value: string }
  await sourceApp.close()
  return { file, owner: ownerRow.value, syncKey: keyRow.value }
}

async function seedPeerKey(userData: string, owner: string, syncKey: string): Promise<void> {
  await liveDbScript(userData, 'run',
    "INSERT INTO app_meta (key, value, updated_at) VALUES (?, ?, '2026-01-01T00:00:00.000Z') " +
    'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [`peer_sync_key:${owner}`, syncKey])
}

async function dbComment(userData: string, annoId: string): Promise<string> {
  const row = await liveDbScript(userData, 'get', 'SELECT comment FROM annotations WHERE id = ?', [annoId]) as { comment?: string } | null
  return row?.comment ?? ''
}

/** 真实 UI：打开篇→按 rect 序位打开批注编辑正文→等已保存→Escape。 */
async function editComment(win: Page, rectIndex: number, comment: string): Promise<void> {
  await win.getByTestId('annotation-rect').nth(rectIndex).click()
  await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
  const editor = win.getByTestId('annotation-editor')
  await editor.getByRole('textbox', { name: '批注内容' }).fill(comment)
  await expect(editor.getByTestId('annotation-saved-flag')).toContainText('已保存', { timeout: 15_000 })
  await editor.getByRole('textbox', { name: '批注内容' }).press('Escape')
  await expect(editor).toHaveCount(0)
}

async function gotoImportButton(win: Page): Promise<void> {
  await win.getByRole('button', { name: '设置', exact: true }).click()
  await win.getByRole('button', { name: '数据与网络' }).click()
}

/** 包装原 topic-history/submit handler：先调真实 coordinator（DB/栈/版本全真），
 *  命中 hold 号则扣住回执交付——释放由测试显式驱动。不伪造提交。 */
async function installSubmitHold(app: ElectronApplication, requestId: number): Promise<void> {
  await app.evaluate((electronMod, holdId) => {
    const ipcMain = (electronMod as unknown as {
      ipcMain: {
        removeHandler(channel: string): void
        handle(channel: string, handler: (event: unknown, request: unknown) => Promise<unknown>): void
        _invokeHandlers: Map<string, (event: unknown, request: unknown) => Promise<unknown>>
      }
    }).ipcMain
    const channel = 'topic-history/submit'
    const original = ipcMain._invokeHandlers.get(channel)
    if (original === undefined) throw new Error('未找到 topic-history/submit handler')
    ipcMain.removeHandler(channel)
    ipcMain.handle(channel, async (event, request) => {
      const result = await original(event, request)
      if ((request as { request?: { requestId?: number } })?.request?.requestId === holdId) {
        await new Promise<void>((resolve) => {
          ;(globalThis as unknown as { __w7bReleaseHold?: () => void }).__w7bReleaseHold = resolve
        })
      }
      return result
    })
  }, requestId)
}

async function releaseSubmitHold(app: ElectronApplication): Promise<void> {
  await app.evaluate(() => {
    const release = (globalThis as unknown as { __w7bReleaseHold?: () => void }).__w7bReleaseHold
    if (release === undefined) throw new Error('回执扣留未挂')
    release()
    delete (globalThis as unknown as { __w7bReleaseHold?: () => void }).__w7bReleaseHold
  })
}

/** 受控端口注入：直调真实快照导入 IPC（schema/事务/双播全真）——「经现有快照
 *  服务注入，不是 UI 可绕门」（计划 b 段明示形态）。 */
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

async function bridgeVersion(win: Page): Promise<number> {
  return win.evaluate(async () => {
    const api = window.apiHistoryIsolation
    if (api === undefined) throw new Error('隔离桥缺失')
    const started = await api.start()
    if (!started.ok) throw new Error(started.error.message)
    const snapshot = await api.snapshot({ generation: started.data.snapshot.generation })
    if (!snapshot.ok) throw new Error('快照读取失败')
    return snapshot.data.version
  })
}

// 守卫说明：CI 直跑 npx playwright test 时不建隔离产物目录（test-results/
// w7-isolation-build 由 scripts/run-w7-isolation-e2e.mjs 构建）——无显式启用
// 标志即跳过，与 w7-delete/close/recovery-isolation 三件同款（本件漏加曾致
// CI 两例必挂：electron.launch 以不存在目录为 cwd 报 spawn ENOENT，见
// w7-acceptance.md CI 节）。
test('未定稿点导入→提示零打开框；显式定稿→重点导入实字；同卷二次 noop', async () => {
  test.skip(process.env.SYNAPSE_W7_ISOLATION_E2E !== '1', 'W7 隔离 e2e 由 node scripts/run-w7-isolation-e2e.mjs 显式启用')
  const volume = await makeSnapshotFile(ANNO_D, '快照导入正文', '2027-01-01T00:00:00.000Z')
  const seeded = await setupStage(async (userData) => {
    await seedPaperPdf(userData, PAPER, TITLE, `W7B-MARK ${PDF_KNOWN_TEXT}`)
    await seedAnnotation(userData, {
      id: ANNO_D, paperId: PAPER, page: 0, kind: 'highlight', color: 'yellow',
      quoteText: 'W7B-MARK', prefixText: '', suffixText: '', startOffset: 0, endOffset: 9,
      comment: '原始正文'
    })
    await seedPeerKey(userData, volume.owner, volume.syncKey)
  })
  const { app, win, userData } = seeded
  await win.getByText(TITLE).first().dblclick()
  await expect(win.getByText('W7B-MARK').first()).toBeVisible({ timeout: 20_000 })
  // W1 真实正向：comment 保存 A→B（隔离档经 annotation-comment-isolation）
  await editComment(win, 0, '本地已落库正文')
  await expect.poll(() => dbComment(userData, ANNO_D), { timeout: 10_000 }).toBe('本地已落库正文')
  // 未定稿点导入：W7b 前门（B8 旧条件＋W6 verdict 复合）拦——提示一次、零打开框
  await stubOpenDialogRecorder(app, volume.file)
  await gotoImportButton(win)
  await win.getByRole('button', { name: '从文件导入快照' }).click()
  await expect(win.getByText('请先定稿保存，再导入快照')).toBeVisible()
  expect(await dialogOpened(app)).toBe(false)
  expect(await dbComment(userData, ANNO_D)).toBe('本地已落库正文')
  // 显式定稿（W5 全局定稿入口=脉络页「定稿课题」；隔离档 reader 保存钮=本篇
  // flush 不建凭证）→ W6 门 verdict 转 pass
  await win.getByRole('button', { name: '阅读器', exact: true }).click()
  const readerSave = win.getByTestId('reader-toolbar-save')
  await readerSave.click()
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  const finalizeButton = win.getByTestId('lineage-finalize-btn')
  await expect(finalizeButton).toBeVisible({ timeout: 10_000 })
  await finalizeButton.click()
  await expect(win.getByTestId('lineage-finalize-result')).toContainText('课题已定稿', { timeout: 15_000 })
  // 定稿完成=W1 两侧清空（W5 定稿边界；隔离桥快照观察）
  await expect.poll(async () => {
    return win.evaluate(async () => {
      const api = window.apiHistoryIsolation
      if (api === undefined) throw new Error('隔离桥缺失')
      const started = await api.start()
      if (!started.ok) throw new Error(started.error.message)
      const snapshot = await api.snapshot({ generation: started.data.snapshot.generation })
      if (!snapshot.ok) throw new Error('快照读取失败')
      return snapshot.data.past.length + snapshot.data.future.length
    })
  }, { timeout: 15_000 }).toBe(0)
  await gotoImportButton(win)
  await win.getByRole('button', { name: '从文件导入快照' }).click()
  await expect(win.getByText(/已导入第 1 卷/)).toBeVisible({ timeout: 20_000 })
  expect(await dialogOpened(app)).toBe(true)
  await expect.poll(() => dbComment(userData, ANNO_D), { timeout: 10_000 }).toBe('快照导入正文')
  // 同卷二次 noop（零重复应用）
  await win.getByRole('button', { name: '从文件导入快照' }).click()
  await expect(win.getByText('第 1 卷此前已导入，本次未重复应用')).toBeVisible({ timeout: 20_000 })
  await app.close()
})

test('四格核心路径（受控端口注入）：迟到回显不覆盖、触及拒绝零写、未触及可撤', async () => {
  test.skip(process.env.SYNAPSE_W7_ISOLATION_E2E !== '1', 'W7 隔离 e2e 由 node scripts/run-w7-isolation-e2e.mjs 显式启用')
  const volume = await makeSnapshotFile(ANNO_D, '导入值', '2027-06-01T00:00:00.000Z')
  const seeded = await setupStage(async (userData) => {
    await seedPaperPdf(userData, PAPER, TITLE, `W7B-MARK ${PDF_KNOWN_TEXT}`)
    await seedAnnotation(userData, {
      id: ANNO_D, paperId: PAPER, page: 0, kind: 'highlight', color: 'yellow',
      quoteText: 'W7B-MARK', prefixText: '', suffixText: '', startOffset: 0, endOffset: 9,
      comment: 'A原值'
    })
    await seedAnnotation(userData, {
      id: ANNO_KEEP, paperId: PAPER, page: 0, kind: 'highlight', color: 'yellow',
      quoteText: 'SMART WATE', prefixText: '', suffixText: '', startOffset: 10, endOffset: 19,
      comment: 'K原值'
    })
    await seedPeerKey(userData, volume.owner, volume.syncKey)
  })
  const { app, win, userData } = seeded
  await win.getByText(TITLE).first().dblclick()
  // PDF 文本层渲染批注锚文本（rect 序位=D=0/K=1——种子序）
  await expect(win.getByText('W7B-MARK').first()).toBeVisible({ timeout: 20_000 })
  // W1 前置两笔真实正向：先 K→B2（未触及单元），后 A→B1（触及单元=当前顶）
  await editComment(win, 1, 'B2值')
  await editComment(win, 0, 'B1值')
  await expect.poll(() => dbComment(userData, ANNO_D), { timeout: 10_000 }).toBe('B1值')
  // 包装原 submit handler：扣住下一号（=触及单元的 undo 回执）
  await installSubmitHold(app, 3)
  const undoPromise = win.evaluate(() => (window as unknown as { __synapseW2TopicHistory?: { undo(paperId: string): Promise<boolean> } }).__synapseW2TopicHistory!.undo('w7b-paper'))
  await expect.poll(() => dbComment(userData, ANNO_D), { timeout: 10_000 }).toBe('A原值')
  const versionAtHold = await bridgeVersion(win)
  // 受控端口注入真实晚卷（快照服务 IPC 直调——不是 UI 可绕门），双播→按篇重读；
  // 注入面=真实 main 对话框桩回卷路径（schema/事务/双播全真）
  await stubOpenDialogRecorder(app, volume.file)
  expect((await importViaService(app)).outcome).toBe('applied')
  await expect.poll(() => dbComment(userData, ANNO_D), { timeout: 10_000 }).toBe('导入值')
  // F7 前置证：结构权威推进已可见（DOM 批注编辑器实字=导入值）先于旧回执交付
  //（rect 序位随权威重读后数组序——逐一开编辑器核实触及批注实字）
  let sawImportedValue = false
  for (const rectIndex of [0, 1]) {
    await win.getByTestId('annotation-rect').nth(rectIndex).click()
    await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
    const textbox = win.getByTestId('annotation-editor').getByRole('textbox', { name: '批注内容' })
    if (await textbox.inputValue() === '导入值') sawImportedValue = true
    await textbox.press('Escape')
    await expect(win.getByTestId('annotation-editor')).toHaveCount(0)
    if (sawImportedValue) break
  }
  expect(sawImportedValue).toBe(true)
  // 释放旧回执：迟到 undo 回执不覆盖导入值（D 格核心断言）
  await releaseSubmitHold(app)
  expect(await undoPromise).toBe(true)
  await expect.poll(() => dbComment(userData, ANNO_D), { timeout: 10_000 }).toBe('导入值')
  // 版本只计逆写一次：导入与旧回执交付都不推进 W1 版本
  expect(await bridgeVersion(win)).toBe(versionAtHold)
  // B 格核心：未触及顶（K→B2）可撤一次，库值与新顶匹配
  const undoKeep = await win.evaluate(() => (window as unknown as { __synapseW2TopicHistory?: { undo(paperId: string): Promise<boolean> } }).__synapseW2TopicHistory!.undo('w7b-paper'))
  expect(undoKeep).toBe(true)
  await expect.poll(() => dbComment(userData, ANNO_KEEP), { timeout: 10_000 }).toBe('K原值')
  // A 格核心：连续 redo——future 顶先为未触及单元（重做成功），触及单元重做
  // 端态拒绝零写（导入值在库，严格整行门不过）
  const redoKeep = await win.evaluate(() => (window as unknown as { __synapseW2TopicHistory?: { redo(paperId: string): Promise<boolean> } }).__synapseW2TopicHistory!.redo('w7b-paper'))
  expect(redoKeep).toBe(true)
  await expect.poll(() => dbComment(userData, ANNO_KEEP), { timeout: 10_000 }).toBe('B2值')
  const redoTouched = await win.evaluate(() => (window as unknown as { __synapseW2TopicHistory?: { redo(paperId: string): Promise<boolean> } }).__synapseW2TopicHistory!.redo('w7b-paper'))
  expect(redoTouched).toBe(false)
  expect(await dbComment(userData, ANNO_D)).toBe('导入值')
  await app.close()
})
