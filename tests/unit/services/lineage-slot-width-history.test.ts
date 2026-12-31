/**
 * [UI02-6 月内占槽数据与历史·存储块] 手调月组的精确恢复、语义指纹与 history-unit 最终图
 * 守卫（真库）。依据：docs/design/2026-12-14_folder-workflow-requirements.md「月内落槽」
 * （手动行列与空位保留；一次撤销或重做同时恢复卡位）；docs/superpowers/plans/
 * 2026-12-14-folder-workflow.md「整体界面改造与专项验收」第 6 项。W9⑦ 拖放意图的
 * 正向核对不在本件；本件以 service.patchNode 逐卡写入复现其落笔结果。
 *
 * 锁定面（always-active，裸 describe）：
 * - 精确恢复：putNodeExact 按指定值写 slot 与 slot_width（含 null），不改 created_at。
 * - 语义指纹含槽宽：null≡缺省；仅槽宽不同即判 HISTORY_STALE（写前零写）。
 * - 最终图守卫只判逆写触及的目标手调月组（至少一卡有槽宽的 (folderId,year,month) 组），
 *   拒绝三类冲突并整 unit 零写：混宽（组内槽宽不一致或有自动卡）、重格（两卡同占一格）、
 *   槽位缺失（手调组内有 slot=NULL 的卡）。自动月组不判；手调组留有空位、或有同宽且
 *   落 max+1 的后入卡时不拦正常撤销/重做。
 * - 正式路径：改年月移入是库即时写（不进历史）；手调后移入再撤销首拖、或首拖撤销后
 *   移入再重做，都会留下混宽月组，由守卫拒绝。
 */
import { widthOf, readGrid, type Cell, bySlot, cellOf } from '../../utils/lineage-slot-grid'
import { describe, expect, it } from 'vitest'
import type { LineageHistoryRepo } from '../../../src/main/db/repos/lineage-history.repo'
import { createLineageHistoryUnitService, type LineageHistoryUnitService } from '../../../src/main/services/lineage/lineage-history-unit.service'
import { createLineageService, type LineageService } from '../../../src/main/services/lineage/lineage.service'
import { createLibraryService } from '../../../src/main/services/library.service'
import { lineageEntityFingerprint, type LineageEntityDelta } from '../../../src/shared/ipc/lineage-history.schemas'
import type { LineageNode } from '../../../src/shared/models/lineage'
import { makeLineageDb, seedPaper, type Db, type Repos } from '../../utils/lineage-history-db'

interface Thrown {
  code: string
  reason?: string
  message: string
}

const FOLDER = '__main__'
const TX_NOW = '2026-06-01T00:00:00.000Z'
const WRITE_METHODS = ['putNodeExact', 'putEdgeExact', 'putFloatingNoteExact', 'removeNode', 'removeEdge', 'removeFloatingNote']
/** 主图 2020 年 3 月组：首拖前的自动排布、首拖后的手调排布（丙落第二行右槽，空位 2、3） */
const AUTO: Cell[] = [
  ['甲', 0, null],
  ['乙', 1, null],
  ['丙', 2, null]
]
const MANUAL: Cell[] = [
  ['甲', 0, 528],
  ['乙', 1, 528],
  ['丙', 4, 528]
]
/** 指纹与 schema 断言用的最小节点（自动排布的一卡） */
const AUTO_NODE = {
  id: 'n-1',
  paperId: 'p-1',
  title: '甲',
  year: 2020,
  x: null,
  y: null,
  month: 3,
  slot: 0,
  folderId: FOLDER,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
}

interface Rig {
  db: Db
  repos: Repos
  svc: LineageService
  library: ReturnType<typeof createLibraryService>
  history: LineageHistoryUnitService
  /** history repo 写方法调用序（零写断言面） */
  calls: string[]
  a: LineageNode
  b: LineageNode
  c: LineageNode
  /** 另一年月组的卡（2021 年 3 月）；改其年月即库即时写入组 */
  x: LineageNode
  /** 主图 2020 年 3 月组格表（按 slot 升序） */
  grid(): Cell[]
}


