/**
 * W8/S3：renderer 私有共享读顶（计划「S3 reader 历史通道与共享读顶」）。
 * readTopicReverseTop(direction) 冻结同一份 {session,generation,version,
 * selected,direction} 描述符：syncSnapshot() 一次，从 projection.nextUndo()
 * 或同份 snapshot.future.at(0) 读一项——不反查全栈、不按焦点 tab 猜领域。
 * 空顶、离代、未开放命令直接返回失败：不分配请求号、不发业务写，本件没有
 * 第二份可写历史。reader/lineage 开放命令集随波次扩展（W9③ 开放独立
 * annotation-delete 两方向——负控面换合成命令承载；W12-E1② 起 W3 node-move
 * 已随专链退役，不在开放集）。
 */
import type { TopicHistoryUnit } from '../../../shared/history/topic-contract'
import {
  failure,
  syncSnapshot,
  type TopicHistoryClientState,
  type TopicHistoryFailureReason
} from './topic-history-client'

/** W8/W9 已开放逆向命令（reader：annotation-create=W2 两方向、annotation-comment-save=W4、
 *  paper-note-save=W9① 总评两方向、annotation-delete=W9③ 独立删除两方向；lineage：
 *  W9④ 独立边编辑五子型两方向；W9⑤ 既有边
 *  线形/颜色与色行名两方向；W9⑥ 悬浮笔记建/改正文坐标/删三子型两方向；W9⑦ 拖放
 *  重排两方向；W9⑧ 删节点级联复合项两方向
 *  ——undo 定位恢复的原节点、redo 再删）。 */
// [W11 片 U] 改导出：工具栏按钮方向可执行态与读顶共用同一开放命令集单源
// （app/topic-history/use-topic-history-toolbar 消费——不复制第二份名单）。
export const OPEN_REVERSE_COMMANDS = new Set([
  'annotation-create',
  'annotation-comment-save',
  'paper-note-save',
  'annotation-delete',
  'edge-draw',
  'edge-label',
  'edge-via',
  'edge-reconnect',
  'edge-delete',
  'edge-style',
  'line-type-names',
  'floating-note-add',
  'floating-note-edit',
  'floating-note-remove',
  'slot-reroute',
  'remove-node'
])

export interface FrozenReverseTop {
  session: TopicHistoryClientState
  generation: string
  version: number
  selected: TopicHistoryUnit
  direction: 'undo' | 'redo'
}

export type FrozenReverseTopResult =
  | { done: true; top: FrozenReverseTop }
  | { done: false; reason: TopicHistoryFailureReason; detail?: string }

export async function readTopicReverseTop(direction: 'undo' | 'redo'): Promise<FrozenReverseTopResult> {
  // W12-E2 02d：去档位门（唯一业务路由）——不试旧栈；缺传输（桥缺席，api 抛
  // 错）=顶面不可用 failure('unavailable')，离代/传输失败同「顶不可信」=stale。
  let session: TopicHistoryClientState
  try {
    session = await syncSnapshot()
  } catch (error) {
    if (window.apiHistoryIsolation === undefined) return failure('unavailable')
    // 离代（syncSnapshot 对响应代际漂移抛错）与传输失败同为「顶不可信」——直接
    // 返回，不在本交互内重读重试；下一次意图重新读顶。
    return failure('stale', error instanceof Error ? error.message : undefined)
  }
  const snapshot = session.projection.snapshot
  if (snapshot === null) return failure('stale')
  const selected = direction === 'undo' ? session.projection.nextUndo() : snapshot.future.at(0)
  if (selected === null || selected === undefined) return failure('empty')
  if (!OPEN_REVERSE_COMMANDS.has(selected.command)) return failure('empty')
  return {
    done: true,
    top: { session, generation: session.generation, version: snapshot.version, selected, direction }
  }
}
