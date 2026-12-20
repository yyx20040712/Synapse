import { test, expect, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { bootstrapMigrations, launch, seedAnnotation, seedLineageGraph, seedPaperRow } from './e2e-env'
import { createTinyPdf, PDF_KNOWN_TEXT } from '../utils/pdf-factory'

/**
 * [W10-F] 已挂载片段分节（LineageSideFragments）真窗同挂载重读 e2e——补实现审查
 * medium 缺口（仓外探针=jsdom，lineage-sidebar.spec 只验调宽开合不能充数）。
 *
 * 旅程（全程真 Electron 真库；断言真实渲染文本；同挂载零重开零切页首拉）：
 * ① 阅读器开 A（tab 建立并持有批注数组——结构和解 admitPaper 前提）→图页选 A
 *    不离场：片段节首拉显示两条种子（旧态在场证据）；
 * ② 真 IPC 改 frag-a-1 comment＋真 IPC 新增一条批注（reader 条件写通道：
 *    workspaceId 取 apiHistoryIsolation.start() 实际值，改/删条件取
 *    listAnnotations 实行，新增声明明确缺行——T6.3 A2 后无省略 expected 的
 *    普通写路径）→真 updateMeta 实际变更触发 folders.changed/lineage.changed
 *    双播（INV-187）→结构和解把权威批注合并进未关闭 tab（reader-structure-
 *    reconcile）→只读投影比较发布（reader-fragment-projection 单点）→已挂载分节
 *    重用 listAnnotations 重读：原 DOM 出现新评论与新条目；
 * ③ 真 IPC 删 frag-a-2→再触发双播→该 ID 条目从原 DOM 消失（ID 级断言）。
 *
 * 写沿说明：图页挂载期 reader UI 写面不可达（视图互斥挂载），投影发布沿经结构
 * 和解的 store 合并触发——与 reader UI 写回显汇入同一 store 数组、同一比较发布
 * 单点（reader-fragment-projection 头注「写点全覆盖」口径）；直调 IPC 防呆：
 * evaluate 闭包 Node 侧常量经参数传入。
 */

const A = { id: 'e2e-w10-sf-a', title: 'SF侧板片段文献甲' } as const

const cardOf = (win: Page, title: string) => win.locator('.tl-card[data-node-id]').filter({ hasText: title })

/** 当前课题实际 workspaceId（apiHistoryIsolation.start() 只读实桥——条件写 expected 用） */
type StartEval = { ok: boolean; workspaceId?: string }

async function currentWorkspaceId(win: Page): Promise<string> {
  const res = (await win.evaluate(async () => {
    const iso = window.apiHistoryIsolation
    if (iso === undefined) return { ok: false as const }
    const started = await iso.start()
    return started.ok ? { ok: true as const, workspaceId: started.data.workspaceId } : { ok: false as const }
  })) as StartEval
  expect(res.ok, 'apiHistoryIsolation.start() 回执成功').toBe(true)
  expect(res.workspaceId, 'start() 返回非空 workspaceId').toBeTruthy()
  return res.workspaceId as string
}

/** 真实 IPC 改批注 comment（先 listAnnotations 取权威整行＋start() 实际 workspaceId 作条件，strict 全行回写） */
async function updateComment(win: Page, paperId: string, annotationId: string, comment: string): Promise<void> {
  const workspaceId = await currentWorkspaceId(win)
  const res = (await win.evaluate(
    async (req: { paperId: string; annotationId: string; comment: string; workspaceId: string }) => {
      const listed = await window.api.reader.listAnnotations({ paperId: req.paperId })
      if (!listed.ok) return listed
      const row = listed.data.find((a) => a.id === req.annotationId)
      if (row === undefined) return { ok: false as const }
      return window.api.reader.updateAnnotation({
        annotation: { ...row, comment: req.comment },
        expected: { workspaceId: req.workspaceId, paperId: req.paperId, annotationId: row.id, row }
      })
    },
    { paperId, annotationId, comment, workspaceId }
  )) as { ok: boolean }
  expect(res.ok, '真实 updateAnnotation 回执成功').toBe(true)
}

/** 真实 IPC 新增批注（expected 声明条件身份明确缺行；repo 生成 id/时间戳） */
async function addAnnotation(win: Page, paperId: string): Promise<void> {
  const workspaceId = await currentWorkspaceId(win)
  const res = (await win.evaluate(async (req: { pid: string; workspaceId: string }) => {
    return window.api.reader.saveAnnotation({
      paperId: req.pid,
      annotation: {
        page: 0,
        kind: 'highlight',
        color: 'blue',
        quoteText: '片段甲三新增引文',
        prefixText: '',
        suffixText: '',
        startOffset: 12,
        endOffset: 19,
        rects: [],
        comment: '新评论甲三'
      },
      expected: { workspaceId: req.workspaceId, paperId: req.pid, annotationId: 'e2e-w10-sf-new', row: null }
    })
  }, { pid: paperId, workspaceId })) as { ok: boolean }
  expect(res.ok, '真实 saveAnnotation 回执成功').toBe(true)
}

/** 真实 IPC 删除批注（先 listAnnotations 取权威整行作 expected；行缺席前已声明整行=严格删） */
async function deleteAnnotation(win: Page, paperId: string, annotationId: string): Promise<void> {
  const workspaceId = await currentWorkspaceId(win)
  const res = (await win.evaluate(async (req: { paperId: string; annotationId: string; workspaceId: string }) => {
    const listed = await window.api.reader.listAnnotations({ paperId: req.paperId })
    if (!listed.ok) return listed
    const row = listed.data.find((a) => a.id === req.annotationId)
    if (row === undefined) return { ok: false as const }
    return window.api.reader.deleteAnnotation({
      annotationId: req.annotationId,
      expected: { workspaceId: req.workspaceId, paperId: req.paperId, annotationId: row.id, row }
    })
  }, { paperId, annotationId, workspaceId })) as { ok: boolean }
  expect(res.ok, '真实 deleteAnnotation 回执成功').toBe(true)
}

/** 真实元数据提交（authors 实际变更）→ folders.changed+lineage.changed 双播——结构和解触发沿 */
async function fireStructureEvents(win: Page, paperId: string, authors: string[]): Promise<void> {
  const res = (await win.evaluate(
    (req: { paperId: string; authors: string[] }) =>
      window.api.library.updateMeta({ paperId: req.paperId, patch: { authors: req.authors } }),
    { paperId, authors }
  )) as { ok: boolean }
  expect(res.ok, '真实 updateMeta 回执成功').toBe(true)
}

test('已挂载片段分节：真 IPC 批注写经结构和解与投影发布→原 DOM 新评论/新条目/删除消失（ID 级）', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w10-sf-'))
  await bootstrapMigrations(userData)
  const bytes = createTinyPdf(PDF_KNOWN_TEXT)
  const sha = createHash('sha256').update(bytes).digest('hex')
  const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
  mkdirSync(dirname(join(userData, 'files', fileRef)), { recursive: true })
  writeFileSync(join(userData, 'files', ...fileRef.split('/')), bytes)
  await seedPaperRow(userData, fileRef, sha, A.title, A.id, { year: 2024 })
  await seedAnnotation(userData, {
    id: 'frag-a-1', paperId: A.id, page: 0, kind: 'highlight', color: 'yellow',
    quoteText: '片段甲一引文', prefixText: '', suffixText: '', startOffset: 0, endOffset: 6, comment: '旧评论甲一'
  })
  await seedAnnotation(userData, {
    id: 'frag-a-2', paperId: A.id, page: 0, kind: 'underline', color: 'green',
    quoteText: '片段甲二引文', prefixText: '', suffixText: '', startOffset: 7, endOffset: 13, comment: ''
  })
  await seedLineageGraph(userData, { nodes: [{ paperId: A.id, title: A.title, year: 2024 }], edges: [] })
  const app = await launch(userData)
  const win = await app.firstWindow()
  try {
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })

    // ① 阅读器开 A：tab 建立并持有批注数组（结构和解 admitPaper 前提）
    await win.getByText(A.title).first().dblclick()
    await win.getByTestId('reader-research').getByRole('tab', { name: '笔记' }).click()
    const panel = win.getByTestId('reader-notes-panel')
    await expect(panel).toBeVisible({ timeout: 15_000 })
    await expect(panel.locator('[data-fragment-id]')).toHaveCount(2, { timeout: 15_000 })

    // 图页选 A 不离场：片段节首拉=两条种子（旧态在场证据）
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await cardOf(win, A.title).click()
    const section = win.getByTestId('lineage-side-fragments')
    await expect(section).toBeVisible({ timeout: 15_000 })
    const li1 = section.locator('[data-fragment-id="frag-a-1"]')
    await expect(li1).toContainText('p.1 · 高亮')
    await expect(li1).toContainText('片段甲一引文')
    await expect(li1).toContainText('旧评论甲一')
    await expect(section.locator('[data-fragment-id="frag-a-2"]')).toContainText('片段甲二引文')
    await expect(section.locator('[data-fragment-id]')).toHaveCount(2)

    // ② 真 IPC 改 comment＋新增→真 updateMeta 双播→和解合并→投影发布→重读
    await updateComment(win, A.id, 'frag-a-1', '新评论甲一')
    await addAnnotation(win, A.id)
    await fireStructureEvents(win, A.id, ['和解触发作者一'])
    await expect(li1).toContainText('新评论甲一', { timeout: 15_000 })
    await expect(li1).not.toContainText('旧评论甲一')
    await expect(section.locator('[data-fragment-id]')).toHaveCount(3, { timeout: 15_000 })
    await expect(section.getByText('片段甲三新增引文')).toBeVisible()

    // ③ 真 IPC 删除→再触发→原 DOM 条目消失（ID 级断言）
    await deleteAnnotation(win, A.id, 'frag-a-2')
    await fireStructureEvents(win, A.id, ['和解触发作者二'])
    await expect(section.locator('[data-fragment-id="frag-a-2"]')).toHaveCount(0, { timeout: 15_000 })
    await expect(section.locator('[data-fragment-id]')).toHaveCount(2)
    await expect(li1).toContainText('新评论甲一')
  } finally {
    await app.close()
  }
})
