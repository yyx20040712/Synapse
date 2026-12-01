/**
 * W7d 关页生命周期测试夹具单源（真实 TabBar/reader.store/reader-close-tab ＋
 * 真实 W1 协调器/reader 适配器/真实作用域边界服务经隔离桥桩）。共用装配：
 * 桥装 scopeBoundary（同进程端口——语义与生产 IPC 装配一致）、W1 会话绑定、
 * 双篇（p-1/p-2）与真实正向提交助手。HISTORY_ISOLATION_BUILD 的模块桩由各
 * 测试文件自持（vi.mock 文件本地作用域）。
 */
import type { Mock } from 'vitest'
import { makeTab } from '../../utils/factories'
import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  db,
  repos,
  coordinator,
  type W4IsolationKnobs
} from '../../utils/w4-isolation-fixture'
import { seedPaper } from '../../utils/lineage-history-db'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { createTopicScopeBoundaryService } from '../../../src/main/services/history/topic-scope-boundary'
import { topicScopeBoundaryResSchema } from '../../../src/shared/history/topic-scope-boundary'
import { resetTopicScopeBoundaryForTests } from '../../../src/renderer/shared/history/topic-scope-boundary'
import {
  ensureTopicHistorySession,
  prepareTopicAnnotationCreate,
  submitPreparedTopicAnnotationCreate
} from '../../../src/renderer/shared/history/topic-history-client'

/** notes 桩形状（vitest Mock——由各测试文件 vi.hoisted 声明后传入）。 */
export interface NotesMocks {
  notesGet: Mock
  notesSave: Mock
}

export interface BoundaryCall {
  scopeId: string
  closedInstance: string
  generation: string
}

export let boundaryCalls: BoundaryCall[] = []
export let faultRef: { current: boolean } = { current: false }

export let root: Root | null = null
export let host: HTMLDivElement | null = null

export async function drain(turns = 40): Promise<void> {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}

export function mountTabBar(render: () => JSX.Element): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(render())
  })
}

export function closeButton(paperIdArg: string): HTMLButtonElement | null {
  return host?.querySelector<HTMLButtonElement>(`[data-tab-id="${paperIdArg}"] .rdr-tab-close`) ?? null
}

export function seedTabs(patches: Record<string, Partial<Parameters<typeof makeTab>[1]>> = {}): void {
  useReaderStore.setState({
    tabs: {
      'p-1': makeTab('p-1', { instanceId: 'inst-A', title: '甲', ...patches['p-1'] }),
      'p-2': makeTab('p-2', { instanceId: 'inst-B', title: '乙', ...patches['p-2'] })
    },
    order: ['p-1', 'p-2'],
    activeId: 'p-1'
  })
}

/** 真实 W1 正向（originInstance=tab 实例——strict 必填传输面）。 */
export async function createUnit(targetPaperId: string, instanceId: string): Promise<void> {
  const prepared = await prepareTopicAnnotationCreate({
    workspaceId: 'default',
    paperId: targetPaperId,
    originInstance: instanceId,
    annotation: {
      page: 0, kind: 'highlight', color: 'yellow', quoteText: 'W7d 引文', prefixText: '', suffixText: '',
      startOffset: 0, endOffset: 1, rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment: ''
    }
  })
  if (!prepared.done) throw new Error('prepare failed')
  const outcome = await submitPreparedTopicAnnotationCreate(prepared.prepared)
  if (!outcome.done || outcome.annotation === null) throw new Error('create failed')
  useReaderStore.getState().addAnnotation(targetPaperId, outcome.annotation)
}

export const noteResult = (paperIdArg: string, contentMd: string) => ({
  ok: true as const,
  data: { id: `n-${paperIdArg}`, paperId: paperIdArg, contentMd, createdAt: 't0', updatedAt: 't1' }
})

export async function setupLifecycleFixture(notesMocks: NotesMocks): Promise<void> {
  const submitCalls: number[] = []
  const submitCommands: string[] = []
  const knobs: W4IsolationKnobs = {
    workspaceRef: { current: 'default' },
    submitCalls: () => submitCalls,
    submitCommands: () => submitCommands,
    submitGate: () => null,
    failRequestIds: () => new Set<number>()
  }
  setupW4IsolationFixture(knobs)
  seedPaper(db, 'p-2')
  // 绑定 W1 会话（真实关页交接的 peek 前提——未绑定=零受控工作免请求）
  await ensureTopicHistorySession()
  useNotesStore.setState({ noteByPaper: {} })
  useNotesStore.getState().resetEditStateForTests()
  notesMocks.notesGet.mockReset()
  notesMocks.notesSave.mockReset()
  // 真实作用域边界服务经隔离桥桩
  boundaryCalls = []
  faultRef = { current: false }
  const service = createTopicScopeBoundaryService({
    isGenerationActive: (gen) => coordinator.getSnapshot(gen).status === 'active',
    currentWorkspaceId: () => 'default',
    isHistoryFaulted: () => faultRef.current,
    evict: (gen, cause) => coordinator.evict(gen, cause),
    markHistoryFault: () => {
      faultRef.current = true
    }
  })
  ;(window.apiHistoryIsolation as NonNullable<typeof window.apiHistoryIsolation>).scopeBoundary = async (req) => {
    boundaryCalls.push({ scopeId: req.scopeId, closedInstance: req.closedInstance, generation: req.sessionGeneration })
    return { ok: true as const, data: topicScopeBoundaryResSchema.parse(service.apply(req)) }
  }
  resetTopicScopeBoundaryForTests()
}

export async function teardownLifecycleFixture(): Promise<void> {
  act(() => {
    root?.unmount()
  })
  host?.remove()
  root = null
  host = null
  resetTopicScopeBoundaryForTests()
  teardownW4IsolationFixture()
}

export { repos, coordinator, useReaderStore, useNotesStore }
