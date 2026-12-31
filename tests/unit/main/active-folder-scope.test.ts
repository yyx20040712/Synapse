// @vitest-environment node
/**
 * [T6.1-A] 活动夹范围服务与装配 handler（真实仓储+真实装配，工单 F-FOLDERFLOW-01）。
 *
 * describe 1（经 bootstrap 装配）：真实仓储+真实协调器+组合 handler——注册在
 * 场、首装/换夹/失效门/坏库回选与注册层负例（坏载荷零服务调用）。
 * describe 2（服务直连矩阵）：真实仓储+真实协调器，端口按 composition/
 * topic-history-assembly 的实际装配接（活读+getSnapshot 现成检查+容器活取）
 * ——首装/记忆复验/结构回退/主图缺失/改名/同代幂等/课题与装配门/同夹重选/
 * 甲乙甲过期/错归属/删除与选择先后/历史快照与确认末号不因选夹改变。
 * 范围不代表页面写权，也不是 D1 放行证明（B 段接线另行验证）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { App } from 'electron'
import type { BootstrapContext } from '../../../src/main/bootstrap'
import type * as IpcRegisterModule from '../../../src/main/ipc/register'
import { MAIN_GRAPH_ID } from '../../../src/shared/models/lineage'
import { folderContextRequestSchema, folderWorkRequestSchema, type FolderContext } from '../../../src/shared/history/folder-context'
import { createDataLayerContainer } from '../../../src/main/data-layer.container'
import { createRepos, type Repos } from '../../../src/main/db/repos'
import { createActiveFolderScope } from '../../../src/main/services/history/active-folder-scope'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createReaderTextReconcileJudge } from '../../../src/main/services/history/reader-text-reconcile-judge'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { makeChannelHandler } from '../../../src/main/ipc/register'
import { createTestDb } from '../../utils/fixtures'
import type { IpcAssemblyProbe } from '../../../src/main/bootstrap'

// ── describe 1 装配桩（w2-rework-bootstrap 同型——electron 假体、register 捕获；
// 协调器/仓储真实，坏库经真实 openDatabase 抛错） ──
const captured = vi.hoisted(() => ({ handlers: null as IpcAssemblyProbe | null }))
vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] },
  Menu: { setApplicationMenu: () => {} },
  clipboard: {},
  dialog: {},
  net: { fetch: () => {} },
  protocol: {},
  screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1024, height: 768 } }) },
  session: { defaultSession: {} },
  shell: {},
  ipcMain: { handle: vi.fn(), removeHandler: vi.fn() }
}))
vi.mock('../../../src/main/ipc/register', async (importOriginal) => {
  const actual = await importOriginal<typeof IpcRegisterModule>()
  return { ...actual, registerIpc: (handlers: IpcAssemblyProbe) => { captured.handlers = handlers } }
})
vi.mock('../../../src/main/protocol/app-file.protocol', () => ({ registerAppFileProtocol: () => {} }))
vi.mock('../../../src/main/security/csp', () => ({ applyCsp: () => {} }))
vi.mock('../../../src/main/windows/main-window', () => ({
  createMainWindow: () => ({ on: () => {}, webContents: { on: () => {} } }),
  setQuitDirty: () => {},
  setLineagePending: () => {},
  reportQuitFlushResult: () => {},
  controlWindow: () => {},
  bindWindowStateEvents: () => {},
  installQuitCloseInterception: () => {},
  getLineagePending: () => false
}))

describe('active-folder-scope（经 bootstrap 装配的 workspaces.folderContext）', () => {
  let root: string
  let context: BootstrapContext | undefined
  const handlers = () => {
    if (captured.handlers === null) throw new Error('IPC 未注册')
    return captured.handlers
  }
  const folderContext = (req: unknown) => handlers().workspaces.folderContext(req as never)

  beforeEach(() => {
    root = join(mkdtempSync(join(tmpdir(), 't6a-scope-')), 'profile')
    captured.handlers = null
    vi.stubEnv('SYNAPSE_USER_DATA', root)
  })
  afterEach(() => {
    context?.shutdown()
    context = undefined
    vi.unstubAllEnvs()
    rmSync(join(root, '..'), { recursive: true, force: true })
  })
  async function boot(): Promise<void> {
    const { bootstrap } = await import('../../../src/main/bootstrap')
    context = await bootstrap({ isPackaged: false, getPath: () => root, setPath: () => {}, getAppPath: () => root } as unknown as App)
  }
  async function switchToRealWorkspace(name: string): Promise<string> {
    const created = await handlers().workspaces.create({ name })
    await handlers().workspaces.switch({ id: created.id })
    return created.id
  }

  it('注册在场且首装核实主图（真实仓储——resolve 返回严格 C）', async () => {
    await boot()
    expect(typeof handlers().workspaces.folderContext).toBe('function')
    const c = await folderContext({ kind: 'resolve', workspaceId: 'default' })
    expect(c.workspaceId).toBe('default')
    expect(c.folderId).toBe(MAIN_GRAPH_ID)
    expect(c.folderEpoch).toBe(0)
    expect(c.generation.length).toBeGreaterThan(0)
    // 同代重核幂等（同夹重选/刷新不改序号）
    await expect(folderContext({ kind: 'resolve', workspaceId: 'default' })).resolves.toEqual(c)
    // 课题不符（真实门——请求的不是当前装配课题）
    await expect(folderContext({ kind: 'resolve', workspaceId: 'ghost' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('真实切夹推进序号；同夹重选与 resolve 不变（组合 handler 走真实库）', async () => {
    await boot()
    const ws = await switchToRealWorkspace('甲夹课题')
    const folderA = await handlers().folders.create({ name: 'A' })
    const c0 = await folderContext({ kind: 'resolve', workspaceId: ws })
    expect(c0.folderId).toBe(MAIN_GRAPH_ID)
    const c1 = await folderContext({ kind: 'select', expected: c0, targetFolderId: folderA.id })
    expect(c1).toEqual({ ...c0, folderId: folderA.id, folderEpoch: 1 })
    await expect(folderContext({ kind: 'resolve', workspaceId: ws })).resolves.toEqual(c1)
    await expect(folderContext({ kind: 'select', expected: c1, targetFolderId: folderA.id })).resolves.toEqual(c1)
  })

  it('坏库 switch 失败后 resolve 失败关闭、不改范围；回选原夹从记忆恢复', async () => {
    await boot()
    const ws = await switchToRealWorkspace('甲夹课题')
    const folderA = await handlers().folders.create({ name: 'A' })
    const c0 = await folderContext({ kind: 'resolve', workspaceId: ws })
    const c1 = await folderContext({ kind: 'select', expected: c0, targetFolderId: folderA.id })
    // 坏库课题：建目录后覆写 synapse.db 为非库文件——真实 openDatabase 抛错
    const badId = (await handlers().workspaces.create({ name: '坏库课题' })).id
    writeFileSync(join(root, 'workspaces', badId, 'synapse.db'), 'not-a-database')
    await expect(handlers().workspaces.switch({ id: badId })).rejects.toThrow()
    // 未装配：明确失败，既不改范围也不清账（installed 仍指向 A/序号 1）
    await expect(folderContext({ kind: 'resolve', workspaceId: ws })).rejects.toMatchObject({ code: 'CONFLICT' })
    // 坏库回选：同代（未换代）同课题重装成功——记忆夹复验存在即恢复
    await handlers().workspaces.switch({ id: ws })
    await expect(folderContext({ kind: 'resolve', workspaceId: ws })).resolves.toEqual(c1)
  })

  it('注册层负例：坏载荷折叠 INVALID_REQUEST 且零服务调用；合法对照只到该方法', async () => {
    await boot()
    let calls = 0
    const raw = makeChannelHandler(folderContextRequestSchema, async (req) => {
      calls += 1
      return handlers().workspaces.folderContext(req)
    })
    for (const bad of [
      { kind: 'resolve' },
      { kind: 'resolve', workspaceId: '' },
      { kind: 'resolve', workspaceId: 'default', extra: 1 },
      { kind: 'select', workspaceId: 'default' },
      { kind: 'select', expected: { workspaceId: 'default', generation: 'g', folderId: 'f', folderEpoch: -1 }, targetFolderId: 'f' },
      { kind: 'other', workspaceId: 'default' }
    ]) {
      const r = (await raw(bad)) as { ok: boolean }
      expect(r.ok, `坏载荷应拒：${JSON.stringify(bad)}`).toBe(false)
    }
    expect(calls).toBe(0)
    const ok = (await raw({ kind: 'resolve', workspaceId: 'default' })) as { ok: boolean }
    expect(ok.ok).toBe(true)
    expect(calls).toBe(1)
  })

  it('注册 workspaces.folderWork：坏载荷真解析零触达；合法只读回包且不切夹', async () => {
    await boot()
    expect(typeof handlers().workspaces.folderWork).toBe('function')
    let calls = 0
    const raw = makeChannelHandler(folderWorkRequestSchema, async (req) => { calls += 1; return handlers().workspaces.folderWork(req) })
    const badReq = { expected: { workspaceId: 'default', generation: 'g', folderId: 'f', folderEpoch: 0 } }
    for (const bad of [
      {},
      { expected: { workspaceId: 'default', generation: 'g', folderId: 'f', folderEpoch: -1 } },
      { ...badReq, target: { targetFolderId: '' } }, { ...badReq, target: { targetFolderId: 'f', paperId: '' } },
      { ...badReq, extra: 1 }
    ]) {
      const r = (await raw(bad)) as { ok: boolean }
      expect(r.ok, `坏载荷应拒：${JSON.stringify(bad)}`).toBe(false)
    }
    expect(calls).toBe(0)
    // 合法只读：回包成功且当前夹选择原样（查询不装范围、不切夹）
    const c0 = await folderContext({ kind: 'resolve', workspaceId: 'default' })
    const ok = (await raw({ expected: c0 })) as { ok: boolean }
    expect(ok.ok).toBe(true)
    expect(calls).toBe(1)
    await expect(folderContext({ kind: 'resolve', workspaceId: 'default' })).resolves.toEqual(c0)
  })
})

// ── describe 2 服务直连矩阵（端口按 composition/topic-history-assembly 实际装配接） ──

function makeScopeHarness() {
  const db = createTestDb()
  const repos: Repos = createRepos(db)
  const container = createDataLayerContainer({
    assemble: async () => ({ db, repos, fileStore: {} as never, services: {} as never })
  })
  let currentWs = '甲'
  void container.assembleInto('ws-dir')
  const coordinator = createTopicHistoryCoordinator({
    domainAdapters: new Map([
      ['reader', createReaderTopicAdapter({ repos, currentWorkspaceId: () => currentWs })],
      ['lineage', createLineageTopicAdapter({ repos, currentWorkspaceId: () => currentWs })]
    ]),
    withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn),
    reconcileJudge: createReaderTextReconcileJudge(),
    // [T6.2-D1] 工作事实读口按实际仓储活取（与组合根同型；不装范围）
    folderHistoryReads: {
      folderIdOfPaper: (paperId) => repos.papers.folderIdOf(paperId),
      findFolder: (folderId) => repos.folders.findById(folderId),
      findAnnotation: (annotationId) => repos.annotations.findById(annotationId),
      findNoteByPaper: (paperId) => repos.notes.findByPaper(paperId)
    }
  })
  let boundWs: string | null = null
  let generation: string | null = null
  const scope = createActiveFolderScope({
    currentWorkspaceId: () => currentWs,
    boundWorkspaceId: () => boundWs,
    generation: () => generation,
    isGenerationActive: (g) => coordinator.getSnapshot(g).status === 'active',
    isAssembled: () => container.isAssembled(),
    findFolder: (folderId) => repos.folders.findById(folderId),
    folderIdOfPaper: (paperId) => repos.papers.folderIdOf(paperId),
    // [T6.2-D1] 组合根同型闭包：已绑定协调器的只读事实口（缺失=关门）
    readFolderHistory: (source) => coordinator.readFolderHistory(source)
  })
  return {
    scope,
    repos,
    db,
    container,
    coordinator,
    attach(): void {
      boundWs = currentWs
      generation = coordinator.newSession(currentWs).sessionGeneration
    },
    /** 与 bootstrap 装配序一致：currentWorkspaceId 先行、rotateGeneration 跟进 */
    switchTo(ws: string): void {
      currentWs = ws
      if (coordinator !== null && ws !== boundWs) {
        generation = coordinator.newSession(ws).sessionGeneration
        boundWs = ws
      }
    },
    makeFolder(name: string) {
      return repos.folders.create(name)
    },
    insertPaper(id: string, folderId: string): void {
      const now = new Date().toISOString()
      repos.papers.insert({
        id, file_ref: `${id}.pdf`, sha256: `sha-${id}`, title: id, authors_json: '[]', year: 2024,
        venue: '', doi: null, arxiv_id: null, abstract: '', source: 'local', enrich_status: 'pending',
        added_at: now, updated_at: now, last_read_page: 0
      })
      repos.papers.setFolderId(id, folderId)
    },
    resolve(ws: string) {
      return scope.handle({ kind: 'resolve', workspaceId: ws })
    },
    select(expected: FolderContext, targetFolderId: string, paperId?: string) {
      return scope.handle({
        kind: 'select',
        expected,
        targetFolderId,
        ...(paperId === undefined ? {} : { paperId })
      })
    }
  }
}

