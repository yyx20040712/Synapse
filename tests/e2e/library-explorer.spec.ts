import { test, expect, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bootstrapMigrations, launch, seedLineageGraph, seedPaperRow } from './e2e-env'
import { MAIN_GRAPH, expectFolderView } from './workspaces-l2-fixture'

/**
 * [F-UIRES-01 批 A→批 B] 库页资源管理器形态 e2e —— §3.9 锚清单补幕（每幕≥2
 * 真实文本/aria 锚）：
 * - S1：左栏实夹导航行两态（首启已核主图唯一选中→另一实夹→回主图的唯一
 *   aria 与内外文献消长；[T6.1-B]「全部文献」虚拟行随退役删除——通用负锚=
 *   无 data-folder-id 的行，[F-ALIGN-01 D5] 第三筛选行零残留负锚）；
 * - S4：drop 徽标文本「移入」+导入条「导入到：〈名〉」（合成内部拖拽经
 *   dispatchEvent——HTML5 DnD 手势 e2e 不可原生模拟，合成事件驱动 React
 *   合成 onDragStart/onDragOver/onDrop 同链）；
 * - S5a：行右键菜单「在阅读器中打开/星标[F-STAR-01 A2 点亮]/移动到文件夹/删除
 *   文献」四项版+子面移动执行（[F-ALIGN-01 D5]
 *   「移出」尾项零残留负锚）；
 * - S5b（批 B）：删除两分支——保护弹窗三要素（「删除文献？」+「同时移除其
 *   节点与全部连线」+图名+连线数）/静默直删（无 Dialog）；
 * - S6：空文件夹态=通用「暂无文献」引导（[F-ALIGN-01 D5] 专属空态变体退役）。
 */

const PAPERS = [
  { id: 'e2e-uix-a', title: '资源管理器甲文献', sha: 'a'.repeat(64) },
  { id: 'e2e-uix-b', title: '资源管理器乙文献', sha: 'b'.repeat(64) }
] as const

const navRow = (win: Page, name: string) => win.locator('.lib-fn-row').filter({ hasText: name })

test('S1：左栏两态导航行+aria-current 选中锚+主图行零特判（[F-ALIGN-01 D5] 第三筛选行零残留）', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-uix-s1-'))
  await bootstrapMigrations(userData)
  for (const p of PAPERS) {
    await seedPaperRow(userData, 'a.pdf', p.sha, p.title, p.id)
  }
  // [T6.1-B] 「全部文献」虚拟行已退役——两态=首启已核主图与另一实夹；增另一
  // 实夹（对照夹+夹内文献）核内外文献消长
  await seedPaperRow(userData, 'a.pdf', 'c'.repeat(64), '资源管理器丙文献', 'e2e-uix-c')
  await seedLineageGraph(userData, {
    folders: [{ id: 'f-uix-s1', name: '消长对照夹' }],
    nodes: [{ paperId: 'e2e-uix-c', title: '资源管理器丙文献', year: 2023, folderId: 'f-uix-s1' }]
  })
  const app = await launch(userData)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })

  // 首启态：主图行唯一选中（aria-current 锚——S1；主图=真实夹 __main__）；
  // 虚拟行通用负锚=无 data-folder-id 的行；[F-ALIGN-01 D5] 未归档零残留负锚
  const mainRow = win.locator(`.lib-fn-row[data-folder-id="${MAIN_GRAPH.id}"]`)
  const otherRow = win.locator('.lib-fn-row[data-folder-id="f-uix-s1"]')
  await expect(navRow(win, '主图')).toBeVisible({ timeout: 10_000 }) // folders.list 如实渲染（零特判）
  // 列表实序：默认 added_desc 排序+种子固定 added_at——rowid DESC 决胜，后插的先出现
  await expectFolderView(win, MAIN_GRAPH.id, MAIN_GRAPH.name, [PAPERS[1].title, PAPERS[0].title])
  await expect(navRow(win, '未归档')).toHaveCount(0) // [F-ALIGN-01 D5] 零残留负锚
  await expect(mainRow.locator('.lib-fn-ct')).toHaveText('2')

  // 切实夹：选中态迁移（aria-current 随 folderScope）；外：对照夹只显自己篇
  await otherRow.click()
  await expectFolderView(win, 'f-uix-s1', '消长对照夹', ['资源管理器丙文献'])
  await expect(mainRow).not.toHaveAttribute('aria-current', 'true')
  await expect(otherRow.locator('.lib-fn-ct')).toHaveText('1')

  // 切回主图：唯一选中回迁，主图两篇复现（内外文献消长；实序=后插在前）
  await mainRow.click()
  await expectFolderView(win, MAIN_GRAPH.id, MAIN_GRAPH.name, [PAPERS[1].title, PAPERS[0].title])
  await expect(otherRow).not.toHaveAttribute('aria-current', 'true')

  await app.close()
})

