// @vitest-environment jsdom
/** W2 确认传输失败不撤销真实选区保存的界面结算。 */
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
let db: ReturnType<typeof openDatabase>
let repos: ReturnType<typeof createRepos>
let coordinator: ReturnType<typeof createTopicHistoryCoordinator>
let generation: string
const requests: number[] = []
import { SelectionLayer } from '../../../src/renderer/features/reader/interact/SelectionLayer'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import {
  configureReaderHistoryBackend,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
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
  resetTopicHistoryClientForTests(); requests.length = 0
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true, data: { workspaceId: 'default', acknowledgedRequestId: coordinator.getAcknowledgedRequestId(generation)!, snapshot: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(generation)) } }),
    submit: async req => {
      requests.push(req.request.requestId)
      const response = await coordinator.submit(req.generation, req.request)
      return { ok: true, data: topicHistoryResponseSchema.parse(response) }
    },
    snapshot: async req => ({ ok: true, data: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(req.generation)) }),
    acknowledge: async () => { throw new Error('lost acknowledgement') },
    cancel: async () => ({ ok: true as const, data: { generation: 'g', requestId: 1, status: 'cancelled' as const, currentGeneration: 'g', currentVersion: 0 } }),
  }
  resetTabLanes()
  resetReaderHistoryBackendForTests()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  installFixtureFolder('default', generation, '__main__')
  useReaderStore.setState({
    tabs: { 'p-1': makeTab('p-1', { instanceId: 'tab-old' }) },
    order: ['p-1'],
    activeId: 'p-1'
  })
  document.body.innerHTML = ''
})

afterEach(() => {
  act(() => { root?.unmount() })
  root = null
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
})


it('确认响应丢失后真实选区保存成功并收起工具条，SQLite 单写', async () => {
  const highlight = await mountSelection()
  await highlight()
  expect(requests).toEqual([1])
  expect(repos.annotations.countByPaper('p-1')).toBe(1)
  expect(coordinator.getSnapshot(generation).version).toBe(1)
  expect(useReaderStore.getState().tabs['p-1']!.annotations).toHaveLength(1)
  expect(host!.querySelector('[data-testid="selection-toolbar"]')).toBeNull()
})
