import { test, expect } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootstrapMigrations, launch, liveDbScript, seedPaperRow, switchLineageGraph } from './e2e-env'
import { MAIN_GRAPH, expectFolderView, expectWsCardTotal, folderRow } from './workspaces-l2-fixture'
import { armBroadcastRecorder, readBroadcastOrder } from './w7-lifecycle-env'

/**
 * [F-FOLDER-02·A/C→F-UIRES-01 批 A] folders-crud e2e —— FolderNav 左栏全链
 * （设计稿 §2.1/§2.2；选择器自 FolderFilter chip 面迁移）：新建（底部常驻入口
 * →内联输入）/重名域错误中文 toast/右键菜单行内改名（FolderRenameDialog 退役
 * ——重命名单源=行内编辑）/删除（静默判据双路径：空夹直删+有资产保护弹窗
 * ——[F-ALIGN-01 D4 2026-10-04] 域删级联：文案预告「将永久删除夹内 N 篇文献
 * 及其脉络图、笔记与标注」+确认后夹内文献随域灭零残留）+S3 改名后脉络页图名
 * 联动+P-8 在脉络图中打开。
 * 断言全部锚真实渲染文本（宪法 e2e 纪律）。
 */

test('folders-crud：新建/重名 toast/行内改名（S3 联动）/删除弹窗文案/P-8 跳转', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-ff02-crud-'))
  await bootstrapMigrations(userData)
  // 壳层种子破引导态（INV-87：default 课题+0 篇→rail 全禁用——S3 需切脉络页；
  // 幽灵行不入图不归夹，0/0/0 计数文案不受扰——shell-rail.spec 同配方）
  await seedPaperRow(userData, 'a.pdf', 'sha-crud-guide', '壳层种子文献', 'e2e-crud-guide')
  const app = await launch(userData)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })

  // [F-UIRES-01] 导航行定位（.lib-fn-row——FolderFilter chip 面迁移）
  const navRow = (name: string) => win.locator('.lib-fn-row').filter({ hasText: name })

  // 迁移 012 兜底行：主图导航行在场（含 mono 计数真文本）
  await expect(navRow('主图')).toBeVisible({ timeout: 10_000 })

  // S1 锚：首启已核主图唯一选中（实 ID+aria-current+真名+.lib-fn-ct 目录计数+
  // 种子实字——[T6.1-B]「全部文献」虚拟行随退役删除：通用负锚=无 data-folder-id
  // 的行；§3.9 每幕≥2 真实文本/aria 锚）；[F-ALIGN-01 D5] 第三筛选行随域退役——零残留负锚
  await expect(folderRow(win, MAIN_GRAPH.id)).toHaveAttribute('aria-current', 'true')
  await expect(win.locator('.lib-fn-row[aria-current="true"]')).toHaveCount(1)
  await expect(folderRow(win, MAIN_GRAPH.id).locator('.lib-fn-nm')).toHaveText('主图')
  await expect(win.locator('.lib-fn-row:not([data-folder-id])')).toHaveCount(0)
  await expect(navRow('未归档')).toHaveCount(0)
  await expect(win.locator('.lib-row .lib-r-title')).toHaveText(['壳层种子文献'])
  await expect(folderRow(win, MAIN_GRAPH.id).locator('.lib-fn-ct')).toHaveText('1')

  // T1 新建：底部「新建文件夹」常驻入口（svg 加号承载+语义——批 α 双加号修复）→ 内联输入 Enter → 导航行出现（×0 计数）
  await win.getByRole('button', { name: '新建文件夹', exact: true }).click()
  await win.getByLabel('新文件夹名').fill('调研计划')
  await win.getByLabel('新文件夹名').press('Enter')
  await expect(navRow('调研计划')).toBeVisible({ timeout: 10_000 })
  await expect(navRow('调研计划')).toContainText('0')
  // [T6.1-B] 新建夹真实 ID 锚（后续选夹/删除/回退按实 ID 定位——非主图 ID）
  const renamedId = await navRow('调研计划').getAttribute('data-folder-id')
  if (renamedId === null || renamedId === MAIN_GRAPH.id) throw new Error('新建夹必须有真实非主图 ID')

  // T2 重名：域错误中文原文 toast（CONFLICT folders.service 消息透传）+输入保留
  await win.getByRole('button', { name: '新建文件夹', exact: true }).click()
  await win.getByLabel('新文件夹名').fill('调研计划')
  await win.getByLabel('新文件夹名').press('Enter')
  await expect(win.getByText('文件夹名已被占用')).toBeVisible({ timeout: 10_000 })
  await win.getByLabel('新文件夹名').press('Escape')

  // T3 行内改名（FolderRenameDialog 退役——重命名单源=行内编辑三键范式）：
  // 右键菜单 → 重命名 → 行内输入（预填现名）Enter 提交 → 旧行退场新行在场
  await navRow('调研计划').click({ button: 'right' })
  await win.getByTestId('folder-menu').getByRole('menuitem', { name: '重命名' }).click()
  const renameInput = win.getByLabel('重命名文件夹名')
  await expect(renameInput).toHaveValue('调研计划')
  await renameInput.fill('改名后的图')
  await renameInput.press('Enter')
  await expect(navRow('改名后的图')).toBeVisible({ timeout: 10_000 })
  await expect(navRow('调研计划')).toHaveCount(0)

  // P-8「在脉络图中打开」（S2 锚第三项）：切脉络视图+图名=该文件夹
  await navRow('改名后的图').click({ button: 'right' })
  await win.getByTestId('folder-menu').getByRole('menuitem', { name: '在脉络图中打开' }).click()
  await expect(win.getByTestId('lineage-graph-title')).toHaveText('改名后的图', { timeout: 10_000 })

  // S3 脉络页联动：nav 下拉选项 1:1 文件夹名+图名真文本跟随（图名单一真相源）
  await win.getByTestId('lineage-nav-graph').click()
  await win.getByTestId('lineage-nav-graph-menu').getByRole('option', { name: '主图' }).click()
  await expect(win.getByTestId('lineage-graph-title')).toHaveText('主图')
  // [F-DELCONF-01] 造资产：给「改名后的图」移入 1 篇文献（moveFolder 产品
  // 路径——[F-ALIGN-01] 主题节点 UI 添加退役：移动迁入自动建节点〔分支②〕
  // =节点唯一来源两路之「移动」路，INV-NEW-1）。T4b 弹窗路径需有资产
  // （静默判据下空图不弹窗）
  await win.getByTestId('lineage-nav-graph').click()
  await win.getByTestId('lineage-nav-graph-menu').getByRole('option', { name: '改名后的图' }).click()
  // [B5 设计稿 §3.3/§3.5/§11.3「folders-crud：旧空态文字替换，CRUD 数据断言不动」——wave C 2026-11-25]
  // 切图完成锚=图名真文本跟随（folders 单源）+空子图画布在场零卡（原「该文件夹无脉络图」空态文案退役）
  await expect(win.getByTestId('lineage-graph-title')).toHaveText('改名后的图', { timeout: 10_000 })
  await expect(win.locator('.tl-content')).toBeVisible()
  await expect(win.getByTestId('lineage-timeline')).not.toHaveAttribute('aria-busy', 'true')
  await expect(win.locator('.tl-card')).toHaveCount(0) // 前置：移入前零卡（下文 0→1 判别）
  // [T6.3] 活动图=「改名后的图」而种子实属主图：在目标图直调 moveFolder 是错源
  // 移动，主端按已安装范围核归属，拒 NOT_FOUND 且零副作用（库归属不动、目标图
  // 仍零卡）。合法路径=经图选择器回文献所属图再移；活动图即时刷新改在目标图
  // 同画布观察 1→0。renamedId 已知直传；回执先压成标量再断言（成功='OK'，
  // 失败=错误码）
  const moveReceipt = (toFolderId: string): Promise<string> =>
    win.evaluate(async (fid) => {
      const r = await window.api.papers.moveFolder({ paperId: 'e2e-crud-guide', toFolderId: fid })
      return r.ok ? 'OK' : r.error.code
    }, toFolderId)
  // 活库回读文献归属（独立子进程，经 WAL 与运行中 app 共存）
  const folderOf = async (paperId: string): Promise<string> => {
    const row = await liveDbScript(userData, 'get', 'SELECT folder_id FROM papers WHERE id = ?', [paperId])
    return (row as { folder_id: string }).folder_id
  }
  const seedCard = win.locator('.tl-card[data-node-id]').filter({ hasText: '壳层种子文献' })
  // 合法移动：双播监听只挂移动时段（挂→动→读→退），序恰为 [folders, lineage]
  const legalMove = async (toFolderId: string): Promise<void> => {
    const disarm = await armBroadcastRecorder(win)
    try {
      expect(await moveReceipt(toFolderId)).toBe('OK')
      await expect.poll(() => readBroadcastOrder(win)).toEqual(['folders', 'lineage'])
    } finally {
      await disarm()
    }
  }
  // 本段（错源负例→目标图恢复 1 卡）任一断言判红：先关应用再上抛，不留孤儿窗口
  try {
    expect(await moveReceipt(renamedId), '错源移动').toBe('NOT_FOUND')
    expect(await folderOf('e2e-crud-guide')).toBe(MAIN_GRAPH.id)
    await expect(win.locator('.tl-card')).toHaveCount(0)
    // 经图选择器回主图（图名实字核实）→ 合法移入改名图：成功+实库归属+双播
    await switchLineageGraph(win, MAIN_GRAPH.id, MAIN_GRAPH.name)
    await expect(win.getByTestId('lineage-graph-title')).toHaveText('主图')
    await legalMove(renamedId)
    expect(await folderOf('e2e-crud-guide')).toBe(renamedId)
    // 切回已缓存的改名图：原卡片 0→1
    await switchLineageGraph(win, renamedId, '改名后的图')
    await expect(win.getByTestId('lineage-graph-title')).toHaveText('改名后的图', { timeout: 10_000 })
    // folders.changed→图重取链：节点卡在场（文献随迁自动入图）
    await expect(win.locator('.tl-card[data-node-id]').filter({ hasText: '壳层种子文献' })).toBeVisible({
      timeout: 10_000
    })
    await expect(win.locator('.tl-card')).toHaveCount(1)
    // 活动图即时刷新：不换图、不重建画布，从 1 卡变为 0 卡，不能把加载中当成空图。
    const timeline = win.getByTestId('lineage-timeline')
    await timeline.evaluate((el) => el.setAttribute('data-crud-before-move', '1'))
    await legalMove(MAIN_GRAPH.id)
    expect(await folderOf('e2e-crud-guide')).toBe(MAIN_GRAPH.id)
    await expect(win.locator('.tl-card')).toHaveCount(0, { timeout: 10_000 })
    await expect(timeline).not.toHaveAttribute('aria-busy', 'true')
    await expect(timeline).toHaveAttribute('data-crud-before-move', '1')
    await expect(win.locator('.tl-content')).toBeVisible()
    await expect(win.getByTestId('lineage-graph-title')).toHaveText('改名后的图')
    // 回主图卡在场 → 再合法移到改名夹（双播+实库）→ 目标图恢复 1 卡
    await switchLineageGraph(win, MAIN_GRAPH.id, MAIN_GRAPH.name)
    await expect(win.getByTestId('lineage-graph-title')).toHaveText('主图')
    await expect(seedCard).toBeVisible({ timeout: 10_000 })
    await legalMove(renamedId)
    expect(await folderOf('e2e-crud-guide')).toBe(renamedId)
    await switchLineageGraph(win, renamedId, '改名后的图')
    await expect(win.getByTestId('lineage-graph-title')).toHaveText('改名后的图', { timeout: 10_000 })
    await expect(seedCard).toBeVisible({ timeout: 10_000 })
    await expect(win.locator('.tl-card')).toHaveCount(1)
  } catch (err) {
    await app.close()
    throw err
  }

  await win.getByRole('button', { name: '文献库' }).click()

  // [T6.1-B] 删前令目标夹内种子在场：显式进入「改名后的图」（实 ID 选中+种子
  // 实字在场——删当前夹回退证据的前提，未显式选中不把它当回退证据）
  await folderRow(win, renamedId).click()
  await expect(folderRow(win, renamedId)).toHaveAttribute('aria-current', 'true')
  await expect(win.locator('.lib-row .lib-r-title')).toHaveText(['壳层种子文献'])

  // T4a 静默直删（F-DELCONF-01①）：空图文件夹（0 节点 0 连线）→点删除即
  // 直删，不弹确认窗（保护资产=脉络图唯一，无资产则不跳）
  await win.getByRole('button', { name: '新建文件夹', exact: true }).click()
  await win.getByLabel('新文件夹名').fill('速删验证图')
  await win.getByLabel('新文件夹名').press('Enter')
  await expect(navRow('速删验证图')).toBeVisible({ timeout: 10_000 })
  await navRow('速删验证图').click({ button: 'right' })
  await win.getByTestId('folder-menu').getByRole('menuitem', { name: '删除文件夹' }).click()
  await expect(win.getByRole('dialog')).toHaveCount(0)
  await expect(navRow('速删验证图')).toHaveCount(0, { timeout: 10_000 })

  // T4b 有资产弹窗：确认弹窗 [F-ALIGN-01 D4] 域删级联文案逐字（计数=1 节点/
  // 0 连线/1 文献——资产=moveFolder 移入文献：节点+文献各 1）+危险色按钮执行
  await folderRow(win, renamedId).click({ button: 'right' })
  await win.getByTestId('folder-menu').getByRole('menuitem', { name: '删除文件夹' }).click()
  const dialog = win.getByRole('dialog')
  await expect(dialog).toContainText('删除文件夹「改名后的图」？')
  await expect(dialog).toContainText(
    '将永久删除该文件夹内的 1 篇文献及其脉络图（1 个节点、0 条连线）、笔记与标注——全部不可恢复。'
  )
  await dialog.getByRole('button', { name: '删除文件夹' }).click()
  await expect(navRow('改名后的图')).toHaveCount(0, { timeout: 10_000 })
  // [F-ALIGN-01 D4] 域删级联零残留：夹内文献（壳层种子）随域灭——库行消失
  // （INV-NEW-3 真实渲染锚）
  await expect(win.locator('.lib-row', { hasText: '壳层种子文献' })).toHaveCount(0, {
    timeout: 10_000
  })
  // [T6.1-B] 删当前夹回退=主图唯一选中（实 ID/真名/目录计数 0）+真空态实字；
  // 整课题归零=管理页当前卡实名「0 篇」（原「全部文献」计数位退役——先库后
  // 管理页）
  await expectFolderView(win, MAIN_GRAPH.id, MAIN_GRAPH.name, [])
  await expectWsCardTotal(win, '默认课题', '0 篇')

  await app.close()
})

/**
 * [批 α 2026-10-03] 双击文件夹行=进入重命名（用户裁决翻转——F-UIRES-02 批 A
 * 「双击不进编辑」豁免作废；与课题卡/WorkspacesPage 范式统一）。正锚：双击
 * 真实文件夹行→行内重命名输入出现且预填现名（aria-label 锚——与右键/F2 同态）。
 */
test('folders-crud：双击文件夹行进重命名（批 α 用户裁决翻转）', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-fua-dbl-'))
  await bootstrapMigrations(userData)
  // 壳层种子破引导态（INV-87——同上用例配方）
  await seedPaperRow(userData, 'a.pdf', 'sha-fua-dbl', '双击种子文献', 'e2e-fua-dbl')
  const app = await launch(userData)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
  const navRow = (name: string) => win.locator('.lib-fn-row').filter({ hasText: name })
  await expect(navRow('主图')).toBeVisible({ timeout: 10_000 })

  await navRow('主图').dblclick()
  const input = win.getByLabel('重命名文件夹名')
  await expect(input).toBeVisible({ timeout: 5_000 })
  await expect(input).toHaveValue('主图')
  await input.press('Escape')
  await expect(input).toHaveCount(0)

  await app.close()
})
