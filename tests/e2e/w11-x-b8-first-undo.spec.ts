/**
 * [W11-X/F-UNDOHIST-03→W12-E3 §5.2 唯一首撤] B8 首撤永久 e2e（默认启动——缺省
 * launch 不传 rollout；独立 mkdtemp=新库新 profile）。D4 裁决：旧 B8「受理未交付
 * 前点击接管 drain」与新钮态互斥，已随旧通道退役——新系统第一次可执行点击可达。
 * 真实 handler 双时点闸（W12-E3 §3.1 J 共享观测门）：空库空顶→真实画线前装
 * submit＋旧 upsert-edge/history-unit 计数→**委托前**扣真实 edge-draw（零 DB 写、
 * 零逆请求）；**提交后**扣 committed 回执交付（settled 单元对应 DB 服务器时间/ID/
 * 双锚/原线字段）。use-topic-history-toolbar 无顶禁用：两段未启用窗（未委托/
 * 已提交未回显）undo 恒禁用且零逆写请求。释放回显后第一个可执行时点、不点保存、
 * 只点一次撤销：扣逆请求核 expectedUnitId/expectedHistoryVersion/方向，恰一收一
 * 返 committed、无 stale 告警/丢弃口、DB 行消失；一次 redo 同 ID/createdAt/双锚/
 * 字段全等。全程旧通道（lineage/upsert-edge、lineage/history-unit）零请求；原有
 * 两卡可见实字、无补发；undoRollout query 恒缺席（E1② 终态）。
 */
import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchSynapse } from '../utils/e2e-launch'
import { importPdfsViaButton, openGraphEdit, drawEdgeGesture, cardLoc } from './helpers/w11-x-history-ui'
import { liveDbScript } from './e2e-env'
import {
  installTopicGate,
  releaseAllTopicGate,
  releaseTopicGate,
  topicGateSnapshot,
  topicGateTrace,
  waitForTopicGateEvent,
  type TopicGateEvent
} from './helpers/topic-submit-gate'

const TITLES = ['W11 首撤甲卡', 'W11 首撤乙卡'] as [string, string]

interface EdgeRow {
  id: string
  from_node: string
  to_node: string
  label: string | null
  dashed: number
  color: string | null
  via: string | null
  from_anchor: string | null
  to_anchor: string | null
  created_at: string
}

const edgeRow = async (userData: string): Promise<EdgeRow | null> =>
  liveDbScript(
    userData, 'get',
    'SELECT id, from_node, to_node, label, dashed, color, via, from_anchor, to_anchor, created_at FROM lineage_edges',
    []
  ) as Promise<EdgeRow | null>

/** 结算单元（renderer 权威投影 past 顶——api 具名 snapshot 全量单元）。 */
const settledTopUnit = async (win: Page): Promise<{ unitId: string; command: string; forward: Record<string, unknown> }> =>
  win.evaluate(async () => {
    const api = window.apiHistoryIsolation
    if (api === undefined) throw new Error('课题历史桥缺失')
    const started = await api.start()
    if (!started.ok) throw new Error(started.error.message)
    const generation = started.data.snapshot.generation
    const snapshot = await api.snapshot({ generation })
    if (!snapshot.ok) throw new Error(snapshot.error.message)
    if (snapshot.data.status !== 'active') throw new Error('课题历史会话过期')
    const unit = snapshot.data.past.at(-1)
    if (unit === undefined) throw new Error('past 顶缺失')
    return { unitId: unit.unitId, command: unit.command, forward: unit.forward as Record<string, unknown> }
  })

const opEvents = async (app: ElectronApplication, op: string, where?: TopicGateEvent['where']): Promise<TopicGateEvent[]> => {
  const trace = await topicGateTrace(app)
  return trace.filter((e) => e.op === op && (where === undefined || e.where === where))
}

/** 未启用窗锁：undo 恒禁用＋零逆写请求（不把尚无已交付顶的点击伪装成能接管）。 */
const expectNotExecutableWindow = async (app: ElectronApplication, win: Page): Promise<void> => {
  await expect(win.getByTestId('lineage-undo')).toBeDisabled({ timeout: 10_000 })
  expect(await opEvents(app, 'undo'), '未启用窗零逆写请求').toHaveLength(0)
}

