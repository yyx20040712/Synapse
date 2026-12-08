/**
 * W7 生命周期 e2e 公共环境基建（F-UNDOHIST-02 W7；F5 纪律单源）：隔离构建
 * launch＋每例独立 SYNAPSE_USER_DATA 的首启迁移→close→seed→launch 三步＋PDF
 * 种子＋结构双播顺序探针＋隔离桥快照冻结＋活库查态。常规档 launch 由各常规
 * spec 自持（w7-regular-env 单源）——③-B 起两档包目录均由选择协议固定布局
 * 派生（historyActiveRuntime），串行入口=scripts/run-history-e2e.mjs。
 */
import { expect, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createTinyPdf } from '../utils/pdf-factory'
import { liveDbScript, seedLineageGraph, seedPaperRow } from './e2e-env'
import { launchSynapse } from '../utils/e2e-launch'
import { historyActiveRuntime } from '../utils/history-e2e-case'

export async function launchIsolation(userData: string, rollout = 'reader'): Promise<ElectronApplication> {
  // [F-TESTSYS-01 T2] 生命周期迁驻统一启动器（单源=tests/utils/e2e-launch.ts）。
  // 隔离档口径保留：cwd＋args:['.']、rollout 透传（缺省 reader）、退出确认
  // seam 默认开、首窗显式 show 兜底＋DOMContentLoaded 等待。③-B：包目录由选
  // 择协议固定布局派生（守卫通过后才到达）。
  const active = historyActiveRuntime()
  return launchSynapse<ElectronApplication>({
    userData,
    groupPhase: active.groupPhase,
    buildDir: active.buildDir,
    rollout,
    waitDomContentLoaded: true
  })
}

