import { expect, test, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { arrangeDialogs } from '../utils/controlled-dialog'
import { currentAttemptDirIfLinux } from '../utils/controlled-attempt'
import type { SnapshotImportRes } from '../../src/shared/ipc/schemas'
import { bootstrapMigrations, launch, liveDbScript, seedLineageGraph, seedPaperRow } from './e2e-env'

/**
 * [W10-MH，R03] 甲图显示时不能直接修改乙夹文献。用两个临时课题库验证
 * 挂起图的真实变化：对端进入乙夹后用 updateMeta 修改年月并导出快照；本端
 * 先核实异夹直写被拒，再按 snapshot-structure-events 的做法导入对端卷。
 * 导入用真实 IPC，不走设置按钮，才能验证甲图原卡片未重建而编号就地重排。
 * 乙图回访时核实新年月、编号和独立题名，最后回甲图核实编号仍然正确。
 * 挂起期间不强取和旧读身份另见 w10-meta-suspended.test.ts。
 * [T6.2，#61] 只读切换不先定稿。首访和回访都核真实图名与卡片，切走的图
 * 保留会话；元数据修改后的重排与挂起图回读仍由后两段验证。
 */

const P1 = { id: 'e2e-w10-mh-1', title: 'MH排序论文甲', year: 2021 } as const
const P2 = { id: 'e2e-w10-mh-2', title: 'MH排序论文乙', year: 2023 } as const
const NODE_A = 'MH节点甲（独立题）'
const NODE_B = 'MH节点乙（独立题）'
const MAIN = '主图'
const FB = '夹乙'
/** 源端节点行对齐旧时戳（启动前仅对齐 id 与足够旧 updated_at——绝不预写新年月） */
const OLD_AT = '2026-01-01T00:00:00.000Z'

interface PaperRowView {
  id: string
  title: string
  year: number
  folder_id: string
  updated_at: string
}
interface NodeRowView {
  id: string
  title: string
  year: number
  month: number
  slot: number
  folder_id: string
  updated_at: string
}
/** 源端实读签名卷：卷文件、对端身份与两行实锚（导入侧等值/严格胜出判据对照面） */
interface SourceWitness {
  file: string
  owner: string
  syncKey: string
  paper: PaperRowView
  node: NodeRowView
}

const cardOf = (win: Page, title: string) => win.locator('.tl-card[data-node-id]').filter({ hasText: title })

async function pickGraph(win: Page, name: string): Promise<void> {
  await win.getByTestId('lineage-nav-graph').click()
  await win.getByTestId('lineage-nav-graph-menu').getByRole('option', { name, exact: true }).click()
}

/** 活库整行实读（papers——题名/归属/年/时戳；SQL 参数绑定） */
async function readPaper(db: string, id: string): Promise<PaperRowView> {
  return (await liveDbScript(db, 'get', 'SELECT id, title, year, folder_id, updated_at FROM papers WHERE id = ?', [
    id
  ])) as PaperRowView
}

/** 活库整行实读（lineage_nodes——独立题/排序键/slot/归属/时戳；按篇定位） */
async function readNode(db: string, paperId: string): Promise<NodeRowView> {
  return (await liveDbScript(db, 'get',
    'SELECT id, title, year, month, slot, folder_id, updated_at FROM lineage_nodes WHERE paper_id = ?',
    [paperId]
  )) as NodeRowView
}

/** 受控文件框+真实业务端口入站（preload→IPC→main 系统开文件框→验签→SQLite→双播；
 * snapshot-structure-events 同款——不直接 import .spec.ts，故本地一件） */
async function importVolume(win: Page): Promise<SnapshotImportRes> {
  const env = await win.evaluate(() => window.api.snapshot.importFromFile({}))
  if (env.ok !== true) throw new Error(`importFromFile 回执异常：${env.error.code}`)
  return env.data
}

/**
 * 源端造卷（独立临时库，app try/finally 关；不在报告或日志输出配对值）：第一跳
 * 迁移→仅种乙夹 P2+NODE_B 旧年月→两端同 ID 对齐→真实选择乙夹→合法 updateMeta
 * →源图/源库实读→设置页真实导出→读对端身份。
 */
async function buildSourceVolume(nodeId: string): Promise<SourceWitness> {
  const sourceData = await mkdtemp(join(tmpdir(), 'synapse-w10-mh-src-'))
  await bootstrapMigrations(sourceData)
  await seedPaperRow(sourceData, 'b.pdf', `sha-${P2.id}`, P2.title, P2.id, { year: P2.year })
  await seedLineageGraph(sourceData, {
    folders: [{ id: 'f-b', name: FB }],
    nodes: [{ paperId: P2.id, title: NODE_B, year: P2.year, month: 9, folderId: 'f-b' }]
  })
  await liveDbScript(sourceData, 'run', 'UPDATE lineage_nodes SET id = ?, updated_at = ? WHERE paper_id = ?', [
    nodeId,
    OLD_AT,
    P2.id
  ])
  const app = await launch(sourceData)
  try {
    const attemptDir = currentAttemptDirIfLinux()
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    // 源端真实选择乙夹：挂载按库 scope 入主图（前提自证），picker 换图=主端已安装
    // 范围随图交换——updateMeta 归属闸放行前提
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(win.getByTestId('lineage-nav-graph')).toContainText(MAIN, { timeout: 15_000 })
    await pickGraph(win, FB)
    await expect(win.getByTestId('lineage-nav-graph')).toContainText(FB)
    await expect(cardOf(win, NODE_B)).toBeVisible({ timeout: 15_000 })
    await expect(win.locator('.tl-year-num'), '种子旧年月在场——新值未经预写').toHaveText(['2023'])
    // 合法调用原 IPC：乙夹在选、P2 归属一致
    const res = await win.evaluate(
      // evaluate 回调在页面上下文执行，Node 侧常量须经参数传入（MA 件修刀教训）
      (paperId: string) => window.api.library.updateMeta({ paperId, patch: { year: 2019, month: 5 } }),
      P2.id
    )
    expect(res.ok, '真实 updateMeta 回执成功').toBe(true)
    // 源图实读：新年组/月框/独立题/单卡
    await expect(win.locator('.tl-year-num')).toHaveText(['2019'])
    await expect(win.locator('[data-year="2019"] .month-tag')).toHaveText('5 月 · 1 篇')
    await expect(cardOf(win, NODE_B).locator('.c-no')).toHaveText('·001')
    await expect(cardOf(win, NODE_B).locator('.c-title')).toHaveText(NODE_B)
    await expect(win.locator('.tl-card')).toHaveCount(1)
    // 源库实读：论文与节点、slot、时间戳（导入侧等值断言的实锚）
    const paper = await readPaper(sourceData, P2.id)
    const node = await readNode(sourceData, P2.id)
    expect(paper, '源端乙篇落库=新年/原归属').toMatchObject({ title: P2.title, year: 2019, folder_id: 'f-b' })
    expect(node, '源端乙节点落库=独立题/新年月/slot=组内 max+1').toMatchObject({
      title: NODE_B,
      year: 2019,
      month: 5,
      slot: 1,
      folder_id: 'f-b'
    })
    // 设置页真实导出签名卷（makePeerRenameVolume 同款受控旅程）
    await win.getByRole('button', { name: '设置', exact: true }).click()
    await win.getByRole('button', { name: '数据与网络' }).click()
    const file = join(sourceData, 'w10-mh-src.synsnap')
    await arrangeDialogs(app, attemptDir, { save: file })
    await win.getByRole('button', { name: '导出快照到文件' }).click()
    await expect(win.getByText(/快照已导出/)).toBeVisible({ timeout: 20_000 })
    const syncKey = ((await liveDbScript(sourceData, 'get', "SELECT value FROM app_meta WHERE key = 'sync_key'")) as { value: string }).value
    const owner = ((await liveDbScript(sourceData, 'get', "SELECT value FROM app_meta WHERE key = 'owner_id'")) as { value: string }).value
    return { file, owner, syncKey, paper, node }
  } finally {
    await app.close()
  }
}

test('挂起图恢复：异夹直写被拒；对端修改乙篇年月后导入，甲图编号就地更新，乙图回访与数据库一致', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w10-mh-'))
  await bootstrapMigrations(userData)
  await seedPaperRow(userData, 'a.pdf', `sha-${P1.id}`, P1.title, P1.id, { year: P1.year })
  await seedPaperRow(userData, 'b.pdf', `sha-${P2.id}`, P2.title, P2.id, { year: P2.year })
  await seedLineageGraph(userData, {
    // 不播 __main__：migrations 已自建默认「主图」collection，再插撞 UNIQUE
    // （首跑 seed-lineage.mjs 退出码 1 即此因——主控修刀申报）；只播第二图
    folders: [{ id: 'f-b', name: FB }],
    nodes: [
      { paperId: P1.id, title: NODE_A, year: P1.year, month: 3 },
      { paperId: P2.id, title: NODE_B, year: P2.year, month: 9, folderId: 'f-b' }
    ]
  })
  // 先种目标，实读乙节点 id 给源（原夹/篇/乙节点两端 ID 一致）
  const seededNode = (await liveDbScript(userData, 'get', 'SELECT id FROM lineage_nodes WHERE paper_id = ?', [
    P2.id
  ])) as { id: string } | null
  if (seededNode === null) throw new Error('目标乙节点种子缺席')
  const volume = await buildSourceVolume(seededNode.id)
  const app = await launch(userData)
  try {
    const attemptDir = currentAttemptDirIfLinux()
    const win = await app.firstWindow()
    await expect(win.getByRole('button', { name: '文献库' })).toBeVisible({ timeout: 20_000 })
    // 配对前提：两端 owner 不同；对端信任键=验签钥（hmac 闸——snapshot-structure-events 同款）
    const targetOwner = ((await liveDbScript(userData, 'get', "SELECT value FROM app_meta WHERE key = 'owner_id'")) as { value: string }).value
    expect(targetOwner, '两端 owner 不同').not.toBe(volume.owner)
    await liveDbScript(userData, 'run',
      "INSERT INTO app_meta (key, value, updated_at) VALUES (?, ?, '2026-01-01T00:00:00.000Z') " +
        'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      [`peer_sync_key:${volume.owner}`, volume.syncKey])

    // ── ① 先访 B 再回 A：A/B 各有缓存会话，A 活动、B 挂起 ──
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    await expect(cardOf(win, NODE_A)).toBeVisible({ timeout: 15_000 }) // 主图首拉（A 会话 ready）
    await expect(win.locator('.tl-year-num')).toHaveText(['2021'])
    await expect(cardOf(win, NODE_A).locator('.c-no')).toHaveText('·001') // 2021 早于 2023：甲 ·001
    await expect(win.getByTestId('lineage-nav-graph')).toContainText(MAIN)
    await expect(cardOf(win, NODE_B)).toHaveCount(0)
    await pickGraph(win, FB)
    await expect(win.getByTestId('lineage-nav-graph')).toContainText(FB)
    await expect(win.getByTestId('lineage-nav-graph-menu')).toHaveCount(0)
    await expect(cardOf(win, NODE_A)).toHaveCount(0)
    await expect(cardOf(win, NODE_B)).toBeVisible({ timeout: 15_000 })
    await expect(win.locator('.tl-year-num')).toHaveText(['2023'])
    await expect(cardOf(win, NODE_B).locator('.c-no')).toHaveText('·002')
    await pickGraph(win, MAIN)
    await expect(win.getByTestId('lineage-nav-graph')).toContainText(MAIN)
    await expect(cardOf(win, NODE_B)).toHaveCount(0)
    await expect(cardOf(win, NODE_A)).toBeVisible({ timeout: 15_000 })
    await expect(cardOf(win, NODE_A).locator('.c-no')).toHaveText('·001')
    // 元素存活探针放不换组的 A 卡（2021 组跨写不动；MA 件修刀教训同款）
    await cardOf(win, NODE_A).evaluate((el: HTMLElement) => el.setAttribute('data-w10-mh-probe', '1'))

    // ── ② [T6.3 前提退役] A 在场直调原 IPC 改 B 篇年/月=异夹写：NOT_FOUND 拒 ──
    await win.evaluate(() => document.documentElement.setAttribute('data-w10-document', 'original'))
    const prePaperB = await readPaper(userData, P2.id)
    const preNodeB = await readNode(userData, P2.id)
    const prePaperA = await readPaper(userData, P1.id)
    const preNodeA = await readNode(userData, P1.id)
    // 拒前基线自证=种子旧态（updated_at 基线=③严格胜出的对照面）
    expect(prePaperB).toMatchObject({ title: P2.title, year: 2023, folder_id: 'f-b' })
    expect(preNodeB).toMatchObject({ title: NODE_B, year: 2023, month: 9, slot: 1, folder_id: 'f-b' })
    expect(prePaperA).toMatchObject({ title: P1.title, year: 2021, folder_id: '__main__' })
    expect(preNodeA).toMatchObject({ title: NODE_A, year: 2021, month: 3, slot: 1, folder_id: '__main__' })
    const denied = await win.evaluate(
      // evaluate 回调在页面上下文执行，Node 侧常量须经参数传入（MA 件修刀教训）
      (paperId: string) => window.api.library.updateMeta({ paperId, patch: { year: 2019, month: 5 } }),
      P2.id
    )
    // 标量判拒：实际成功则 'OK'，否则原错误码（目标不在当前范围=NOT_FOUND）
    expect(denied.ok ? 'OK' : denied.error.code, '异夹直写').toBe('NOT_FOUND')
    // 拒写零库副作用：两篇两节点整行不动（题/归属/年/月/slot/updated_at）；甲 ·001 仍原卡
    expect(await readPaper(userData, P2.id), '乙篇整行不动').toEqual(prePaperB)
    expect(await readNode(userData, P2.id), '乙节点整行不动').toEqual(preNodeB)
    expect(await readPaper(userData, P1.id), '甲篇零触碰').toEqual(prePaperA)
    expect(await readNode(userData, P1.id), '甲节点零触碰').toEqual(preNodeA)
    await expect(cardOf(win, NODE_A).locator('.c-no'), '拒写不改甲编号').toHaveText('·001')
    await expect(cardOf(win, NODE_A)).toHaveAttribute('data-w10-mh-probe', '1')

    // ── ③ [R03] 源端签名卷入站消费：A 仍在场，受控文件框+真实 importFromFile
    //（仅证入站链路——非设置页按钮旅程；不手动刷新/换页/清史制造放行） ──
    await arrangeDialogs(app, attemptDir, { open: [volume.file] })
    const first = await importVolume(win)
    expect(first.outcome).toBe('applied')
    expect(first.noop).toBeUndefined() // 非 noop
    expect(first.ownerId, '来源=源端 owner').toBe(volume.owner)
    expect(first.stats?.updated, 'papers+lineage_nodes 两行 LWW 均胜').toBe(2)
    // 乙论文/节点=源端实读（整行等值，事务已提交）；时戳严格胜出（种子旧值对照）
    const incomingPaper = await readPaper(userData, P2.id)
    expect(incomingPaper, '乙篇=源端实读').toEqual(volume.paper)
    const incomingNode = await readNode(userData, P2.id)
    expect(incomingNode, '乙节点=源端实读（含两端同 ID）').toEqual(volume.node)
    expect(volume.paper.updated_at > prePaperB.updated_at, '乙篇时戳严格胜出').toBe(true)
    expect(volume.node.updated_at > preNodeB.updated_at, '乙节点时戳严格胜出').toBe(true)
    // A 的可见编号库级重排（乙 2019 跃居首位：甲 ·001→·002）而题名不串、组不动；
    // 双播事件驱动和解——就地更新不整树重挂
    await expect(cardOf(win, NODE_A).locator('.c-no')).toHaveText('·002', { timeout: 15_000 })
    await expect(cardOf(win, NODE_A).locator('.c-title')).toHaveText(NODE_A)
    await expect(win.locator('.tl-year-num')).toHaveText(['2021'])
    await expect(win.locator('.tl-card')).toHaveCount(1) // A 图不串入 B 的卡/题名
    await expect(cardOf(win, NODE_A)).toHaveAttribute('data-w10-mh-probe', '1', { timeout: 10_000 })
    await expect(win.locator('html')).toHaveAttribute('data-w10-document', 'original')
    // 甲篇/甲节点零触碰（卷内无此两行）
    expect(await readPaper(userData, P1.id), '甲篇零触碰').toEqual(prePaperA)
    expect(await readNode(userData, P1.id), '甲节点零触碰').toEqual(preNodeA)

    // ── 返回乙夹核实更新后的年月、编号与独立题名 ──
    await pickGraph(win, FB)
    await expect(cardOf(win, NODE_B)).toBeVisible({ timeout: 15_000 })
    await expect(win.locator('.tl-year-num')).toHaveText(['2019'])
    await expect(win.locator('[data-year="2019"] .month-tag')).toHaveText('5 月 · 1 篇')
    await expect(cardOf(win, NODE_B).locator('.c-no')).toHaveText('·001')
    await expect(cardOf(win, NODE_B).locator('.c-title')).toHaveText(NODE_B)
    await expect(win.locator('.tl-card')).toHaveCount(1) // B 图不串入 A 的卡/题名

    // ── ④ 独立 SQLite 回读：两篇和节点（排序键/独立题名/slot 归一） ──
    const paperB = (await liveDbScript(userData, 'get', 'SELECT title, year, folder_id FROM papers WHERE id = ?', [P2.id])) as {
      title: string
      year: number
      folder_id: string
    }
    expect(paperB).toEqual({ title: P2.title, year: 2019, folder_id: 'f-b' })
    const nodeB = (await liveDbScript(userData, 'get', 'SELECT title, year, month, slot FROM lineage_nodes WHERE paper_id = ?', [P2.id])) as {
      title: string
      year: number
      month: number
      slot: number
    }
    expect(nodeB, '节点独立题保留；排序键=新年月；slot=目标组 max+1').toEqual({ title: NODE_B, year: 2019, month: 5, slot: 1 })
    const paperA = (await liveDbScript(userData, 'get', 'SELECT title, year FROM papers WHERE id = ?', [P1.id])) as { title: string; year: number }
    expect(paperA, 'A 篇零触碰').toEqual({ title: P1.title, year: P1.year })
    const nodeA = (await liveDbScript(userData, 'get', 'SELECT title, year, month, slot FROM lineage_nodes WHERE paper_id = ?', [P1.id])) as {
      title: string
      year: number
      month: number
      slot: number
    }
    expect(nodeA, 'A 节点零触碰').toEqual({ title: NODE_A, year: P1.year, month: 3, slot: 1 })

    // ── ⑤ 回 A：编号重排保持（B 往返不扰动 A 的和解结果） ──
    await pickGraph(win, MAIN)
    await expect(cardOf(win, NODE_A)).toBeVisible({ timeout: 15_000 })
    await expect(cardOf(win, NODE_A).locator('.c-no')).toHaveText('·002')
    await expect(cardOf(win, NODE_A).locator('.c-title')).toHaveText(NODE_A)
  } finally {
    await app.close()
  }
})