test('W11-X B8 唯一首撤：默认启动双时点闸＋未启用窗零逆写＋首撤一次落定＋redo 全等＋query 恒缺席', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w11x-b8-default-'))
  const app = await launchSynapse<ElectronApplication>({ userData, groupPhase: 'regular', contextDefaultTimeoutMs: 60_000 })
  const win = await app.firstWindow()
  try {
    // 启动档同步核（E1② 终态）：bootstrap 不向窗口传 undoRollout——query 恒缺席
    expect(await win.evaluate(() => new URLSearchParams(window.location.search).get('undoRollout'))).toBe(null)
    // 缺省启动不向应用漏旧参数（W12-E3 §6.1）
    expect(await app.evaluate(() => process.env.SYNAPSE_UNDO_ROLLOUT)).toBeUndefined()
    await expect(win.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
    await importPdfsViaButton(app, win, userData, TITLES) // 真实导入钮：两卡零边；不做定稿
    // 真实 handler 双时点闸：委托前扣 edge-draw；提交后扣 committed 回执交付
    await installTopicGate(app, {
      holdBeforeOps: ['edge-draw'],
      holdReplyOps: ['edge-draw'],
      legacyChannels: ['lineage/upsert-edge', 'lineage/history-unit']
    })
    await openGraphEdit(win)
    await drawEdgeGesture(win, TITLES[0], TITLES[1]) // 乐观暂存（提交前闸扣住——零 DB 写）
    // ── 未启用窗一（未委托）：无顶禁用，不能逆写 ──
    await expectNotExecutableWindow(app, win)
    expect(await edgeRow(userData)).toBeNull() // 库零边（写前拒=零 DB 写）
    expect(await opEvents(app, 'edge-draw', 'receive')).toHaveLength(1) // 正向恰一预期成员
    // 委托前扣住期间旧通道零到达
    expect((await topicGateTrace(app)).filter((e) => e.ch === 'lineage/upsert-edge' && e.where === 'receive')).toHaveLength(0)
    expect((await topicGateTrace(app)).filter((e) => e.ch === 'lineage/history-unit' && e.where === 'receive')).toHaveLength(0)
    await releaseTopicGate(app, 'before:edge-draw') // 委托（真实事务提交）
    await waitForTopicGateEvent(app, 'hold-reply', 'edge-draw') // 提交后扣交付
    // ── 未启用窗二（已提交未回显）：投影未更新——仍不能逆写 ──
    await expectNotExecutableWindow(app, win)
    // DB 真实行（服务器时戳/双锚/原线字段）先落证——结算互证基准
    const rowCommitted = await edgeRow(userData)
    if (rowCommitted === null) throw new Error('提交后库行缺失：edge-draw 真实事务未落行')
    await releaseTopicGate(app, 'reply:edge-draw') // 放回执——回显落 renderer
    // 结算单元互证：past 顶=同号 edge-draw，forward 实体与 DB 行全等（服务器时间/ID/双锚/字段）
    await expect.poll(async () => (await topicGateSnapshot(app)).p.map(([, c]) => c), { timeout: 10_000 })
      .toEqual(['edge-draw'])
    const settled = await settledTopUnit(win)
    expect(settled.command).toBe('edge-draw')
    // forward 双形态容断言：renderer 投影意图形（kind=edge-draw＋edgeId 意图捕获
    // 一次）⇄main 结算态 change 形（kind=edge-create＋edge 全行含服务器 createdAt
    // ——lineage-edge-contract 逆向可执行面）。服务器时间/字段互证以结算形为准，
    // 意图形乐观时戳不入判据（DB 行＋redo 全等承载）。
    const fwd = settled.forward as Record<string, unknown>
    const edge = (fwd.edge ?? fwd) as Record<string, unknown>
    expect(String(edge.edgeId ?? edge.id)).toBe(rowCommitted.id)
    expect(edge.fromNode).toBe(rowCommitted.from_node)
    expect(edge.toNode).toBe(rowCommitted.to_node)
    expect((edge.label as string | undefined) ?? null).toBe(rowCommitted.label)
    expect(edge.dashed === true ? 1 : 0).toBe(rowCommitted.dashed)
    expect((edge.color as string | undefined) ?? null).toBe(rowCommitted.color)
    expect(JSON.stringify(edge.fromAnchor ?? null)).toBe(JSON.stringify(rowCommitted.from_anchor === null ? null : JSON.parse(rowCommitted.from_anchor)))
    expect(JSON.stringify(edge.toAnchor ?? null)).toBe(JSON.stringify(rowCommitted.to_anchor === null ? null : JSON.parse(rowCommitted.to_anchor)))
    expect(rowCommitted.created_at, '服务器时戳在行（结算互证基准）').toBeTruthy()
    if (typeof edge.createdAt === 'string') {
      expect(edge.createdAt, '结算形服务器 createdAt⇄行互证').toBe(rowCommitted.created_at)
    }
    const drawResult = await waitForTopicGateEvent(app, 'result', 'edge-draw')
    expect(drawResult.status).toBe('committed')
    // ── 第一个可执行时点：不点保存，只点一次撤销 ──
    const undoBtn = win.getByTestId('lineage-undo')
    await expect(undoBtn).toBeEnabled({ timeout: 10_000 })
    await undoBtn.click() // 只点一次
    await waitForTopicGateEvent(app, 'return', 'undo')
    const undoReq = await waitForTopicGateEvent(app, 'receive', 'undo')
    expect(undoReq.expectedUnit, '逆请求按实际信封验 ID').toBe(settled.unitId)
    expect(undoReq.expected, '逆请求按实际信封验版本').toBe(drawResult.cv)
    expect(await opEvents(app, 'undo', 'receive'), '恰一收').toHaveLength(1)
    expect(await opEvents(app, 'undo', 'return'), '恰一返').toHaveLength(1)
    const undoRes = await waitForTopicGateEvent(app, 'result', 'undo')
    expect(undoRes.status, '首撤即 committed').toBe('committed')
    expect(undoRes.reason, '无 stale/丢弃拒因').toBeUndefined()
    await expect.poll(async () => await edgeRow(userData), { timeout: 10_000 }).toBeNull() // 建边被撤销
    await expect(win.getByTestId('lineage-save-error')).toHaveCount(0) // 无 stale 告警
    await expect(win.getByTestId('lineage-stale-drop')).toHaveCount(0) // 无丢弃口
    // 原有两卡可见实字、无补发（撤销后卡仍在、零新提交）
    await expect(cardLoc(win, TITLES[0])).toBeVisible()
    await expect(cardLoc(win, TITLES[1])).toBeVisible()
    expect(await opEvents(app, 'edge-draw', 'receive')).toHaveLength(1)
    // ── 一次 redo：同 ID/createdAt/双锚/字段全等 ──
    await expect(win.getByTestId('lineage-redo')).toBeEnabled()
    await win.getByTestId('lineage-redo').click()
    await expect.poll(async () => await edgeRow(userData), { timeout: 10_000 }).not.toBeNull()
    const rowRedone = await edgeRow(userData)
    if (rowRedone === null) throw new Error('redo 后库行缺失')
    expect(rowRedone).toEqual(rowCommitted) // 全等（含 id 与 created_at）
    const allReverse = (await topicGateTrace(app)).filter((e) => (e.op === 'undo' || e.op === 'redo') && e.where === 'receive')
    expect(allReverse.map((e) => e.op)).toEqual(['undo', 'redo']) // 全程恰两逆请求（无自动重试/补发）
    // 全程两个旧通道零请求
    const legacy = (await topicGateTrace(app)).filter((e) => (e.ch === 'lineage/upsert-edge' || e.ch === 'lineage/history-unit') && e.where === 'receive')
    expect(legacy, '旧通道零到达').toHaveLength(0)
  } finally {
    await releaseAllTopicGate(app).catch(() => undefined)
    await app.close()
  }
})
