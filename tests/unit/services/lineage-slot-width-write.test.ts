/**
 * [UI02-6 月内占槽数据与历史·存储块] lineage_nodes.slot_width 模型与普通写链路（真库）。
 * 依据：docs/design/2026-12-14_folder-workflow-requirements.md「月内落槽」（手动行列与
 * 空位保留、重开不改写布局）；docs/superpowers/plans/2026-12-14-folder-workflow.md
 * 「整体界面改造与专项验收」第 6 项。本件只锁存储面；拖放意图、预览与走线不在本件。
 *
 * 锁定面（always-active，裸 describe）：
 * - 模型：slotWidth 可选可空，null/缺省=自动；值域=两行容量对应最小内容宽 228+100k
 *   （偶行/奇行每行卡数：228→1/1、328→2/1、428→2/2、528→3/2、628→3/3）。
 * - 普通 upsert（repo 写面）全行替换：带值落库、null/缺省落 NULL；listGraph、
 *   nodeByPaperId、graph 读面回读。
 * - service.patchNode（首拖整组的 main 写入口，不经普通 IPC）：同组显式值、显式 null、
 *   缺省保留；跨组沿目标组（slot=目标组 max+1，slotWidth=目标组现行槽宽，自动组=null）；
 *   值域外 INVALID_REQUEST 零写。
 * - 普通 IPC 请求不扩：lineage/patch-node 请求 schema 拒 slotWidth；history-unit 请求
 *   schema 的节点 delta 携合法 slotWidth 过检、携值域外 slotWidth 拒（精确恢复入口）。
 */
import { widthOf, readGrid as grid, type Cell, cellOf } from '../../utils/lineage-slot-grid'
import { describe, expect, it } from 'vitest'
import { DomainError } from '../../../src/main/services/shared/domain-error'
import { createLineageService, type LineageService } from '../../../src/main/services/lineage/lineage.service'
import { lineageHistoryUnitReqSchema } from '../../../src/shared/ipc/lineage-history.schemas'
import { lineagePatchNodeReqSchema } from '../../../src/shared/ipc/schemas'
import type { LineageNode, LineageNodeUpsert } from '../../../src/shared/models/lineage'
import { lineageNodeSchema, lineageNodeUpsertSchema } from '../../../src/shared/models/lineage'
import { makeLineageDb, seedPaper, type Db, type Repos } from '../../utils/lineage-history-db'


interface Rig {
  db: Db
  repos: Repos
  svc: LineageService
  a: LineageNode
  b: LineageNode
  c: LineageNode
  d: LineageNode
  e: LineageNode
}

/** 由读回节点组 upsert 输入（repo 全行替换面；时戳键不入输入面） */
const asUpsert = (n: LineageNode, over: Partial<LineageNodeUpsert> = {}): LineageNodeUpsert => ({ ...n, ...over })

/** 主图三月组 甲乙丙（自动，slot 0/1/2）、五月组 丁（slot 0）、次年三月组 戊（slot 4） */
function makeRig(): Rig {
  const { db, repos } = makeLineageDb()
  const svc = createLineageService({ repo: repos.lineage })
  const node = (paperId: string, title: string, year: number, month: number | null, slot: number): LineageNode => {
    seedPaper(db, paperId)
    return repos.lineage.upsertNode({ paperId, title, year, x: null, y: null, month, slot })
  }
  return {
    db,
    repos,
    svc,
    a: node('p-a', '甲', 2020, 3, 0),
    b: node('p-b', '乙', 2020, 3, 1),
    c: node('p-c', '丙', 2020, 3, 2),
    d: node('p-d', '丁', 2020, 5, 0),
    e: node('p-e', '戊', 2021, 3, 4)
  }
}


