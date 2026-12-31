/**
 * Task 5 J 普通真窗共用夹具（reader-scope-journey.spec 消费）：
 * - 常规启动只用 e2e-env 入口；种子/真实划选/批注手势复用 w8-history-fixture；
 * - 全部业务变化来自真实界面路径；本件只做活库标量回读、权威历史快照只读投影、
 *   焦点/标签/关闭确认等界面动作与 R08/R21 目标文字锚。
 * - 不挂历史专用 launcher、不写 store、不直接改业务行（种子除外）。
 */
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PDF_KNOWN_TEXT } from '../../utils/pdf-factory'
import { bootstrapMigrations, launch, liveDbScript } from '../e2e-env'
import { seedGraph, seedPaperPdf } from './w8-history-fixture'
import {
  releaseAllTopicGate,
  topicGateTrace,
  uninstallTopicGate,
  type TopicGateEvent
} from './topic-submit-gate'
import { expectNoteLoaded } from './save-feedback'

export const PAPER_A = 'e2e-scope-paper-a'
export const PAPER_B = 'e2e-scope-paper-b'
export const TITLE_A = '范围旅程甲文献'
export const TITLE_B = '范围旅程乙文献'
export const PDF_TEXT_A = `${PDF_KNOWN_TEXT} A`
export const PDF_TEXT_B = `${PDF_KNOWN_TEXT} B`
export const DIRTY_DOT_HINT = '本篇有新修改，尚未主动确认。'
export const CLOSE_CONFIRM_TEXT = '修改已自动保存。关闭后，将无法撤销或重做本次打开期间对该文献批注和笔记的修改。'

export interface ScopeCase {
  app: ElectronApplication
  win: Page
  userData: string
}

/** 每例独立测试库：主图同夹 A/B 两篇真实 PDF + 同年月两卡（slot 0/1）。 */
export async function openScopeCase(): Promise<ScopeCase> {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-scope-journey-'))
  await bootstrapMigrations(userData)
  await seedPaperPdf(userData, PAPER_A, TITLE_A, PDF_TEXT_A)
  await seedPaperPdf(userData, PAPER_B, TITLE_B, PDF_TEXT_B)
  await seedGraph(userData, {
    nodes: [
      { paperId: PAPER_A, title: TITLE_A, year: 2026, month: 1, slot: 0 },
      { paperId: PAPER_B, title: TITLE_B, year: 2026, month: 1, slot: 1 }
    ]
  })
  const app = await launch(userData)
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1024, height: 768 })
  await expect(win.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  return { app, win, userData }
}

/** 收尾：先放行全部扣闸再卸载观测门并关应用（避免遗留 await 卡住退出）。 */
export async function closeScopeCase(app: ElectronApplication): Promise<void> {
  await releaseAllTopicGate(app).catch(() => undefined)
  await uninstallTopicGate(app).catch(() => undefined)
  await app.close()
}

export function tabOf(win: Page, title: string): Locator {
  return win.locator('.rdr-tab', { hasText: title })
}

/** 从文献库双击打开（确保当前在文献库视图），等真实 PDF 文本可见。 */
export async function openFromLibrary(win: Page, title: string, pdfText: string): Promise<void> {
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  await expect(win.getByText(title).first()).toBeVisible({ timeout: 10_000 })
  await win.getByText(title).first().dblclick()
  await expect(win.getByText(pdfText).first()).toBeVisible({ timeout: 20_000 })
}

/** 点击真实 tab 体并等待激活态。 */
export async function clickTab(win: Page, title: string): Promise<void> {
  const tab = tabOf(win, title)
  await tab.scrollIntoViewIfNeeded()
  await tab.click()
  await expect(tab).toHaveAttribute('aria-selected', 'true')
}

/** 点击真实关闭叉（窄视口先滚动锚定）。 */
export async function closeTab(win: Page, title: string): Promise<void> {
  const tab = tabOf(win, title)
  await tab.scrollIntoViewIfNeeded()
  await tab.locator('.rdr-tab-close').click()
}