/** 包装 history repo：记录写方法调用序 */
function instrument(repo: LineageHistoryRepo): { repo: LineageHistoryRepo; calls: string[] } {
  const calls: string[] = []
  const wrapped = new Proxy(repo, {
    get(target, prop) {
      const value = target[prop as keyof LineageHistoryRepo]
      if (typeof value !== 'function' || !WRITE_METHODS.includes(String(prop))) return value
      return (...args: unknown[]) => {
        const first = args[0] as string | { id: string }
        calls.push(`${String(prop)}:${typeof first === 'string' ? first : first.id}`)
        return (value as (...a: unknown[]) => unknown).apply(target, args)
      }
    }
  })
  return { repo: wrapped, calls }
}

/** 主图 2020 年 3 月组 甲乙丙（自动，slot 0/1/2）与 2021 年 3 月组 戊（slot 0） */
function makeRig(): Rig {
  const { db, repos } = makeLineageDb()
  const { repo, calls } = instrument(repos.lineageHistory)
  const history = createLineageHistoryUnitService({
    historyRepo: repo,
    meta: repos.lineage,
    listGraph: () => repos.lineage.listGraph(),
    folderExists: (id) => repos.folders.findById(id) !== null,
    paperExists: (id) => repos.papers.findById(id) !== null,
    paperFolderIdOf: (id) => repos.papers.folderIdOf(id),
    withTransaction: repos.withTransaction,
    now: () => TX_NOW
  })
  const svc = createLineageService({ repo: repos.lineage })
  const node = (paperId: string, title: string, year: number, slot: number): LineageNode => {
    seedPaper(db, paperId)
    return repos.lineage.upsertNode({ paperId, title, year, x: null, y: null, month: 3, slot })
  }
  const grid = (): Cell[] =>
    readGrid(repos, FOLDER)
  return {
    db,
    repos,
    svc,
    library: createLibraryService({ repos }),
    history,
    calls,
    a: node('p-a', '甲', 2020, 0),
    b: node('p-b', '乙', 2020, 1),
    c: node('p-c', '丙', 2020, 2),
    x: node('p-x', '戊', 2021, 0),
    grid
  }
}

/**
 * 拖放落位的正向写入（=main slot-reroute 落笔面：service.patchNode 逐卡主权透写）。
 * 返回该项的节点 delta：before=写前服务器行、after=写后服务器行（历史数组序=入参序）。
 */
function drag(rig: Rig, cards: Array<[LineageNode, number]>, width: number | null): LineageEntityDelta[] {
  const read = (id: string) => rig.repos.lineageHistory.getNode(id)!
  const before = cards.map(([n]) => read(n.id))
  const after = cards.map(([n, slot]) => rig.svc.patchNode(n.id, { slot, slotWidth: width }))
  return cards.map(([n], i): LineageEntityDelta => ({ kind: 'node', id: n.id, before: before[i]!, after: after[i]! }))
}

const req = (changes: LineageEntityDelta[], direction: 'undo' | 'redo' = 'undo') => ({
  folderId: FOLDER,
  unitId: 'unit-slot',
  direction,
  changes
})

function conflictOf(fn: () => unknown): Thrown {
  try {
    fn()
  } catch (e) {
    const err = e as Thrown
    return { code: err.code ?? '', reason: err.reason, message: err.message }
  }
  return { code: '', message: '' }
}

/** 三张受守卫表与删事件日志的全量行（逐行比对——整 unit 零写） */
const guardedState = (db: Db): Record<string, unknown[]> => ({
  nodes: db.prepare('SELECT * FROM lineage_nodes ORDER BY id').all(),
  edges: db.prepare('SELECT * FROM lineage_edges ORDER BY id').all(),
  floatingNotes: db.prepare('SELECT * FROM floating_notes ORDER BY id').all(),
  deletionEvents: db.prepare('SELECT * FROM deletion_events ORDER BY seq').all()
})

