/**
 * [W11-X/F-UNDOHIST-03] B8 首撤永久 e2e（常规制品——无隔离桥；显式 reader/off 两档，
 * 每档独立 mkdtemp=新库新 profile）。真画线（未保存）＋旧 upsert-edge/history-unit 两条
 * 真 IPC 双观测（main 测试世界包装原 handler——w7 installSubmitHold 先例；参数/返回原样
 * 透传，upsert 托管扣住保住未冲刷窗）。逐项断言（回执按证据来源认领）：一次用户点击恰
 * 一次 history-unit 请求；请求载荷携 upsert 回显再锚 createdAt（非乐观时戳）；无 stale
 * 告警/丢弃口；undo→redo 一次恢复原 id/createdAt/双锚/字段（SQLite 只读行）；启动档同步核
 * =undoRollout query 恒缺席（E1② 终态：唯一交付档 lineage，bootstrap 不再向窗口传
 * undoRollout；旧 reader/off env 仅产生统一诊断）。完整迁移（唯一 topic 首撤例＋旧
 * history-unit 零请求锁）归 E3-A2（w12-impl-plan §3 E3）。
 */
import { test, expect, type ElectronApplication } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchSynapse } from '../utils/e2e-launch'
import { importPdfsViaButton, openGraphEdit, drawEdgeGesture } from './helpers/w11-x-history-ui'
import { liveDbScript } from './e2e-env'

const TITLES = ['W11 首撤甲卡', 'W11 首撤乙卡'] as [string, string]

interface IpcEntry { ch: string; phase: 'receive' | 'return'; req?: unknown; res?: unknown }

/** 包装真 handler：记录收发＋upsert 托管扣住（release 由测试显式放行），其余透传。 */
async function installIpcGate(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ ipcMain }) => {
    const typed = ipcMain as unknown as {
      removeHandler(channel: string): void
      handle(channel: string, handler: (event: unknown, raw: unknown) => Promise<unknown>): void
      _invokeHandlers: Map<string, (event: unknown, raw: unknown) => Promise<unknown>>
    }
    const ctl: { log: IpcEntry[]; release: (() => void) | null } = { log: [], release: null }
    ;(globalThis as unknown as { __xB8Gate?: typeof ctl }).__xB8Gate = ctl
    for (const ch of ['lineage/upsert-edge', 'lineage/history-unit']) {
      const orig = typed._invokeHandlers.get(ch)
      if (orig === undefined) throw new Error(`missing ${ch}`)
      typed.removeHandler(ch)
      typed.handle(ch, async (e, raw) => {
        ctl.log.push({ ch, phase: 'receive', req: raw })
        if (ch === 'lineage/upsert-edge') await new Promise<void>((r) => { ctl.release = r })
        const res = await orig(e, raw)
        ctl.log.push({ ch, phase: 'return', res })
        return res
      })
    }
  })
}

const gate = (app: ElectronApplication) => ({
  log: (): Promise<IpcEntry[]> => app.evaluate(() => (globalThis as unknown as { __xB8Gate?: { log: IpcEntry[] } }).__xB8Gate?.log ?? []),
  release: (): Promise<void> =>
    app.evaluate(() => {
      const g = (globalThis as unknown as { __xB8Gate?: { release: (() => void) | null } }).__xB8Gate
      if (g?.release === undefined || g.release === null) throw new Error('upsert 托管未挂')
      g.release()
      g.release = null
    })
})

