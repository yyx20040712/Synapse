/**
 * W11-L fix-r2 异课题同 ID 真库锚（评审新增；fix-r1 件换代例按复审补强）。
 *
 * 例一（单协调器真实换代＝capability 绑定随换代切库）：同一协调器的适配器/
 * 事务/课题读取经 facade 随换代从 A 切到 B（topic-history-assembly
 * rotateGeneration 语义）；B 以「活跃历史写入库＋同 paperId 真实行与真实可撤
 * 历史在场」状态接受旧代 A 的清史入口（冻结 genA 绑定的删除 evict）与旧代
 * 命令——冻结代寻址=stale 零写、拒绝键零泄漏进活跃代，B 行/栈/版本不动、
 * B 同键撤销仍可执行。两个变异面都须红：
 * - 面 1（冻结代误用当前代）：coordinator sessionFor 忽略代际匹配→冻结代
 *   evict/命令落到活跃 genB→B 栈/版本/探针/撤销断言转红；
 * - 面 2（清史键缺课题隔离）：足迹 repo 跨装配首库缓存→活跃删除键取自 A 库
 *   且 A 根已被冻结代清除→零 evict 零登记→paper 键探针（requestId 30）转
 *   unit-payload-conflict 红（实际红点；B 批注键探针为后置对照）。
 *
 * 例二（双装配，fix-r1 原样保留）：两个独立装配各含同 paperId 行与真实历史，
 * 旧课题删除只清旧侧、拒绝键不跨课题、新课题同键撤销真实可执行。
 *
 * 注意：本件不 db.close()——内存库进程退出回收；例一不闭库同时保证例二运行
 * 期不受任何跨测试缓存连接干扰。
 */
import { describe, expect, it, vi } from 'vitest'
import { singleKindKey } from '../../../src/shared/history/topic-entity-deps'
import type { TopicHistoryUnit } from '../../../src/shared/history/topic-contract'
import { createTestDb } from '../../utils/fixtures'
import { createRepos, type Repos } from '../../../src/main/db/repos'
import { createHistoryDeleteFootprintRepo } from '../../../src/main/db/repos/history-delete-footprint.repo'
import { createHistoryDeletePort, type HistoryDeleteEvictBinding } from '../../../src/main/services/history/history-delete-boundary'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { createPapersService } from '../../../src/main/services/library.service'
import { createImportGate } from '../../../src/main/import-gate'
import { annInput, count, createViaHistory, makeHarness, probe, seedPaperRow, undoTop } from './w7-delete-boundary-fixture'

const PID = 'paper-x' // 两课题同 ID 行

/** 撤销薄包装（fixture undoTop 同型——本件自建协调器用）。 */
function undoOn(
  coordinator: ReturnType<typeof createTopicHistoryCoordinator>,
  generation: string, requestId: number, expectedUnitId: string, expectedHistoryVersion: number
) {
  return coordinator.submit(generation, {
    requestId, direction: 'undo' as const, expectedUnitId, expectedHistoryVersion
  })
}
/** 行数直查（db 直用——本件自建库不经 Harness）。 */
function countOn(db: ReturnType<typeof createTestDb>, table: string, where = '', ...params: unknown[]): number {
  return (db.prepare(`SELECT COUNT(*) c FROM ${table}${where}`).get(...params) as { c: number }).c
}

/** papers 行种子（fixture seedPaperRow 同型 SQL——本件自建库用）。 */
function seedPaperOn(db: ReturnType<typeof createTestDb>, id: string): void {
  db.prepare(
    "INSERT INTO papers (id, file_ref, sha256, title, added_at, updated_at, folder_id) VALUES (?, ?, ?, ?, 't', 't', '__main__')"
  ).run(id, `f/${id}.pdf`, `sha-${id}`, `文献${id}`)
}

