// @vitest-environment jsdom
/** W2 提交结果未知时从真实选区入口重试同一冻结请求。 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
// [Task 8 / A] Toast 桩须先于被测模块注册（选区层失败提示的观察点）
import { toastSpy } from '../../utils/api-client-mock'
import { makeTab, mkItem, mkText, seedRegistry } from '../../utils/factories'
import { stubElementRects, stubRangeGBCR, type StubBox } from '../../utils/geometry'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../../../src/main/db/connection'
import { migrate } from '../../../src/main/db/migrate'
import { createRepos } from '../../../src/main/db/repos'
import { seedPaper } from '../../utils/lineage-history-db'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { topicHistorySnapshotSchema, topicHistoryResponseSchema } from '../../../src/shared/history/topic-isolation-surface'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
let directory: string
let releaseReaderEntry: () => void
let db: ReturnType<typeof openDatabase>
let repos: ReturnType<typeof createRepos>
let coordinator: ReturnType<typeof createTopicHistoryCoordinator>
let generation: string
const requests: number[] = []
import { SelectionLayer } from '../../../src/renderer/features/reader/interact/SelectionLayer'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { readFolderPaperWrites, type FolderPaperWrites } from '../../../src/renderer/features/reader/state/folder-paper-writes'
import { useFolderPaperWrites } from '../../../src/renderer/features/reader/state/use-folder-paper-writes'
import { SELECTION_CREATE_PENDING } from '../../../src/renderer/features/reader/interact/selection-isolation-save'
import { bindHistoryReader } from './reader-entry-fixture'
import {
  configureReaderHistoryBackend,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
// [W11-T] W2 受控对象退役：逆向经 H=runGlobalHistorySurface（真实钮/键同一生产
// 入场槽）。正例身份种子统一为同一原 tab 身份（tab-old）；生产门 sourceInstance
// 不符=零号零派发负例保留在本件末尾（不松生产门）。
import { runGlobalHistorySurface, resetGlobalHistorySurfaceForTests } from '../../../src/renderer/app/topic-history/global-history-surface'
import { resetGlobalHistoryCommandForTests } from '../../../src/renderer/app/topic-history/global-history-command'
import { resetReaderReverseForTests } from '../../../src/renderer/features/reader/state/topic-reader-reverse'
// [T6.3-B 旧合约接线] 局部真实主端两半（renderer 安装＋主端四字段核实/live repos）。
import { resetFixtureFolder, installFixtureFolder, rendererFixtureFolderPorts } from '../../utils/renderer-fixture-folder'

let root: Root | null = null
let host: HTMLDivElement | null = null
let rangeStub: { restore(): void } | null = null
/** [Task 8 / A] 投影探针的根（挂载后不重复渲染——读到的都是上次渲染值，更新只来自订阅） */
let probeRoot: Root | null = null
let projection: FolderPaperWrites = { state: 'saved', issues: [] }

