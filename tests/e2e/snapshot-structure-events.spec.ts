/**
 * [F-XIMPE2E-01 P3 提交C] 常规 app project 真卷四阶段：对端改名卷首导双播、
 * 已加载图卡消费、同卷重放静默、self_reimport 对照（补证票——业务代码零改）。
 * 卷=对端源实例真实 UI 导出（造卷单源=./peer-rename-volume.ts，两端同 ID 节点
 * 行经 extraSeed 直写——seed-lineage 默认随机 nodeId，不能两端各调一次当同 ID）。
 * 双播观察口：window.apiEvents 两通道、两个独立闭包打标共用有序数组
 * （w7-lifecycle-env armBroadcastRecorder——非 DOM CustomEvent，addEventListener
 * 观察不到 IPC）；图的 #41 对两类事件用同一生产回调，单看图刷新不能反证两通
 * 道都送到。main 发送计数只在测侧（tests/utils/structure-send-probe.ts——不改
 * 生产面）。零事件截止点：noop 服务回执后先查 main 增量零（两个发送点在同步
 * 服务返回前），再核 renderer 累计。探针先行证据（仓外）：
 * scripts-audits/20261208-p3-planning/p3c-send-probe.log。
 */
import { expect, test, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createTinyPdf } from '../utils/pdf-factory'
import { arrangeDialogs, prepareOpenDialog, readMainDialogCountsVia } from '../utils/controlled-dialog'
import { currentAttemptDirIfLinux } from '../utils/controlled-attempt'
import { armStructureSendProbe, type StructureSendProbe } from '../utils/structure-send-probe'
import { EVENT_CHANNELS } from '../../src/shared/ipc/api-surface.js'
import { bootstrapMigrations, launch, liveDbScript, seedPaperRow } from './e2e-env'
import { makePeerRenameVolume, PEER_VOLUME_PAPER_AT, PEER_VOLUME_PAPER_TITLE } from './peer-rename-volume'
import { armBroadcastRecorder, readBroadcastOrder } from './w7-lifecycle-env'

const PAPER = 'ximpe2e-paper'
const NODE = 'ximpe2e-node-same-id'
const OLD_PAPER_TITLE = 'C目标旧论文题'
const OLD_NODE_TITLE = 'C目标旧节点题'
const NEW_NODE_TITLE = 'C卷内节点新题'
const OLD_AT = '2026-01-01T00:00:00.000Z'
const NODE_NEW_AT = '2027-02-01T00:00:00.000Z'

/** 两端同 ID 节点行（同 nodeId、同 folderId='__main__'——非同库导回、非异节点撞同篇键） */
const INSERT_NODE_SQL =
  'INSERT INTO lineage_nodes (id, paper_id, title, year, x, y, month, slot, folder_id, created_at, updated_at) ' +
  'VALUES (?, ?, ?, 2026, NULL, NULL, NULL, 1, ?, ?, ?)'

interface SnapshotImportResView {
  outcome: 'applied' | 'rejected'
  noop?: boolean
  ownerId?: string
  snapshotSeq?: number
  reason?: string
  stats?: { inserted: number; updated: number }
}

async function seedTargetPdf(userData: string): Promise<void> {
  const bytes = createTinyPdf('XIMPE2E TGT')
  const sha = createHash('sha256').update(bytes).digest('hex')
  const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
  const abs = join(userData, 'files', ...fileRef.split('/'))
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, bytes)
  await seedPaperRow(userData, fileRef, sha, OLD_PAPER_TITLE, PAPER, {})
}

/** 真实业务端口调用（图在场——preload→IPC→main 系统开文件框→验签→SQLite→双播） */
async function importVolume(win: Page): Promise<SnapshotImportResView> {
  const env = await win.evaluate(() =>
    (window as unknown as { api: { snapshot: { importFromFile(req: Record<string, never>): Promise<{ ok: boolean; data?: SnapshotImportResView }> } } })
      .api.snapshot.importFromFile({})
  )
  if (env.ok !== true || env.data === undefined) throw new Error(`importFromFile 回执异常：${JSON.stringify(env)}`)
  return env.data
}

