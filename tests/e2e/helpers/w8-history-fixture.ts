/**
 * W8 隔离 e2e 公共夹具（仅测试辅助件，不命名 spec；w7-lifecycle-env 同型单源）：
 * 隔离构建 launch＋每例迁移→seed→再启动三步＋PDF/图种子＋真实高亮/批注文字助
 * 手＋隔离桥快照（双侧完整单元顺序）＋高位探针直发（W7 900003 先例：正向
 * node-move 注入与原号撤销核账；旁路注入终态未 ack 由调用方不定稿兜底）＋活库
 * 查态。R10：本件无 suite 级钩子——一切 mkdtemp/launch 只在 spec test 体内启
 * 用守卫之后经本件执行；普通构建下 spec 在首条守卫即 skip，不会到达启动语句。
 */
import { expect, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createTinyPdf, PDF_KNOWN_TEXT } from '../../utils/pdf-factory'
import { liveDbScript, seedLineageGraph, seedPaperRow } from '../e2e-env'
import { launchSynapse } from '../../utils/e2e-launch'
import { historyActiveRuntime } from '../../utils/history-e2e-case'

export async function launchIsolation(userData: string): Promise<ElectronApplication> {
  // [F-TESTSYS-01 T2] 生命周期迁驻统一启动器（单源=tests/utils/e2e-launch.ts）。
  // 隔离档口径保留：cwd＋args:['.']、rollout=reader、退出确认 seam 默认开、首
  // 窗显式 show 兜底＋DOMContentLoaded 等待。③-B：包目录由选择协议固定布局派
  // 生（historyActiveRuntime——守卫通过后才到达）。
  const active = historyActiveRuntime()
  return launchSynapse<ElectronApplication>({
    userData,
    groupPhase: active.groupPhase,
    buildDir: active.buildDir,
    rollout: 'reader',
    waitDomContentLoaded: true
  })
}

/** 每例独立 SYNAPSE_USER_DATA＋独立 app 实例；首启迁移→close→seed→再启动（W6 同型）。 */
export async function setupStage(
  seed: (userData: string) => Promise<void>
): Promise<{ app: ElectronApplication; win: Page; userData: string }> {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w8-iso-'))
  const migrationApp = await launchIsolation(userData)
  const migrationWindow = await migrationApp.firstWindow()
  await expect(migrationWindow.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  await migrationApp.close()
  await seed(userData)
  const app = await launchIsolation(userData)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  return { app, win, userData }
}

/** PDF 文件＋papers 行种子（w6/w7 同型）。 */
export async function seedPaperPdf(userData: string, paperId: string, title: string, pdfText = PDF_KNOWN_TEXT): Promise<void> {
  const bytes = createTinyPdf(pdfText)
  const sha = createHash('sha256').update(bytes).digest('hex')
  const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
  const abs = join(userData, 'files', ...fileRef.split('/'))
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, bytes)
  await seedPaperRow(userData, fileRef, sha, title, paperId, {})
}

/** 图种子（folders/nodes/edges 载荷直过 seed-lineage 子进程单源）。 */
export async function seedGraph(userData: string, payload: Parameters<typeof seedLineageGraph>[1]): Promise<void> {
  await seedLineageGraph(userData, payload)
}

/** 真实画高亮一次（W6 同型——真实选区→选区工具栏高亮钮）。 */
export async function highlightOnce(win: Page, title: string, pdfText = PDF_KNOWN_TEXT): Promise<void> {
  await win.getByText(title).first().dblclick()
  const line = win.getByText(pdfText).first()
  await expect(line).toBeVisible({ timeout: 20_000 })
  await line.scrollIntoViewIfNeeded()
  await line.selectText()
  await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
  await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
  await expect(win.getByText(/标注 \d+ 条/)).toBeVisible({ timeout: 10_000 })
}

/** 真实批注文字保存（W4 链：菜单添加笔记→editor fill→blur→saved-flag→Escape）。 */
export async function saveComment(win: Page, comment: string): Promise<void> {
  await win.getByTestId('annotation-rect').first().click()
  await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
  const editor = win.getByTestId('annotation-editor')
  await expect(editor).toBeVisible()
  const ta = editor.getByRole('textbox', { name: '批注内容' })
  await ta.fill(comment)
  await ta.blur()
  await expect(editor.getByTestId('annotation-saved-flag')).toBeVisible({ timeout: 10_000 })
  await ta.press('Escape')
  await expect(win.getByTestId('annotation-editor')).toHaveCount(0)
}

/** 隔离桥权威快照（workspaceId 供探针载荷；双侧完整单元顺序）。 */
export interface W8UnitView { unitId: string; command: string; domain: string; scopeId: string[] }
export interface W8TopicSnapshot {
  workspaceId: string; generation: string; version: number; past: W8UnitView[]; future: W8UnitView[]
}

