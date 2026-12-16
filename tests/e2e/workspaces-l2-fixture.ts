/**
 * [W12-E3 批02b 中性拆件] workspaces L2 种子与旅程 helper（自 workspaces.spec.ts
 * 原样迁驻——宿主 500 行门内承接 #69-71 W6 门编排增量；test 注册与标题映射不丢，
 * 断言零改动迁移）。消费=workspaces.spec.ts（#68/#69/#70/#71 四例）。
 * [T6.1-B 等强对照] 原 libraryTotal「全部文献」虚拟行计数随虚拟行退役删除——
 * 篇数锚三面分核（本件 expectFolderView/expectWsCardTotal/expectL2LibraryScope），
 * 消费面=workspaces.spec.ts、lineage-disk-free-startup.spec.ts、folders-crud.spec.ts
 * 等对照区用例（work 首选区合约不动，本件只服务 proofs 对照区）。
 */
import { expect, type Locator, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { seedLineageGraph, seedPaperRow } from './e2e-env'
import { createTinyPdf, PDF_KNOWN_TEXT } from '../utils/pdf-factory'

/** 主图文献（真实 PDF——阅读器可打开） */
export const L2_PAPER = { id: 'e2e-ws-l2-paper', title: '智慧水务 e2e 课题切换文献', year: 2020 } as const
export const L2_FOLDER_A = { id: 'f-ws-a', name: '甲图' } as const
export const L2_FOLDER_B = { id: 'f-ws-b', name: '乙图' } as const
export const L2_NOTE_A = '甲图切换前的悬浮笔记'
export const L2_NOTE_B = '乙图切换前的悬浮笔记'
export const L2_REVIEW = '课题切换前的总评正文'
export const L2_FAILED_NOTE = '乙图写失败的悬浮笔记'
export const L2_NEW_WS = '回炉课题丙'
export const L2_NEW_WS_FAIL = '回炉课题丁'
/** [B5 wave C] 原状态条课题锚的替代锚（状态条整删）：管理页当前卡（.ws-card.on——实名+.ct 篇数，需管理页在场） */
export const currentWsCard = (win: Page): Locator => win.locator('.ws-page .ws-card.on')
/** [B5 wave C] rail 课题短名（管理页不在场时的课题名锚——name 前 4 码点） */
export const railWsName = (win: Page): Locator => win.locator('.rail-ws .lb')

/** [T6.1-B] 主图=真实夹（id 单源『__main__』——「全部文献」虚拟行与未归档域
 *  随 T6.1-B 退役：普通列表只查已核真实夹，选夹/计数按实 ID 定位） */
export const MAIN_GRAPH = { id: '__main__', name: '主图' } as const

/** [T6.1-B] 实夹导航行锚（data-folder-id 实 ID；虚拟行通用负锚=无此属性的行） */
export const folderRow = (win: Page, folderId: string): Locator =>
  win.locator(`.lib-fn-row[data-folder-id="${folderId}"]`)

/**
 * [T6.1-B] 库页当前夹三面锚（原 libraryTotal「全部文献」行计数退役——整课题
 * 篇数改管理页当前卡另核，不以任一夹行数代替）：唯一选中=data-folder-id 实 ID
 * 行+aria-current；.lib-fn-nm 真名与 .lib-fn-ct 目录计数精确；普通列表题名行=
 * 筛选命中（多题名数组须按列表真实渲染序：默认排序 added_desc+种子固定
 * added_at——papers.queries ORDER_BY rowid DESC 决胜，后插的先出现）；
 * 导入条目标=已核夹实名；零题名时核通用空态实字「暂无文献」。
 */
export async function expectFolderView(
  win: Page,
  folderId: string,
  folderName: string,
  titles: readonly string[]
): Promise<void> {
  const current = win.locator('.lib-fn-row[aria-current="true"]')
  await expect(current, '选中夹行唯一').toHaveCount(1)
  await expect(current, '选中行=实际夹 ID').toHaveAttribute('data-folder-id', folderId)
  await expect(current.locator('.lib-fn-nm'), '当前夹实名').toHaveText(folderName)
  await expect(current.locator('.lib-fn-ct'), '当前夹目录计数').toHaveText(String(titles.length))
  await expect(win.locator('.lib-fn-row:not([data-folder-id])'), '虚拟行零残留').toHaveCount(0)
  await expect(win.locator('.lib-import-target'), '导入目标=已核夹实名').toContainText(folderName)
  const rows = win.locator('.lib-row .lib-r-title')
  await expect(rows).toHaveCount(titles.length)
  if (titles.length === 0) {
    await expect(win.getByText('暂无文献', { exact: true }), '空态实字').toBeVisible()
  } else {
    await expect(rows).toHaveText([...titles])
  }
}

/**
 * [T6.1-B] 整课题篇数锚=管理页当前卡（实名+.ct「N 篇」——原状态条与「全部文
 * 献」虚拟行计数位退役；WorkspaceList paperCount=课题级单源）。调用方须先完成
 * 库页观察再进管理页（先验库再进管理页——避免重挂掩盖首屏或迟到响应）；核完
 * 视图停在管理页，下一动作经 rail 原入口继续。
 */
export async function expectWsCardTotal(
  win: Page,
  wsName: string,
  total: string,
  stage = '管理页'
): Promise<void> {
  await win.getByRole('button', { name: '课题', exact: true }).click()
  await expect(win.locator('.ws-page'), `${stage}：管理页在场`).toBeVisible({ timeout: 10_000 })
  // 实名=卡内 .nm 精确整串（WorkspaceList .nm 单源——不含「N 篇」计数与色标片）
  await expect(currentWsCard(win).locator('.nm'), `${stage}：当前卡实名`).toHaveText(wsName)
  await expect(currentWsCard(win).locator('.ct'), `${stage}：整课题篇数实字`).toHaveText(total)
}

/** [T6.1-B] L2 课题库页快照：主图唯一选中只含主图篇，甲/乙夹目录计数各 1 */
export async function expectL2LibraryScope(win: Page): Promise<void> {
  await expectFolderView(win, MAIN_GRAPH.id, MAIN_GRAPH.name, [L2_PAPER.title])
  await expect(folderRow(win, L2_FOLDER_A.id).locator('.lib-fn-ct'), '甲夹目录计数').toHaveText('1')
  await expect(folderRow(win, L2_FOLDER_B.id).locator('.lib-fn-ct'), '乙夹目录计数').toHaveText('1')
}

/**
 * 种子（主 launch 之前）：主图文献带真实 PDF（阅读器面）+两个文件夹各一篇文献与节点——
 * 三个年份各一组，主图删节点不与文件夹节点挤占槽位。
 */
export async function seedL2Fixture(userData: string): Promise<void> {
  const bytes = createTinyPdf(`${L2_PAPER.title} ${PDF_KNOWN_TEXT}`)
  const sha = createHash('sha256').update(bytes).digest('hex')
  const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
  const abs = join(userData, 'files', ...fileRef.split('/'))
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, bytes)
  await seedPaperRow(userData, fileRef, sha, L2_PAPER.title, L2_PAPER.id, { year: L2_PAPER.year })
  const ghost = async (id: string, title: string, year: number): Promise<void> => {
    const g = createHash('sha256').update(`ws-l2-${id}`).digest('hex')
    await seedPaperRow(userData, `${g.slice(0, 2)}/${g.slice(2, 4)}/${g}.pdf`, g, title, id, { year })
  }
  await ghost('e2e-ws-l2-pa', '甲图文献', 2021)
  await ghost('e2e-ws-l2-pb', '乙图文献', 2022)
  await seedLineageGraph(userData, {
    folders: [
      { id: L2_FOLDER_A.id, name: L2_FOLDER_A.name },
      { id: L2_FOLDER_B.id, name: L2_FOLDER_B.name }
    ],
    nodes: [
      { paperId: L2_PAPER.id, title: L2_PAPER.title, year: L2_PAPER.year },
      { paperId: 'e2e-ws-l2-pa', title: '甲图文献', year: 2021, folderId: L2_FOLDER_A.id },
      { paperId: 'e2e-ws-l2-pb', title: '乙图文献', year: 2022, folderId: L2_FOLDER_B.id }
    ]
  })
}

