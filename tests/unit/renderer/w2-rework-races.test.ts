// @vitest-environment jsdom
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { topicHistorySnapshotSchema, topicHistoryResponseSchema } from '../../../src/shared/history/topic-isolation-surface'
import { openDatabase } from '../../../src/main/db/connection'
import { migrate } from '../../../src/main/db/migrate'
import { createRepos } from '../../../src/main/db/repos'
import { seedPaper } from '../../utils/lineage-history-db'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { prepareTopicAnnotationCreate, submitPreparedTopicAnnotationCreate, prepareTopicHistoryReverseFromTop, submitPreparedTopicHistoryReverse, resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { readTopicReverseTop } from '../../../src/renderer/shared/history/topic-reverse-top'
import { configureReaderHistoryBackend } from '../../../src/renderer/shared/history/reader-history-backend'
// [T6.3-B 旧合约接线] 局部真实主端两半：renderer 安装已核来源（种子行同夹
// '__main__'）＋协调器四字段核实与 live repos 读口（topic-source-fixture 单点）。
import { resetFixtureFolder, installFixtureFolder, rendererFixtureFolderPorts } from '../../utils/renderer-fixture-folder'
let root: string
let db: ReturnType<typeof openDatabase>
let repos: ReturnType<typeof createRepos>
let coordinator: ReturnType<typeof createTopicHistoryCoordinator>
let generation: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'w2-races-'))
  db = openDatabase(join(root, 'test.db')); migrate(db)
  seedPaper(db, 'a'); seedPaper(db, 'b'); repos = createRepos(db)
  coordinator = createTopicHistoryCoordinator({ processEpoch: 'race', domainAdapters: new Map([['reader', createReaderTopicAdapter({ repos, currentWorkspaceId: () => 'default' })]]), withTransaction: fn => repos.withTransaction(fn), ...rendererFixtureFolderPorts(repos) })
  generation = coordinator.newSession('default').sessionGeneration
  resetTopicHistoryClientForTests(); configureReaderHistoryBackend('reader')
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true, data: { workspaceId: 'default', acknowledgedRequestId: coordinator.getAcknowledgedRequestId(generation)!, snapshot: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(generation)) } }),
    submit: async req => ({ ok: true, data: topicHistoryResponseSchema.parse(await coordinator.submit(req.generation, req.request)) }),
    snapshot: async req => ({ ok: true, data: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(req.generation)) }),
    acknowledge: async req => ({ ok: true, data: { ok: coordinator.acknowledgeThrough(req.generation, req.requestId) } }),
    cancel: async () => ({ ok: true as const, data: { generation: 'g', requestId: 1, status: 'cancelled' as const, currentGeneration: 'g', currentVersion: 0 } }),
  }
  installFixtureFolder('default', generation, '__main__')
})
afterEach(() => { db.close(); rmSync(root, { recursive: true, force: true }); resetFixtureFolder(); delete window.apiHistoryIsolation; resetTopicHistoryClientForTests() })
async function prepare(paperId: string) {
  const result = await prepareTopicAnnotationCreate({ workspaceId: 'default', paperId, originInstance: 'tab-w2', annotation: { page: 0, kind: 'highlight', color: 'yellow', quoteText: 'visible quote', prefixText: '', suffixText: '', startOffset: 0, endOffset: 1, rects: [], comment: '' } })
  if (!result.done) throw new Error('prepare failed')
  return result.prepared
}
/** [W11-T] W2 指名 prepare 退役：协议试件改一次真实读顶＋FromTop 预置。 */
async function prepareUndoViaRealTop() {
  const top = await readTopicReverseTop('undo')
  if (!top.done) throw new Error('读顶失败')
  const undo = await prepareTopicHistoryReverseFromTop({ workspaceId: 'default', top: top.top, originInstance: 'tab-w2' })
  if (!undo.done) throw new Error('undo prepare failed')
  return undo.prepared
}
it('A 撤销提交后 B 清 future，迟到成功仍返回 A 精确删除回显', async () => {
  await submitPreparedTopicAnnotationCreate(await prepare('a'))
  const oldId = repos.annotations.listByPaper('a')[0]!.id
  const undo = await prepareUndoViaRealTop()
  const submit = window.apiHistoryIsolation!.submit
  window.apiHistoryIsolation!.submit = async req => {
    const response = await submit(req)
    if ('direction' in req.request) await submitPreparedTopicAnnotationCreate(await prepare('b'))
    return response
  }
  expect(await submitPreparedTopicHistoryReverse(undo)).toEqual({ done: true, apply: { type: 'remove', id: oldId } })
  expect(repos.annotations.findById(oldId)).toBeNull()
  expect(repos.annotations.countByPaper('b')).toBe(1)
  expect(coordinator.getSnapshot(generation).past.at(-1)?.scopeId).toEqual(['b'])
})
it('确认丢失时已提交新增成功且 SQLite 只有一行', async () => {
  window.apiHistoryIsolation!.acknowledge = async () => { throw new Error('lost') }
  expect(await submitPreparedTopicAnnotationCreate(await prepare('a'))).toMatchObject({ done: true })
  expect(repos.annotations.countByPaper('a')).toBe(1)
  expect(coordinator.getSnapshot(generation).version).toBe(1)
})
it('提交后快照传输失败仍以该次事务回显完成新增', async () => {
  const prepared = await prepare('a')
  window.apiHistoryIsolation!.snapshot = async () => { throw new Error('snapshot lost') }
  expect(await submitPreparedTopicAnnotationCreate(prepared)).toMatchObject({ done: true, annotation: { paperId: 'a', quoteText: 'visible quote' } })
  expect(repos.annotations.countByPaper('a')).toBe(1)
})
