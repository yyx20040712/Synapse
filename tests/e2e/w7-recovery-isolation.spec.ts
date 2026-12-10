/**
 * W7c 恢复替换隔离验收（F-UNDOHIST-02 W7c；显式隔离构建+临时课题目录，F5 纪律：
 * 逐例独立 test＋每例独立 setupStage＋1024×768 滚动锚定）。c 旅程：seed 槽带可
 * 见目标文字→defer→受控端口造真实目标位移（真实协调器 W3 单元）＋不相关
 * reader 历史→reopen→先取消替换确认（旧文字与历史仍在）→确认→目标恢复文字/
 * W1 target gone（lineage 域双侧清零）/旁项仍可撤/真实队列可保存。多图前置不
 * 靠普通切图（W6 门）——本例目标=主图，位移经受控入口明示造（真实图链）。
 * 断言一律真实文本＋隔离桥权威快照＋真实库回读。
 */
import { test, expect, type Page } from '@playwright/test'
import { guardHistoryCase } from '../utils/history-e2e-case'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { PDF_KNOWN_TEXT } from '../utils/pdf-factory'
import { liveDbScript } from './e2e-env'
import { seedGraph, seedPaperPdf, setupStage } from './w7-lifecycle-env'

const PAPER_A = 'w7c-iso-paper'
const TITLE_A = 'W7C 旁项文献'
const NODE_TITLE = 'W7C 目标图卡'
const COPY_NOTE = '旧副本正文丁'

interface W3Window {
  __synapseW3TopicHistory?: {
    moveNode(nodeId: string, x: number, y: number): void
    undo(): Promise<boolean>
  }
}
interface W2Window {
  __synapseW2TopicHistory?: { undo(paperId: string): Promise<boolean> }
}

/** 槽带可见目标文字＋真实节点 id 的副本队列（节点 id=seedGraph 实际行——预检
 *  零冲突，替换确认单框直达）。 */
async function seedSlotWithCopy(userData: string, nodeId: string): Promise<void> {
  const slotPath = join(userData, 'recovery', 'default', 'lineage-session.json')
  mkdirSync(dirname(slotPath), { recursive: true })
  writeFileSync(
    slotPath,
    JSON.stringify({
      type: 'lineage-session',
      schemaVersion: 1,
      token: 'tok-w7c-iso',
      writtenAt: new Date().toISOString(),
      lastWriterSession: 'ghost-w7c',
      payload: {
        folderId: '__main__',
        graph: {
          nodes: [
            { id: nodeId, paperId: null, title: NODE_TITLE, year: 2026, month: 1, slot: 0, x: 20, y: 20, folderId: '__main__', createdAt: 't', updatedAt: 't' }
          ],
          edges: [],
          lineTypeNames: ['待命名', '待命名', '待命名', '待命名', '待命名', '待命名'],
          floatingNotes: [{ id: 'fn-w7c', folderId: '__main__', x: 10, y: 10, content: COPY_NOTE, createdAt: 't', updatedAt: 't' }]
        },
        queue: [{ kind: 'patch-node', id: nodeId, patch: { x: 50, y: 50 } }],
        draft: null
      }
    })
  )
}

async function gotoLineage(win: Page): Promise<void> {
  await win.getByRole('button', { name: '脉络', exact: true }).click()
  await expect(win.getByText(NODE_TITLE).first()).toBeVisible({ timeout: 15_000 })
}

/** 受控 W3 真实位移（真实图链——origin=当前图会话身份）。 */
async function controlledMove(win: Page, nodeId: string): Promise<void> {
  await win.evaluate((id) => {
    const commands = (window as unknown as W3Window).__synapseW3TopicHistory
    if (commands === undefined) throw new Error('W3 受控入口缺失')
    commands.moveNode(id, 300, 200)
  }, nodeId)
}

