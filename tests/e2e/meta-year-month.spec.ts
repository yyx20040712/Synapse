import { test, expect, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootstrapMigrations, launch, liveDbScript, seedLineageGraph, seedPaperRow } from './e2e-env'
import { armBroadcastRecorder, readBroadcastOrder } from './w7-lifecycle-env'

/**
 * [F-FOLDER-02·D/F] meta-year-month e2e —— 元数据编辑全链（MetaEditDialog
 * month/IF 扩字段+onSaved 失效重取=F-LIBUI-01 备案缺口修）：
 * ①改 year+month → 节点排序键更新（脉络时间线年份分组重排）；
 * ②pubNo 库级重派生（INV-92——year 变更后全序重排，详情面板 ·N 徽标变值——F-UIRES-03 B4①）；
 * ③改题名 → 库表格即时跟随（onSaved→library.list 失效重取——滞旧缺陷根治）。
 * 断言锚真实渲染文本。
 */

const P1 = { id: 'e2e-meta-1', title: '排序论文甲', year: 2023 } as const
const P2 = { id: 'e2e-meta-2', title: '排序论文乙', year: 2021 } as const

const nodeCard = (win: Page, title: string) =>
  win.locator('.tl-card[data-node-id]').filter({ hasText: title })

test('改 year/month→节点排序键更新+pubNo 重派生+表格不滞旧', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-ff02-meta-'))
  await bootstrapMigrations(userData)
  await seedPaperRow(userData, 'a.pdf', `sha-${P1.id}`, P1.title, P1.id, { year: P1.year })
  await seedPaperRow(userData, 'a.pdf', `sha-${P2.id}`, P2.title, P2.id, { year: P2.year })
  // 两篇入图（[F-DBCAMP-01 U1·回炉轮2] 原 moveFolder('__main__') 产品路径随 016
  // DEFAULT 收敛为同值幂等 no-op——种子文献生于 __main__（缺省家）触发 R2 早退
  // 分支，自动建节点不再执行；改 seedLineageGraph 直建节点。产物同构论证：
  // 节点排序键初值=文献 year 2021/2023、month 无源=null（与原移动路逐位一致）；
  // folderId 缺省 __main__=INV-88 归档镜像自指（回炉轮2 assignFolder 承续映射
  // 下值不变）；节点唯一来源=入库/移动两路 INV-NEW-1（种子直写=测试基建面）
  await seedLineageGraph(userData, {
    nodes: [
      { paperId: P1.id, title: P1.title, year: P1.year },
      { paperId: P2.id, title: P2.title, year: P2.year }
    ]
  })
  const app = await launch(userData)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })

  // 选中 P1：详情面板 pubNo 徽章=·002（库级全序：乙 2021 在前；F-UIRES-03 B4① #→·）
  await win.getByText(P1.title).first().click()
  // [011b3892 状态机适配] 窄视口（内容宽≤1320——CI 1024×768 钳制）首进
  // 文献库详情抽屉默认收起（.lib-drawer 不在 DOM），pubNo 徽章/编辑元数据
  // 钮均在抽屉内——两态兼容：不在场才点「详情」钮展开（宽视口默认展开/
  // 会话已开跳过；会话定值——此后切换文献/视图不重置）
  if ((await win.locator('.lib-drawer').count()) === 0) {
    await win.locator('.lib-detail-toggle').click()
  }
  const idBadge = win.locator('.lib-dr-id span').first()
  await expect(idBadge).toHaveText('·002', { timeout: 10_000 })

  // 编辑元数据：year 2023→2020+month=5+题名改写（月份扩字段+F-LIBUI-01 缺口面）
  await win.getByRole('button', { name: '编辑元数据' }).click()
  const dialog = win.getByRole('dialog')
  await dialog.locator('label', { hasText: '标题' }).locator('input').fill('排序论文甲（改）')
  await dialog.locator('label', { hasText: '年份' }).locator('input').fill('2020')
  await dialog.locator('label', { hasText: '月份' }).locator('input').fill('5')
  await dialog.getByRole('button', { name: '保存' }).click()
  await expect(dialog).toHaveCount(0, { timeout: 10_000 })

  // ②pubNo 库级重派生：P1（2020）跃居 ·001（乙 2021 顺延 ·002）
  await expect(idBadge).toHaveText('·001', { timeout: 10_000 })
  // 节点排序键更新：YEAR-MO 行携带脉络框 2020-05（month 扩字段落节点；B4② 新格式）
  const yearMo = win.locator('.lib-fld').filter({ hasText: 'YEAR-MO' })
  await expect(yearMo).toContainText('2020（脉络框：2020-05）')

  // ③表格不滞旧：onSaved→library.list 失效重取——新题名行无需手刷即在场
  // （锚列表行 .lib-r-title——详情面板 h2 同名属正常双现，收敛单元素）
  await expect(
    win.locator('.lib-r-title').filter({ hasText: '排序论文甲（改）' })
  ).toBeVisible({ timeout: 10_000 })

  // ①节点排序键（脉络面）：时间线年份分组重排——2020 年组头在场+卡片随组
  // （节点 title=独立列不随 papers.title 同步——票 1 设计仅同步排序键，锚原题名）
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(nodeCard(win, '排序论文甲')).toBeVisible({ timeout: 10_000 })
  await expect(win.locator('.tl-year-num').first()).toHaveText('2020')

  await app.close()
})