type Harness = ReturnType<typeof makeScopeHarness>

describe('active-folder-scope（真实仓储矩阵）', () => {
  let h: Harness
  beforeEach(() => {
    h = makeScopeHarness()
    h.attach()
  })

  it('首装无记忆回主图（序号 0）；课题不符与未绑定门拒绝', async () => {
    const c0 = await h.resolve('甲')
    expect(c0).toMatchObject({ workspaceId: '甲', folderId: MAIN_GRAPH_ID, folderEpoch: 0 })
    // 课题不符：NOT_FOUND，范围不动
    await expect(h.resolve('乙')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(h.select({ ...c0, workspaceId: '乙' }, MAIN_GRAPH_ID)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    // 未绑定门：attach 前一律拒绝（借新 harness——构造即用即拒）
    const fresh = makeScopeHarness()
    await expect(fresh.resolve('甲')).rejects.toMatchObject({ code: 'CONFLICT' })
    h.switchTo('乙')
    h.attach()
    await expect(h.resolve('乙')).resolves.toMatchObject({ workspaceId: '乙', folderEpoch: 0 })
    // 未装配：CONFLICT（container 关闭——坏库/未就绪不读库；门先于一切判定）
    h.container.closeCurrent()
    await expect(h.resolve('乙')).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(h.select({ ...c0, workspaceId: '乙' }, MAIN_GRAPH_ID)).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  it('有效非首夹：切库往返后按课题记忆恢复（每课题各自记忆）', async () => {
    const folderA = h.makeFolder('A')
    const c0 = await h.resolve('甲')
    const c1 = await h.select(c0, folderA.id)
    expect(c1.folderEpoch).toBe(1)
    h.switchTo('乙')
    const e0 = await h.resolve('乙')
    expect(e0.folderId).toBe(MAIN_GRAPH_ID)
    const folderB = h.makeFolder('B')
    await h.select(e0, folderB.id)
    h.switchTo('甲')
    // 甲的新代首装：记忆夹 A 复验存在即用（序号从 0 起）
    await expect(h.resolve('甲')).resolves.toMatchObject({ folderId: folderA.id, folderEpoch: 0 })
    h.switchTo('乙')
    // 乙的新代首装：乙自己的记忆夹 B（不被甲的记忆覆盖）
    await expect(h.resolve('乙')).resolves.toMatchObject({ folderId: folderB.id, folderEpoch: 0 })
  })

  it('已绑定夹丢失=结构回退一次加一；重复通知不再加；主图也缺失保留失效事实', async () => {
    const folderA = h.makeFolder('A')
    const c0 = await h.resolve('甲')
    await h.select(c0, folderA.id)
    h.repos.folders.remove(folderA.id)
    // 结构回退：主图已核实才退；真实切夹(0→1)与回退各加一→2；重复通知不再加
    const back = await h.resolve('甲')
    expect(back).toMatchObject({ folderId: MAIN_GRAPH_ID, folderEpoch: 2 })
    await expect(h.resolve('甲')).resolves.toEqual(back)
    // 主图也缺失：报错保留失效事实（installed 不动）；恢复主图行后原值复用、不加一
    h.repos.folders.remove(MAIN_GRAPH_ID)
    await expect(h.resolve('甲')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    h.db.prepare('INSERT INTO collections (id, name, position) VALUES (?, ?, ?)').run(MAIN_GRAPH_ID, '主图', 0)
    await expect(h.resolve('甲')).resolves.toEqual(back)
  })

  it('核夹读取异常不等于文件夹已删除，重试仍恢复原夹与原序号', async () => {
    const target = h.makeFolder('预测')
    const active = await h.select(await h.resolve('甲'), target.id)
    const fault = new Error('目录读取失败')
    const read = vi.spyOn(h.repos.folders, 'findById').mockImplementationOnce(() => { throw fault })
    try {
      await expect(h.resolve('甲')).rejects.toBe(fault)
      expect(read.mock.calls.map(([id]) => id)).toEqual([target.id])
    } finally {
      read.mockRestore()
    }
    await expect(h.resolve('甲')).resolves.toEqual(active)
  })

  it('文献归属读取异常不提交选择，恢复后原序号仍能定位该篇', async () => {
    const target = h.makeFolder('溯源')
    h.insertPaper('p-1', target.id)
    const active = await h.resolve('甲')
    const fault = new Error('文献归属读取失败')
    const read = vi.spyOn(h.repos.papers, 'folderIdOf').mockImplementationOnce(() => { throw fault })
    try {
      await expect(h.select(active, target.id, 'p-1')).rejects.toBe(fault)
    } finally {
      read.mockRestore()
    }
    await expect(h.resolve('甲')).resolves.toEqual(active)
    await expect(h.select(active, target.id, 'p-1')).resolves.toEqual({ ...active, folderId: target.id, folderEpoch: 1 })
  })

  it('改名与同代重载不变（resolve 幂等、C 不含名）', async () => {
    const folderA = h.makeFolder('A')
    const c0 = await h.resolve('甲')
    const c1 = await h.select(c0, folderA.id)
    h.repos.folders.rename(folderA.id, 'A2')
    await expect(h.resolve('甲')).resolves.toEqual(c1)
    await expect(h.resolve('甲')).resolves.toEqual(c1)
  })

  it('同夹重选不定稿不改序号；甲乙甲后旧 expected 全拒绝、新序号可用', async () => {
    const folderA = h.makeFolder('A')
    const folderB = h.makeFolder('B')
    const c0 = await h.resolve('甲')
    const c1 = await h.select(c0, folderA.id)
    const again = await h.select(c1, folderA.id)
    expect(again).toEqual(c1)
    const c2 = await h.select(c1, folderB.id)
    expect(c2.folderEpoch).toBe(2)
    const c3 = await h.select(c2, folderA.id)
    expect(c3.folderEpoch).toBe(3)
    // 旧意图（epoch 0/1）不可复用——错序号拒绝且零状态变化
    await expect(h.select(c0, folderB.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(h.select(c1, folderA.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(h.resolve('甲')).resolves.toEqual(c3)
    // 换代后旧代 expected 拒绝（错代）
    h.switchTo('乙')
    h.switchTo('甲')
    await expect(h.select(c3, folderB.id)).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  it('带篇定位：实际归属不符/篇缺席拒绝且零状态变化', async () => {
    const folderA = h.makeFolder('A')
    const folderB = h.makeFolder('B')
    const c0 = await h.resolve('甲')
    const c1 = await h.select(c0, folderA.id)
    h.insertPaper('p-1', folderA.id)
    await expect(h.select(c1, folderB.id, 'p-1')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(h.select(c1, folderA.id, 'ghost')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    // 两次拒绝零状态变化：同 expected 无篇选择仍成功
    await expect(h.select(c1, folderB.id)).resolves.toMatchObject({ folderId: folderB.id, folderEpoch: 2 })
  })

  it('删除与选择两种先后：目标丢失拒、来源消失拒另走 resolve、回退加一', async () => {
    const folderA = h.makeFolder('A')
    const folderB = h.makeFolder('B')
    const c0 = await h.resolve('甲')
    // 先删后选：目标丢失拒绝，原夹仍可进
    h.repos.folders.remove(folderB.id)
    await expect(h.select(c0, folderB.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    const c1 = await h.select(c0, folderA.id)
    expect(c1.folderEpoch).toBe(1)
    // 先选后删（来源消失）：选择拒绝、resolve 结构回退加一
    h.repos.folders.remove(folderA.id)
    await expect(h.select(c1, folderB.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(h.resolve('甲')).resolves.toMatchObject({ folderId: MAIN_GRAPH_ID, folderEpoch: 2 })
  })

  it('选夹零历史变化：快照、确认末号与库内计数不因选夹改变', async () => {
    const folderA = h.makeFolder('A')
    h.insertPaper('p-1', folderA.id)
    const c0 = await h.resolve('甲')
    const gen = c0.generation
    const snapshotBefore = h.coordinator.getSnapshot(gen)
    const ackBefore = h.coordinator.getAcknowledgedRequestId(gen)
    const countsBefore = h.repos.folders.listWithCounts().map((f) => f.paperCount)
    await h.select(c0, folderA.id)
    await h.select({ ...c0, folderId: folderA.id, folderEpoch: 1 }, MAIN_GRAPH_ID)
    await h.resolve('甲')
    expect(h.coordinator.getSnapshot(gen)).toEqual(snapshotBefore)
    expect(h.coordinator.getAcknowledgedRequestId(gen)).toBe(ackBefore)
    expect(h.repos.folders.listWithCounts().map((f) => f.paperCount)).toEqual(countsBefore)
  })

  it('首次核夹及切夹回包均可作为下一次选择的严格来源条件', async () => {
    const folderA = h.makeFolder('A')
    const c0 = await h.resolve('甲')
    const c1 = await h.select(c0, folderA.id)
    for (const c of [c0, c1]) {
      expect(folderContextRequestSchema.safeParse({ kind: 'select', expected: c, targetFolderId: folderA.id }).success)
        .toBe(true)
    }
  })

})