async function mountSelection(): Promise<() => Promise<void>> {
  const page = document.createElement('div')
  page.setAttribute('data-page-root', '1')
  page.innerHTML = '<div class="textLayer"><span>success selection alpha</span></div>'
  document.body.appendChild(page)
  const rects = new Map<Element, StubBox>()
  rects.set(page, { x: 0, y: 0, width: 600, height: 800 })
  rects.set(page.querySelector('.textLayer')!, { x: 0, y: 0, width: 600, height: 800 })
  stubElementRects(rects)
  rangeStub = stubRangeGBCR(() => ({ x: 10, y: 60, width: 200, height: 20 }))
  seedRegistry(1, mkText([mkItem('success selection alpha', 72, 700)]))
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(createElement(SelectionLayer, {
      pageRoot: page,
      paperId: 'p-1',
      page: 0,
      onSaved: (annotation) => useReaderStore.getState().addAnnotation('p-1', annotation)
    }))
  })
  const textNode = page.querySelector('span')!.firstChild!
  const range = document.createRange()
  range.setStart(textNode, 0)
  range.setEnd(textNode, 4)
  window.getSelection()?.removeAllRanges()
  window.getSelection()?.addRange(range)
  await act(async () => {
    document.dispatchEvent(new Event('selectionchange'))
    await new Promise((resolve) => setTimeout(resolve, 220))
  })
  const toolbar = host.querySelector('[data-testid="selection-toolbar"]')
  if (toolbar === null) throw new Error('selection-toolbar 未挂载')
  const button = Array.from(toolbar.querySelectorAll('button')).find((item) => item.textContent === '高亮')
  if (button === undefined) throw new Error('高亮钮缺失')
  return async () => {
    await act(async () => {
      button.click()
      await Promise.resolve()
    })
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  directory = mkdtempSync(join(tmpdir(), 'w2-selection-'))
  db = openDatabase(join(directory, 'test.db')); migrate(db); seedPaper(db, 'p-1')
  repos = createRepos(db)
  coordinator = createTopicHistoryCoordinator({ processEpoch: 'selection', domainAdapters: new Map([['reader', createReaderTopicAdapter({ repos, currentWorkspaceId: () => 'default' })]]), withTransaction: fn => repos.withTransaction(fn), ...rendererFixtureFolderPorts(repos) })
  generation = coordinator.newSession('default').sessionGeneration
  releaseReaderEntry = bindHistoryReader(db, generation, '__main__')
  resetTopicHistoryClientForTests(); requests.length = 0
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true, data: { workspaceId: 'default', acknowledgedRequestId: coordinator.getAcknowledgedRequestId(generation)!, snapshot: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(generation)) } }),
    submit: async req => {
      requests.push(req.request.requestId)
      const response = await coordinator.submit(req.generation, req.request)
      if (requests.length === 1) throw new Error('lost submit response')
      return { ok: true, data: topicHistoryResponseSchema.parse(response) }
    },
    snapshot: async req => ({ ok: true, data: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(req.generation)) }),
    acknowledge: async req => ({ ok: true, data: { ok: coordinator.acknowledgeThrough(req.generation, req.requestId) } }),
    cancel: async () => ({ ok: true as const, data: { generation: 'g', requestId: 1, status: 'cancelled' as const, currentGeneration: 'g', currentVersion: 0 } }),
  }
  resetTabLanes()
  resetReaderHistoryBackendForTests()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  installFixtureFolder('default', generation, '__main__')
  useReaderStore.setState({
    tabs: { 'p-1': makeTab('p-1', { folderId: '__main__', instanceId: 'tab-old' }) },
    order: ['p-1'],
    activeId: 'p-1'
  })
  document.body.innerHTML = ''
})

afterEach(() => {
  act(() => { root?.unmount() })
  act(() => { probeRoot?.unmount() })
  probeRoot = null
  root = null
  releaseReaderEntry()
  db.close(); rmSync(directory, { recursive: true, force: true }); delete window.apiHistoryIsolation; resetTopicHistoryClientForTests()
  host?.remove()
  host = null
  document.body.innerHTML = ''
  window.getSelection()?.removeAllRanges()
  rangeStub?.restore()
  rangeStub = null
  resetTabLanes()
  resetReaderHistoryBackendForTests()
  resetFixtureFolder()
  resetReaderReverseForTests()
  resetGlobalHistorySurfaceForTests()
  resetGlobalHistoryCommandForTests()
})


it('提交响应丢失后真实选区复用请求且 SQLite 单写', async () => {
  const highlight = await mountSelection()
  await highlight()
  expect(repos.annotations.countByPaper('p-1')).toBe(1)
  await highlight()
  expect(requests).toEqual([1, 1])
  expect(repos.annotations.countByPaper('p-1')).toBe(1)
  expect(coordinator.getSnapshot(generation).version).toBe(1)
  expect(useReaderStore.getState().tabs['p-1']!.annotations).toHaveLength(1)
})

