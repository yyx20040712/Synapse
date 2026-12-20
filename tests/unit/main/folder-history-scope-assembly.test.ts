// @vitest-environment node
/**
 * [T6.2-D1] readWork 只读工作事实与异夹 select 同步终检（真实仓储+真实协调器
 * +真实 reader 适配器；判定单源=folder-history-scope）。
 *
 * 服务直连矩阵：端口按 composition/topic-history-assembly 的实际装配接（活读
 * +getSnapshot 现成检查+读口活取）。覆盖：无工作三标志与零副作用、严格来源
 * 条件、带篇目标、真实历史异夹拒/同夹不拦、查询后新写重读、在途单独存在、
 * 两种故障（进程锁/publishFault）不猜无工作、异夹混入冲突、完全抵消后只剩
 * 可恢复重挂资格且查询不消费资格。组合根测试：真实 capability 装配——
 * attachCoordinator 前 readWork 关门、attach 后可查（folderHistoryReads 活取
 * 接线）。查询不装范围；发现工作是成功事实，冲突/锁/故障原样上抛。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MAIN_GRAPH_ID } from '../../../src/shared/models/lineage'
import type { FolderContext } from '../../../src/shared/history/folder-context'
import type { Annotation, AnnotationInput } from '../../../src/shared/models/annotation'
import type { TopicHistoryResponse, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'
import { createDataLayerContainer } from '../../../src/main/data-layer.container'
import { createRepos, type Repos } from '../../../src/main/db/repos'
import { createActiveFolderScope } from '../../../src/main/services/history/active-folder-scope'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createReaderTextReconcileJudge } from '../../../src/main/services/history/reader-text-reconcile-judge'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { assembleTopicHistoryCapability } from '../../../src/main/composition/topic-history-assembly'
import { createTestDb } from '../../utils/fixtures'

function makeWorkHarness() {
  const db = createTestDb()
  const repos: Repos = createRepos(db)
  // 本夹具不切课题（切题面归 active-folder-scope.test.ts 直装夹具）——课题恒为甲
  const currentWs = '甲'
  let historyFaulted = false
  const coordinator = createTopicHistoryCoordinator({
    domainAdapters: new Map([
      ['reader', createReaderTopicAdapter({ repos, currentWorkspaceId: () => currentWs })],
      ['lineage', createLineageTopicAdapter({ repos, currentWorkspaceId: () => currentWs })]
    ]),
    withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn),
    reconcileJudge: createReaderTextReconcileJudge(),
    folderHistoryReads: {
      folderIdOfPaper: (paperId) => repos.papers.folderIdOf(paperId),
      findFolder: (folderId) => repos.folders.findById(folderId),
      findAnnotation: (annotationId) => repos.annotations.findById(annotationId),
      findNoteByPaper: (paperId) => repos.notes.findByPaper(paperId)
    },
    isHistoryFaulted: () => historyFaulted
  })
  let boundWs: string | null = null
  let generation: string | null = null
  const scope = createActiveFolderScope({
    currentWorkspaceId: () => currentWs,
    boundWorkspaceId: () => boundWs,
    generation: () => generation,
    isGenerationActive: (g) => coordinator.getSnapshot(g).status === 'active',
    isAssembled: () => true,
    findFolder: (folderId) => repos.folders.findById(folderId),
    folderIdOfPaper: (paperId) => repos.papers.folderIdOf(paperId),
    readFolderHistory: (source) => coordinator.readFolderHistory(source)
  })
  let requestSeq = 0
  return {
    db,
    repos,
    coordinator,
    faultHistory(value = true): void {
      historyFaulted = value
    },
    currentGeneration(): string {
      if (generation === null) throw new Error('历史会话未绑定')
      return generation
    },
    attach(): void {
      boundWs = currentWs
      generation = coordinator.newSession(currentWs).sessionGeneration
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
    annotationInput(comment: string): AnnotationInput {
      return {
        page: 0, kind: 'highlight', color: 'yellow', quoteText: 'T6.2 D1 判定', prefixText: '',
        suffixText: '', startOffset: 0, endOffset: 1,
        rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }],
        comment
      }
    },
    /** 真实 comment 保存历史写（originInstance 供 expire-scope 按原实例摘资格） */
    submitCommentSave(paperId: string, row: Annotation, afterComment: string, originInstance?: string): Promise<TopicHistoryResponse> {
      requestSeq += 1
      return coordinator.submit(this.currentGeneration(), {
        requestId: requestSeq,
        ...(originInstance === undefined ? {} : { originInstance }),
        unit: {
          unitId: `save-${requestSeq}`,
          domain: 'reader',
          scopeId: [paperId],
          command: 'annotation-comment-save',
          forward: {
            kind: 'annotation-comment-save',
            workspaceId: currentWs,
            paperId,
            annotationId: row.id,
            before: row,
            after: { ...row, comment: afterComment }
          },
          inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
        }
      })
    },
    submitReconcile(
      paperId: string,
      input: {
        annotationId: string
        relatedUnitId: string
        source: 'local-undo' | 'local-redo'
        actualEndRow: Annotation
        expectedHistoryVersion: number
        remount?: { anchor: { side: 'past'; predecessorUnitId: string | null }; unit: TopicHistoryUnit }
      }
    ): Promise<TopicHistoryResponse> {
      requestSeq += 1
      return coordinator.submit(this.currentGeneration(), {
        requestId: requestSeq,
        reconcile: {
          kind: 'text-local-reconcile',
          workspaceId: currentWs,
          paperId,
          annotationId: input.annotationId,
          relatedUnitId: input.relatedUnitId,
          source: input.source,
          actualEndRow: input.actualEndRow,
          expectedHistoryVersion: input.expectedHistoryVersion,
          ...(input.remount === undefined ? {} : { remount: input.remount })
        }
      })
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
    },
    readWork(expected: FolderContext, target?: { targetFolderId: string; paperId?: string }) {
      return scope.readWork({ expected, ...(target === undefined ? {} : { target }) })
    }
  }
}