/** 右键空白新建悬浮笔记并 blur 收口（入队 upsert——lineage-conflict.spec 同型） */
export async function createNote(win: Page, text: string): Promise<void> {
  const content = win.locator('.tl-content')
  const cb = await content.boundingBox()
  if (cb === null) throw new Error('内容层不可见')
  await content.click({ button: 'right', position: { x: cb.width - 60, y: cb.height - 60 } })
  const menu = win.getByTestId('note-anchor-menu')
  await expect(menu).toBeVisible({ timeout: 5_000 })
  await menu.getByRole('menuitem', { name: '新建悬浮笔记' }).click()
  await win.locator('.tl-note-input').fill(text)
  await content.click({ position: { x: 40, y: 40 } })
  await expect(win.locator('.tl-note-text').filter({ hasText: text })).toBeVisible({ timeout: 5_000 })
}

/** 从文献库打开主图文献并切到「笔记」页签；返回笔记面板（载入完成锚=「已保存」在场） */
export async function openReaderNotesPanel(win: Page): Promise<Locator> {
  await win.getByRole('button', { name: '文献库' }).click()
  await win.getByText(L2_PAPER.title).first().dblclick()
  await win.getByTestId('reader-research').getByRole('tab', { name: '笔记' }).click()
  const panel = win.getByTestId('reader-notes-panel')
  await expect(panel.getByText('已保存')).toBeVisible({ timeout: 10_000 })
  return panel
}

/** 在「笔记正文」输入（reader 文本单元——1.5s 空闲窗内为未落库写；不显式保存） */
export async function typeReaderNote(win: Page, text: string): Promise<void> {
  const panel = await openReaderNotesPanel(win)
  await panel.getByLabel('笔记正文').fill(text)
  await expect(win.getByTestId('reader-toolbar-save')).toBeEnabled()
}

/** 管理页：新建课题并切换（「创建即切」） */
export async function createWorkspaceAndSwitch(win: Page, name: string): Promise<void> {
  await win.getByRole('button', { name: '课题', exact: true }).click()
  const page = win.locator('.ws-page')
  await expect(page).toBeVisible({ timeout: 10_000 })
  await page.getByLabel('新课题名称').fill(name)
  await page.getByRole('button', { name: '创建并切换' }).click()
}

/** reload 探针：往 window 挂标记——reload 后 window 重建，标记消失 */
export const setMarker = (win: Page): Promise<void> =>
  win.evaluate(() => {
    ;(window as unknown as { __wsSwitchMarker?: string }).__wsSwitchMarker = 'before'
  })
export const marker = (win: Page): Promise<string | null> =>
  win.evaluate(() => (window as unknown as { __wsSwitchMarker?: string }).__wsSwitchMarker ?? null)