it('已撤销后原号新增重试完成选区收尾但不复活批注', async () => {
  const highlight = await mountSelection()
  await highlight()
  expect(await runGlobalHistorySurface('undo')).toBe(true)
  await highlight()
  expect(requests).toEqual([1, 2, 1])
  expect(repos.annotations.countByPaper('p-1')).toBe(0)
  expect(coordinator.getSnapshot(generation).version).toBe(2)
  expect(useReaderStore.getState().tabs['p-1']!.annotations).toHaveLength(0)
  expect(host!.querySelector('[data-testid="selection-toolbar"]')).toBeNull()
  const node = document.querySelector('.textLayer span')!.firstChild!
  const range = document.createRange()
  range.setStart(node, 0); range.setEnd(node, 4)
  window.getSelection()?.addRange(range)
  await act(async () => {
    document.dispatchEvent(new Event('selectionchange'))
    await new Promise(resolve => setTimeout(resolve, 220))
  })
  expect(host!.querySelector('[data-testid="selection-toolbar"]')?.textContent).toContain('高亮')
})

it('逆向提交回执丢失后同实例同方向重试只删除原目标', async () => {
  const client = await import('../../../src/renderer/shared/history/topic-history-client')
  const submit = window.apiHistoryIsolation!.submit
  window.apiHistoryIsolation!.submit = async req => {
    if (req.request.requestId === 1 && requests.length === 0) requests.push(0)
    const result = await submit(req)
    if (req.request.requestId === 3 && requests.filter(id => id === 3).length === 1) throw new Error('lost undo')
    return result
  }
  for (let index = 0; index < 2; index++) {
    const prepared = await client.prepareTopicAnnotationCreate({ workspaceId: 'default', paperId: 'p-1', originInstance: 'tab-old', annotation: { page: 0, kind: 'highlight', color: 'yellow', quoteText: 'visible', prefixText: '', suffixText: '', startOffset: 0, endOffset: 1, rects: [], comment: '' } })
    if (!prepared.done) throw new Error('prepare')
    const result = await client.submitPreparedTopicAnnotationCreate(prepared.prepared)
    if (result.done && result.annotation !== null) useReaderStore.getState().addAnnotation('p-1', result.annotation)
  }
  const survivor = repos.annotations.listByPaper('p-1')[0]!.id
  await expect(runGlobalHistorySurface('undo')).rejects.toThrow('lost undo')
  expect(await runGlobalHistorySurface('undo')).toBe(true)
  expect(requests.filter(id => id !== 0)).toEqual([1, 2, 3, 3])
  expect(repos.annotations.listByPaper('p-1').map(row => row.id)).toEqual([survivor])
  expect(coordinator.getSnapshot(generation).version).toBe(3)
  expect(useReaderStore.getState().tabs['p-1']!.annotations.map(row => row.id)).toEqual([survivor])
})

it('重叠逆向共享入口且丢失回执后仅重试原目标', async () => {
  const client = await import('../../../src/renderer/shared/history/topic-history-client')
  const submit = window.apiHistoryIsolation!.submit
  window.apiHistoryIsolation!.submit = async req => {
    if (req.request.requestId === 1 && requests.length === 0) requests.push(0)
    const result = await submit(req)
    if (req.request.requestId === 3 && requests.filter(id => id === 3).length === 1) throw new Error('lost undo')
    return result
  }
  for (let index = 0; index < 2; index++) {
    const prepared = await client.prepareTopicAnnotationCreate({ workspaceId: 'default', paperId: 'p-1', originInstance: 'tab-old', annotation: { page: 0, kind: 'highlight', color: 'yellow', quoteText: 'visible', prefixText: '', suffixText: '', startOffset: 0, endOffset: 1, rects: [], comment: '' } })
    if (!prepared.done) throw new Error('prepare')
    const result = await client.submitPreparedTopicAnnotationCreate(prepared.prepared)
    if (result.done && result.annotation !== null) useReaderStore.getState().addAnnotation('p-1', result.annotation)
  }
  const survivor = repos.annotations.listByPaper('p-1')[0]!.id
  const results = await Promise.allSettled([runGlobalHistorySurface('undo'), runGlobalHistorySurface('undo')])
  expect(results.map(result => result.status)).toEqual(['rejected', 'rejected'])
  expect(await runGlobalHistorySurface('undo')).toBe(true)
  expect(requests.filter(id => id !== 0)).toEqual([1, 2, 3, 3])
  expect(repos.annotations.listByPaper('p-1').map(row => row.id)).toEqual([survivor])
  expect(coordinator.getSnapshot(generation).version).toBe(3)
  expect(useReaderStore.getState().tabs['p-1']!.annotations.map(row => row.id)).toEqual([survivor])
})