test('S4：行拖入左栏文件夹=drop「移入」徽标+moveFolder 执行（合成内部拖拽）', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-uix-s4-'))
  await bootstrapMigrations(userData)
  for (const p of PAPERS) {
    await seedPaperRow(userData, 'a.pdf', p.sha, p.title, p.id)
  }
  const app = await launch(userData)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })

  // 建目标文件夹（拖放落点）
  await win.getByRole('button', { name: '新建文件夹', exact: true }).click()
  await win.getByLabel('新文件夹名').fill('拖放目标夹')
  await win.getByLabel('新文件夹名').press('Enter')
  await expect(navRow(win, '拖放目标夹')).toBeVisible({ timeout: 10_000 })

  // 合成内部拖拽：行 dragstart（自定义 MIME 载荷）→目标行 dragover（高亮+「移入
  // ↩」徽标——S4 锚）→drop（moveFolder+列表重载）
  const row = win.locator('.lib-row', { hasText: '资源管理器甲文献' })
  await expect(row).toBeVisible({ timeout: 10_000 })
  await row.evaluate((el) => {
    const dt = new DataTransfer()
    el.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }))
  })
  const target = navRow(win, '拖放目标夹')
  await target.evaluate((el) => {
    const dt = new DataTransfer()
    dt.setData('application/x-synapse-paper', 'e2e-uix-a')
    el.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }))
  })
  await expect(target).toHaveClass(/drop/)
  await expect(target).toContainText('移入')
  await target.evaluate((el) => {
    const dt = new DataTransfer()
    dt.setData('application/x-synapse-paper', 'e2e-uix-a')
    el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }))
  })

  // moveFolder 落定：目标夹计数 0→1+未归档态行不可见（归档完成——folders.
  // changed 双失效刷新）
  await expect(navRow(win, '拖放目标夹')).toContainText('1', { timeout: 10_000 })
  await navRow(win, '拖放目标夹').click()
  await expect(win.locator('.lib-row', { hasText: '资源管理器甲文献' })).toBeVisible({
    timeout: 10_000
  })

  // 导入条「导入到：拖放目标夹」（S4 锚第二文本——folder 态目标恒定）
  await expect(win.locator('.lib-import-target')).toContainText('导入到：')
  await expect(win.locator('.lib-import-target')).toContainText('拖放目标夹')

  await app.close()
})

test('S5a：行右键菜单三项版（删除项批 B 点亮+星标项不渲染）+移动子面执行', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-uix-s5a-'))
  await bootstrapMigrations(userData)
  for (const p of PAPERS) {
    await seedPaperRow(userData, 'a.pdf', p.sha, p.title, p.id)
  }
  const app = await launch(userData)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })

  await win.getByRole('button', { name: '新建文件夹', exact: true }).click()
  await win.getByLabel('新文件夹名').fill('菜单移动夹')
  await win.getByLabel('新文件夹名').press('Enter')
  await expect(navRow(win, '菜单移动夹')).toBeVisible({ timeout: 10_000 })

  const row = win.locator('.lib-row', { hasText: '资源管理器甲文献' })
  await expect(row).toBeVisible({ timeout: 10_000 })
  await row.click({ button: 'right' })
  const menu = win.getByTestId('paper-row-menu')
  await expect(menu).toBeVisible()
  // 四项版（S5a 锚——批 B 删除项点亮；[F-DBCAMP-01 DB-4 / F-STAR-01 A2]
  // 星标项点亮即渲染——P-10 退出条件，原「不渲染」负锚随点亮退役）
  await expect(menu.getByRole('menuitem', { name: '在阅读器中打开' })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: '星标' })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: '移动到文件夹' })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: '删除文献' })).toBeVisible()
  // 命中行=按下即高亮
  await expect(row).toHaveClass(/hit/)

  // 移动子面：folders.list（[F-ALIGN-01 D5]「移出」尾项零残留——点目标夹执行 moveFolder）
  await menu.getByRole('menuitem', { name: '移动到文件夹' }).click()
  const sub = win.getByTestId('paper-move-sub')
  await expect(sub).toBeVisible({ timeout: 10_000 })
  await expect(sub.getByRole('menuitem', { name: '菜单移动夹' })).toBeVisible()
  await expect(sub.getByRole('menuitem', { name: '未归档（移出）' })).toHaveCount(0) // D5 负锚
  await sub.getByRole('menuitem', { name: '菜单移动夹' }).click()
  await expect(navRow(win, '菜单移动夹')).toContainText('1', { timeout: 10_000 })

  await app.close()
})

