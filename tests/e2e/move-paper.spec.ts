import { test, expect, type Page } from '@playwright/test'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createTinyPdf, PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { bootstrapMigrations, launch, seedPaperRow, seedAnnotation, liveDbScript } from './e2e-env'
import { MAIN_GRAPH, folderRow } from './workspaces-l2-fixture'
import { finalizeTopicS } from './helpers/lineage-finalize-s'

/**
 * [F-FOLDER-02·F/S1] move-paper e2e —— 移动事务序（design §3.4 终裁）：
 * ①S1 队列闸互斥（INV-91——lineage pending 期移动被拒，real setQuitDirty
 * 通道注入 pending 信号=闸判定单源）；②移动 F1→F2：节点跟图+跨图直接连线
 * 清理（边清理面）；③[F-ALIGN-01 D5 2026-10-04]「移出」路径 UI 零入口：
 * null 载荷通道层 schema 拒（INVALID_REQUEST）+左栏无第三筛选行+菜单移动
 * 子面无「移出」尾项（renderer 无 null 入口——主控裁决断言面）。
 * setup 经真实 window.api 通道（moveFolder 自动建节点=「导入到文件夹」同族
 * 语义链）；断言锚真实渲染文本（脉络卡片/库行）。
 * [W12-E3 §4.2 #47 迁移] 图域切换并入 W6 门（D1=A）：甲卡在场的非空课题下
 * 异图 pick 先拦（W6b 文案＋零 setFolder——mc-e2e :131「乙卡不可见」实红根
 * 因＝门拦），显式定稿 S 后重点放行；未物化目标图首切放行语义=01b U04 已锁
 * 实证（01a §7.2 边界）。
 */

const PAPERS = [
  { id: 'e2e-mp-a', title: '移动甲文献', year: 2020 },
  { id: 'e2e-mp-b', title: '移动乙文献', year: 2021 },
  { id: 'e2e-mp-c', title: '移动丙文献', year: 2022 }
] as const

interface GraphFace {
  nodes: Array<{ id: string; paperId: string | null }>
  edges: Array<{ id: string }>
}

const graphOf = (win: Page, folderId?: string): Promise<GraphFace> =>
  win.evaluate(async (fid: string | undefined) => {
    const r = await window.api.lineage.graph(fid == null ? {} : { folderId: fid })
    return r.ok ? (r.data as GraphFace) : { nodes: [], edges: [] }
  }, folderId)

const nodeCard = (win: Page, title: string) =>
  win.locator('.tl-card[data-node-id]').filter({ hasText: title })