it('撤销重做后原新增重试不重复追加已显示的新 UUID', async () => {
  const highlight = await mountSelection()
  await highlight()
  const originalId = repos.annotations.listByPaper('p-1')[0]!.id
  expect(await runGlobalHistorySurface('undo')).toBe(true)
  expect(await runGlobalHistorySurface('redo')).toBe(true)
  const rebuiltId = repos.annotations.listByPaper('p-1')[0]!.id
  expect(rebuiltId).not.toBe(originalId)
  await highlight()
  expect(requests).toEqual([1, 2, 3, 1])
  expect(repos.annotations.listByPaper('p-1').map(row => row.id)).toEqual([rebuiltId])
  expect(coordinator.getSnapshot(generation).version).toBe(3)
  expect(useReaderStore.getState().tabs['p-1']!.annotations.map(row => row.id)).toEqual([rebuiltId])
  expect(host!.querySelector('[data-testid="selection-toolbar"]')).toBeNull()
})

it('源实例与原 tab 身份不符：生产门零派发零号零写（负例不松门）', async () => {
  const client = await import('../../../src/renderer/shared/history/topic-history-client')
  const prepared = await client.prepareTopicAnnotationCreate({ workspaceId: 'default', paperId: 'p-1', originInstance: 'tab-foreign', annotation: { page: 0, kind: 'highlight', color: 'yellow', quoteText: 'foreign', prefixText: '', suffixText: '', startOffset: 0, endOffset: 1, rects: [], comment: '' } })
  if (!prepared.done) throw new Error('prepare failed')
  // 夹具首发恒丢回执：同号重试（原号原载荷核账形态）后共享终态成功
  try { await client.submitPreparedTopicAnnotationCreate(prepared.prepared) } catch { /* lost submit response */ }
  expect(await client.submitPreparedTopicAnnotationCreate(prepared.prepared)).toMatchObject({ done: true })
  const committed = requests.filter(id => id !== 0)
  expect(committed).toEqual([1, 1]) // 首发丢回执＋同号重试（恰两笔同号，零其他号）
  // H 入口读顶后按 sourceInstance≠起步 tab 实例拒绝：零逆向号、零业务写
  expect(await runGlobalHistorySurface('undo')).toBe(false)
  expect(requests.filter(id => id !== 0)).toEqual([1, 1]) // 零逆向号零派发
  expect(repos.annotations.countByPaper('p-1')).toBe(1)
  expect(coordinator.getSnapshot(generation).version).toBe(1)
})

// ── [Task 8 / A] 文件夹写投影对选区创建与逆向的只读反馈（R21）：上面各用例的写行为义务不变，此处只追加观察点 ──
const FOLDER = '__main__'
/** 当前夹投影的问题行（篇、标题、原因、档位） */
const writeIssues = (): string[][] =>
  readFolderPaperWrites(FOLDER).issues.map((issue) => [issue.paperId, issue.title, issue.message, issue.state])
