// @vitest-environment jsdom
/**
 * [回炉 W-B2·实验② / 设计稿 §2.3 会话身份、§8.1 步骤 1、§8.4 末段、R-remap 终态规则④]
 * remap 落库时有打开的悬浮笔记草稿——真实 LineageFloatingNotes 组件复验。
 * [W12-E3 批01b·D2 裁决落地] 旧前提「用户 add→save() 撞死夹 upsert」不可达（用户
 * add/edit=课题链，GHOST_FOLDER 询问只驻普通写队列——e3-impl-plan §5.3）。
 * [Task 4／R23] 磁盘恢复副本读写退役：待写窗改由运行期普通队列打开。本格不再经恢复
 * 载入（applyRecoverySession）植入会话与队列，也不装配恢复调度器、恢复条宿主和
 * recovery 域桩。布景＝死夹经正常加载成为活动会话→一条 recovery-replay 写语境的笔记
 * 更新排入普通队列（该语境是进程内残稿重挂进普通队列的现行来源；名称沿用，不再是
 * 磁盘恢复重放）→其后链路不变：同库真服务（floating-notes.service——GHOST_FOLDER 全库
 * 唯一发射点）＋真实文件夹生命周期（folders.service delete 级联删）→打开草稿（真实
 * 手势）→真实询问恰一次→「保存到主图」→同库落行后给幸存会话→打开的草稿经 remap ④
 * 既有 commit 入口提交→恰一次落库。
 * 标注：文件夹删除以真实 folders.service 直调承载（真实用户生命周期同链；测试不经
 * 文件夹页 UI 点达，属受控构造非用户字面路径）。世界=真库真服务夹具
 * lineage-history-stale-fixture（真 lineage.service/history-unit 已由夹具装配）。
 */
import { rig, seedNode, settle, state, stubApi, setupStaleExitFixture } from './lineage-history-stale-fixture'
import { lineageRegistry as registry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { IDLE_FLUSH_MS } from '@shared/constants'
import { LineageFloatingNotes } from '../../../src/renderer/features/lineage/LineageFloatingNotes'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { noteDraftPending, noteDraftSnapshot } from '../../../src/renderer/features/lineage/lineage-note-draft'
import { runWithNoteWriteSource } from '../../../src/renderer/features/lineage/lineage-note-draft-identity'
import { getConflictState, resolveGhostFolderDecision } from '../../../src/renderer/features/lineage/conflictResolution'
import { toAppError } from '../../../src/shared/app-error'
import { createFloatingNotesService } from '../../../src/main/services/lineage/floating-notes.service'
import { createFoldersService } from '../../../src/main/services/folders.service'
import { installFixtureFolder, rendererFixtureFolderPorts, resetFixtureFolder } from '../../utils/renderer-fixture-folder'
import { seedFolder, seedPaper } from '../../utils/lineage-history-db'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { topicHistoryResponseSchema, topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import { configureReaderHistoryBackend, setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { lineagePageMounted, lineagePageUnmounted } from '../../../src/renderer/features/lineage/lineage-page-presence'

/** 用户草稿提交=课题链唯一路由（source 'user'——runTopicNoteIntent 过页门）：
 *  本格装真协调器桥（复用夹具真库真 adapter——普通队列写与用户草稿课题链
 *  同库落行，两径实况并存），草稿经真实 floating-note-edit 单元提交。
 *  [T6.3-B] 来源门前提（公用 renderer-fixture-folder——drag-topic-world 同
 *  装配）：协调器展开 rendererFixtureFolderPorts，并经 installFixtureFolder
 *  真通道安装本例四项 ctx（requireCurrent 对照已安装 ctx——不从请求反推）；
 *  缺端口=submit 入口与任务起步两次准入按 source-missing 过早拒绝。 */
function installRealCoordinatorBridge(r: ReturnType<typeof rig>): void {
  const coordinator = createTopicHistoryCoordinator({
    domainAdapters: new Map([['lineage', createLineageTopicAdapter({ repos: r.repos, currentWorkspaceId: () => 'ws-1' })]]),
    withTransaction: <T,>(fn: () => T): T => r.repos.withTransaction(fn),
    ...rendererFixtureFolderPorts(r.repos)
  })
  const generation = coordinator.newSession('ws-1').sessionGeneration
  installFixtureFolder('ws-1', generation, MAIN)
  const snapOf = (): unknown => topicHistorySnapshotSchema.parse(coordinator.getSnapshot(generation))
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: 'ws-1', acknowledgedRequestId: coordinator.getAcknowledgedRequestId(generation)!, snapshot: snapOf() } }),
    submit: async (req: { generation: string; request: Parameters<typeof coordinator.submit>[1] }) => ({
      ok: true as const,
      data: topicHistoryResponseSchema.parse(await coordinator.submit(req.generation, req.request))
    }),
    snapshot: async (req: { generation: string }) => ({ ok: true as const, data: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(req.generation)) }),
    acknowledge: async (req: { generation: string; requestId: number }) => ({ ok: true as const, data: { ok: coordinator.acknowledgeThrough(req.generation, req.requestId) } }),
    cancel: async () => ({ ok: true as const, data: { generation, requestId: 0, status: 'cancelled' as const, currentGeneration: generation, currentVersion: 0 } })
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('ws-1')
  resetTopicHistoryClientForTests()
}

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const DOOM = 'f-doom-r'
const MAIN = '__main__'
/** 排入普通队列的待写正文（先于草稿落主图，随后被用户草稿覆盖） */
const QUEUED_TEXT = '排队待写正文'
const DRAFT_TEXT = '甲（未收口草稿）'