/** 逆写被最终图守卫拒绝的统一断言：拒因、history repo 零写、全量行不变 */
function expectGuardRejected(rig: Rig, stateBefore: Record<string, unknown[]>, run: () => unknown, message: string): void {
  const err = conflictOf(run)
  expect(err.code).toBe('CONFLICT')
  expect(err.reason).toBe('HISTORY_GRAPH_INVALID')
  expect(err.message).toContain(message)
  expect(rig.calls).toEqual([])
  expect(guardedState(rig.db)).toEqual(stateBefore)
}

describe('精确恢复与语义指纹', () => {
  it('putNodeExact 按指定值写 slot 与 slot_width（含 null），getNode/listGraph 回读；created_at 不改写', () => {
    const rig = makeRig()
    const history = rig.repos.lineageHistory
    history.putNodeExact({ ...rig.a, slot: 4, slotWidth: 528 })
    expect([history.getNode(rig.a.id)!.slot, widthOf(history.getNode(rig.a.id)!)]).toEqual([4, 528])
    expect(widthOf(rig.repos.lineage.listGraph().nodes.find((n) => n.id === rig.a.id)!)).toBe(528)
    history.putNodeExact({ ...rig.a, slot: 2, slotWidth: null })
    expect([history.getNode(rig.a.id)!.slot, widthOf(history.getNode(rig.a.id)!)]).toEqual([2, null])
    expect(history.getNode(rig.a.id)!.createdAt).toBe(rig.a.createdAt)
    rig.db.close()
  })

  it('指纹含槽宽：null≡缺省；仅槽宽不同=指纹不同（同格与变格都判别）；updatedAt/isStarred 不入指纹', () => {
    const fp = (entity: unknown) => lineageEntityFingerprint('node', entity)
    expect(fp({ ...AUTO_NODE, slotWidth: undefined })).toBe(fp({ ...AUTO_NODE, slotWidth: null }))
    expect(fp({ ...AUTO_NODE, slotWidth: null })).toBe(fp(AUTO_NODE))
    expect(fp({ ...AUTO_NODE, slotWidth: 528 })).not.toBe(fp(AUTO_NODE))
    expect(fp({ ...AUTO_NODE, slotWidth: 528 })).not.toBe(fp({ ...AUTO_NODE, slotWidth: 628 }))
    expect(fp({ ...AUTO_NODE, slot: 4, slotWidth: 528 })).not.toBe(fp({ ...AUTO_NODE, slotWidth: 528 }))
    expect(fp({ ...AUTO_NODE, slotWidth: 528, updatedAt: '2999-01-01T00:00:00.000Z', isStarred: true })).toBe(
      fp({ ...AUTO_NODE, slotWidth: 528 })
    )
  })

  it('写前核对：冻结后仅槽宽被改→undo 判 HISTORY_STALE，零写', () => {
    const rig = makeRig()
    const after = rig.svc.patchNode(rig.a.id, { slotWidth: 528 })
    rig.svc.patchNode(rig.a.id, { slotWidth: 628 })
    rig.calls.length = 0
    const err = conflictOf(() => rig.history.unit(req([{ kind: 'node', id: rig.a.id, before: rig.a, after }])))
    expect(err.code).toBe('CONFLICT')
    expect(err.reason).toBe('HISTORY_STALE')
    expect(rig.calls).toEqual([])
    expect(widthOf(rig.repos.lineageHistory.getNode(rig.a.id)!)).toBe(628)
    rig.db.close()
  })
})