function Probe(): null {
  projection = useFolderPaperWrites(FOLDER)
  return null
}
function mountProbe(): void {
  if (probeRoot === null) probeRoot = createRoot(document.createElement('div'))
  act(() => { probeRoot!.render(<Probe />) })
}
/** act 内排空：让订阅更新完成渲染后返回 */
async function drainProbe(): Promise<void> {
  await act(async () => { for (let i = 0; i < 400; i += 1) await Promise.resolve() })
}
/** 桥包装：第一笔创建不丢回执（requests 先垫占位）；lostUndo=撤销（请求 3）的首个回执丢失 */
function wrapBridge(lostUndo: boolean): void {
  const bridge = window.apiHistoryIsolation!
  const submit = bridge.submit.bind(bridge)
  window.apiHistoryIsolation = {
    ...bridge,
    submit: async req => {
      if (req.request.requestId === 1 && requests.length === 0) requests.push(0)
      const result = await submit(req)
      if (lostUndo && req.request.requestId === 3 && requests.filter(id => id === 3).length === 1) throw new Error('lost undo')
      return result
    }
  }
}
/** 用原 tab 身份建两条批注（须先 wrapBridge——夹具首发恒丢回执） */
async function seedTwoAnnotations(): Promise<void> {
  const client = await import('../../../src/renderer/shared/history/topic-history-client')
  for (let index = 0; index < 2; index++) {
    const prepared = await client.prepareTopicAnnotationCreate({ workspaceId: 'default', paperId: 'p-1', originInstance: 'tab-old', annotation: { page: 0, kind: 'highlight', color: 'yellow', quoteText: 'visible', prefixText: '', suffixText: '', startOffset: 0, endOffset: 1, rects: [], comment: '' } })
    if (!prepared.done) throw new Error('prepare')
    const result = await client.submitPreparedTopicAnnotationCreate(prepared.prepared)
    if (result.done && result.annotation !== null) useReaderStore.getState().addAnnotation('p-1', result.annotation)
  }
}

it('选区高亮提交后丢回执：结果待确认（不是保存失败）；同号核账成功后回到已保存', async () => {
  const highlight = await mountSelection()
  mountProbe()
  await highlight()
  // 既有事实：主端已提交、界面未回显；选区层按失败置脏并保留原号
  expect(repos.annotations.countByPaper('p-1')).toBe(1)
  expect(useReaderStore.getState().tabs['p-1']!.annotations).toHaveLength(0)
  expect(useReaderStore.getState().tabs['p-1']!.dirty).toBe(true)
  expect(readFolderPaperWrites(FOLDER).state).toBe('unknown')
  expect(writeIssues()).toEqual([['p-1', 'p-1', SELECTION_CREATE_PENDING, 'unknown']])
  // 选区层提示：按结果待确认并指明原动作（与投影对同一原件同一条文字），不再报保存失败
  expect(toastSpy).toHaveBeenCalledWith(SELECTION_CREATE_PENDING, 'error')
  expect(toastSpy).not.toHaveBeenCalledWith('标注保存失败', 'error')
  // 订阅：未决出现后探针随之更新（没有重新渲染探针）
  await drainProbe()
  expect(projection.state).toBe('unknown')
  // 用户重做同一选区高亮：复用原号核账，落定后清脏
  await highlight()
  expect(requests).toEqual([1, 1])
  expect(useReaderStore.getState().tabs['p-1']!.dirty).toBe(false)
  expect(readFolderPaperWrites(FOLDER).state).toBe('saved')
  expect(writeIssues()).toEqual([])
  await drainProbe()
  expect(projection.state).toBe('saved')
})

it('选区高亮准备被拒：失败，不并入待确认', async () => {
  const highlight = await mountSelection()
  // 已核活动夹缺席：取号前拒绝（零提交），原号不保留
  resetFixtureFolder()
  await highlight()
  expect(requests).toEqual([])
  expect(useReaderStore.getState().tabs['p-1']!.dirty).toBe(true)
  expect(readFolderPaperWrites(FOLDER).state).toBe('failed')
  expect(writeIssues()).toEqual([['p-1', 'p-1', '标注写失败', 'failed']])
  // 明确失败沿用原失败提示，不显示待确认
  expect(toastSpy).toHaveBeenCalledTimes(1)
  expect(toastSpy).not.toHaveBeenCalledWith(SELECTION_CREATE_PENDING, 'error')
})