/** F5：每阶段各自新建 SYNAPSE_USER_DATA＋独立 app 实例；首启迁移→close→seed→launch */
export async function setupStage(
  seed: (userData: string) => Promise<void>,
  rollout = 'reader'
): Promise<{ app: ElectronApplication; win: Page; userData: string }> {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w7-iso-'))
  const migrationApp = await launchIsolation(userData, rollout)
  const migrationWindow = await migrationApp.firstWindow()
  await expect(migrationWindow.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  await migrationApp.close()
  await seed(userData)
  const app = await launchIsolation(userData, rollout)
  const win = await app.firstWindow()
  await expect(win.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  return { app, win, userData }
}

/** PDF＋papers 行种子（w6 spec seedPaperAndGraph 的 PDF 段单源）。文献归属
 *  由 seedGraph 节点种子的 assignFolder 落库（FK 序——folders 行先行，不在
 *  此直 UPDATE papers.folder_id）。 */
export async function seedPaperPdf(userData: string, paperId: string, title: string, pdfText = 'W7A TEXT'): Promise<void> {
  const bytes = createTinyPdf(pdfText)
  const sha = createHash('sha256').update(bytes).digest('hex')
  const fileRef = `${sha.slice(0, 2)}/${sha.slice(2, 4)}/${sha}.pdf`
  const abs = join(userData, 'files', ...fileRef.split('/'))
  mkdirSync(dirname(abs), { recursive: true })
  writeFileSync(abs, bytes)
  await seedPaperRow(userData, fileRef, sha, title, paperId, {})
}

/** 图种子（folders/nodes/edges 载荷直过 seed-lineage 子进程单源——载荷类型
 *  复用 seedLineageGraph 参数单源，paperId null 的主题节点不在种子面）。 */
export async function seedGraph(userData: string, payload: Parameters<typeof seedLineageGraph>[1]): Promise<void> {
  await seedLineageGraph(userData, payload)
}

/** 结构双播顺序探针（删除确认前挂订阅——断言 folders→lineage 顺序；事件面
 *  在 window.apiEvents——preload buildEvents 单源）。
 *  [F-STRUCTGATE-01 ②] 返回值=成对 disarm（既有调用方忽略返回值零改动；
 *  meta-year-month 直调 IPC 旅程在 finally 成对退订——不漏订阅到后续阶段）。 */
export async function armBroadcastRecorder(win: Page): Promise<() => Promise<void>> {
  await win.evaluate(() => {
    const w = window as unknown as Record<string, unknown>
    const order: string[] = []
    const events = (window as unknown as {
      apiEvents?: { onFoldersChanged(cb: () => void): () => void; onLineageChanged(cb: () => void): () => void }
    }).apiEvents
    if (events === undefined) throw new Error('apiEvents 桥缺失')
    w.__w7BroadcastOrder = order
    const offFolders = events.onFoldersChanged(() => order.push('folders'))
    const offLineage = events.onLineageChanged(() => order.push('lineage'))
    w.__w7BroadcastDisarm = (): void => {
      offFolders()
      offLineage()
      delete w.__w7BroadcastDisarm
    }
  })
  return async (): Promise<void> => {
    await win.evaluate(() => {
      const disarm = (window as unknown as { __w7BroadcastDisarm?: () => void }).__w7BroadcastDisarm
      if (disarm === undefined) throw new Error('双播探针未挂或已退订')
      disarm()
    })
  }
}

export async function readBroadcastOrder(win: Page): Promise<string[]> {
  return win.evaluate(() => {
    const order = (window as unknown as { __w7BroadcastOrder?: string[] }).__w7BroadcastOrder
    if (order === undefined) throw new Error('双播探针未挂')
    return order
  })
}

export interface FrozenRedo {
  generation: string
  version: number
  futureUnitId: string
}

/** 隔离桥冻结：取当前代际/版本与 redo 顶（未来侧首个单元）。 */
export async function freezeRedoTarget(win: Page): Promise<FrozenRedo> {
  return win.evaluate(async () => {
    const api = window.apiHistoryIsolation
    if (api === undefined) throw new Error('隔离桥缺失')
    const started = await api.start()
    if (!started.ok) throw new Error(started.error.message)
    const generation = started.data.snapshot.generation
    const snapshot = await api.snapshot({ generation })
    if (!snapshot.ok || snapshot.data.status !== 'active') throw new Error('课题历史会话过期')
    const unit = snapshot.data.future[0]
    if (unit === undefined) throw new Error('future 顶缺失（撤销未落）')
    return { generation, version: snapshot.data.version, futureUnitId: unit.unitId }
  })
}

/** 隔离桥直发（新 requestId——不偷业务号；返回 main 终态响应）。W7d：逆向
 *  信封 originInstance 为 strict 必填——探针直发携独立探针身份（不属于任何
 *  真实 tab 实例，不参与截止集匹配）。 */
export async function submitRedoViaBridge(win: Page, frozen: FrozenRedo, requestId: number): Promise<{ status: string; reason?: string }> {
  const request = {
    requestId,
    direction: 'redo' as const,
    expectedUnitId: frozen.futureUnitId,
    expectedHistoryVersion: frozen.version,
    originInstance: 'e2e-bridge-probe'
  }
  return win.evaluate(async (payload) => {
    const api = window.apiHistoryIsolation
    if (api === undefined) throw new Error('隔离桥缺失')
    const res = await api.submit({ generation: payload.generation, request: payload.request })
    if (!res.ok) throw new Error(res.error.message)
    return { status: res.data.status, reason: res.data.reason }
  }, { generation: frozen.generation, request })
}

export async function annotationRowsOf(userData: string, paperId: string): Promise<Array<{ id: string }>> {
  return (await liveDbScript(
    userData,
    'all',
    'SELECT id FROM annotations WHERE paper_id = ?',
    [paperId]
  )) as Array<{ id: string }>
}

export async function scalarQuery(userData: string, sql: string, params: unknown[] = []): Promise<number> {
  const row = (await liveDbScript(userData, 'get', sql, params)) as { c: number } | null
  return row === null ? 0 : row.c
}
