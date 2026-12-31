/**
 * [T6.3 V02b] W8 受控混合键盘造态（拆件申报：w8-lineage-history-scope.test.ts 预算 ≤265——断言全部
 * 留在测试文件，本件只装配）：在夹具同一 SQLite 上经独立协调器（settled-history-fixture 的
 * createPeerHistory——不改它）真实提交、按需真实撤销另一夹的 line-type-names 正向意图：单元=wire
 * 契约成员（pending 逆side由 main 结算面重建），来源实例=独立旁夹身份串；再经同件 insertPeerHistory
 * （版本/请求账本零变化由其内置断言承担）把完整结算单元插入目标会话历史栈。返回旁夹栈内权威单元：
 * 撤销结算按实读重建 forward before/after 向，与正向响应 settledUnit 不互换（redo 按栈内单元复原
 * 提交态）。不复写栈、不假签、不伪造 IPC——造态全程走真实 submit/undo 请求契约。
 */
import { expect } from 'vitest'
import type { TopicHistoryUnit } from '../../../src/shared/history/topic-contract'
import { createPeerHistory, insertPeerHistory } from '../../utils/settled-history-fixture'
import { FOLDER_A, FOLDER_B, dbNames, dbRepos, forwardNames, namesSeeded, runKeyboard, targetSession } from './w8-lineage-scope-fixture'

/** 独立旁夹会话的来源实例身份（非目标图会话代——结算面按原值登记实例）。 */
export const PEER_INSTANCE = 'peer-graph-b'

/** 共用：同库独立 B 真实提交一行名单元，undo=再经真实撤销并取旁夹 future 权威单元；插完整单元入目标栈。 */
async function commitInsertB(tag: string, undo: boolean): Promise<TopicHistoryUnit> {
  const peer = createPeerHistory(dbRepos(), 'default', FOLDER_B)
  await peer.forward({
    unitId: `peer-b-names-${tag}`,
    domain: 'lineage',
    command: 'line-type-names',
    scopeId: [FOLDER_B],
    forward: { kind: 'line-type-names', workspaceId: 'default', folderId: FOLDER_B, expected: dbNames(FOLDER_B), names: namesSeeded(tag) },
    inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
  }, PEER_INSTANCE)
  if (undo) await peer.undo()
  const unit = undo ? peer.snapshot().future[0]! : peer.snapshot().past.at(-1)!
  const { coordinator, generation } = targetSession()
  insertPeerHistory(coordinator, generation, peer)
  return unit
}

/** 造态一（undo 尾=B）：A 正式 forwardNames 建栈，B 真实提交插栈尾——尾下仍有可撤 A。 */
export async function buildUndoTailB(tag: string): Promise<TopicHistoryUnit> {
  await forwardNames(FOLDER_A, '一')
  return commitInsertB(tag, false)
}

/** 造态二（redo 首=B）：A 正式建栈后真实键盘撤销（future=[A]），B 提交并真实撤销插 future 首——首后仍有可重做 A。 */
export async function buildRedoHeadB(tag: string): Promise<TopicHistoryUnit> {
  await forwardNames(FOLDER_A, '一')
  expect(await runKeyboard('undo')).toBe(true)
  return commitInsertB(tag, true)
}