for (const rollout of ['reader', 'off'] as const) {
  test(`W11-X B8 首撤一次落定（显式 ${rollout} 档）`, async () => {
    const userData = await mkdtemp(join(tmpdir(), `synapse-w11x-b8-${rollout}-`))
    const app = await launchSynapse<ElectronApplication>({ userData, groupPhase: 'regular', rollout, contextDefaultTimeoutMs: 60_000 })
    const win = await app.firstWindow()
    const g = gate(app)
    const edgeRow = async (): Promise<Record<string, unknown> | null> =>
      liveDbScript(userData, 'get', 'SELECT id, from_node, to_node, label, dashed, color, via, from_anchor, to_anchor, created_at FROM lineage_edges', []) as Promise<Record<string, unknown> | null>
    try {
      // 启动档同步核（E1② 终态，取代旧 F2 合同）：off/reader 已移出阶梯，旧档 env 一律
      // 解析回唯一交付档 lineage；bootstrap 不再向窗口传 undoRollout，query 恒缺席——
      // 两档循环收敛为「旧 env 值不破坏唯一档启动与首撤行为」的重复锁定
      expect(await win.evaluate(() => new URLSearchParams(window.location.search).get('undoRollout'))).toBe(null)
      await expect(win.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
      await importPdfsViaButton(app, win, userData, TITLES) // 真实导入钮：两卡零边；不做定稿
      await installIpcGate(app)
      await openGraphEdit(win)
      await drawEdgeGesture(win, TITLES[0], TITLES[1]) // 乐观暂存（upsert 被扣——未冲刷窗保持）
      const undoBtn = win.getByTestId('lineage-undo')
      await expect(undoBtn).toBeEnabled({ timeout: 10_000 })
      expect(await edgeRow()).toBeNull() // 库零边
      expect((await g.log()).filter((e) => e.ch === 'lineage/upsert-edge')).toHaveLength(0) // 零 upsert 到达
      await undoBtn.click() // 第一次点击=接管 drain
      await expect.poll(async () => (await g.log()).filter((e) => e.ch === 'lineage/upsert-edge' && e.phase === 'receive').length, { timeout: 10_000 }).toBe(1)
      expect((await g.log()).filter((e) => e.ch === 'lineage/history-unit')).toHaveLength(0) // drain 完成前零逆请求
      await g.release()
      await expect.poll(async () => (await g.log()).filter((e) => e.ch === 'lineage/history-unit' && e.phase === 'return').length, { timeout: 15_000 }).toBe(1)
      const log = await g.log()
      const upsertRes = (log.filter((e) => e.ch === 'lineage/upsert-edge' && e.phase === 'return').at(-1)!.res as { data: Record<string, unknown> }).data
      const unitReq = (log.find((e) => e.ch === 'lineage/history-unit' && e.phase === 'receive')!.req as { changes: Array<{ id: string; after: { createdAt: string } }>; direction: string })
      const unitRes = log.find((e) => e.ch === 'lineage/history-unit' && e.phase === 'return')!.res as { ok: boolean }
      expect(unitReq.direction).toBe('undo')
      expect(unitReq.changes[0]!.id).toBe(upsertRes.id) // 同一实体
      expect(unitReq.changes[0]!.after.createdAt).toBe(upsertRes.createdAt) // 再锚后服务器时戳（非乐观）
      expect(unitRes.ok).toBe(true) // 首撤即 committed
      const unitEvts = log.filter((e) => e.ch === 'lineage/history-unit') // 首撤落定锁合约：一点击恰一请求
      expect(unitEvts.filter((e) => e.phase === 'receive')).toHaveLength(1) // receive 恰一次
      expect(unitEvts.filter((e) => e.phase === 'return')).toHaveLength(1) // return 恰一次
      await expect.poll(async () => await edgeRow(), { timeout: 10_000 }).toBeNull() // 建边被撤销
      await expect(win.getByTestId('lineage-save-error')).toHaveCount(0) // 无 stale 告警
      await expect(win.getByTestId('lineage-stale-drop')).toHaveCount(0) // 无丢弃口
      await expect(win.getByTestId('lineage-redo')).toBeEnabled()
      await win.getByTestId('lineage-redo').click() // redo 一次恢复
      await expect.poll(async () => await edgeRow(), { timeout: 10_000 }).not.toBeNull()
      const unitAll = (await g.log()).filter((e) => e.ch === 'lineage/history-unit') // redo 落定锁总计：全程恰两请求
      expect(unitAll.filter((e) => e.phase === 'receive')).toHaveLength(2) // receive 恰两次（无自动重试/补发）
      expect(unitAll.filter((e) => e.phase === 'return')).toHaveLength(2) // return 恰两次
      expect(unitAll.filter((e) => e.phase === 'receive').map((e) => (e.req as { direction: string }).direction)).toEqual(['undo', 'redo']) // 方向序列
      const row = await edgeRow()
      // 原行恢复逐字段（DB 蛇形列 ⇄ IPC 驼形字段；锚/via=JSON 串 ⇄ 数组/对象；dashed=0/1 ⇄ bool）
      expect(row?.id).toBe(upsertRes.id)
      expect(row?.from_node).toBe(upsertRes.fromNode)
      expect(row?.to_node).toBe(upsertRes.toNode)
      expect(row?.label).toBe(upsertRes.label)
      expect(row?.dashed).toBe(upsertRes.dashed === true ? 1 : 0)
      expect(row?.color).toBe(upsertRes.color)
      expect(row?.via ?? null).toBe(upsertRes.via != null ? JSON.stringify(upsertRes.via) : null)
      expect(row?.from_anchor ?? null).toBe(upsertRes.fromAnchor != null ? JSON.stringify(upsertRes.fromAnchor) : null)
      expect(row?.to_anchor ?? null).toBe(upsertRes.toAnchor != null ? JSON.stringify(upsertRes.toAnchor) : null)
      expect(row?.created_at).toBe(upsertRes.createdAt)
    } finally {
      await g.release().catch(() => undefined) // 断言失败也不占写链（幂等）
      await app.close()
    }
  })
}
