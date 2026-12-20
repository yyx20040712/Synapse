// @vitest-environment jsdom
/** W2 提交结果未知时从真实选区入口重试同一冻结请求。 */
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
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