/** 隔离桥权威快照：lineage 域主图单元是否仍在（W1 target gone 断言面）。 */
async function lineageMainUnits(win: Page): Promise<number> {
  return win.evaluate(async () => {
    const api = window.apiHistoryIsolation
    if (api === undefined) throw new Error('隔离桥缺失')
    const started = await api.start()
    if (!started.ok) throw new Error(started.error.message)
    const snapshot = await api.snapshot({ generation: started.data.snapshot.generation })
    if (!snapshot.ok) throw new Error(snapshot.error.message)
    return [...snapshot.data.past, ...snapshot.data.future].filter((u) => u.domain === 'lineage' && u.scopeId[0] === '__main__').length
  })
}

async function highlightPaper(win: Page): Promise<void> {
  await win.getByRole('button', { name: '文献库', exact: true }).click()
  await win.getByText(TITLE_A).first().dblclick()
  const line = win.getByText(PDF_KNOWN_TEXT).first()
  await expect(line).toBeVisible({ timeout: 20_000 })
  await line.scrollIntoViewIfNeeded()
  await line.selectText()
  await expect(win.getByTestId('selection-toolbar')).toBeVisible({ timeout: 5_000 })
  await win.locator('[data-testid="selection-toolbar"] button[title="高亮"]').click()
  await expect(win.getByText(/标注 \d+ 条/)).toBeVisible({ timeout: 10_000 })
}

async function undoReader(win: Page): Promise<boolean> {
  return win.evaluate(async (paperId) => {
    const commands = (window as unknown as W2Window).__synapseW2TopicHistory
    if (commands === undefined) throw new Error('W2 受控入口缺失')
    return commands.undo(paperId)
  }, PAPER_A)
}

