/**
 * [Task 4 T8] 作用域过期与关页边界测试（真实 SQLite＋真实 W3 图位移＋真实 W2
 * reader＋真实边界服务与协调器直连；夹具单源=w7-recovery-eviction-fixture，
 * 混合存量史经旁夹会话真实结算插入，不经目标会话跨夹写）。
 * 图域恢复替换公开边界随磁盘恢复载入退役（R23）：lineage 域匹配改由协调器内部
 * 类型化 graph evict cause 直接验证，不伪造旧图 RPC；公开作用域边界请求只剩
 * reader 关页（H）。
 * 覆盖：混合存量史（受控反例）typed graph evict 精确清 F 旧实例 lineage 双侧
 * ——G 两侧与同夹/旁篇 reader 幸存原顺序/原件/原实例（前置快照逐字段比对、
 * total_changes 零写）、version 仅增一、课题代际与业务行不动；真实 F 单夹正常
 * 路径=清除后幸存 reader 顶携原身份可撤、截止图实例迟到正向/逆向各命中
 * history-instance-expired（零 SQL 零版本）、新实例同图盖章提交并登记来源实例
 * 且可撤销；reader 真边界同号幂等（返原终态、不删后来同篇新单元、evict 不重
 * 跑）；域限定（同来源字符串且同 paper 依赖的图单元幸存并可撤）；未提交/旧代/
 * historyFault/evict 异常零清；课题重建后旧代边界与 typed evict stale 零清、
 * 新代 F 新动作可撤。
 */
import { describe, expect, it } from 'vitest'
import { createTopicScopeBoundaryService } from '../../../src/main/services/history/topic-scope-boundary'
import { entityDepsHitSet, entityKeySet, singleKindKey } from '../../../src/shared/history/topic-entity-deps'
import {
  WS,
  F,
  makeHarness,
  labelReq,
  annotationReq,
  undoReq,
  readerBoundary,
  graphEvictCause,
  seedSingleFolderStack,
  seedMixedStackViaPeer,
  type Harness
} from './w7-recovery-eviction-fixture'

function makeService(
  h: Harness,
  options: {
    fault?: { current: boolean }
    onEvict?: (cause: unknown) => void
    throwOnEvict?: () => boolean
  } = {}
) {
  const fault = options.fault ?? { current: false }
  return createTopicScopeBoundaryService({
    isGenerationActive: (gen) => h.coordinator.getSnapshot(gen).status === 'active',
    currentWorkspaceId: () => WS,
    isHistoryFaulted: () => fault.current,
    evict: (gen, cause) => {
      options.onEvict?.(cause)
      if (options.throwOnEvict?.()) throw new Error('evict-boom')
      return h.coordinator.evict(gen, cause)
    },
    markHistoryFault: () => {
      fault.current = true
    }
  })
}

const unitIds = (h: Harness, generation: string, side: 'past' | 'future'): string[] =>
  h.coordinator.getSnapshot(generation)[side].map((unit) => unit.unitId)