describe('最终图守卫 —— 合法逆写不被误拦', () => {
  it('同一月组自动与手调交替：自动重排（槽宽恒自动）的 undo/redo 照常；其上首拖的 undo 回自动=合法且响应节点回显，redo 再写回手调并保留两个空位', () => {
    const rig = makeRig()
    // 自动排布内同序换位：只改格号，槽宽恒自动——纯自动月组的逆写不判
    const reorder = drag(rig, [[rig.a, 2], [rig.b, 0], [rig.c, 1]], null)
    const swapped: Cell[] = [
      ['乙', 0, null],
      ['丙', 1, null],
      ['甲', 2, null]
    ]
    expect(rig.grid()).toEqual(swapped)
    rig.history.unit(req(reorder, 'undo'))
    expect(rig.grid()).toEqual(AUTO)
    rig.history.unit(req(reorder, 'redo'))
    expect(rig.grid()).toEqual(swapped)
    // 在自动排布上首拖：甲落第二行右槽（4），未移动的乙丙随整组记录槽宽
    const first = drag(rig, [[rig.b, 0], [rig.c, 1], [rig.a, 4]], 528)
    const manual: Cell[] = [
      ['乙', 0, 528],
      ['丙', 1, 528],
      ['甲', 4, 528]
    ]
    expect(rig.grid()).toEqual(manual)
    // 手动逆写回自动：全组回自动=合法
    const res = rig.history.unit(req(first, 'undo'))
    expect(res.nodes.map(cellOf).sort(bySlot)).toEqual(swapped)
    expect(rig.grid()).toEqual(swapped)
    // 自动再写回手动：恢复真实格号与两个空位（2、3）
    rig.history.unit(req(first, 'redo'))
    expect(rig.grid()).toEqual(manual)
    rig.db.close()
  })

  it('不拦正常逆写：手调月组留有空位且有同宽、落 max+1 的后入卡时，恢复到空位的 undo/redo 照常；删除后恢复到原格位照常', async () => {
    const rig = makeRig()
    drag(rig, [[rig.a, 0], [rig.b, 1], [rig.c, 4]], 528)
    const second = drag(rig, [[rig.b, 2]], 528)
    await rig.library.updateMeta({ paperId: 'p-x', patch: { year: 2020, month: 3 } })
    const withLate = ['戊', 5, 528] as Cell
    expect(rig.grid()).toEqual([['甲', 0, 528], ['乙', 2, 528], ['丙', 4, 528], withLate])
    rig.history.unit(req(second, 'undo'))
    expect(rig.grid()).toEqual([['甲', 0, 528], ['乙', 1, 528], ['丙', 4, 528], withLate])
    rig.history.unit(req(second, 'redo'))
    expect(rig.grid()).toEqual([['甲', 0, 528], ['乙', 2, 528], ['丙', 4, 528], withLate])
    // 删除戊（库即时删）后经 history-unit 恢复到原格位 5
    const xRow = rig.repos.lineageHistory.getNode(rig.x.id)!
    rig.svc.removeNode(rig.x.id)
    rig.history.unit(req([{ kind: 'node', id: xRow.id, before: xRow, after: null }]))
    expect(rig.grid()).toEqual([['甲', 0, 528], ['乙', 2, 528], ['丙', 4, 528], withLate])
    rig.db.close()
  })
})