test('移动 F1→F2 边清理+null 移出通道拒+S1 队列闸拒绝', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-ff02-move-'))
  await bootstrapMigrations(userData)
  for (const p of PAPERS) {
    await seedPaperRow(userData, 'a.pdf', `sha-${p.id}`, p.title, p.id, { year: p.year })
  }
  const app = await launch(userData)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })

  // setup：建两文件夹；A/B 归夹一（自动建节点）、C 归夹二；A→B 连线（夹一内）
  const mkFolder = async (name: string): Promise<string> => {
    const id = await win.evaluate(async (n) => {
      const r = await window.api.folders.create({ name: n })
      return r.ok ? r.data.id : ''
    }, name)
    expect(id).not.toBe('')
    return id
  }
  const f1 = await mkFolder('文件夹一')
  const f2 = await mkFolder('文件夹二')
  for (const pid of ['e2e-mp-a', 'e2e-mp-b']) {
    const ok = await win.evaluate(
      async (x: { pid: string; fid: string }) =>
        (await window.api.papers.moveFolder({ paperId: x.pid, toFolderId: x.fid })).ok,
      { pid, fid: f1 }
    )
    expect(ok).toBe(true)
  }
  expect(
    await win.evaluate(
      async (fid: string) =>
        (await window.api.papers.moveFolder({ paperId: 'e2e-mp-c', toFolderId: fid })).ok,
      f2
    )
  ).toBe(true)
  const g1 = await graphOf(win, f1)
  const aNode = g1.nodes.find((n) => n.paperId === 'e2e-mp-a')
  const bNode = g1.nodes.find((n) => n.paperId === 'e2e-mp-b')
  expect(aNode).toBeDefined()
  expect(bNode).toBeDefined()
  expect(
    await win.evaluate(
      async (x: { from: string; to: string }) =>
        (
          await window.api.lineage.upsertEdge({ from: x.from, to: x.to, label: '主线' })
        ).ok,
      { from: aNode!.id, to: bNode!.id }
    )
  ).toBe(true)

  // ①S1 队列闸（INV-91）：lineage pending 期移动被拒（real 通道注入 pending
  // 信号——App useLineageDirty→setQuitDirty 同源；闸=main 侧判定）
  await win.evaluate(() => window.api.system.setQuitDirty({ dirty: true, lineagePending: true }))
  const gated = await win.evaluate(
    async (fid: string) =>
      (await window.api.papers.moveFolder({ paperId: 'e2e-mp-b', toFolderId: fid })) as {
        ok: boolean
        error?: { code: string; message: string }
      },
    f2
  )
  expect(gated.ok).toBe(false)
  expect(gated.error?.code).toBe('CONFLICT')
  expect(gated.error?.message).toContain('脉络图编辑保存中，请先完成保存再操作文献归属')
  // 复位 pending（闸解除——后续移动放行）
  await win.evaluate(() => window.api.system.setQuitDirty({ dirty: true, lineagePending: false }))

  // ②移动 B：夹一→夹二（节点跟图+A→B 跨图直接连线清理）
  expect(
    await win.evaluate(
      async (fid: string) =>
        (await window.api.papers.moveFolder({ paperId: 'e2e-mp-b', toFolderId: fid })).ok,
      f2
    )
  ).toBe(true)
  expect((await graphOf(win, f1)).edges).toHaveLength(0) // 边清理（夹一零残留）
  expect((await graphOf(win, f2)).nodes.map((n) => n.paperId).sort()).toEqual([
    'e2e-mp-b',
    'e2e-mp-c'
  ])
  // 渲染面：夹一图=A 独卡；夹二图=B/C 双卡（真实文本）——[F-LGRAPH-01①]
  // 图切换经导航窗格下拉（并集切换器 select 退役）
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await win.getByTestId('lineage-nav-graph').click()
  await win.getByTestId('lineage-nav-graph-menu').getByRole('option', { name: '文件夹一' }).click()
  await expect(nodeCard(win, '移动甲文献')).toBeVisible({ timeout: 10_000 })
  await expect(nodeCard(win, '移动乙文献')).toHaveCount(0)
  // [#47 §4.2] F1→F2 选图先核 G：非空课题（夹一会话已物化含卡）无凭证异图 pick
  // 被拦——W6b 文案一次、菜单收起、图名不变（零 setFolder）、甲卡仍在乙卡仍缺席
  const picker = win.getByTestId('lineage-nav-graph')
  await picker.click()
  await win.getByTestId('lineage-nav-graph-menu').getByRole('option', { name: '文件夹二' }).click()
  await expect(win.getByText('请先定稿课题，再切换')).toBeVisible()
  await expect(picker, '门拦零 setFolder——图名不变').toContainText('文件夹一')
  await expect(win.getByTestId('lineage-nav-graph-menu')).toHaveCount(0)
  await expect(nodeCard(win, '移动甲文献'), '留原图').toBeVisible()
  await expect(nodeCard(win, '移动乙文献')).toHaveCount(0)
  // 显式定稿（S——本图封口清两侧）→异图重点放行（未物化夹二首切不在捕获向量内
  // ——01b U04 实证语义）
  await finalizeTopicS(win)
  await picker.click()
  await win.getByTestId('lineage-nav-graph-menu').getByRole('option', { name: '文件夹二' }).click()
  await expect(nodeCard(win, '移动乙文献')).toBeVisible({ timeout: 10_000 })

  // ③[F-ALIGN-01 D5]「移出」路径 UI 零入口：null 载荷通道层 schema 拒
  // （INVALID_REQUEST——renderer 无 null 入口，此处以类型外载荷直击通道守卫）
  const nullMove = await win.evaluate(async () => {
    const r = await window.api.papers.moveFolder({
      paperId: 'e2e-mp-b',
      toFolderId: null
    } as never)
    return r as { ok: boolean; error?: { code: string; message: string } }
  })
  expect(nullMove.ok).toBe(false)
  expect(nullMove.error?.code).toBe('INVALID_REQUEST')
  // [RR1 k1-N3] 拒后零副作用锚：库内零变动——B 归属/节点不变（f2 图仍 B/C
  // 双节点+零边；graph 读取沿 spec 既有 helper）
  const g2AfterNull = await graphOf(win, f2)
  expect(g2AfterNull.nodes.map((n) => n.paperId).sort()).toEqual(['e2e-mp-b', 'e2e-mp-c'])
  expect(g2AfterNull.edges).toHaveLength(0)
  // 库页 UI 零入口：左栏无第三筛选行+右键菜单移动子面无「移出」尾项。
  // [T6.1-B] 回库先核库确为图二（范围跟随所选图——实际夹 ID 唯一选中+列表
  // 实字+主图行目录计数；必要入口已合法在目标夹，不以行数代替）
  await win.getByRole('button', { name: '文献库' }).click()
  const f2Row = folderRow(win, f2)
  await expect(f2Row).toHaveAttribute('aria-current', 'true')
  await expect(win.locator('.lib-fn-row[aria-current="true"]')).toHaveCount(1)
  // 实序：默认 added_desc 排序+种子固定 added_at——rowid DESC 决胜，后插的先出现
  await expect(win.locator('.lib-row .lib-r-title')).toHaveText(['移动丙文献', '移动乙文献'])
  await expect(folderRow(win, f1).locator('.lib-fn-ct')).toHaveText('1')
  await expect(f2Row.locator('.lib-fn-ct')).toHaveText('2')
  await expect(folderRow(win, MAIN_GRAPH.id).locator('.lib-fn-ct')).toHaveText('0')
  await expect(win.locator('.lib-fn-row:not([data-folder-id])')).toHaveCount(0)
  await expect(win.locator('.lib-fn-row').filter({ hasText: '未归档' })).toHaveCount(0)
  const rowB = win.locator('.lib-row', { hasText: '移动乙文献' })
  await rowB.click({ button: 'right' })
  await win.getByTestId('paper-row-menu').getByRole('menuitem', { name: '移动到文件夹' }).click()
  const moveSub = win.getByTestId('paper-move-sub')
  await expect(moveSub).toBeVisible({ timeout: 10_000 })
  // 正锚：移动子面有文件夹项在场（子面非空渲染）——负锚「移出」项零出现才有鉴别力
  await expect(moveSub.getByRole('menuitem', { name: /文件夹一/ })).toBeVisible()
  await expect(moveSub.getByRole('menuitem', { name: '未归档（移出）' })).toHaveCount(0)
  await expect(rowB).toBeVisible()

  // 收尾复位 dirty（S1 注入的 quit-dirty 信号会触发退出拦截——app.close 挂起）
  await win.evaluate(() => window.api.system.setQuitDirty({ dirty: false, lineagePending: false }))
  await app.close()
})

