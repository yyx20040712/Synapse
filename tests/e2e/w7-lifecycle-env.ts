/**
 * W7 生命周期 e2e 公共环境基建（F-UNDOHIST-02 W7；F5 纪律单源）：隔离构建
 * launch＋每例独立 SYNAPSE_USER_DATA 的首启迁移→close→seed→launch 三步＋PDF
 * 种子＋结构双播顺序探针＋隔离桥快照冻结＋活库查态。常规档 launch 由各常规
 * spec 自持（w7-regular-env 单源）——③-B 起两档包目录均由选择协议固定布局
 * 派生（historyActiveRuntime），串行入口=scripts/run-history-e2e.mjs。
 * [T6.3-B] 逆向冻结/直发单源：删除/关页/重启前经真实桥取原顶＋真实实例＋
 * 同代真实夹 C——之后不补签；直发={...冻结, 新请求号}，generation 单源在
 * source.generation。
 */
import { expect, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createTinyPdf } from '../utils/pdf-factory'
import type { TopicHistoryReverseRequest } from '../../src/shared/history/topic-contract'
import { liveDbScript, seedLineageGraph, seedPaperRow } from './e2e-env'
import { launchSynapse } from '../utils/e2e-launch'
import { historyActiveRuntime } from '../utils/history-e2e-case'

export async function launchIsolation(userData: string): Promise<ElectronApplication> {
  // [F-TESTSYS-01 T2] 生命周期迁驻统一启动器（单源=tests/utils/e2e-launch.ts）。
  // 缺省启动不注入 rollout（W12-E3 §6.1：撤销历史恒交付）；cwd＋args:['.']、
  // 退出确认 seam 默认开、首窗显式 show 兜底＋DOMContentLoaded 等待。③-B：包
  // 目录由选择协议固定布局派生（守卫通过后才到达）。
  const active = historyActiveRuntime()
  return launchSynapse<ElectronApplication>({
    userData,
    groupPhase: active.groupPhase,
    buildDir: active.buildDir,
    waitDomContentLoaded: true
  })
}

/** F5：每阶段各自新建 SYNAPSE_USER_DATA＋独立 app 实例；首启迁移→close→seed→launch */
export async function setupStage(
  seed: (userData: string) => Promise<void>
): Promise<{ app: ElectronApplication; win: Page; userData: string }> {
  const userData = await mkdtemp(join(tmpdir(), 'synapse-w7-iso-'))
  const migrationApp = await launchIsolation(userData)
  const migrationWindow = await migrationApp.firstWindow()
  await expect(migrationWindow.getByRole('button', { name: '文献库', exact: true })).toBeVisible({ timeout: 20_000 })
  await migrationApp.close()
  await seed(userData)
  const app = await launchIsolation(userData)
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

/** [T6.3-B] 冻结信封=逆向请求减请求号；generation 单源在 source.generation。 */
export type FrozenReverse = Omit<TopicHistoryReverseRequest, 'requestId'>

/** 隔离桥冻结（T6.3-B）：破坏性操作前经真实 start/snapshot 取 direction 侧顶
 *  （undo=past LIFO 末位 / redo=future 首位）及其真实 sourceInstance，同刻
 *  folderContext(resolve) 真实夹 C；代际/课题等值与顶 scope（expectedScopeId
 *  给定时）不符即抛——删除/关页/重启后不得再取。 */
export async function freezeReverseTarget(
  win: Page,
  direction: 'undo' | 'redo',
  expectedScopeId?: string
): Promise<FrozenReverse> {
  return win.evaluate(async ({ direction, expectedScopeId }) => {
    const api = window.apiHistoryIsolation
    if (api === undefined) throw new Error('隔离桥缺失')
    const started = await api.start()
    if (!started.ok) throw new Error(started.error.message)
    const snapshot = await api.snapshot({ generation: started.data.snapshot.generation })
    if (!snapshot.ok || snapshot.data.status !== 'active') throw new Error('课题历史会话过期')
    const unit =
      direction === 'redo'
        ? snapshot.data.future[0]
        : snapshot.data.past[snapshot.data.past.length - 1]
    if (unit === undefined) throw new Error(direction === 'redo' ? 'future 顶缺失（撤销未落）' : 'past 顶缺失（撤销未落）')
    if (expectedScopeId !== undefined && unit.scopeId[0] !== expectedScopeId) throw new Error('顶单元 scope 与预期篇不符')
    const sourceInstance = unit.sourceInstance
    if (sourceInstance === undefined) throw new Error('顶单元来源实例缺席（身份未知——不得伪造）')
    const resolved = await window.api.workspaces.folderContext({
      kind: 'resolve',
      workspaceId: started.data.workspaceId
    })
    if (!resolved.ok) throw new Error(resolved.error.message)
    if (resolved.data.generation !== started.data.snapshot.generation) throw new Error('真实夹与历史会话不同代')
    if (resolved.data.workspaceId !== started.data.workspaceId) throw new Error('真实夹课题不符')
    return {
      direction,
      expectedUnitId: unit.unitId,
      expectedHistoryVersion: snapshot.data.version,
      originInstance: sourceInstance,
      source: resolved.data
    }
  }, { direction, expectedScopeId })
}

/** 隔离桥直发冻结信封（T6.3-B）：generation 单源=frozen.source.generation，
 *  请求={...frozen, requestId}——新请求号，不伪造、不事后补签。 */
export async function submitFrozenReverse(
  win: Page,
  frozen: FrozenReverse,
  requestId: number
): Promise<{ status: string; reason?: string }> {
  return win.evaluate(async ({ frozen, requestId }) => {
    const api = window.apiHistoryIsolation
    if (api === undefined) throw new Error('隔离桥缺失')
    const res = await api.submit({ generation: frozen.source.generation, request: { ...frozen, requestId } })
    if (!res.ok) throw new Error(res.error.message)
    return { status: res.data.status, reason: res.data.reason }
  }, { frozen, requestId })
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