describe('[Task 4 T8] 作用域过期与 reader 关页边界（真实 SQLite/W3/W2）', () => {
  it('混合存量史 typed graph evict 精确清 F 旧实例双侧：G 两侧与 reader 幸存原序原件、version 仅增一、代际与业务行不动', async () => {
    const h = makeHarness()
    try {
      const generation = h.startSession()
      await seedMixedStackViaPeer(h, generation)
      // 前提形态：F 单夹真实史＋旁夹 G 原件插入（past 接尾、future 置顶；版本不加号）
      expect(unitIds(h, generation, 'past')).toEqual(['el-e-f-1', 'an-p-f-2', 'el-e-g-1', 'an-p-g-2'])
      expect(unitIds(h, generation, 'future')).toEqual(['el-e-g-3', 'an-p-g-4', 'el-e-f-3', 'an-p-f-4'])
      const before = h.coordinator.getSnapshot(generation)
      expect(before.version).toBe(6)
      const totalChanges = (h.db.prepare('SELECT total_changes() AS c').get() as { c: number }).c
      const outcome = h.coordinator.evict(generation, graphEvictCause(F, 'gen-f-old'))
      expect(outcome).toMatchObject({
        status: 'evicted',
        removedPastUnitIds: ['el-e-f-1'],
        removedFutureUnitIds: ['el-e-f-3'],
        removedGrantIds: [],
        version: 7
      })
      const after = h.coordinator.getSnapshot(generation)
      // 幸存原顺序/原件/原实例：同夹 reader 与旁夹 G 原件双侧保序（unitId＋来源实例）
      expect(after.past.map((unit) => [unit.unitId, unit.sourceInstance])).toEqual([
        ['an-p-f-2', 'tab-same-folder'], ['el-e-g-1', 'gen-g'], ['an-p-g-2', 'tab-other']
      ])
      expect(after.future.map((unit) => [unit.unitId, unit.sourceInstance])).toEqual([
        ['el-e-g-3', 'gen-g'], ['an-p-g-4', 'tab-other'], ['an-p-f-4', 'tab-same-folder']
      ])
      // 幸存完整原件：evict 后双侧逐字段等于前置快照幸存项（依赖与载荷未被改写）
      expect(after.past).toEqual(before.past.filter((unit) => unit.unitId !== 'el-e-f-1'))
      expect(after.future).toEqual(before.future.filter((unit) => unit.unitId !== 'el-e-f-3'))
      expect(after.version, '清除实际变化才推进一次').toBe(7)
      expect(after.generation, '课题 sessionGeneration 不动').toBe(generation)
      // 业务行不动：清除零写（连接改动计数不增）——两图端态与两夹批注行数与插入后一致
      expect(h.repos.lineageHistory.getEdge('e-f')!.label).toBe('改F1')
      expect(h.repos.lineageHistory.getEdge('e-g')!.label).toBe('改G1')
      expect(h.db.prepare('SELECT COUNT(*) c FROM annotations WHERE paper_id = ?').get('p-f')).toEqual({ c: 1 })
      expect(h.db.prepare('SELECT COUNT(*) c FROM annotations WHERE paper_id = ?').get('p-g')).toEqual({ c: 1 })
      expect((h.db.prepare('SELECT total_changes() AS c').get() as { c: number }).c, '清除零写：连接改动计数不增').toBe(totalChanges)
    } finally {
      h.db.close()
    }
  })

  it('真实 F 单夹清除后正常可执行：幸存 reader 顶可撤、截止图实例正逆各拒、新实例同图盖章可撤', async () => {
    const h = makeHarness()
    try {
      const generation = h.startSession()
      await seedSingleFolderStack(h, generation)
      expect(h.coordinator.evict(generation, graphEvictCause(F, 'gen-f-old'))).toMatchObject({
        status: 'evicted',
        removedPastUnitIds: ['el-e-f-1'],
        removedFutureUnitIds: ['el-e-f-3'],
        removedGrantIds: [],
        version: 7
      })
      const after = h.coordinator.getSnapshot(generation)
      expect(after.past.map((unit) => unit.unitId)).toEqual(['an-p-f-2'])
      expect(after.future.map((unit) => unit.unitId)).toEqual(['an-p-f-4'])
      expect(h.repos.lineageHistory.getEdge('e-f')!.label, '清除零 SQL：边端态保持').toBe('改F1')
      // 截止图实例迟到正向：拒绝零 SQL 零版本
      expect(await h.coordinator.submit(generation, labelReq(h, 20, 'e-f', F, '迟到改名', 'gen-f-old')))
        .toMatchObject({ status: 'rejected', reason: 'history-instance-expired' })
      expect(h.repos.lineageHistory.getEdge('e-f')!.label, '旧代迟到正向零 SQL').toBe('改F1')
      expect(h.coordinator.getSnapshot(generation).version).toBe(7)
      // 替换图会话新实例：同图 F 改名可提交——结算面登记来源实例
      expect(await h.coordinator.submit(generation, labelReq(h, 21, 'e-f', F, '改F新', 'gen-f-new'))).toMatchObject({ status: 'committed' })
      const stamped = h.coordinator.getSnapshot(generation).past.find((unit) => unit.unitId === 'el-e-f-21')
      expect(stamped?.sourceInstance, 'main 结算面登记 origin 会话身份').toBe('gen-f-new')
      expect(h.repos.lineageHistory.getEdge('e-f')!.label).toBe('改F新')
      // 截止图实例迟到逆向（老实例撤新顶）：拒绝零 SQL 零版本
      expect(await h.coordinator.submit(generation, undoReq(h, 22, 'el-e-f-21', 8, 'gen-f-old')))
        .toMatchObject({ status: 'rejected', reason: 'history-instance-expired' })
      expect(h.repos.lineageHistory.getEdge('e-f')!.label, '旧代迟到逆向零 SQL').toBe('改F新')
      expect(h.coordinator.getSnapshot(generation).version).toBe(8)
      // 新实例携正确身份可撤销：库端态随真实逆写回 f1 端态
      expect(await h.coordinator.submit(generation, undoReq(h, 23, 'el-e-f-21', 8, 'gen-f-new'))).toMatchObject({ status: 'committed' })
      expect(h.repos.lineageHistory.getEdge('e-f')!.label).toBe('改F1')
      // 幸存同夹 reader 顶携原身份可撤：批注行随真实逆写删除
      expect(await h.coordinator.submit(generation, undoReq(h, 24, 'an-p-f-2', 9, 'tab-same-folder'))).toMatchObject({ status: 'committed' })
      expect(h.db.prepare('SELECT COUNT(*) c FROM annotations WHERE paper_id = ?').get('p-f')).toEqual({ c: 0 })
    } finally {
      h.db.close()
    }
  })

  it('reader 真边界同号幂等：返原终态、不删后来同篇新单元、evict 不重跑（旁图先行单元幸存）', async () => {
    const h = makeHarness()
    try {
      const generation = h.startSession()
      expect(await h.coordinator.submit(generation, labelReq(h, 1, 'e-f', F, '旁项图改', 'gen-f'))).toMatchObject({ status: 'committed' })
      expect(await h.coordinator.submit(generation, annotationReq(h, 2, 'p-f', 'tab-old'))).toMatchObject({ status: 'committed' })
      let evictCount = 0
      const causes: unknown[] = []
      const service = makeService(h, {
        onEvict: (cause) => {
          evictCount += 1
          causes.push(cause)
        }
      })
      const request = readerBoundary(generation, 'p-f', 'tab-old', { boundaryId: 'b-reader' })
      const first = service.apply(request)
      expect(first).toMatchObject({ phase: 'committed', boundaryId: 'b-reader', epoch: 1, version: 3 })
      expect(causes).toEqual([{
        kind: 'expire-scope',
        domain: 'reader',
        keys: [singleKindKey('paper', 'p-f')],
        closedInstance: 'tab-old'
      }])
      expect(evictCount).toBe(1)
      // 首次 commit 后新实例单元入栈（不得被幂等重放删除）
      expect(await h.coordinator.submit(generation, annotationReq(h, 3, 'p-f', 'tab-new'))).toMatchObject({ status: 'committed' })
      const replay = service.apply(request)
      expect(replay).toEqual(first)
      expect(evictCount, '同号重放不重跑匹配').toBe(1)
      const snapshot = h.coordinator.getSnapshot(generation)
      expect(snapshot.past.map((unit) => unit.unitId)).toEqual(['el-e-f-1', 'an-p-f-3'])
      expect(snapshot.future).toEqual([])
      expect(snapshot.version).toBe(4)
    } finally {
      h.db.close()
    }
  })

  it('reader 边界域限定：同来源字符串且同 paper 依赖的图单元幸存并可撤（真实服务/迁移库）', async () => {
    const h = makeHarness()
    try {
      const generation = h.startSession()
      const closedInstance = 'shared-closed-instance'
      // 图单元=真实 edge-label：边 e-f 端点 n-f1 绑定 paper p-f → 事务内重建 deps 含 paper(p-f)
      expect(await h.coordinator.submit(generation, labelReq(h, 1, 'e-f', F, '同源图改', closedInstance))).toMatchObject({ status: 'committed' })
      expect(await h.coordinator.submit(generation, annotationReq(h, 2, 'p-f', closedInstance))).toMatchObject({ status: 'committed' })
      const seeded = h.coordinator.getSnapshot(generation)
      const graphUnit = seeded.past.find((unit) => unit.domain === 'lineage')
      const readerUnit = seeded.past.find((unit) => unit.domain === 'reader')
      expect(graphUnit).toBeDefined()
      expect(readerUnit).toBeDefined()
      expect(graphUnit!.sourceInstance).toBe(closedInstance)
      expect(readerUnit!.sourceInstance).toBe(closedInstance)
      const paperKey = singleKindKey('paper', 'p-f')
      expect(graphUnit!.entityDeps, '图单元真实依赖在场').toBeDefined()
      expect(readerUnit!.entityDeps, 'reader 单元依赖在场').toBeDefined()
      expect(entityDepsHitSet(graphUnit!.entityDeps!, entityKeySet([paperKey])), '图单元真实依赖含相同 paper(p-f)').toBe(true)
      expect(entityDepsHitSet(readerUnit!.entityDeps!, entityKeySet([paperKey])), 'reader 单元依赖含 paper(p-f)').toBe(true)
      let evictCount = 0
      const service = makeService(h, { onEvict: () => { evictCount += 1 } })
      const response = service.apply(readerBoundary(generation, 'p-f', closedInstance, { boundaryId: 'b-domain' }))
      expect(response).toMatchObject({ phase: 'committed', boundaryId: 'b-domain', epoch: 1, version: 3 })
      expect(evictCount).toBe(1)
      const after = h.coordinator.getSnapshot(generation)
      expect(after.past.map((unit) => unit.unitId), '仅 reader 侧被清；同键图单元幸存').toEqual([graphUnit!.unitId])
      expect(after.future).toEqual([])
      expect(after.version).toBe(3)
      // 旧图回执的来源字符串与 reader 相同：lineage 域未截止，图单元仍可撤
      const undone = await h.coordinator.submit(generation, undoReq(h, 3, graphUnit!.unitId, 3, closedInstance))
      expect(undone, '关页清 reader 后同键图单元仍可撤').toMatchObject({ status: 'committed' })
      expect(h.repos.lineageHistory.getEdge('e-f')!.label).toBe('名F')
      expect(h.coordinator.getSnapshot(generation).version).toBe(4)
    } finally {
      h.db.close()
    }
  })

  it('reader 真边界未提交/过代/historyFault/evict 异常零清（跨域旁项原样）', async () => {
    const h = makeHarness()
    try {
      const generation = h.startSession()
      expect(await h.coordinator.submit(generation, annotationReq(h, 1, 'p-f', 'tab-old'))).toMatchObject({ status: 'committed' })
      expect(await h.coordinator.submit(generation, labelReq(h, 2, 'e-f', F, '旁项图改', 'gen-f'))).toMatchObject({ status: 'committed' })
      const fault = { current: false }
      let evictCount = 0
      let throwOnEvict = false
      const service = makeService(h, {
        fault,
        onEvict: () => { evictCount += 1 },
        throwOnEvict: () => throwOnEvict
      })
      // 未提交（不调用边界）：栈原样零清除
      expect(unitIds(h, generation, 'past')).toEqual(['an-p-f-1', 'el-e-f-2'])
      expect(h.coordinator.getSnapshot(generation).version).toBe(2)
      // historyFault 锁定期（当前活跃代际）：failed 零清除零 evict
      fault.current = true
      expect(service.apply(readerBoundary(generation, 'p-f', 'tab-old', { boundaryId: 'b-fault' }))).toMatchObject({ phase: 'failed', reason: 'history-fault' })
      expect(evictCount).toBe(0)
      expect(unitIds(h, generation, 'past')).toEqual(['an-p-f-1', 'el-e-f-2'])
      expect(h.coordinator.getSnapshot(generation).version).toBe(2)
      fault.current = false
      // 旧代代际：stale 零 evict 零清除（新代有单元也原样）
      const nextGeneration = h.startSession()
      expect(h.coordinator.getSnapshot(nextGeneration)).toMatchObject({ status: 'active', version: 0 })
      expect(service.apply(readerBoundary(generation, 'p-f', 'tab-old', { boundaryId: 'b-old' }))).toMatchObject({ phase: 'stale' })
      expect(evictCount).toBe(0)
      expect(await h.coordinator.submit(nextGeneration, annotationReq(h, 3, 'p-f', 'tab-next'))).toMatchObject({ status: 'committed' })
      expect(await h.coordinator.submit(nextGeneration, labelReq(h, 4, 'e-f', F, '旁项新图改', 'gen-new'))).toMatchObject({ status: 'committed' })
      expect(service.apply(readerBoundary(generation, 'p-f', 'tab-next', { boundaryId: 'b-old-2' }))).toMatchObject({ phase: 'stale' })
      expect(evictCount).toBe(0)
      expect(unitIds(h, nextGeneration, 'past')).toEqual(['an-p-f-3', 'el-e-f-4'])
      expect(h.coordinator.getSnapshot(nextGeneration).version).toBe(2)
      // 主端 evict 异常：按原 historyFault 处理（failed＋锁登记，零清除）；锁定期不再 evict
      throwOnEvict = true
      expect(service.apply(readerBoundary(nextGeneration, 'p-f', 'tab-next', { boundaryId: 'b-throw' }))).toMatchObject({ phase: 'failed', reason: 'evict-boom' })
      expect(evictCount).toBe(1)
      expect(fault.current, 'evict 异常置 historyFault 锁').toBe(true)
      expect(unitIds(h, nextGeneration, 'past')).toEqual(['an-p-f-3', 'el-e-f-4'])
      expect(h.coordinator.getSnapshot(nextGeneration).version).toBe(2)
      expect(service.apply(readerBoundary(nextGeneration, 'p-f', 'tab-next', { boundaryId: 'b-after' }))).toMatchObject({ phase: 'failed', reason: 'history-fault' })
      expect(evictCount).toBe(1)
    } finally {
      h.db.close()
    }
  })

  it('课题重建后旧代边界与 typed evict stale 零清；新代 F 新动作可撤', async () => {
    const h = makeHarness()
    try {
      const firstGeneration = h.startSession()
      await seedSingleFolderStack(h, firstGeneration)
      expect(h.coordinator.evict(firstGeneration, graphEvictCause(F, 'gen-f-old'))).toMatchObject({ status: 'evicted' })
      const service = makeService(h)
      // 课题重建（换代）：全新空栈——旧代 boundaryId/evict stale、新代 F 位移正常提交撤销
      const nextGeneration = h.startSession()
      expect(h.coordinator.getSnapshot(nextGeneration)).toMatchObject({ status: 'active', version: 0 })
      expect(service.apply(readerBoundary(firstGeneration, 'p-f', 'tab-same-folder'))).toMatchObject({ phase: 'stale' })
      expect(h.coordinator.evict(firstGeneration, graphEvictCause(F, 'gen-f-old'))).toMatchObject({ status: 'stale' })
      expect(await h.coordinator.submit(nextGeneration, labelReq(h, 50, 'e-f', F, '改F新', 'gen-f-new'))).toMatchObject({ status: 'committed' })
      expect(await h.coordinator.submit(nextGeneration, undoReq(h, 51, 'el-e-f-50', 1, 'gen-f-new'))).toMatchObject({ status: 'committed' })
      expect(h.repos.lineageHistory.getEdge('e-f')!.label).toBe('改F1')
    } finally {
      h.db.close()
    }
  })
})