test('F-STRUCTGATE-01 移动前置保存门：已落库 U 在拦（菜单旅程）→显式保存→重发成功', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-sg01-move-'))
  await bootstrapMigrations(userData)
  // 真实 PDF+既有批注种子（comment 编辑落库而 U 在——reader-history-snapshot 同旅程）
  const bytes = createTinyPdf(`P7BA-MARK ${PDF_KNOWN_TEXT}`)
  const sha = createHash('sha256').update(bytes).digest('hex')
  const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
  const abs = join(userData, 'files', ...fileRef.split('/'))
  mkdirSync(dirname(abs), { recursive: true })
  await writeFile(abs, bytes)
  await seedPaperRow(userData, fileRef, sha, '移动门旅程文献', 'e2e-sg01-paper')
  await seedAnnotation(userData, {
    id: 'e2e-sg01-anno', paperId: 'e2e-sg01-paper', page: 0, kind: 'highlight', color: 'yellow',
    quoteText: 'P7BA-MARK', prefixText: '', suffixText: '', startOffset: 0, endOffset: 9, comment: '初始正文'
  })
  const app = await launch(userData)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  const f2 = await win.evaluate(async () => {
    const r = await window.api.folders.create({ name: '门后目标夹' })
    return r.ok ? r.data.id : ''
  })
  expect(f2).not.toBe('')
  // 生成「已落库但 U 在」的编辑：批注 comment 保存回执已保存（落库），tab 未定稿
  await win.getByText('移动门旅程文献').first().dblclick()
  await expect(win.getByText('P7BA-MARK').first()).toBeVisible({ timeout: 20_000 })
  await win.getByTestId('annotation-rect').first().click()
  await win.getByTestId('annotation-menu').getByRole('button', { name: '添加笔记' }).click()
  const textarea = win.getByTestId('annotation-editor').getByRole('textbox', { name: '批注内容' })
  await textarea.fill('落库未定稿正文')
  await expect(win.getByTestId('annotation-saved-flag')).toContainText('已保存', { timeout: 10_000 })
  await textarea.press('Escape')
  // 回库菜单移夹：被拦——一次提示、零移动、旧归属实读不变
  await win.getByRole('button', { name: '文献库' }).click()
  const row = win.locator('.lib-row', { hasText: '移动门旅程文献' })
  await row.click({ button: 'right' })
  await win.getByTestId('paper-row-menu').getByRole('menuitem', { name: '移动到文件夹' }).click()
  await win.getByTestId('paper-move-sub').getByRole('menuitem', { name: '门后目标夹' }).click()
  await expect(win.getByText('请先定稿保存，再移动文献')).toBeVisible({ timeout: 10_000 })
  await expect(win.getByTestId('paper-row-menu')).toHaveCount(0)
  const folderOf = async (): Promise<string> =>
    ((await liveDbScript(userData, 'get', 'SELECT folder_id FROM papers WHERE id = ?', ['e2e-sg01-paper'])) as { folder_id: string }).folder_id
  expect(await folderOf(), '旧归属实读：未移动').toBe('__main__')
  // [#48 §4.2] 逐篇显式保存（R）——完成锚=U 轴灰点 1→0（label 恒「定稿本篇」，
  // 旧四态 aria 已随 E2 退役——01a R 锚换面同口径）
  await win.getByRole('button', { name: '阅读器', exact: true }).click()
  const tabBar = win.getByRole('tablist', { name: '打开的文献' })
  await expect(tabBar.getByTestId('tab-dirty-dot')).toHaveCount(1, { timeout: 10_000 })
  const save = win.getByTestId('reader-toolbar-save')
  await save.click()
  await expect(tabBar.getByTestId('tab-dirty-dot')).toHaveCount(0, { timeout: 15_000 })
  // R 后打开篇仍无全局凭证：菜单重发移动仍被拦（打开篇=课题参与面非空，逐篇
  // 保存不签发课题定稿凭证）、零移动、旧归属实读不变
  await win.getByRole('button', { name: '文献库' }).click()
  await row.click({ button: 'right' })
  await win.getByTestId('paper-row-menu').getByRole('menuitem', { name: '移动到文件夹' }).click()
  await win.getByTestId('paper-move-sub').getByRole('menuitem', { name: '门后目标夹' }).click()
  await expect(win.getByText('请先定稿保存，再移动文献')).toBeVisible({ timeout: 10_000 })
  await expect(win.getByTestId('paper-row-menu')).toHaveCount(0)
  expect(await folderOf(), 'R 后仍零移动').toBe('__main__')
  // 课题定稿（S——图主钮）：不自动续办移动（folder_id 仍旧值）
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await finalizeTopicS(win)
  expect(await folderOf(), 'S 不自动续办').toBe('__main__')
  // 手动重发：恰一次成功——DB folder_id=目标夹＋目标夹筛选行论文实字
  await win.getByRole('button', { name: '文献库' }).click()
  await row.click({ button: 'right' })
  await win.getByTestId('paper-row-menu').getByRole('menuitem', { name: '移动到文件夹' }).click()
  await win.getByTestId('paper-move-sub').getByRole('menuitem', { name: '门后目标夹' }).click()
  await expect(win.getByText('请先定稿保存，再移动文献')).toHaveCount(0)
  expect(await folderOf()).toBe(f2)
  // [T6.1-B] 已显式选目标夹读回：实夹 ID 唯一选中+列表恰含移入篇
  const targetRow = folderRow(win, f2)
  await targetRow.click()
  await expect(targetRow).toHaveAttribute('aria-current', 'true')
  await expect(win.locator('.lib-row .lib-r-title')).toHaveText(['移动门旅程文献'])
  await expect(win.locator('.lib-row', { hasText: '移动门旅程文献' })).toBeVisible({ timeout: 10_000 })
  await app.close()
})