test('对端改名卷首导双播已加载图＋同卷重放零事件＋self_reimport 对照', async () => {
  // ① 源/目标造卷：源在真实导出前写同 folderId/paperId/nodeId 节点行（新题＋严格更新时戳）
  const volume = await makePeerRenameVolume({
    launchSource: (dir) => launch(dir),
    paperId: PAPER,
    extraSeed: async (src) => {
      await liveDbScript(src, 'run', INSERT_NODE_SQL, [NODE, PAPER, NEW_NODE_TITLE, '__main__', NODE_NEW_AT, NODE_NEW_AT])
    }
  })
  const userData = await mkdtemp(join(tmpdir(), 'synapse-ximpe2e-tgt-'))
  await bootstrapMigrations(userData)
  await seedTargetPdf(userData)
  await liveDbScript(userData, 'run', 'UPDATE papers SET updated_at = ? WHERE id = ?', [OLD_AT, PAPER])
  await liveDbScript(userData, 'run', INSERT_NODE_SQL, [NODE, PAPER, OLD_NODE_TITLE, '__main__', OLD_AT, OLD_AT])
  const app = await launch(userData)
  const attemptDir = currentAttemptDirIfLinux()
  const win = await app.firstWindow()
  let disarmRenderer: (() => Promise<void>) | null = null
  let probe: StructureSendProbe | null = null
  try {
    await expect(win.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
    const targetOwner = (await liveDbScript(userData, 'get', "SELECT value FROM app_meta WHERE key = 'owner_id'") as { value: string }).value
    expect(targetOwner).not.toBe(volume.owner) // 配对前提：核源、目标 owner 不同
    await liveDbScript(userData, 'run',
      "INSERT INTO app_meta (key, value, updated_at) VALUES (?, ?, '2026-01-01T00:00:00.000Z') " +
      'ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      [`peer_sync_key:${volume.owner}`, volume.syncKey])
    // ② 准备观察：实际进入脉络主图，旧节点题可见；此后禁止切图/goto/reload/手动 reconcile
    await win.getByRole('button', { name: '脉络', exact: true }).click()
    const card = win.locator(`.tl-card[data-node-id="${NODE}"]`)
    await expect(card.locator('.c-title')).toHaveText(OLD_NODE_TITLE, { timeout: 15_000 })
    await win.evaluate(() => { (globalThis as { __ximpe2eSameDoc?: string }).__ximpe2eSameDoc = 'mounted' })
    disarmRenderer = await armBroadcastRecorder(win)
    probe = await armStructureSendProbe(app, win)
    const beforeOpen = await prepareOpenDialog(app, attemptDir, volume.file)
    // ③ 首次合法卷
    await beforeOpen()
    const first = await importVolume(win)
    expect(first.outcome).toBe('applied')
    expect(first.noop).toBeUndefined() // 非 noop；stats.updated=2=papers+node 两行 LWW 均胜
    expect(first.stats?.updated).toBe(2)
    expect(first.ownerId).toBe(volume.owner)
    expect(typeof first.snapshotSeq).toBe('number')
    // 独立 SQLite 回读：papers 与 lineage_nodes 两行新题新时戳（事务已提交）
    const paperRow = await liveDbScript(userData, 'get', 'SELECT title, updated_at FROM papers WHERE id = ?', [PAPER]) as { title: string; updated_at: string }
    expect(paperRow).toEqual({ title: PEER_VOLUME_PAPER_TITLE, updated_at: PEER_VOLUME_PAPER_AT })
    const nodeRow = await liveDbScript(userData, 'get', 'SELECT title, updated_at FROM lineage_nodes WHERE id = ?', [NODE]) as { title: string; updated_at: string }
    expect(nodeRow).toEqual({ title: NEW_NODE_TITLE, updated_at: NODE_NEW_AT })
    // 原图同一 key 卡片新节点题可见、旧题不再显示（事件驱动 reconcile——轮询至实字）
    await expect(card.locator('.c-title')).toHaveText(NEW_NODE_TITLE, { timeout: 15_000 })
    await expect(win.getByText(OLD_NODE_TITLE)).toHaveCount(0)
    // 两监听器增量各恰一次、序精确 [F,L]（IPC 事件异步到达——轮询至相等）
    await expect(async () => {
      expect(await readBroadcastOrder(win)).toEqual(['folders', 'lineage'])
    }).toPass({ timeout: 10_000 })
    // main 发送计数：同一路首轮真实发送非零（探针在位校验）且序精确 [F,L]
    const mainFirst = await probe.read()
    expect(mainFirst).toEqual([EVENT_CHANNELS.foldersChanged, EVENT_CHANNELS.lineageChanged])
    // ④ 配对对端重放同一文件：同进程同入口；main 对话框实际已消费第二次
    await beforeOpen()
    const second = await importVolume(win)
    expect(second.outcome).toBe('applied')
    expect(second.noop).toBe(true) // 对端卷幂等 noop——本库 owner 才走 self_reimport
    expect(second.ownerId).toBe(volume.owner)
    expect(second.snapshotSeq).toBe(first.snapshotSeq)
    expect((await readMainDialogCountsVia(app, attemptDir)).open).toBe(2)
    // 零事件截止点：noop 回执后 main 增量零 → 再核 renderer 累计仍 [F,L]
    expect(await probe.read()).toEqual(mainFirst)
    expect(await readBroadcastOrder(win)).toEqual(['folders', 'lineage'])
    // 库行/时戳不再变、图卡仍是新实字、同 document（零 reload/goto）
    expect(await liveDbScript(userData, 'get', 'SELECT title, updated_at FROM papers WHERE id = ?', [PAPER])).toEqual(paperRow)
    expect(await liveDbScript(userData, 'get', 'SELECT title, updated_at FROM lineage_nodes WHERE id = ?', [NODE])).toEqual(nodeRow)
    await expect(card.locator('.c-title')).toHaveText(NEW_NODE_TITLE)
    expect(await win.evaluate(() => (globalThis as { __ximpe2eSameDoc?: string }).__ximpe2eSameDoc)).toBe('mounted')
    // ⑤ self_reimport 对照：本库导出的卷走闸③前置自检拒收，不能当 noop，零广播
    await arrangeDialogs(app, attemptDir, { save: join(userData, 'ximpe2e-self.synsnap') })
    const exportEnv = await win.evaluate(() =>
      (window as unknown as { api: { snapshot: { exportToFile(req: Record<string, never>): Promise<{ ok: boolean; data?: { filePath: string } }> } } })
        .api.snapshot.exportToFile({})
    )
    expect(exportEnv.ok).toBe(true)
    await arrangeDialogs(app, attemptDir, { open: [join(userData, 'ximpe2e-self.synsnap')] })
    const selfRes = await importVolume(win)
    expect(selfRes.outcome).toBe('rejected')
    expect(selfRes.reason).toBe('self_reimport')
    expect(await probe.read()).toEqual(mainFirst) // 拒收零库副作用、零广播
    expect(await readBroadcastOrder(win)).toEqual(['folders', 'lineage'])
  } finally {
    // 清理链互不阻断：逐项 try/catch 收集，仅记录不上抛——finally 内上抛会遮
    // 蔽 try 体的原始断言失败（审查返工：前序清理失败不得挡后序清理与关窗）。
    const cleanupErrors: string[] = []
    if (disarmRenderer !== null) { try { await disarmRenderer() } catch (e) { cleanupErrors.push(`disarmRenderer: ${String(e)}`) } }
    if (probe !== null) { try { await probe.disarm() } catch (e) { cleanupErrors.push(`probe.disarm: ${String(e)}`) } }
    try { await app.close() } catch (e) { cleanupErrors.push(`app.close: ${String(e)}`) }
    if (cleanupErrors.length > 0) console.error('清理链错误（不遮蔽断言结果）:', cleanupErrors.join('；'))
  }
})
