/**
 * W7c 恢复替换作用域过期测试（真实 SQLite＋真实 W3 两图位移＋真实 W2 reader
 * ＋真实边界服务与协调器直连；夹具单源=w7-recovery-eviction-fixture）。
 * 覆盖（计划独立验收清单）：边界只清目标图 lineage 域双侧（栈位两侧夹杂）、
 * 其他图两侧顺序原样、同夹 reader 历史/批注全保留（W1 域限定）、其他 scope
 * 水线与目标水线、课题 generation 不动、版本推进一次、剩余真实顶可继续执行；
 * 等值匹配不误清同图新会话（结算面登记 sourceInstance；旧代迟到正/逆意图
 * 零 SQL）；同 boundaryId 重复幂等返原终态不删后来新单元；未提交/旧代/
 * historyFault 零清；课题重建后 F 新动作可撤。grant 摘除与匹配算法由 G 的
 * topic-history-eviction 测试承载（同算法共用，W3 路径无 remount 资格源）。
 */
import { describe, expect, it } from 'vitest'
import { createTopicScopeBoundaryService } from '../../../src/main/services/history/topic-scope-boundary'
import {
  WS,
  F,
  makeHarness,
  moveReq,
  undoReq,
  lineageBoundary,
  seedStack
} from './w7-recovery-eviction-fixture'

