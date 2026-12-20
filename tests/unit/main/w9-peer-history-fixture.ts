/**
 * [T6.3/V02b] W9 混合三题共用的异夹造数与淘汰核对（单一造数件）。旁夹来源
 * 由各测试显式传入（不从待验单元反推），用独立协调器＋固定来源在同一测试库
 * 真实结算一条保留成员 edge-label（带原实例与依赖的完整 G 项），于主夹目标
 * 真实提交之后置底插入主会话——目标保持栈顶，插入不加版、不动请求账本（插
 * 入语义单源=../../utils/settled-history-fixture）。据此退役旧合约「旁夹单
 * 元经主夹来源成功跨夹写」的不合法前置。每题的删除依赖键、目标单元、旁夹行
 * 与旧号逆向入口由入参显式声明；本件只归并三题等价的插入保真断言、精确移
 * 除与版本及真实栈核对、旧号拒因和旁夹幸存行核对，各题主夹业务行断言留在
 * 测试内。
 */
import { expect } from 'vitest'
import type { EvictionOutcome } from '../../../src/main/services/history/topic-history-eviction'
import { lineageEdgeLabelSchema } from '../../../src/shared/history/lineage-edge-contract'
import type { LineageEdge } from '../../../src/shared/models/lineage'
import type { TopicHistoryResponse, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'
import { createPeerHistory, insertPeerHistory } from '../../utils/settled-history-fixture'
import type { Repos } from '../../utils/lineage-history-db'

type TargetCoordinator = Parameters<typeof insertPeerHistory>[0]

/** 旁夹单元的原实例身份（与主夹来源实例区分——随 G 项结算登记） */
const PEER_ORIGIN_INSTANCE = 'w9-peer-b-original'

/** 旁夹 edge-label 载荷的实写前后行名（before=expected 冻结值，after=新值） */
function edgeLabelChangeOf(unit: TopicHistoryUnit): { before: string; after: string } {
  const { expected, label } = lineageEdgeLabelSchema.parse(unit.forward)
  return { before: expected.label, after: label }
}

interface PeerEvictInput {
  repos: Repos
  /** 主夹会话（目标已在此真实提交） */
  target: TargetCoordinator
  generation: string
  workspaceId: string
  /** 旁夹来源夹（显式传入的已知旁夹，不从待验单元反推） */
  peerFolderId: string
  /** 旁夹待结算单元（scopeId 唯一实体=旁夹，forward=edge-label 载荷） */
  unit: TopicHistoryUnit
  /** 主夹目标单元（插入后保持栈顶的原件） */
  targetUnitId: string
  /** 旁夹业务行读取（实写生效、原行内容与时间戳核对共用） */
  getPeerRow: () => LineageEdge | null
  /** 主夹按本题删除依赖键的真实淘汰 */
  evict: () => EvictionOutcome
  /** 旧 ID 逆向提交入口（本题 submitParsed 构造） */
  submitOldIdUndo: () => Promise<TopicHistoryResponse>
}

/**
 * 旁夹实写 `unit` 并置底插入后执行 `evict`，完成三题共用核对：插入保真（顺
 * 序=置底、目标保持顶、原实例与依赖在、版本与账本不动）、精确移除（仅目标
 * 单元、双侧只此一处）、版本只增一、旁夹原行内容与时间戳不动、旧 ID 逆向在
 * 选顶面被淘汰后果拒绝（先于来源核——非来源早拒冒充淘汰）。
 */
export async function evictTargetKeepingPeerSettled(input: PeerEvictInput): Promise<void> {
  const peer = createPeerHistory(input.repos, input.workspaceId, input.peerFolderId)
  const settled = await peer.forward(input.unit, PEER_ORIGIN_INSTANCE)
  // 置底插入：主夹已真实提交的目标保持栈顶；旁夹自身各单元保持真实结算顺
  // 序，主夹版本与请求账本不得因插入变化（insertPeerHistory 内部断言）。
  insertPeerHistory(input.target, input.generation, peer, null)
  const snapshot = () => input.target.getSnapshot(input.generation)
  expect(snapshot().past.map((u) => u.unitId)).toEqual([input.unit.unitId, input.targetUnitId]) // 目标真正是顶
  expect(snapshot().past[0]).toEqual(settled) // 完整 G 项：带原实例与依赖
  expect(settled.sourceInstance).toBe(PEER_ORIGIN_INSTANCE)
  expect(settled.entityDeps).toBeDefined()
  const change = edgeLabelChangeOf(input.unit)
  expect(change.after).not.toBe(change.before) // 同值写不构成本题的实写前提
  expect(input.getPeerRow()).toMatchObject({ label: change.after }) // 旁夹实写生效，非造数原值
  const versionBeforeEvict = snapshot().version // 插入不加版
  const peerRowBefore = input.getPeerRow()
  expect(peerRowBefore).not.toBeNull()
  const outcome = input.evict()
  expect(outcome.status).toBe('evicted')
  expect(outcome.removedPastUnitIds).toEqual([input.targetUnitId]) // 精确移除：仅依赖命中的目标项
  expect(outcome.removedFutureUnitIds).toEqual([])
  expect(outcome.version).toBe(versionBeforeEvict + 1) // 版本只增一
  // 回包可能列对了删除项却误清整栈；实读 past 应恰好剩下旁夹完整原件。
  expect(snapshot().version).toBe(versionBeforeEvict + 1)
  expect(snapshot().past).toEqual([settled])
  expect(snapshot().future).toEqual([])
  expect(input.getPeerRow()).toEqual(peerRowBefore) // 旁夹原行内容与时间戳不动
  // 旧 ID 逆向被淘汰后果拒绝：选顶面终态（先于来源核——非来源早拒冒充淘汰）
  const snapshotBeforeUndo = snapshot()
  expect(await input.submitOldIdUndo()).toMatchObject({ status: 'rejected', reason: 'history-top-conflict' })
  expect(snapshot()).toEqual(snapshotBeforeUndo) // 拒绝零写：整个真实快照不变
  expect(input.getPeerRow()).toEqual(peerRowBefore)
}