describe('slotWidth 模型（zod 单源）', () => {
  const base = {
    id: 'n-1',
    paperId: null,
    title: '节点',
    year: null,
    x: null,
    y: null,
    month: null,
    slot: null,
    folderId: '__main__',
    createdAt: 't',
    updatedAt: 't'
  }

  it('可选可空：228+100k 各值与 null 过检、缺键仍过检（旧载荷兼容）；非整数、低于 228、非步进值、负数、字符串拒', () => {
    for (const w of [228, 328, 428, 528, 628, 728, 1028]) {
      expect(lineageNodeSchema.safeParse({ ...base, slotWidth: w }).success, `slotWidth=${String(w)}`).toBe(true)
    }
    expect(lineageNodeSchema.safeParse({ ...base, slotWidth: null }).success).toBe(true)
    expect(lineageNodeSchema.safeParse(base).success).toBe(true)
    for (const bad of [227, 228.5, 530, 0, -528, '528']) {
      expect(lineageNodeSchema.safeParse({ ...base, slotWidth: bad }).success, `slotWidth=${String(bad)}`).toBe(false)
    }
    // upsert 输入面：year/x/y 为原本必填键（可空）；slotWidth 缺键=内部建节点路径的旧形态
    const upsertBase = { paperId: 'p-1', title: '节点', year: 2020, x: null, y: null }
    expect(lineageNodeUpsertSchema.safeParse({ ...upsertBase, slotWidth: 528 }).success).toBe(true)
    expect(lineageNodeUpsertSchema.safeParse({ ...upsertBase, slotWidth: null }).success).toBe(true)
    expect(lineageNodeUpsertSchema.safeParse(upsertBase).success).toBe(true)
    expect(lineageNodeUpsertSchema.safeParse({ ...upsertBase, slotWidth: 530 }).success).toBe(false)
  })

  it('普通 IPC 请求不扩（不变负锚）：lineage/patch-node 请求携 slotWidth 被 strict 拒；history-unit 节点 delta 携合法 slotWidth 过检、携值域外 slotWidth 拒', () => {
    expect(lineagePatchNodeReqSchema.safeParse({ id: 'n-1', slot: 3, slotWidth: 528 }).success).toBe(false)
    const manual = { ...base, year: 2020, month: 3, slot: 4, slotWidth: 528 }
    const auto = { ...base, year: 2020, month: 3, slot: 2, slotWidth: null }
    const unitReq = (after: object) => ({ folderId: '__main__', unitId: 'u-1', direction: 'undo', changes: [{ kind: 'node', id: 'n-1', before: auto, after }] })
    expect(lineageHistoryUnitReqSchema.safeParse(unitReq(manual)).success).toBe(true)
    expect(lineageHistoryUnitReqSchema.safeParse(unitReq({ ...manual, slotWidth: 530 })).success).toBe(false)
  })
})

describe('普通 upsert（repo 写面全行替换）', () => {
  it('带值落库并经 listGraph/nodeByPaperId 回读；再次 upsert 改值生效；null 与缺省都落 NULL（=自动）', () => {
    const { db, repos, a } = makeRig()
    const written = repos.lineage.upsertNode(asUpsert(a, { slotWidth: 528 }))
    expect(widthOf(written)).toBe(528)
    expect(widthOf(repos.lineage.listGraph().nodes.find((n) => n.id === a.id)!)).toBe(528)
    expect(widthOf(repos.lineage.nodeByPaperId('p-a')!)).toBe(528)
    expect(written).toMatchObject({ id: a.id, paperId: 'p-a', slot: 0, month: 3, year: 2020, createdAt: a.createdAt })
    repos.lineage.upsertNode(asUpsert(written, { slotWidth: 728 }))
    expect(widthOf(repos.lineage.nodeByPaperId('p-a')!)).toBe(728)
    repos.lineage.upsertNode(asUpsert(written, { slotWidth: null }))
    expect(widthOf(repos.lineage.nodeByPaperId('p-a')!)).toBeNull()
    repos.lineage.upsertNode(asUpsert(written, { slotWidth: 528 }))
    // 缺省：输入面整键缺席（不是 undefined 值）
    const { slotWidth: _dropped, ...noWidth } = written
    expect('slotWidth' in noWidth).toBe(false)
    repos.lineage.upsertNode(noWidth)
    expect(widthOf(repos.lineage.nodeByPaperId('p-a')!)).toBeNull()
    // 自动节点读面：缺省≡null
    expect(widthOf(repos.lineage.nodeByPaperId('p-b')!)).toBeNull()
    db.close()
  })
})