/** 打开笔记页签并等首读完成。R21 后面板无成功文字（原锚=「已保存」在场）：载入
 *  完成锚=IO 位 saved 且静默＋「笔记正文」可编辑；传 expectedBody 时核首读保留应有
 *  原文（缺省不断值——既有调用方自断，签名向后兼容）。 */
export async function openNotesPanel(win: Page, expectedBody?: string): Promise<Locator> {
  const research = win.getByTestId('reader-research')
  await research.getByRole('tab', { name: '笔记' }).click()
  const panel = win.getByTestId('reader-notes-panel')
  await expect(panel).toBeVisible({ timeout: 10_000 })
  await expectNoteLoaded(panel, expectedBody, 10_000)
  return panel
}

export function noteBody(win: Page): Locator {
  return win.getByTestId('reader-notes-panel').getByLabel('笔记正文')
}

/** 把焦点移到非编辑区（工具栏容器 tabIndex=0），供框外全局键入口使用。 */
export async function focusReaderToolbar(win: Page): Promise<void> {
  await win.getByRole('toolbar', { name: '阅读器工具栏' }).focus()
}

export interface CloseConfirmControls {
  dialog: Locator
  cancel: Locator
  close: Locator
}

/** R08 成功确认框：精确新文案＋取消/关闭按钮名＋保留正钮 testid 可见锚。 */
export async function expectCloseConfirmDialog(win: Page, timeout = 5_000): Promise<CloseConfirmControls> {
  const dialog = win.getByRole('dialog')
  await expect(dialog).toBeVisible({ timeout })
  await expect(dialog.getByText(CLOSE_CONFIRM_TEXT, { exact: true })).toBeVisible()
  const cancel = dialog.getByRole('button', { name: '取消', exact: true })
  const close = dialog.getByRole('button', { name: '关闭', exact: true })
  await expect(cancel).toBeVisible()
  await expect(close).toBeVisible()
  await expect(dialog.getByTestId('close-tab-confirm-yes')).toBeVisible()
  return { dialog, cancel, close }
}

export function dirtyDot(win: Page, title: string): Locator {
  return tabOf(win, title).getByTestId('tab-dirty-dot')
}

/** R21 灰点提示（title 与 aria-label 同源目标文案）。 */
export async function expectDirtyDotHint(win: Page, title: string): Promise<void> {
  const dot = dirtyDot(win, title)
  await expect(dot).toHaveCount(1)
  await expect(dot).toHaveAttribute('title', DIRTY_DOT_HINT)
  await expect(dot).toHaveAttribute('aria-label', DIRTY_DOT_HINT)
}

export interface NoteRow { id: string; contentMd: string }
export async function readNoteRow(userData: string, paperId: string): Promise<NoteRow | null> {
  return (await liveDbScript(
    userData, 'get', 'SELECT id, content_md AS contentMd FROM notes WHERE paper_id = ?', [paperId]
  )) as NoteRow | null
}

export interface AnnotationRow { id: string; comment: string; quoteText: string }
export async function readAnnotationRows(userData: string, paperId: string): Promise<AnnotationRow[]> {
  return (await liveDbScript(
    userData, 'all',
    'SELECT id, comment, quote_text AS quoteText FROM annotations WHERE paper_id = ? ORDER BY created_at',
    [paperId]
  )) as AnnotationRow[]
}

export interface NodeRow { id: string; paperId: string | null; slot: number | null; folderId: string }
export async function readNodeRow(userData: string, title: string): Promise<NodeRow | null> {
  return (await liveDbScript(
    userData, 'get',
    'SELECT id, paper_id AS paperId, slot, folder_id AS folderId FROM lineage_nodes WHERE title = ?',
    [title]
  )) as NodeRow | null
}

/** 脉络时间线可见卡序（真实渲染文本序，非仅几何）。 */
export function readCardTitles(win: Page): Promise<string[]> {
  return win.evaluate(() =>
    Array.from(document.querySelectorAll('.tl-card[data-node-id] .c-title')).map((el) => el.textContent ?? '')
  )
}