// [F-STRUCTGATE-01 ②] 直调真实 updateMeta 全链旅程（不经弹窗保存/重选/重开
// 抽屉/切页/手调 load——面板接线与双播消费的本批验收）：真实 preload→IPC→
// main 同事务写→提交后依次双播 folders→lineage。同时验原列表行与已展开抽屉
// 标题各自精确为新题（面板沿 catalog 失效计数 bump reloadKey 重读权威详情）。
test('直调真实 updateMeta 双播：已展开抽屉与列表行各自实字新+双播序 [F,L]', async () => {
  const NEW = '排序论文甲（直调）'
  const userData = await mkdtemp(join(tmpdir(), 'synapse-fstructgate-meta-'))
  await bootstrapMigrations(userData)
  await seedPaperRow(userData, 'a.pdf', `sha-${P1.id}`, P1.title, P1.id, { year: P1.year })
  await seedLineageGraph(userData, { nodes: [{ paperId: P1.id, title: P1.title, year: P1.year }] })
  const app = await launch(userData)
  const win = await app.firstWindow()
  let disarm: (() => Promise<void>) | null = null
  try {
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    await win.getByText(P1.title).first().click()
    if ((await win.locator('.lib-drawer').count()) === 0) {
      await win.locator('.lib-detail-toggle').click()
    }
    const drawerTitle = win.locator('.lib-drawer h2.lib-dr-title')
    await expect(win.locator('.lib-r-title').filter({ hasText: P1.title })).toBeVisible()
    await expect(drawerTitle).toHaveText(P1.title)
    // 成对双播记录器先挂（finally 成对 disarm——不漏订阅到收尾阶段）
    disarm = await armBroadcastRecorder(win)
    // 直调真实 IPC：只这一笔写，无任何 UI 编辑手势
    const res = (await win.evaluate(
      ({ paperId, title }) => window.api.library.updateMeta({ paperId, patch: { title } }),
      { paperId: P1.id, title: NEW }
    )) as { ok: boolean }
    expect(res.ok, '真实 updateMeta 回执成功').toBe(true)
    // 独立 SQLite 回读新题（活库子进程——运行中 app 经 WAL 共存）
    const row = (await liveDbScript(userData, 'get', 'SELECT title FROM papers WHERE id = ?', [P1.id])) as { title: string }
    expect(row.title).toBe(NEW)
    // 双播恰一且序严格 [F,L]（计数=序数组长度，两标签各恰一）
    expect(await readBroadcastOrder(win)).toEqual(['folders', 'lineage'])
    // 原列表行与原抽屉标题各自精确为新题且可见（旧题精确行清零——新题含旧题
    // 子串，负锚用全等锚防假绿）
    await expect(win.locator('.lib-r-title').filter({ hasText: NEW })).toBeVisible({ timeout: 10_000 })
    await expect(drawerTitle).toHaveText(NEW, { timeout: 10_000 })
    await expect(win.locator('.lib-r-title').filter({ hasText: /^排序论文甲$/ })).toHaveCount(0)
  } finally {
    if (disarm !== null) await disarm()
    await app.close()
  }
})