test('W7c 恢复旅程：先取消替换确认（旧文字与历史仍在）→确认→目标恢复文字/W1 target gone/旁项仍可撤/队列可保存', async () => {
  guardHistoryCase()
  const { app, win, userData } = await setupStage(async (u) => {
    await seedPaperPdf(u, PAPER_A, TITLE_A, `${PDF_KNOWN_TEXT} A`)
    await seedGraph(u, { nodes: [{ paperId: PAPER_A, title: NODE_TITLE, year: 2026 }] })
    const seeded = (await liveDbScript(u, 'get', 'SELECT id FROM lineage_nodes WHERE title = ?', [NODE_TITLE])) as { id: string }
    await seedSlotWithCopy(u, seeded.id)
  })
  try {
    // defer：确认条收起（chip 常驻），副本保留
    await expect(win.getByTestId('recovery-bar')).toBeVisible({ timeout: 20_000 })
    await win.getByTestId('recovery-defer').click()
    await expect(win.getByTestId('recovery-reopen')).toBeVisible({ timeout: 5_000 })
    // 不相关 reader 历史＋真实目标位移（受控端口明示造——真实图链 W3 正向；
    // 先 reader 后位移=位移居全局撤销顶，取消段 defer 后 W3 顶可真实撤销）
    await highlightPaper(win)
    await gotoLineage(win)
    const nodes = (await liveDbScript(userData, 'all', 'SELECT id, x, y FROM lineage_nodes WHERE title = ?', [NODE_TITLE])) as Array<{ id: string; x: number | null; y: number | null }>
    const nodeId = nodes[0]!.id
    const seededPos = { x: nodes[0]!.x, y: nodes[0]!.y }
    await controlledMove(win, nodeId)
    await expect.poll(() => lineageMainUnits(win), { timeout: 10_000 }).toBe(1)
    // reopen：chip 重开确认条→恢复请求→替换确认框（目标可替换）
    await win.getByTestId('recovery-reopen').click()
    await expect(win.getByTestId('recovery-bar')).toBeVisible({ timeout: 5_000 })
    await win.getByTestId('recovery-restore').click()
    await expect(win.getByText('用副本替换当前图？')).toBeVisible({ timeout: 5_000 })
    // 先取消：条保留（确认窗在场=图写冻结——恢复门正确拦 lane 逆写的负证），
    // 旧文字（位移后坐标在库）与历史仍在（W1 旧单元双侧仍在、槽保留）
    await win.getByRole('button', { name: '取消', exact: true }).click()
    await expect(win.getByTestId('recovery-bar')).toBeVisible({ timeout: 5_000 })
    expect(await lineageMainUnits(win)).toBe(1)
    const displaced = (await liveDbScript(userData, 'get', 'SELECT x, y FROM lineage_nodes WHERE id = ?', [nodeId])) as { x: number; y: number }
    expect(displaced.x).toBe(300)
    expect(await win.evaluate(() => (window as unknown as W3Window).__synapseW3TopicHistory!.undo())).toBe(false)
    // defer 开门→真实撤销落库（目标历史仍在的可撤证据）→reopen 再确认
    await win.getByTestId('recovery-defer').click()
    await expect(win.getByTestId('recovery-reopen')).toBeVisible({ timeout: 5_000 })
    expect(await win.evaluate(() => (window as unknown as W3Window).__synapseW3TopicHistory!.undo())).toBe(true)
    // 撤销恢复种子位（真实逆写）
    const restoredPos = (await liveDbScript(userData, 'get', 'SELECT x, y FROM lineage_nodes WHERE id = ?', [nodeId])) as { x: number | null; y: number | null }
    expect(restoredPos.x).toBe(seededPos.x)
    expect(restoredPos.y).toBe(seededPos.y)
    // 确认：替换并恢复→目标恢复文字可见、W1 target gone、旁项仍可撤
    await win.getByTestId('recovery-reopen').click()
    await expect(win.getByTestId('recovery-bar')).toBeVisible({ timeout: 5_000 })
    await win.getByTestId('recovery-restore').click()
    await expect(win.getByText('用副本替换当前图？')).toBeVisible({ timeout: 5_000 })
    await win.getByRole('button', { name: '替换并恢复', exact: true }).click()
    await expect(win.locator('.tl-note-text', { hasText: COPY_NOTE })).toBeVisible({ timeout: 15_000 })
    await expect.poll(() => lineageMainUnits(win), { timeout: 10_000 }).toBe(0)
    // 旁项仍可撤：reader 顶真实逆写（域限定保留面）
    expect(await undoReader(win)).toBe(true)
    expect((await liveDbScript(userData, 'all', 'SELECT id FROM annotations WHERE paper_id = ?', [PAPER_A]))).toHaveLength(0)
    // 撤销定位到阅读器；从侧栏返回脉络图后才可操作图工具栏。
    await expect(win.getByText(PDF_KNOWN_TEXT).first()).toBeVisible({ timeout: 10_000 })
    await expect(win.getByTestId('lineage-mode-edit')).toHaveCount(0)
    await gotoLineage(win)
    // 真实队列可落库（W11 片 F：隔离档主保存钮=全课题定稿入口——副本队列经定稿
    // 参与者收口 drain 真实写链落库→槽 release→确认条收口）：定稿完成观察面=
    // 结果行终态（busy 禁用窗随真实 IPC 链可能短于轮询间隔，不可采样——终态+
    // DB 实值+确认条收口为真实业务证据，旧「保存后禁用」窗口断言随入口退役）
    await win.getByTestId('lineage-mode-edit').click()
    await expect(win.getByTestId('lineage-save-btn')).toBeEnabled({ timeout: 10_000 })
    await win.getByTestId('lineage-save-btn').click()
    await expect(win.getByTestId('lineage-finalize-result')).toContainText('课题已定稿', { timeout: 15_000 })
    expect((await liveDbScript(userData, 'get', 'SELECT x FROM lineage_nodes WHERE id = ?', [nodeId])) as { x: number }).toMatchObject({ x: 50 })
    await expect(win.getByTestId('recovery-bar')).toHaveCount(0, { timeout: 15_000 })
    await expect(win.getByTestId('recovery-chips')).toHaveCount(0, { timeout: 10_000 })
  } finally {
    await app.close()
  }
})