it('选区高亮提交在途为保存中（订阅送达），落定后回到已保存', async () => {
  const highlight = await mountSelection()
  mountProbe()
  const bridge = window.apiHistoryIsolation!
  let release: (() => void) | null = null
  window.apiHistoryIsolation = {
    ...bridge,
    submit: async req => {
      requests.push(req.request.requestId)
      const response = await coordinator.submit(req.generation, req.request)
      await new Promise<void>((resolve) => { release = resolve })
      return { ok: true, data: topicHistoryResponseSchema.parse(response) }
    }
  }
  const saving = highlight()
  for (let i = 0; i < 20000 && release === null; i += 1) await Promise.resolve()
  expect(release, '选区高亮提交未到达桥').not.toBeNull()
  await drainProbe()
  expect(readFolderPaperWrites(FOLDER).state).toBe('saving')
  expect(projection.state).toBe('saving')
  release!()
  await saving
  await drainProbe()
  expect(repos.annotations.countByPaper('p-1')).toBe(1)
  expect(useReaderStore.getState().tabs['p-1']!.annotations).toHaveLength(1)
  expect(readFolderPaperWrites(FOLDER).state).toBe('saved')
  expect(projection.state).toBe('saved')
})

it('撤销回执丢失：结果待确认；同向重试按原号核账后回到已保存', async () => {
  wrapBridge(true)
  await seedTwoAnnotations()
  mountProbe()
  expect(projection.state).toBe('saved')
  await expect(runGlobalHistorySurface('undo')).rejects.toThrow('lost undo')
  // 既有事实：逆向已派发、回执未知，冻结请求保留待原号核账；不置脏
  expect(useReaderStore.getState().tabs['p-1']!.dirty).toBe(false)
  expect(readFolderPaperWrites(FOLDER).state).toBe('unknown')
  expect(writeIssues()).toEqual([['p-1', 'p-1', '撤销结果待确认，请再按一次撤销，按原请求确认', 'unknown']])
  // 订阅：未决出现后探针随之更新
  await drainProbe()
  expect(projection.state).toBe('unknown')
  // 用户重试原动作（再按同向撤销）：原号核账落定
  expect(await runGlobalHistorySurface('undo')).toBe(true)
  expect(requests.filter(id => id !== 0)).toEqual([1, 2, 3, 3])
  expect(readFolderPaperWrites(FOLDER).state).toBe('saved')
  expect(writeIssues()).toEqual([])
  await drainProbe()
  expect(projection.state).toBe('saved')
})

it('撤销提交在途为保存中（订阅送达），落定后回到已保存', async () => {
  wrapBridge(false)
  await seedTwoAnnotations()
  mountProbe()
  const bridge = window.apiHistoryIsolation!
  const submit = bridge.submit.bind(bridge)
  let release: (() => void) | null = null
  window.apiHistoryIsolation = {
    ...bridge,
    submit: async req => {
      const result = await submit(req)
      if (req.request.requestId === 3 && release === null) await new Promise<void>((resolve) => { release = resolve })
      return result
    }
  }
  const undoing = runGlobalHistorySurface('undo')
  for (let i = 0; i < 20000 && release === null; i += 1) await Promise.resolve()
  expect(release, '撤销提交未到达桥').not.toBeNull()
  await drainProbe()
  expect(readFolderPaperWrites(FOLDER).state).toBe('saving')
  expect(projection.state).toBe('saving')
  release!()
  expect(await undoing).toBe(true)
  await drainProbe()
  expect(readFolderPaperWrites(FOLDER).state).toBe('saved')
  expect(projection.state).toBe('saved')
})