test('S5b-1：删除文献保护分支——有连线弹窗三要素+确认级联（行消失+夹计数减）', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-uix-s5b1-'))
  await bootstrapMigrations(userData)
  await seedPaperRow(userData, 'a.pdf', 'd'.repeat(64), '保护分支文献', 'e2e-uix-d')
  await seedPaperRow(userData, 'a.pdf', 'e'.repeat(64), '保护邻接文献', 'e2e-uix-e')
  // 夹+两文献节点+一边（seedLineageGraph 同步归夹——INV-88 入图即归档镜像）
  await seedLineageGraph(userData, {
    folders: [{ id: 'f-s5b', name: '删除保护夹' }],
    nodes: [
      { paperId: 'e2e-uix-d', title: '保护分支文献', year: 2024, folderId: 'f-s5b' },
      { paperId: 'e2e-uix-e', title: '保护邻接文献', year: 2024, folderId: 'f-s5b' }
    ],
    edges: [{ from: 'e2e-uix-e', to: 'e2e-uix-d', label: '引证' }]
  })
  const app = await launch(userData)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })

  // 夹计数 2（两文献已归夹；[RR1-4] 计数锚=对 mono 计数格 .lib-fn-ct 精确
  // toHaveText——行定位=hasText 全文锚，禁在 filter has 内引行外根链）
  await expect(navRow(win, '删除保护夹').locator('.lib-fn-ct')).toHaveText('2', { timeout: 10_000 })
  // [T6.1-B] 先明确选种子实夹再右键（首启主图零篇——不选夹行不可见，防
  // 「行不存在」假阴性）；选中=实夹 ID+aria-current，列表恰两篇
  const guardRow = win.locator('.lib-fn-row[data-folder-id="f-s5b"]')
  await guardRow.click()
  await expect(guardRow).toHaveAttribute('aria-current', 'true')
  // 实序：默认 added_desc 排序+种子固定 added_at——rowid DESC 决胜，后插的先出现
  await expect(win.locator('.lib-row .lib-r-title')).toHaveText(['保护邻接文献', '保护分支文献'])
  const row = win.locator('.lib-row', { hasText: '保护分支文献' })
  await expect(row).toBeVisible({ timeout: 10_000 })

  // 右键→删除文献→保护弹窗（edgeCount>0——§2.4 预检分流）
  await row.click({ button: 'right' })
  await win.getByTestId('paper-row-menu').getByRole('menuitem', { name: '删除文献' }).click()
  const dialog = win.locator('[role="dialog"]')
  await expect(dialog).toBeVisible({ timeout: 10_000 })
  // S5b 三要素（§3.9 锚逐字）：标题+连带句+图名+连线数（[RR1-4] 整句锚防裸数字误配）
  await expect(dialog).toContainText('删除文献？')
  await expect(dialog).toContainText('同时移除其节点与全部连线')
  await expect(dialog).toContainText('删除保护夹')
  await expect(dialog).toContainText('有 1 条连线')

  // 确认→级联删（行消失+夹计数 2→1——folders.changed 双播）
  await dialog.getByRole('button', { name: '删除文献' }).click()
  await expect(win.locator('.lib-row', { hasText: '保护分支文献' })).toHaveCount(0, {
    timeout: 10_000
  })
  await expect(navRow(win, '删除保护夹').locator('.lib-fn-ct')).toHaveText('1', { timeout: 10_000 })
  // 邻接文献不受影响（行在场）
  await expect(win.locator('.lib-row', { hasText: '保护邻接文献' })).toBeVisible()

  await app.close()
})

test('S5b-2：删除文献静默分支——无节点直删（无 Dialog 行消失）', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-uix-s5b2-'))
  await bootstrapMigrations(userData)
  await seedPaperRow(userData, 'a.pdf', 'f'.repeat(64), '静默分支文献', 'e2e-uix-f')
  const app = await launch(userData)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })

  const row = win.locator('.lib-row', { hasText: '静默分支文献' })
  await expect(row).toBeVisible({ timeout: 10_000 })

  // 右键→删除文献→静默直删（无节点——F-DELCONF C5 判据，零弹窗）
  await row.click({ button: 'right' })
  await win.getByTestId('paper-row-menu').getByRole('menuitem', { name: '删除文献' }).click()
  await expect(win.locator('.lib-row', { hasText: '静默分支文献' })).toHaveCount(0, {
    timeout: 10_000
  })
  await expect(win.locator('[role="dialog"]')).toHaveCount(0)

  await app.close()
})

test('S6：空文件夹态=通用「暂无文献」引导（[F-ALIGN-01 D5] 专属空态变体退役——两真文本+专属句负锚）', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-uix-s6-'))
  await bootstrapMigrations(userData)
  await seedPaperRow(userData, 'a.pdf', 'c'.repeat(64), '已归档文献', 'e2e-uix-c')
  const app = await launch(userData)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })

  // 建空文件夹并进入（空列表态的驱动面——FolderNav 导航行）
  await win.getByRole('button', { name: '新建文件夹', exact: true }).click()
  await win.getByLabel('新文件夹名').fill('S6 空夹')
  await win.getByLabel('新文件夹名').press('Enter')
  await expect(navRow(win, 'S6 空夹')).toBeVisible({ timeout: 10_000 })
  await navRow(win, 'S6 空夹').click()

  // 空态=通用两句真文本；[F-ALIGN-01 D5] 专属空态变体句零残留（负锚）
  await expect(win.getByText('暂无文献')).toBeVisible({ timeout: 10_000 })
  await expect(win.getByText('可拖入 PDF 导入，或调整筛选条件')).toBeVisible()
  await expect(win.getByText('未归档文献将出现在这里')).toHaveCount(0)

  await app.close()
})