setupStaleExitFixture()

let notesRoot: Root | null = null
let notesHost: HTMLDivElement | null = null
let contentEl: HTMLDivElement | null = null

function mountNotes(): void {
  notesHost = document.createElement('div')
  document.body.appendChild(notesHost)
  contentEl = document.createElement('div')
  contentEl.className = 'tl-content'
  notesHost.appendChild(contentEl)
  contentEl.getBoundingClientRect = () => ({ left: 40, top: 20, right: 1040, bottom: 820, width: 1000, height: 800, x: 40, y: 20 }) as DOMRect
  Object.defineProperty(contentEl, 'offsetWidth', { value: 1000, configurable: true })
  Object.defineProperty(contentEl, 'offsetHeight', { value: 800, configurable: true })
  notesRoot = createRoot(notesHost)
  act(() => { notesRoot?.render(<LineageFloatingNotes contentRef={{ current: contentEl }} />) })
}
const noteElOf = (id: string): HTMLElement | null => document.querySelector(`.tl-note[data-note-id="${id}"]`)
const noteText = (id: string): string | null => noteElOf(id)?.querySelector('.tl-note-text')?.textContent ?? null
const openEditor = (id: string): void => {
  act(() => { noteElOf(id)!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 150, clientY: 150 })) })
}
const type = async (value: string): Promise<void> => {
  const ta = document.querySelector('.tl-note-input') as HTMLTextAreaElement | null
  if (ta === null) throw new Error('编辑会话 textarea 未挂载')
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
  await act(async () => {
    setter.call(ta, value)
    ta.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const advance = async (ms: number): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}
/** 让 store 动作起步并等到该图会话就绪（有界微任务轮转——假钟下不用定时器）。 */
async function graphReady(start: () => void, folderId: string): Promise<void> {
  await act(async () => {
    start()
    for (let i = 0; i < 40 && registry.entry(folderId)?.data.status !== 'ready'; i += 1) await settle()
  })
  expect([state().folderId, registry.entry(folderId)?.data.status], `图未在有界轮次内就绪：${folderId}`).toEqual([folderId, 'ready'])
}

afterEach(() => {
  vi.useRealTimers()
  lineagePageUnmounted()
  delete window.apiHistoryIsolation
  resetTopicHistoryClientForTests()
  resetFixtureFolder()
})

describe('remap 时有打开的草稿（真实组件×运行期普通队列——D2 首分支）', () => {
  it('普通队列写撞真实死夹：恰一次 GHOST_FOLDER 询问→保存到主图→同库落行给幸存会话→打开草稿提交恰一次落库、正文不丢、死会话移除、尾和解', async () => {
    const r = rig()
    seedFolder(r.db, DOOM, '将死夹')
    seedPaper(r.db, 'p-r', DOOM)
    seedNode(r, 'R1', 'p-r', DOOM)
    r.repos.floatingNotes.upsert({ id: 'fn-live', folderId: DOOM, x: 10, y: 10, content: '基线' })
    // 同库真服务：悬浮笔记（GHOST_FOLDER 唯一发射点）＋真实文件夹生命周期（级联删）
    const notesSvc = createFloatingNotesService({ repo: r.repos.floatingNotes, folderExists: (id) => r.repos.folders.findById(id) !== null })
    // 夹具的 lineage.service 未装配悬浮笔记回源（生产 services/index 装配 notesForGraph）——
    // 本格按真库补上 graph 的悬浮笔记读面，使正常加载带出种子笔记
    stubApi.lineage.graph.mockImplementation(async (req: { folderId: string }) => {
      try {
        return { ok: true as const, data: { ...r.write.graph(req.folderId), floatingNotes: notesSvc.notesForGraph(req.folderId) } }
      } catch (e) {
        return { ok: false as const, error: toAppError(e) }
      }
    })
    const foldersSvc = createFoldersService({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      repos: r.repos as any,
      lineagePending: () => false,
      sendFoldersChanged: () => undefined,
      sendLineageChanged: () => undefined
    })
    stubApi.lineage.upsertFloatingNote.mockImplementation(async (input: { id?: string; folderId: string; x: number; y: number; content: string }) => {
      try {
        return { ok: true as const, data: notesSvc.upsertNote(input) }
      } catch (e) {
        return { ok: false as const, error: toAppError(e) }
      }
    })
    // 用户草稿提交径：真协调器桥（真库 adapter——草稿=floating-note-edit 课题单元）
    installRealCoordinatorBridge(r)
    lineagePageMounted()
    vi.useFakeTimers()
    useLineageViewStore.setState({ mode: 'edit', tool: 'select', zoom: 1 })
    mountNotes()
    // 死夹经正常加载成为活动会话（keyed 读=夹具真链：真 lineage.service 读真库）
    await graphReady(() => state().setFolder(DOOM), DOOM)
    // 运行期待写窗：recovery-replay 写语境的笔记更新只排原队列、不入撤销栈
    act(() => {
      runWithNoteWriteSource({ source: 'recovery-replay' }, () => state().updateFloatingNote('fn-live', { content: QUEUED_TEXT }))
    })
    await act(async () => {
      await settle()
    })
    expect(state().folderId, '前提：死夹会话活动').toBe(DOOM)
    expect(state().queue, '前提：待写窗已开（普通队列在册）').toHaveLength(1)
    expect(rig().repos.folders.findById(DOOM), '前提：原文件夹存在').not.toBeNull()
    // 打开草稿（真实手势——组件自身编辑会话）
    expect(noteElOf('fn-live'), '前提：笔记行已渲染').not.toBeNull()
    openEditor('fn-live')
    await type(DRAFT_TEXT)
    expect(document.querySelector('.tl-note-input'), '前提：编辑器在场').not.toBeNull()
    expect(noteDraftPending(), '前提：未收口草稿').toBe(true)
    expect(noteDraftSnapshot()).toEqual({ noteId: 'fn-live', text: DRAFT_TEXT })
    // 真实生命周期删夹（folders.service delete——级联链全真；受控构造非用户字面路径）
    await act(async () => {
      await foldersSvc.delete({ id: DOOM })
    })
    expect(rig().repos.folders.findById(DOOM)).toBeNull()
    // 显式 IO 收口：真实写队列 drain → 真服务 GHOST_FOLDER → 三联判据 → 询问挂起（恰一次）
    let flushing: Promise<void> | null = null
    await act(async () => {
      flushing = state().save()
      await settle()
    })
    expect(getConflictState().pending, '恰一次 GHOST_FOLDER 询问（挂起、队列保留、DB 零写）').toEqual({ folderId: DOOM })
    expect(rig().repos.floatingNotes.listAll().filter((n) => n.folderId === MAIN)).toEqual([])
    resolveGhostFolderDecision('remap-main-graph')
    await act(async () => {
      await flushing
      await settle(40)
    })
    // 终态：被矫正会话离场、存活会话=主图（键与 data.folderId 唯一）
    expect(registry.entry(DOOM)).toBeUndefined()
    expect(state().folderId).toBe(MAIN)
    expect(registry.sessions().filter((e) => e.key === MAIN || e.data.folderId === MAIN)).toHaveLength(1)
    // 队列写已同库落行（fn-live 待写正文→主图行）＋草稿经 remap ④既有 commit 入口提交进存活会话
    expect(noteDraftSnapshot()).toBeNull()
    expect(noteDraftPending()).toBe(false)
    expect(document.querySelector('.tl-note-input'), '编辑器已随迁移收口').toBeNull()
    // 随后照常落库（存活会话的 idle-flush→链尾和解）：同 ID 草稿恰一次落库、正文不丢
    await advance(IDLE_FLUSH_MS + 300)
    const dbRow = rig().repos.lineageHistory.getFloatingNote('fn-live')
    expect(dbRow, '草稿正文恰一次落库（同 ID 行——待写正文被用户草稿覆盖）').not.toBeNull()
    expect(dbRow).toMatchObject({ id: 'fn-live', folderId: MAIN, content: DRAFT_TEXT })
    expect(registry.entry(MAIN)!.data.queue).toEqual([])
    expect(registry.entry(MAIN)!.data.saveStatus).toBe('clean')
    expect(registry.entry(MAIN)!.data.needsReload).toBe(false) // 尾和解已应用
    // 正文不丢：store 与渲染文本（权威和解后=库行）
    expect(state().floatingNotes.map((n) => n.id)).toEqual(['fn-live'])
    expect(state().floatingNotes[0]!.content).toBe(DRAFT_TEXT)
    expect(noteText('fn-live')).toBe(DRAFT_TEXT)
  })
})