export interface ScopeUnitView {
  unitId: string
  domain: string
  command: string
  scopeId: string[]
  sourceInstance: string | null
  entityDeps: { forward: string[]; inverse: string[] } | null
}

export interface ScopeSnapshotView {
  generation: string
  version: number
  past: ScopeUnitView[]
  future: ScopeUnitView[]
}

/** 主端权威快照只读投影（稳定过滤后的 P/F 全量单元与版本；不改栈/不发写）。 */
export async function readScopeSnapshot(win: Page): Promise<ScopeSnapshotView> {
  return await win.evaluate(async () => {
    const api = window.apiHistoryIsolation
    if (api === undefined) throw new Error('课题历史桥缺失')
    const started = await api.start()
    if (!started.ok) throw new Error(started.error.message)
    const snapshot = await api.snapshot({ generation: started.data.snapshot.generation })
    if (!snapshot.ok) throw new Error(snapshot.error.message)
    if (snapshot.data.status !== 'active') throw new Error('课题历史会话过期')
    const keyOf = (raw: unknown): string => {
      const key = raw as { kind: string; id?: string; fromNode?: string; toNode?: string; paperId?: string; tagId?: string }
      if (key.kind === 'edge-pair') return `edge-pair:${key.fromNode ?? ''}:${key.toNode ?? ''}`
      if (key.kind === 'paper-tag') return `paper-tag:${key.paperId ?? ''}:${key.tagId ?? ''}`
      return `${key.kind}:${key.id ?? ''}`
    }
    const view = (unit: (typeof snapshot.data.past)[number]): ScopeUnitView => ({
      unitId: unit.unitId,
      domain: unit.domain,
      command: unit.command,
      scopeId: [...unit.scopeId],
      sourceInstance: unit.sourceInstance ?? null,
      entityDeps: unit.entityDeps === undefined
        ? null
        : {
            forward: unit.entityDeps.forward.map(keyOf),
            inverse: unit.entityDeps.inverse.map(keyOf)
          }
    })
    return {
      generation: snapshot.data.generation,
      version: snapshot.data.version,
      past: snapshot.data.past.map(view),
      future: snapshot.data.future.map(view)
    }
  })
}

/** 轮询主端双侧稳定形（domain/command 序＋可选版本），返回读取时快照。 */
export async function expectHistory(
  win: Page,
  expected: { past: string[]; future: string[]; version?: number },
  timeout = 10_000
): Promise<ScopeSnapshotView> {
  const wanted = {
    past: expected.past,
    future: expected.future,
    ...(expected.version === undefined ? {} : { version: expected.version })
  }
  await expect.poll(async () => {
    const snap = await readScopeSnapshot(win)
    return {
      past: snap.past.map((unit) => `${unit.domain}/${unit.command}`),
      future: snap.future.map((unit) => `${unit.domain}/${unit.command}`),
      ...(expected.version === undefined ? {} : { version: snap.version })
    }
  }, { timeout }).toEqual(wanted)
  return readScopeSnapshot(win)
}

/** 等待观测门迹线出现匹配事件（轮询，不用固定睡眠推断先后）。 */
export async function waitForGateEvent(
  app: ElectronApplication,
  match: (event: TopicGateEvent) => boolean,
  timeout = 12_000
): Promise<TopicGateEvent> {
  await expect.poll(async () => (await topicGateTrace(app)).filter(match).length, { timeout }).toBeGreaterThan(0)
  return (await topicGateTrace(app)).filter(match).at(-1)!
}

export async function scopeBoundaryReceives(app: ElectronApplication): Promise<number> {
  return (await topicGateTrace(app)).filter((e) => e.ch === 'scope-boundary' && e.where === 'receive').length
}

export async function scopeBoundaryReturns(app: ElectronApplication): Promise<number> {
  return (await topicGateTrace(app)).filter((e) => e.ch === 'scope-boundary' && e.where === 'return').length
}