describe('W11-L fix-r2 异课题同 ID（真 SQLite 双课题装配）', () => {
  it('换代（capability 绑定随换代切库）：同 ID 真实行与历史随库切换——冻结代清史/命令对活跃 B 零触碰', async () => {
    // 两个真实迁移库（各自独立 SQLite 实例——同 paperId 行各入一库）
    const dbA = createTestDb()
    const reposA = createRepos(dbA)
    const dbB = createTestDb()
    const reposB = createRepos(dbB)
    // capability 换代绑定（container facade 同形）：适配器/事务/课题读取随换代
    // 从 A 切到 B——协调器的领域执行恒落「当前活跃课题库」
    const current: { repos: Repos; workspaceId: string } = { repos: reposA, workspaceId: 'ws-a' }
    const reposFacade = new Proxy(current, {
      get(_t, prop): unknown {
        return (current.repos as unknown as Record<PropertyKey, unknown>)[prop]
      }
    }) as unknown as Repos
    const coordinator = createTopicHistoryCoordinator({
      processEpoch: 'fixr2',
      domainAdapters: new Map([
        ['reader', createReaderTopicAdapter({ repos: reposFacade, currentWorkspaceId: () => current.workspaceId })]
      ]),
      withTransaction: <T,>(fn: () => T): T => current.repos.withTransaction(fn),
      isHistoryFaulted: () => false
    })
    const submitForward = async (
      generation: string, requestId: number, workspaceId: string, paperId: string
    ): Promise<string> => {
      const unit: TopicHistoryUnit = {
        unitId: `u-${requestId}-${crypto.randomUUID()}`,
        domain: 'reader', scopeId: [paperId], command: 'annotation-create',
        forward: { kind: 'annotation-create', workspaceId, paperId, input: annInput() },
        inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
      }
      const res = await coordinator.submit(generation, { requestId, unit })
      if (res.status !== 'committed') throw new Error(`正向失败：${res.status}/${res.reason}`)
      return unit.unitId
    }

    // ── A 活跃期：同 paperId 真实行＋真实正向入史（A 栈非空）──
    const genA = coordinator.newSession('ws-a').sessionGeneration
    seedPaperOn(dbA, PID)
    const unitA = await submitForward(genA, 1, 'ws-a', PID)
    const verA = coordinator.getSnapshot(genA).version
    expect(countOn(dbA, 'papers', ' WHERE id=?', PID)).toBe(1)
    expect(countOn(dbA, 'annotations', ' WHERE paper_id=?', PID)).toBe(1)

    // ── 换代（assembleInto 后 capability.rotateGeneration 同形）：current 切 B
    //    ＋newSession（旧代 deactive＋清栈）──
    current.repos = reposB
    current.workspaceId = 'ws-b'
    const genB = coordinator.newSession('ws-b').sessionGeneration

    // ── B 活跃期：同 paperId 真实行＋B 自己的真实可撤历史（B 栈非空、版本在途；
    //    paper-x 双批注单元——其一留作活跃删除的在册键判别，另立异 id 幸存
    //    单元——B 栈的非相交保留面）──
    seedPaperOn(dbB, PID)
    seedPaperOn(dbB, 'paper-y')
    const unitB1 = await submitForward(genB, 2, 'ws-b', PID)
    const unitB2 = await submitForward(genB, 3, 'ws-b', PID)
    const unitY = await submitForward(genB, 4, 'ws-b', 'paper-y')
    const verB = coordinator.getSnapshot(genB).version
    expect(coordinator.getSnapshot(genB).past.map((u) => u.unitId)).toEqual([unitB1, unitB2, unitY])
    // B 侧批注键=B 正向真实生成的 uuid（面 2 变异的判别键——变异下取自 A 库缺席）
    const annoBIds = (dbB.prepare('SELECT id FROM annotations WHERE paper_id = ? ORDER BY rowid').all(PID) as Array<{ id: string }>).map((r) => r.id)
    expect(annoBIds).toHaveLength(2)
    const annoB1 = annoBIds[0]
    if (annoB1 === undefined) throw new Error('B 侧批注键缺失')

    // ── 交付①：A 的旧代清史入口（冻结 genA 绑定的删除——真实 tx 落 A 库，
    //    evict 按冻结代寻址）──
    const frozenBinding: HistoryDeleteEvictBinding = {
      currentGeneration: () => genA,
      evict: (generation, cause) => coordinator.evict(generation, cause),
      markHistoryFault: () => {
        throw new Error('本例不触达 historyFault')
      }
    }
    const frozenPapers = createPapersService({
      repos: reposA,
      lineagePending: () => false,
      sendFoldersChanged: vi.fn(),
      sendLineageChanged: vi.fn(),
      importGate: createImportGate(),
      historyDelete: createHistoryDeletePort(createHistoryDeleteFootprintRepo(dbA), frozenBinding)
    })
    await expect(frozenPapers.delete({ paperId: PID })).resolves.toEqual({ ok: true })
    // 冻结代删除本体照常（真实 tx 落 A 库：行灭）
    expect(countOn(dbA, 'papers', ' WHERE id=?', PID)).toBe(0)
    expect(countOn(dbA, 'annotations', ' WHERE paper_id=?', PID)).toBe(0)
    // 断言（B 面零触碰）：行/栈/版本原样；冻结代 keysA 零泄漏进活跃代（paper
    // 键探针=unit-payload-conflict；若泄漏→entity-missing 红）
    expect(countOn(dbB, 'papers', ' WHERE id=?', PID)).toBe(1)
    expect(countOn(dbB, 'annotations', ' WHERE id=?', annoB1)).toBe(1)
    expect(countOn(dbB, 'annotations', ' WHERE paper_id=?', 'paper-y')).toBe(1)
    expect(coordinator.getSnapshot(genB).past.map((u) => u.unitId)).toEqual([unitB1, unitB2, unitY])
    expect(coordinator.getSnapshot(genB).version).toBe(verB)
    expect(await coordinator.submit(genB, {
      requestId: 20,
      unit: {
        unitId: 'probe-genb-paper', domain: 'reader', scopeId: ['probe-paper'],
        command: 'annotation-create', entityDeps: { forward: [singleKindKey('paper', PID)], inverse: [singleKindKey('paper', PID)] },
        forward: { kind: 'annotation-create', workspaceId: 'ws-b', paperId: 'no-such-paper', input: annInput() },
        inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
      } as TopicHistoryUnit
    })).toMatchObject({ status: 'rejected', reason: 'unit-payload-conflict' })

    // ── 交付②（前移，fix-r3）：旧代命令（冻结 genA 信封）在 B 同 ID 行/栈
    //    （unitB1/unitB2/unitY）/版本全在场时提交——stale 零写且 B 面零变化
    //    （面 1 变异=冻结代命令落到活跃代→top 冲突 rejected 而非 stale→本段红）──
    const stale = await coordinator.submit(genA, {
      requestId: 40, direction: 'undo' as const, expectedUnitId: unitA, expectedHistoryVersion: verA
    })
    expect(stale.status).toBe('stale')
    expect(countOn(dbB, 'papers', ' WHERE id=?', PID)).toBe(1)
    expect(countOn(dbB, 'annotations', ' WHERE id=?', annoB1)).toBe(1)
    expect(countOn(dbB, 'annotations', ' WHERE paper_id=?', 'paper-y')).toBe(1)
    expect(coordinator.getSnapshot(genB).past.map((u) => u.unitId)).toEqual([unitB1, unitB2, unitY])
    expect(coordinator.getSnapshot(genB).version).toBe(verB)
    // 冻结代信封的撤销零写不改 A 库（stale 路径；A 行已随交付①删除）
    expect(countOn(dbA, 'annotations', ' WHERE paper_id=?', PID)).toBe(0)

    // B 历史仍真实可撤销（栈 LIFO：unitY→unitB2——同键 paper-x 撤销仍可执行，
    // unitB1 的批注行保持在场=活跃删除的在册键源）
    expect((await undoOn(coordinator, genB, 21, unitY, coordinator.getSnapshot(genB).version))).toMatchObject({ status: 'committed' })
    expect(countOn(dbB, 'annotations', ' WHERE paper_id=?', 'paper-y')).toBe(0)
    expect((await undoOn(coordinator, genB, 22, unitB2, coordinator.getSnapshot(genB).version))).toMatchObject({ status: 'committed' })
    expect(countOn(dbB, 'annotations', ' WHERE paper_id=?', PID)).toBe(1)

    // ── 交付③：活跃 B 清史入口（活绑定删除——真实 tx 落 B 库，evict 按当前代
    //    寻址；面 2 变异=足迹键取自 A 库且 A 根已被冻结代清除→零 evict 零登记
    //    →paper 键探针（requestId 30）转 payload-conflict 红=实际红点；B 批注键
    //    探针为其后置对照）──
    const liveBinding: HistoryDeleteEvictBinding = {
      currentGeneration: () => genB,
      evict: (generation, cause) => coordinator.evict(generation, cause),
      markHistoryFault: () => {
        throw new Error('本例不触达 historyFault')
      }
    }
    const livePapers = createPapersService({
      repos: reposB,
      lineagePending: () => false,
      sendFoldersChanged: vi.fn(),
      sendLineageChanged: vi.fn(),
      importGate: createImportGate(),
      historyDelete: createHistoryDeletePort(createHistoryDeleteFootprintRepo(dbB), liveBinding)
    })
    await expect(livePapers.delete({ paperId: PID })).resolves.toEqual({ ok: true })
    expect(countOn(dbB, 'papers', ' WHERE id=?', PID)).toBe(0)
    // 拒绝键按 B 库实读登记：paper 键＋B 侧批注键（面 2 判别）；幸存单元/行原样
    expect(await coordinator.submit(genB, {
      requestId: 30,
      unit: {
        unitId: 'probe-genb-paper', domain: 'reader', scopeId: ['probe-paper'],
        command: 'annotation-create', entityDeps: { forward: [singleKindKey('paper', PID)], inverse: [singleKindKey('paper', PID)] },
        forward: { kind: 'annotation-create', workspaceId: 'ws-b', paperId: 'no-such-paper', input: annInput() },
        inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
      } as TopicHistoryUnit
    })).toMatchObject({ status: 'rejected', reason: 'history-entity-missing' })
    expect(await coordinator.submit(genB, {
      requestId: 31,
      unit: {
        unitId: 'probe-genb-anno', domain: 'reader', scopeId: ['probe-paper'],
        command: 'annotation-create', entityDeps: { forward: [singleKindKey('annotation', annoB1)], inverse: [singleKindKey('annotation', annoB1)] },
        forward: { kind: 'annotation-create', workspaceId: 'ws-b', paperId: 'no-such-paper', input: annInput() },
        inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
      } as TopicHistoryUnit
    })).toMatchObject({ status: 'rejected', reason: 'history-entity-missing' })
    // 同键单元（unitB1 已撤→past 空；unitB2 在 future 同键命中）随删除清出、
    // 幸存单元 unitY（paper-y 键不相交）在 future 原样
    expect(coordinator.getSnapshot(genB).past).toHaveLength(0)
    expect(coordinator.getSnapshot(genB).future.map((u) => u.unitId)).toEqual([unitY])
    expect(countOn(dbB, 'annotations', ' WHERE paper_id=?', 'paper-y')).toBe(0)
    expect((await coordinator.submit(genB, {
      requestId: 32, direction: 'redo' as const, expectedUnitId: unitY, expectedHistoryVersion: coordinator.getSnapshot(genB).version
    }))).toMatchObject({ status: 'committed' })
    expect(countOn(dbB, 'annotations', ' WHERE paper_id=?', 'paper-y')).toBe(1)

  })

  it('双装配：旧课题删除只清旧侧——新课题同 ID 行/历史/撤销零触碰、删除拒绝键不跨课题', async () => {
    const a = makeHarness()
    const b = makeHarness()
    seedPaperRow(a, PID)
    seedPaperRow(b, PID)
    // 两课题各自真实正向入史（批注行各库独立 UUID——同串键仅 paper 键）
    const unitB = await createViaHistory(b, 1, PID)
    const unitA = await createViaHistory(a, 1, PID)
    const verB = b.coordinator.getSnapshot(b.generation).version
    // 删前前置证：A 侧历史非空（past 顶=unitA——缺失则本例清除面断言空转）
    expect(a.coordinator.getSnapshot(a.generation).past.map((u) => u.unitId)).toEqual([unitA])

    // 旧课题（A）侧删除：清除只落 A
    await expect(a.papers.delete({ paperId: PID })).resolves.toEqual({ ok: true })
    // A 侧清除面：行灭＋历史清＋拒绝键登记
    expect(count(a, 'papers', ' WHERE id=?', PID)).toBe(0)
    expect(count(a, 'annotations', ' WHERE paper_id=?', PID)).toBe(0)
    expect(a.coordinator.getSnapshot(a.generation).past).toHaveLength(0)
    expect(await probe(a, 5, [singleKindKey('paper', PID)])).toMatchObject({
      status: 'rejected', reason: 'history-entity-missing'
    })

    // 新课题（B）侧零触碰：行/历史/版本原样
    expect(count(b, 'papers', ' WHERE id=?', PID)).toBe(1)
    expect(count(b, 'annotations', ' WHERE paper_id=?', PID)).toBe(1)
    expect(b.coordinator.getSnapshot(b.generation).past.map((u) => u.unitId)).toEqual([unitB])
    expect(b.coordinator.getSnapshot(b.generation).version).toBe(verB)
    // B 侧 paper 键探针不误中（A 侧删除拒绝键不跨课题——键未登记→admission
    // 放行、探针载荷门拒 unit-payload-conflict）
    expect(await probe(b, 5, [singleKindKey('paper', PID)])).toMatchObject({
      status: 'rejected', reason: 'unit-payload-conflict'
    })
    // 新课题同 ID 历史真实可撤销（数据＋历史双证明）
    expect((await undoTop(b, 2, unitB)).status).toBe('committed')
    expect(count(b, 'annotations', ' WHERE paper_id=?', PID)).toBe(0)
  })
})