describe('恢复替换 lineage 域作用域过期（真实 SQLite/W3/W2）', () => {
  it('边界只清目标图 lineage 域双侧：旁图两侧原序、同夹 reader 全保留、水线/代际/版本、剩余顶可执行', async () => {
    const h = makeHarness()
    try {
      const generation = h.coordinator.newSession(WS).sessionGeneration
      await seedStack(h, generation, 'gen-f-old', 'gen-g')
      const before = h.coordinator.getSnapshot(generation)
      expect(before.version).toBe(9)
      const evictCalls: string[] = []
      const service = createTopicScopeBoundaryService({
        isGenerationActive: (gen) => h.coordinator.getSnapshot(gen).status === 'active',
        currentWorkspaceId: () => WS,
        isHistoryFaulted: () => false,
        evict: (gen, cause) => {
          evictCalls.push(cause.kind === 'expire-scope' ? `${cause.kind}:${cause.domain}:${cause.keys.map((key) => key.kind === 'edge-pair' ? `${key.fromNode}>${key.toNode}` : key.kind === 'paper-tag' ? `${key.paperId}~${key.tagId}` : `${key.kind}:${key.id}`).join(',')}:${cause.closedInstance}` : cause.kind)
          return h.coordinator.evict(gen, cause)
        },
        markHistoryFault: () => undefined
      })
      const response = service.apply(lineageBoundary(generation, { closedInstance: 'gen-f-old' }))
      expect(response).toMatchObject({ phase: 'committed', boundaryId: 'b-replace', epoch: 1, version: 10 })
      expect(evictCalls).toEqual(['expire-scope:lineage:graph:__main__:gen-f-old'])
      const after = h.coordinator.getSnapshot(generation)
      // 目标图 F 两侧清零；旁图 G 两侧原序原样；同夹 reader 与旁篇 reader 双侧保留
      expect(after.past.map((unit) => unit.unitId)).toEqual(['mv-n-g1-2', 'an-p-f-3'])
      expect(after.future.map((unit) => unit.unitId)).toEqual(['an-p-g-5', 'mv-n-g2-6'])
      expect(after.version, '清除实际变化才推进一次').toBe(10)
      expect(after.generation, '课题 sessionGeneration 不动').toBe(generation)
      // 同 scope 二枚边界（第二旧实例无单元）epoch 推进零移除零版本；G scope 水线独立从 1 起算
      const second = service.apply(lineageBoundary(generation, { closedInstance: 'gen-f-older', boundaryId: 'b-2' }))
      expect(second).toMatchObject({ phase: 'committed', epoch: 2, version: 10 })
      // 剩余真实顶可继续执行：同夹 reader 顶可撤（库端态随真实逆写）
      expect(await h.coordinator.submit(generation, undoReq(20, 'an-p-f-3', 10, 'tab-same-folder'))).toMatchObject({ status: 'committed' })
      expect(h.db.prepare('SELECT COUNT(*) c FROM annotations WHERE paper_id = ?').get('p-f')).toEqual({ c: 0 })
      // 截止集拒绝旧图会话迟到意图（正向与逆向信封两径——零 SQL 零栈动零版本）
      const lateForward = await h.coordinator.submit(generation, moveReq(22, 'n-f1', F, { x: 1, y: 1 }, { x: 9, y: 9 }, 'gen-f-old'))
      expect(lateForward).toMatchObject({ status: 'rejected', reason: 'history-instance-expired' })
      const lateUndo = await h.coordinator.submit(generation, undoReq(23, 'mv-n-g1-2', 11, 'gen-f-old'))
      expect(lateUndo).toMatchObject({ status: 'rejected', reason: 'history-instance-expired' })
      // 同一真实顶携正确身份仍可执行（旁图 G 顶可撤——库端态随真实逆写）
      expect(await h.coordinator.submit(generation, undoReq(24, 'mv-n-g1-2', 11, 'gen-g'))).toMatchObject({ status: 'committed' })
      expect(h.repos.lineage.listGraph().nodes.find((n) => n.id === 'n-g1')).toMatchObject({ x: 3, y: 3 })
      expect(h.coordinator.getSnapshot(generation).version).toBe(12)
    } finally {
      h.db.close()
    }
  })

  it('等值匹配不误清同图新会话：replace 后新代位移可提交可撤销、结算面登记来源实例', async () => {
    const h = makeHarness()
    try {
      const generation = h.coordinator.newSession(WS).sessionGeneration
      await seedStack(h, generation, 'gen-f-old', 'gen-g')
      const service = createTopicScopeBoundaryService({
        isGenerationActive: (gen) => h.coordinator.getSnapshot(gen).status === 'active',
        currentWorkspaceId: () => WS,
        isHistoryFaulted: () => false,
        evict: (gen, cause) => h.coordinator.evict(gen, cause),
        markHistoryFault: () => undefined
      })
      expect(service.apply(lineageBoundary(generation, { closedInstance: 'gen-f-old' }))).toMatchObject({ phase: 'committed' })
      // 替换后图会话新代（genCounter 单调）：同图 F 新代位移可提交——结算单元登记来源实例
      const beforeVersion = h.coordinator.getSnapshot(generation).version
      expect(await h.coordinator.submit(generation, moveReq(30, 'n-f1', F, { x: 5, y: 5 }, { x: 10, y: 10 }, 'gen-f-new'))).toMatchObject({ status: 'committed' })
      const stamped = h.coordinator.getSnapshot(generation).past.find((unit) => unit.unitId === 'mv-n-f1-30')
      expect(stamped?.sourceInstance, 'main 结算面登记 origin 会话身份').toBe('gen-f-new')
      // 新代单元可撤销——G/R1 放行用例（新会话不被旧边界命中）
      expect(await h.coordinator.submit(generation, undoReq(31, 'mv-n-f1-30', beforeVersion + 1, 'gen-f-new'))).toMatchObject({ status: 'committed' })
      expect(h.repos.lineage.listGraph().nodes.find((n) => n.id === 'n-f1')).toMatchObject({ x: 5, y: 5 })
    } finally {
      h.db.close()
    }
  })

  it('同 boundaryId 重放幂等返原终态：不删后来新单元、evict 不再调用', async () => {
    const h = makeHarness()
    try {
      const generation = h.coordinator.newSession(WS).sessionGeneration
      await seedStack(h, generation, 'gen-f-old', 'gen-g')
      let evictCount = 0
      const service = createTopicScopeBoundaryService({
        isGenerationActive: (gen) => h.coordinator.getSnapshot(gen).status === 'active',
        currentWorkspaceId: () => WS,
        isHistoryFaulted: () => false,
        evict: (gen, cause) => {
          evictCount += 1
          return h.coordinator.evict(gen, cause)
        },
        markHistoryFault: () => undefined
      })
      const first = service.apply(lineageBoundary(generation, { closedInstance: 'gen-f-old' }))
      expect(first).toMatchObject({ phase: 'committed', epoch: 1, version: 10 })
      // 首次 commit 后新代单元入栈（不得被幂等重放删除）
      expect(await h.coordinator.submit(generation, moveReq(40, 'n-f1', F, { x: 5, y: 5 }, { x: 11, y: 11 }, 'gen-f-new'))).toMatchObject({ status: 'committed' })
      const replay = service.apply(lineageBoundary(generation, { closedInstance: 'gen-f-old' }))
      expect(replay).toEqual(first)
      expect(evictCount, '同号重放不重跑匹配').toBe(1)
      expect(h.coordinator.getSnapshot(generation).past.map((unit) => unit.unitId)).toEqual(['mv-n-g1-2', 'an-p-f-3', 'mv-n-f1-40'])
    } finally {
      h.db.close()
    }
  })

  it('未提交/旧代/historyFault 零清（单相无 cancel 相位；替换前失败不动双侧）', async () => {
    const h = makeHarness()
    try {
      const generation = h.coordinator.newSession(WS).sessionGeneration
      await seedStack(h, generation, 'gen-f-old', 'gen-g')
      const fault = { current: false }
      let evictCount = 0
      const service = createTopicScopeBoundaryService({
        isGenerationActive: (gen) => h.coordinator.getSnapshot(gen).status === 'active',
        currentWorkspaceId: () => WS,
        isHistoryFaulted: () => fault.current,
        evict: (gen, cause) => {
          evictCount += 1
          return h.coordinator.evict(gen, cause)
        },
        markHistoryFault: () => {
          fault.current = true
        }
      })
      // 未提交（取消/载入前失败＝renderer 不发 boundary）：栈原样零登记
      expect(h.coordinator.getSnapshot(generation).version).toBe(9)
      expect(h.coordinator.getSnapshot(generation).past).toHaveLength(3)
      // historyFault 锁定期（当前活跃代际）：failed 零清除零登记
      fault.current = true
      expect(service.apply(lineageBoundary(generation, { boundaryId: 'b-fault' }))).toMatchObject({ phase: 'failed', reason: 'history-fault' })
      expect(evictCount).toBe(0)
      expect(h.coordinator.getSnapshot(generation).version).toBe(9)
      // 旧代 boundaryId：stale 零 evict 零清除（换代=新会话零单元零版本）
      const nextGeneration = h.coordinator.newSession(WS).sessionGeneration
      expect(service.apply(lineageBoundary(generation))).toMatchObject({ phase: 'stale' })
      expect(evictCount).toBe(0)
      expect(h.coordinator.getSnapshot(nextGeneration).version).toBe(0)
    } finally {
      h.db.close()
    }
  })

  it('课题重建后 F 新动作可撤：全新会话零旧单元，位移撤销成功（边界不跨代）', async () => {
    const h = makeHarness()
    try {
      const firstGeneration = h.coordinator.newSession(WS).sessionGeneration
      await seedStack(h, firstGeneration, 'gen-f-old', 'gen-g')
      const service = createTopicScopeBoundaryService({
        isGenerationActive: (gen) => h.coordinator.getSnapshot(gen).status === 'active',
        currentWorkspaceId: () => WS,
        isHistoryFaulted: () => false,
        evict: (gen, cause) => h.coordinator.evict(gen, cause),
        markHistoryFault: () => undefined
      })
      expect(service.apply(lineageBoundary(firstGeneration, { closedInstance: 'gen-f-old' }))).toMatchObject({ phase: 'committed' })
      // 课题重建（换代）：全新空栈——旧代 boundaryId stale、新代 F 位移正常提交撤销
      const nextGeneration = h.coordinator.newSession(WS).sessionGeneration
      expect(h.coordinator.getSnapshot(nextGeneration)).toMatchObject({ status: 'active', version: 0 })
      expect(service.apply(lineageBoundary(firstGeneration))).toMatchObject({ phase: 'stale' })
      expect(await h.coordinator.submit(nextGeneration, moveReq(50, 'n-f1', F, { x: 5, y: 5 }, { x: 12, y: 12 }, 'gen-f-new'))).toMatchObject({ status: 'committed' })
      expect(await h.coordinator.submit(nextGeneration, undoReq(51, 'mv-n-f1-50', 1, 'gen-f-new'))).toMatchObject({ status: 'committed' })
      expect(h.repos.lineage.listGraph().nodes.find((n) => n.id === 'n-f1')).toMatchObject({ x: 5, y: 5 })
    } finally {
      h.db.close()
    }
  })
})