describe('最终图守卫 —— 逆写触及的目标手调月组的冲突', () => {
  it('正式路径·混宽（undo 方向）：手调后改别卡年月移入（同宽、max+1），再撤销首拖=拒绝整 unit；移入卡改回后同一请求照常', async () => {
    const rig = makeRig()
    const unit = drag(rig, [[rig.a, 0], [rig.b, 1], [rig.c, 4]], 528)
    await rig.library.updateMeta({ paperId: 'p-x', patch: { year: 2020, month: 3 } })
    expect(rig.grid()).toEqual([...MANUAL, ['戊', 5, 528]])
    const stateBefore = guardedState(rig.db)
    rig.calls.length = 0
    expectGuardRejected(rig, stateBefore, () => rig.history.unit(req(unit, 'undo')), '槽宽不一致')
    expect(rig.grid()).toEqual([...MANUAL, ['戊', 5, 528]])
    await rig.library.updateMeta({ paperId: 'p-x', patch: { year: 2021, month: 3 } })
    rig.history.unit(req(unit, 'undo'))
    expect(rig.grid()).toEqual(AUTO)
    rig.db.close()
  })

  it('正式路径·混宽（redo 方向）：首拖撤销（全组自动）后别卡移入，再重做首拖=拒绝整 unit', async () => {
    const rig = makeRig()
    const unit = drag(rig, [[rig.a, 0], [rig.b, 1], [rig.c, 4]], 528)
    rig.history.unit(req(unit, 'undo'))
    await rig.library.updateMeta({ paperId: 'p-x', patch: { year: 2020, month: 3 } })
    expect(rig.grid()).toEqual([...AUTO, ['戊', 3, null]])
    const stateBefore = guardedState(rig.db)
    rig.calls.length = 0
    expectGuardRejected(rig, stateBefore, () => rig.history.unit(req(unit, 'redo')), '槽宽不一致')
    expect(rig.grid()).toEqual([...AUTO, ['戊', 3, null]])
    rig.db.close()
  })

  it('重格：再拖后别卡移入占其原格，撤销再拖=恢复到已被占的格→拒绝整 unit；无后入卡时同一 undo 照常', async () => {
    const rig = makeRig()
    drag(rig, [[rig.a, 0], [rig.b, 1], [rig.c, 4]], 528)
    const second = drag(rig, [[rig.c, 3]], 528)
    await rig.library.updateMeta({ paperId: 'p-x', patch: { year: 2020, month: 3 } })
    expect(rig.grid()).toEqual([
      ['甲', 0, 528],
      ['乙', 1, 528],
      ['丙', 3, 528],
      ['戊', 4, 528]
    ])
    const stateBefore = guardedState(rig.db)
    rig.calls.length = 0
    expectGuardRejected(rig, stateBefore, () => rig.history.unit(req(second, 'undo')), '槽位重叠')
    const control = makeRig()
    drag(control, [[control.a, 0], [control.b, 1], [control.c, 4]], 528)
    const controlSecond = drag(control, [[control.c, 3]], 528)
    control.history.unit(req(controlSecond, 'undo'))
    expect(control.grid()).toEqual(MANUAL)
    rig.db.close()
    control.db.close()
  })

  it('槽位缺失：逆写使目标手调月组出现 slot=NULL 的卡→拒绝整 unit；全组自动时 slot=NULL 不判', () => {
    const rig = makeRig()
    drag(rig, [[rig.a, 0], [rig.b, 1], [rig.c, 4]], 528)
    const row = rig.repos.lineageHistory.getNode(rig.c.id)!
    const stateBefore = guardedState(rig.db)
    rig.calls.length = 0
    expectGuardRejected(rig, stateBefore, () => rig.history.unit(req([{ kind: 'node', id: row.id, before: { ...row, slot: null }, after: row }])), '槽位缺失')
    const control = makeRig()
    const auto = control.repos.lineageHistory.getNode(control.a.id)!
    control.history.unit(req([{ kind: 'node', id: auto.id, before: { ...auto, slot: null }, after: auto }]))
    expect(control.grid()).toEqual([
      ['甲', null, null],
      ['乙', 1, null],
      ['丙', 2, null]
    ])
    rig.db.close()
    control.db.close()
  })

  it('守卫范围：只判逆写触及的目标手调月组——未触及月组的既有混宽不拦本 unit；触及该月组才拒', () => {
    const rig = makeRig()
    seedPaper(rig.db, 'p-d')
    seedPaper(rig.db, 'p-d2')
    const d = rig.repos.lineage.upsertNode({ paperId: 'p-d', title: '丁', year: 2020, x: null, y: null, month: 5, slot: 0 })
    rig.repos.lineage.upsertNode({ paperId: 'p-d2', title: '丁二', year: 2020, x: null, y: null, month: 5, slot: 1 })
    // 五月组经精确写造成既有混宽（丁有槽宽、丁二为自动）
    rig.repos.lineageHistory.putNodeExact({ ...d, slotWidth: 428 })
    // 三月组（自动）重排的 undo 不受五月组影响
    const unit = drag(rig, [[rig.a, 2], [rig.b, 0], [rig.c, 1]], null)
    rig.history.unit(req(unit, 'undo'))
    expect(rig.grid()).toEqual(AUTO)
    // 触及五月组的逆写才被拒
    const row = rig.repos.lineageHistory.getNode(d.id)!
    const stateBefore = guardedState(rig.db)
    rig.calls.length = 0
    expectGuardRejected(rig, stateBefore, () => rig.history.unit(req([{ kind: 'node', id: row.id, before: { ...row, slot: 3 }, after: row }])), '槽宽不一致')
    rig.db.close()
  })
})