export async function topicSnapshot(win: Page): Promise<W8TopicSnapshot> {
  return win.evaluate(async () => {
    const api = window.apiHistoryIsolation
    if (api === undefined) throw new Error('隔离桥缺失')
    const started = await api.start()
    if (!started.ok) throw new Error(started.error.message)
    const snapshot = await api.snapshot({ generation: started.data.snapshot.generation })
    if (!snapshot.ok) throw new Error(snapshot.error.message)
    if (snapshot.data.status !== 'active') throw new Error('课题历史会话过期')
    const view = (u: { unitId: string; command: string; domain: string; scopeId: readonly string[] }) =>
      ({ unitId: u.unitId, command: u.command, domain: u.domain, scopeId: [...u.scopeId] })
    return {
      workspaceId: started.data.workspaceId,
      generation: snapshot.data.generation,
      version: snapshot.data.version,
      past: snapshot.data.past.map(view),
      future: snapshot.data.future.map(view)
    }
  })
}

export async function nodeRows(
  userData: string, title: string
): Promise<Array<{ id: string; title: string; x: number | null; y: number | null }>> {
  return await liveDbScript(userData, 'all', 'SELECT id, title, x, y FROM lineage_nodes WHERE title = ?', [title]) as Array<{ id: string; title: string; x: number | null; y: number | null }>
}

export async function annotationRowsOf(
  userData: string, paperId: string
): Promise<Array<{ id: string; comment: string; quote_text: string; updated_at: string }>> {
  return await liveDbScript(userData, 'all', 'SELECT id, comment, quote_text, updated_at FROM annotations WHERE paper_id = ? ORDER BY created_at', [paperId]) as Array<{ id: string; comment: string; quote_text: string; updated_at: string }>
}

export async function scalarQuery(userData: string, sql: string, params: unknown[] = []): Promise<number> {
  const row = (await liveDbScript(userData, 'get', sql, params)) as { c: number } | null
  return row === null ? 0 : row.c
}

/** W3 受控正向位移（隔离构建真实图链——旧 W3 无自由拖 x/y）。 */
export async function moveNodeViaHook(win: Page, nodeId: string, x: number, y: number): Promise<void> {
  await win.evaluate(({ id, nx, ny }) => {
    const commands = (window as { __synapseW3TopicHistory?: { moveNode(id: string, x: number, y: number): void } }).__synapseW3TopicHistory
    if (commands === undefined) throw new Error('W3 图隔离入口缺失')
    commands.moveNode(id, nx, ny)
  }, { id: nodeId, nx: x, ny: y })
}

/** 高位探针直发：正向 node-move 注入（W7 900003 先例——与 renderer 低位序列隔离；
 *  originInstance=探针身份，不属于真实图会话、不参与截止集匹配；返回 main 终态）。 */
export async function submitForwardMoveProbe(
  win: Page, generation: string, requestId: number, originInstance: string,
  move: { unitId: string; workspaceId: string; folderId: string; nodeId: string; before: { x: number | null; y: number | null }; after: { x: number | null; y: number | null } }
): Promise<{ status: string; reason?: string; committedVersion?: number }> {
  const nodeMove = (before: { x: number | null; y: number | null }, after: { x: number | null; y: number | null }) =>
    ({ kind: 'node-move', workspaceId: move.workspaceId, folderId: move.folderId, nodeId: move.nodeId, before, after })
  const request = {
    requestId,
    originInstance,
    unit: {
      unitId: move.unitId, domain: 'lineage' as const, command: 'node-move', scopeId: [move.folderId],
      forward: nodeMove(move.before, move.after),
      inverse: { undo: nodeMove(move.after, move.before), redo: nodeMove(move.before, move.after) }
    }
  }
  return win.evaluate(async (payload) => {
    const api = window.apiHistoryIsolation
    if (api === undefined) throw new Error('隔离桥缺失')
    const res = await api.submit({ generation: payload.generation, request: payload.request })
    if (!res.ok) throw new Error(res.error.message)
    return {
      status: res.data.status,
      ...(res.data.reason === undefined ? {} : { reason: res.data.reason }),
      ...(res.data.committedVersion === undefined ? {} : { committedVersion: res.data.committedVersion })
    }
  }, { generation, request })
}

/** 高位探针直发：原号撤销核账（W7 submitRedoViaBridge 同型；终态未 ack 不定稿兜底）。 */
export async function submitUndoProbe(
  win: Page, generation: string, requestId: number, originInstance: string,
  expectedUnitId: string, expectedHistoryVersion: number
): Promise<{ status: string; reason?: string }> {
  const request = { requestId, direction: 'undo' as const, expectedUnitId, expectedHistoryVersion, originInstance }
  return win.evaluate(async (payload) => {
    const api = window.apiHistoryIsolation
    if (api === undefined) throw new Error('隔离桥缺失')
    const res = await api.submit({ generation: payload.generation, request: payload.request })
    if (!res.ok) throw new Error(res.error.message)
    return { status: res.data.status, ...(res.data.reason === undefined ? {} : { reason: res.data.reason }) }
  }, { generation, request })
}