describe('service.patchNode —— 首拖整组的 main 写入口', () => {
  it('整组逐卡写入：同组三卡写入同一槽宽与真实格号（丙落第二行右槽=4，528→偶行 3/奇行 2），其余字段保留，graph 读面回读', () => {
    const rig = makeRig()
    const { a, b, c } = rig
    const ra = rig.svc.patchNode(a.id, { slot: 0, slotWidth: 528 })
    const rb = rig.svc.patchNode(b.id, { slot: 1, slotWidth: 528 })
    const rc = rig.svc.patchNode(c.id, { slot: 4, slotWidth: 528 })
    expect([ra, rb, rc].map(cellOf)).toEqual([
      ['甲', 0, 528],
      ['乙', 1, 528],
      ['丙', 4, 528]
    ])
    expect(rc).toMatchObject({
      id: c.id,
      paperId: 'p-c',
      title: '丙',
      year: 2020,
      month: 3,
      x: null,
      y: null,
      folderId: '__main__',
      createdAt: c.createdAt
    })
    expect(grid(rig.repos)).toEqual([
      ['甲', 0, 528],
      ['乙', 1, 528],
      ['丙', 4, 528]
    ])
    const seen = rig.svc.graph('__main__').nodes.filter((n) => n.year === 2020 && n.month === 3)
    expect(seen.map((n) => widthOf(n))).toEqual([528, 528, 528])
    rig.db.close()
  })

  it('同组：显式 null=回自动；缺省=保留槽宽（只改 x、title 或 slot 都不动槽宽）；显式 undefined 键≡缺省', () => {
    const { db, svc, a, b, c } = makeRig()
    const first: Array<[LineageNode, number]> = [
      [a, 0],
      [b, 1],
      [c, 4]
    ]
    for (const [n, slot] of first) svc.patchNode(n.id, { slot, slotWidth: 528 })
    expect(widthOf(svc.patchNode(b.id, { x: 7 }))).toBe(528)
    expect(widthOf(svc.patchNode(b.id, { title: '乙改' }))).toBe(528)
    const shifted = svc.patchNode(b.id, { slot: 3 })
    expect([shifted.slot, widthOf(shifted)]).toEqual([3, 528])
    expect(widthOf(svc.patchNode(b.id, { slot: 3, slotWidth: undefined }))).toBe(528)
    // 撤销首拖=整组逐卡显式 null
    for (const [n, slot] of first) {
      const back = svc.patchNode(n.id, { slot, slotWidth: null })
      expect([back.slot, widthOf(back)]).toEqual([slot, null])
    }
    expect(
      svc.graph('__main__').nodes.filter((n) => n.year === 2020 && n.month === 3).map((n) => widthOf(n))
    ).toEqual([null, null, null])
    db.close()
  })

  it('跨组（改年/月）：slot=目标组 max+1，slotWidth=目标组现行槽宽——入手调组采纳其宽（原宽不随行）；回自动组=自动；源组其余成员不动', () => {
    const { db, svc, a, b, c, d, e } = makeRig()
    svc.patchNode(d.id, { slotWidth: 528 })
    svc.patchNode(e.id, { slotWidth: 628 })
    const into = svc.patchNode(c.id, { year: 2021, month: 3 })
    expect([into.year, into.month, into.slot, widthOf(into)]).toEqual([2021, 3, 5, 628])
    const cross = svc.patchNode(d.id, { year: 2021, month: 3 })
    expect([cross.slot, widthOf(cross)]).toEqual([6, 628])
    const back = svc.patchNode(c.id, { year: 2020, month: 3 })
    expect([back.slot, widthOf(back)]).toEqual([2, null])
    const read = (n: LineageNode): Cell => {
      const r = svc.graph('__main__').nodes.find((x) => x.id === n.id)!
      return [r.title, r.slot, widthOf(r)]
    }
    expect([read(a), read(b), read(e), read(d)]).toEqual([
      ['甲', 0, null],
      ['乙', 1, null],
      ['戊', 4, 628],
      ['丁', 6, 628]
    ])
    db.close()
  })

  it('值域外拒绝：227/530/1.5/负数/NaN/Infinity 经 patchNode 写入=INVALID_REQUEST 且零写', () => {
    const { db, repos, svc, a } = makeRig()
    const read = () => repos.lineage.listGraph().nodes.find((n) => n.id === a.id)
    const before = read()
    for (const bad of [227, 530, 1.5, -528, Number.NaN, Number.POSITIVE_INFINITY]) {
      let caught: unknown = null
      try {
        svc.patchNode(a.id, { slot: a.slot, slotWidth: bad })
      } catch (e) {
        caught = e
      }
      expect(caught, `slotWidth=${String(bad)}`).toBeInstanceOf(DomainError)
      expect((caught as DomainError).code, `slotWidth=${String(bad)}`).toBe('INVALID_REQUEST')
    }
    expect(read()).toEqual(before)
    db.close()
  })
})