type WorkHarness = ReturnType<typeof makeWorkHarness>

describe('readWork 工作事实与异夹终检（真实仓储矩阵）', () => {
  let h: WorkHarness
  beforeEach(() => {
    h = makeWorkHarness()
    h.attach()
  })
  afterEach(() => {
    h.db.close()
  })

  it('readWork 查询：无工作三标志全假、源与 version 回显、零账本零范围副作用', async () => {
    const folderA = h.makeFolder('A')
    const c0 = await h.select(await h.resolve('甲'), folderA.id)
    const snapshotBefore = h.coordinator.getSnapshot(c0.generation)
    const ackBefore = h.coordinator.getAcknowledgedRequestId(c0.generation)
    const work = await h.readWork(c0)
    expect(work).toEqual({
      source: c0, version: 0, hasHistory: false, hasRecoverableRemount: false, hasInFlight: false
    })
    // 查询零副作用：快照、确认末号、已核实范围均原样
    expect(h.coordinator.getSnapshot(c0.generation)).toEqual(snapshotBefore)
    expect(h.coordinator.getAcknowledgedRequestId(c0.generation)).toBe(ackBefore)
    await expect(h.resolve('甲')).resolves.toEqual(c0)
    // 无工作对照：异夹直入不受拦
    const folderB = h.makeFolder('B')
    await expect(h.select(c0, folderB.id)).resolves.toMatchObject({ folderId: folderB.id, folderEpoch: 2 })
  })

  it('readWork 严格来源条件：未绑定、旧序号、错夹、来源消失拒绝', async () => {
    // 未绑定（attach 前）：四门先拒，查询不安装范围
    const fresh = makeWorkHarness()
    await expect(fresh.readWork({ workspaceId: '甲', generation: 'g-ghost', folderId: MAIN_GRAPH_ID, folderEpoch: 0 }))
      .rejects.toMatchObject({ code: 'CONFLICT' })
    const folderA = h.makeFolder('A')
    const c0 = await h.select(await h.resolve('甲'), folderA.id)
    // 旧序号/错夹逐一拒绝（CAS 同判据）
    await expect(h.readWork({ ...c0, folderEpoch: 99 })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(h.readWork({ ...c0, folderId: MAIN_GRAPH_ID })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(h.resolve('甲')).resolves.toEqual(c0)
    // 来源夹消失：另走 resolve，不在查询里装范围
    h.repos.folders.remove(folderA.id)
    await expect(h.readWork(c0)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })

  it('readWork 带目标：目标缺失或篇不属目标拒；带篇合法目标回包源不变', async () => {
    const folderA = h.makeFolder('A')
    const folderB = h.makeFolder('B')
    h.insertPaper('p-b', folderB.id)
    const c0 = await h.select(await h.resolve('甲'), folderA.id)
    await expect(h.readWork(c0, { targetFolderId: 'ghost-folder' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(h.readWork(c0, { targetFolderId: folderB.id, paperId: 'ghost-paper' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    await expect(h.readWork(c0, { targetFolderId: folderA.id, paperId: 'p-b' })).rejects.toMatchObject({ code: 'NOT_FOUND' })
    const work = await h.readWork(c0, { targetFolderId: folderB.id, paperId: 'p-b' })
    expect(work.source).toEqual(c0)
  })

  it('来源夹有真实历史：异夹 select 同步终检拒绝且零状态变化；同夹 select 不受拦', async () => {
    const folderA = h.makeFolder('A')
    const folderB = h.makeFolder('B')
    h.insertPaper('p-a', folderA.id)
    const c0 = await h.select(await h.resolve('甲'), folderA.id)
    const row = h.repos.annotations.insert('p-a', h.annotationInput('A'))
    const saved = await h.submitCommentSave('p-a', row, 'B')
    expect(saved.status).toBe('committed')
    // 核心缺陷红证先行：会话有本夹真实历史时，跨夹 select 必须按事实拒绝
    await expect(h.select(c0, folderB.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    const work = await h.readWork(c0)
    expect(work).toMatchObject({
      source: c0, version: 1, hasHistory: true, hasRecoverableRemount: false, hasInFlight: false
    })
    // 异夹拒绝后：序号与已核实范围零变化
    await expect(h.resolve('甲')).resolves.toEqual(c0)
    // 同夹即使有工作仍可通过（A 行为保持）
    await expect(h.select(c0, folderA.id)).resolves.toEqual(c0)
  })

  it('查询后新写再选仍拒：readWork 结果不当通行证，select 同段重读事实', async () => {
    const folderA = h.makeFolder('A')
    const folderB = h.makeFolder('B')
    h.insertPaper('p-a', folderA.id)
    const c0 = await h.select(await h.resolve('甲'), folderA.id)
    const clean = await h.readWork(c0)
    expect(clean.hasHistory).toBe(false)
    const row = h.repos.annotations.insert('p-a', h.annotationInput('A'))
    expect((await h.submitCommentSave('p-a', row, 'B')).status).toBe('committed')
    await expect(h.select(c0, folderB.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(h.resolve('甲')).resolves.toEqual(c0)
  })

  it('在途请求单独存在：异夹拒、同夹不拦；终态未回收不记在途', async () => {
    const folderA = h.makeFolder('A')
    const folderB = h.makeFolder('B')
    h.insertPaper('p-a', folderA.id)
    const c0 = await h.select(await h.resolve('甲'), folderA.id)
    const row = h.repos.annotations.insert('p-a', h.annotationInput('A'))
    // 提交未等待：登记在账本的非终态记录（读事实在领域执行首微任务前同步完成）
    const pending = h.submitCommentSave('p-a', row, 'B')
    const work = await h.readWork(c0)
    expect(work.hasInFlight).toBe(true)
    expect(work.hasHistory).toBe(false)
    await expect(h.select(c0, folderB.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(h.select(c0, folderA.id)).resolves.toEqual(c0)
    await expect(pending).resolves.toMatchObject({ status: 'committed' })
    const settled = await h.readWork(c0)
    expect(settled.hasInFlight).toBe(false)
    expect(settled.hasHistory).toBe(true)
  })

  it('两种故障拒绝：历史进程锁与 publishFault 都不猜无工作、异夹零交换', async () => {
    const folderA = h.makeFolder('A')
    const folderB = h.makeFolder('B')
    const c0 = await h.resolve('甲')
    expect(c0.folderId).toBe(MAIN_GRAPH_ID)
    // 历史进程锁：读事实与异夹 select 一律拒绝；resolve 不读事实保持 A 行为
    h.faultHistory()
    await expect(h.readWork(c0)).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(h.select(c0, folderB.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(h.resolve('甲')).resolves.toEqual(c0)
    h.faultHistory(false)
    await expect(h.readWork(c0)).resolves.toMatchObject({ hasHistory: false, hasInFlight: false })
    // publishFault：监听器抛错→正向提交后发布故障置位，读事实与异夹 select 拒绝
    h.insertPaper('p-a', folderA.id)
    h.coordinator.subscribe(c0.generation, () => { throw new Error('listener 故障') })
    const row = h.repos.annotations.insert('p-a', h.annotationInput('A'))
    expect((await h.submitCommentSave('p-a', row, 'B')).status).toBe('committed')
    await expect(h.readWork(c0)).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(h.select(c0, folderB.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(h.resolve('甲')).resolves.toEqual(c0)
    // 同夹不受拦（A 行为保持——同夹 select 不读事实，故障也不拦同夹重选）
    await expect(h.select(c0, MAIN_GRAPH_ID)).resolves.toEqual(c0)
  })

  it('异夹工作混入：乙夹篇的会话单元使命题不明，readWork 冲突且异夹 select 拒绝', async () => {
    const folderA = h.makeFolder('A')
    const folderB = h.makeFolder('B')
    h.insertPaper('p-b', folderB.id)
    const c0 = await h.select(await h.resolve('甲'), folderA.id)
    // 乙夹篇的真实历史写（T6.3 前适配器不核夹——会话被异夹单元混入）
    const rowB = h.repos.annotations.insert('p-b', h.annotationInput('B'))
    expect((await h.submitCommentSave('p-b', rowB, 'B2')).status).toBe('committed')
    // 归属不清=明确冲突，不当无工作放行
    await expect(h.readWork(c0)).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(h.select(c0, folderB.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(h.resolve('甲')).resolves.toEqual(c0)
  })

  it('完全抵消后只剩重挂资格：异夹 select 仍拒；查询不消费资格，真实重挂后按事实判', async () => {
    const folderA = h.makeFolder('A')
    const folderB = h.makeFolder('B')
    h.insertPaper('p-a', folderA.id)
    const c0 = await h.select(await h.resolve('甲'), folderA.id)
    const row = h.repos.annotations.insert('p-a', h.annotationInput('A'))
    const saved = await h.submitCommentSave('p-a', row, 'B')
    expect(saved.status).toBe('committed')
    const unit = saved.settledUnit
    expect(unit).toBeDefined()
    // 本地完全逆写（实际端态=提交前值）：removed 登记 remount 资格
    const undoneRow = { ...row, comment: 'A', updatedAt: '2026-01-02T00:00:00.000Z' }
    h.repos.annotations.update(undoneRow)
    const removed = await h.submitReconcile('p-a', {
      annotationId: row.id,
      relatedUnitId: unit!.unitId,
      source: 'local-undo',
      actualEndRow: undoneRow,
      expectedHistoryVersion: 1
    })
    expect(removed.status).toBe('committed')
    expect(removed.reconcile?.outcome).toBe('removed')
    // 只剩可恢复重挂资格：hasHistory 假、hasRecoverableRemount 真——异夹仍拒
    const work = await h.readWork(c0)
    expect(work).toMatchObject({ version: 2, hasHistory: false, hasRecoverableRemount: true, hasInFlight: false })
    await expect(h.select(c0, folderB.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    // 查询未消费资格：真实重挂（local-redo+remount）仍提交成功
    const remount = await h.submitReconcile('p-a', {
      annotationId: row.id,
      relatedUnitId: unit!.unitId,
      source: 'local-redo',
      actualEndRow: { ...row, comment: 'B', updatedAt: '2026-01-03T00:00:00.000Z' },
      expectedHistoryVersion: 2,
      remount: { anchor: removed.reconcile!.removedAnchor!, unit: removed.reconcile!.removedUnit! }
    })
    expect(remount.status).toBe('committed')
    expect(remount.reconcile?.outcome).toBe('remounted')
    const afterRemount = await h.readWork(c0)
    expect(afterRemount).toMatchObject({ hasHistory: true, hasRecoverableRemount: false, hasInFlight: false })
    // 重挂后原件回到 past：资格已消费，但历史仍在——异夹 select 仍按事实拒绝
    await expect(h.select(c0, folderB.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(h.resolve('甲')).resolves.toEqual(c0)
  })

  it('断锚资格不因残留前夹永久拦新夹：摘前驱资格后甲→乙直入、乙读事实正常、乙→丙通过', async () => {
    const folderA = h.makeFolder('A')
    const folderB = h.makeFolder('B')
    const folderC = h.makeFolder('C')
    h.insertPaper('p-1', folderA.id)
    h.insertPaper('p-2', folderA.id)
    const cA = await h.select(await h.resolve('甲'), folderA.id)
    // 两篇先保存（各带原实例）：past=[u-1, u-2]，version=2
    const row1 = h.repos.annotations.insert('p-1', h.annotationInput('A1'))
    const saved1 = await h.submitCommentSave('p-1', row1, 'B1', 'tab-1')
    const row2 = h.repos.annotations.insert('p-2', h.annotationInput('A2'))
    const saved2 = await h.submitCommentSave('p-2', row2, 'B2', 'tab-2')
    expect(saved1.status).toBe('committed')
    expect(saved2.status).toBe('committed')
    const unit1 = saved1.settledUnit!
    const unit2 = saved2.settledUnit!
    expect(unit1.sourceInstance).toBe('tab-1')
    expect(unit2.sourceInstance).toBe('tab-2')
    // 先撤后继再撤前驱：removed2 锚前驱=u-1，removed1 锚=null（根）——资格带锚/根
    const undoneRow2 = { ...row2, comment: 'A2', updatedAt: '2026-01-02T00:00:00.000Z' }
    h.repos.annotations.update(undoneRow2)
    const removed2 = await h.submitReconcile('p-2', {
      annotationId: row2.id, relatedUnitId: unit2.unitId, source: 'local-undo',
      actualEndRow: undoneRow2, expectedHistoryVersion: 2
    })
    expect(removed2.status).toBe('committed')
    expect(removed2.reconcile?.removedAnchor).toEqual({ side: 'past', predecessorUnitId: unit1.unitId })
    const undoneRow1 = { ...row1, comment: 'A1', updatedAt: '2026-01-03T00:00:00.000Z' }
    h.repos.annotations.update(undoneRow1)
    const removed1 = await h.submitReconcile('p-1', {
      annotationId: row1.id, relatedUnitId: unit1.unitId, source: 'local-undo',
      actualEndRow: undoneRow1, expectedHistoryVersion: 3
    })
    expect(removed1.status).toBe('committed')
    expect(removed1.reconcile?.removedAnchor).toEqual({ side: 'past', predecessorUnitId: null })
    // 按 expire-scope 原实例摘前驱资格（tab-1 连同其依赖键；tab-2 资格不命中）
    const evicted = h.coordinator.evict(h.currentGeneration(), {
      kind: 'expire-scope', domain: 'reader', closedInstance: 'tab-1',
      keys: [{ kind: 'paper', id: 'p-1' }, { kind: 'annotation', id: row1.id }, { kind: 'comment', id: row1.id }]
    })
    expect(evicted.status).toBe('evicted')
    expect(evicted.removedGrantIds).toEqual([unit1.unitId])
    // 后继资格断锚（前驱不在两侧且资格已摘）：甲读事实=无工作，甲→乙不拦
    const workA = await h.readWork(cA)
    expect(workA).toMatchObject({ hasHistory: false, hasRecoverableRemount: false, hasInFlight: false })
    const cB = await h.select(cA, folderB.id)
    expect(cB).toMatchObject({ folderId: folderB.id, folderEpoch: 2 })
    const workB = await h.readWork(cB)
    expect(workB).toMatchObject({ hasHistory: false, hasRecoverableRemount: false, hasInFlight: false })
    const cC = await h.select(cB, folderC.id)
    expect(cC).toMatchObject({ folderId: folderC.id, folderEpoch: 3 })
    // 端态核实：remount 前物理写回后值（实际端态=after，判 unit-after 通过）——
    // 断锚项真实不可插：锚 missing 拒绝且零写零移栈
    const redoneRow2 = { ...row2, comment: 'B2', updatedAt: '2026-01-04T00:00:00.000Z' }
    h.repos.annotations.update(redoneRow2)
    const remount2 = await h.submitReconcile('p-2', {
      annotationId: row2.id, relatedUnitId: unit2.unitId, source: 'local-redo',
      actualEndRow: redoneRow2, expectedHistoryVersion: evicted.version,
      remount: { anchor: removed2.reconcile!.removedAnchor!, unit: removed2.reconcile!.removedUnit! }
    })
    expect(remount2.status).toBe('rejected')
    expect(remount2.reason).toBe('reconcile-remount-anchor-missing')
    // 拒绝不消费资格、版本不动：乙与丙读事实仍无工作（断锚判死对残留在甲的项成立）
    const workC = await h.readWork(cC)
    expect(workC).toMatchObject({ hasHistory: false, hasRecoverableRemount: false, hasInFlight: false })
    await expect(h.select(cC, folderB.id)).resolves.toMatchObject({ folderId: folderB.id, folderEpoch: 4 })
  })

  it('同代有效异夹资格仍冲突：先同夹后异夹不因首个有效提前放行', async () => {
    const folderA = h.makeFolder('A')
    const folderB = h.makeFolder('B')
    const folderC = h.makeFolder('C')
    h.insertPaper('p-1', folderA.id)
    h.insertPaper('p-y', folderC.id)
    const cA = await h.select(await h.resolve('甲'), folderA.id)
    // 同夹资格在前（根）、异夹资格在后（根）——两条链均活
    const row1 = h.repos.annotations.insert('p-1', h.annotationInput('A1'))
    await h.submitCommentSave('p-1', row1, 'B1', 'tab-1')
    const undoneRow1 = { ...row1, comment: 'A1', updatedAt: '2026-01-02T00:00:00.000Z' }
    h.repos.annotations.update(undoneRow1)
    const removed1 = await h.submitReconcile('p-1', {
      annotationId: row1.id, relatedUnitId: 'save-1', source: 'local-undo',
      actualEndRow: undoneRow1, expectedHistoryVersion: 1
    })
    expect(removed1.status).toBe('committed')
    expect(removed1.reconcile?.outcome).toBe('removed')
    const rowY = h.repos.annotations.insert('p-y', h.annotationInput('AY'))
    await h.submitCommentSave('p-y', rowY, 'BY', 'tab-y')
    const undoneRowY = { ...rowY, comment: 'AY', updatedAt: '2026-01-03T00:00:00.000Z' }
    h.repos.annotations.update(undoneRowY)
    const removedY = await h.submitReconcile('p-y', {
      annotationId: rowY.id, relatedUnitId: 'save-3', source: 'local-undo',
      actualEndRow: undoneRowY, expectedHistoryVersion: 3
    })
    expect(removedY.status).toBe('committed')
    expect(removedY.reconcile?.outcome).toBe('removed')
    // 两资格均判明可恢复：全部链活资格逐一核来源——首条同夹有效不提前放行，异夹仍冲突
    await expect(h.readWork(cA)).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(h.select(cA, folderB.id)).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(h.resolve('甲')).resolves.toEqual(cA)
  })
})

describe('组合根装配（真实 capability：topic-history-assembly）', () => {
  it('attachCoordinator 前 readWork 关门；attach 后真实装配可查且不装范围', async () => {
    const db = createTestDb()
    try {
      const repos = createRepos(db)
      const container = createDataLayerContainer({
        assemble: async () => ({ db, repos, fileStore: {} as never, services: {} as never })
      })
      void container.assembleInto('ws-dir')
      const capability = assembleTopicHistoryCapability({ currentWorkspaceId: () => '甲', container })
      // 未绑定：读事实与范围服务一致关门
      await expect(capability.activeFolderScope.readWork({
        expected: { workspaceId: '甲', generation: 'g', folderId: MAIN_GRAPH_ID, folderEpoch: 0 }
      })).rejects.toMatchObject({ code: 'CONFLICT' })
      capability.attachCoordinator()
      const c0 = await capability.activeFolderScope.handle({ kind: 'resolve', workspaceId: '甲' })
      expect(c0).toMatchObject({ workspaceId: '甲', folderId: MAIN_GRAPH_ID, folderEpoch: 0 })
      const work = await capability.activeFolderScope.readWork({ expected: c0 })
      expect(work).toEqual({
        source: c0, version: 0, hasHistory: false, hasRecoverableRemount: false, hasInFlight: false
      })
      // 查询后 resolve 原样（不装范围、不切夹）
      await expect(capability.activeFolderScope.handle({ kind: 'resolve', workspaceId: '甲' })).resolves.toEqual(c0)
    } finally {
      db.close()
    }
  })
})
