/**
 * 课题业务桥传输面（W12-E2 02a：唯一业务路由——桥状态只决定能执行还是失败）。
 * 装配态判读与可用性门自 topic-history-client 迁驻本件；api() 只取必需传输，
 * 缺即抛（不读档位/构建宏——「不要把 off 换成另一档判断」，档位门随各业务
 * 位点在 02b/c/d 逐一去门）。requireTopicHistoryBridge 供组合根完整验桥
 * （七方法存在且为函数——可选类型不授权静默降级）。
 */
import type { TopicHistoryIsolationApi } from '../../../shared/history/topic-isolation-surface'
import { HISTORY_ISOLATION_BUILD } from '../../../shared/history/isolation-build'
import { currentReaderHistoryBackend } from './reader-history-backend'

/** 具名业务方法清单（与 TopicHistoryIsolationApi 单一真相源对账——无通用 invoke）。 */
const TOPIC_BRIDGE_METHODS = [
  'start',
  'submit',
  'snapshot',
  'acknowledge',
  'cancel',
  'scopeBoundary',
  'onEvicted'
] as const

/** W4 客户端共用：隔离桥可用性门（桥对象缺席即抛，行为面单源=本件）。运行期
 *  按所用方法确认传输（方法级失败=既有失败结果，不把未绑定当缺桥）。 */
export function api() {
  const bridge = window.apiHistoryIsolation
  if (bridge === undefined) {
    throw new Error('课题历史隔离传输不可用')
  }
  return bridge
}

/**
 * 组合根完整验桥（W12-E2 02a）：七方法存在且为函数——缺桥或任一必需方法缺失/
 * 非函数抛同一装配失败（不静默降级、不安装一半继续 render）。
 */
export function requireTopicHistoryBridge(): TopicHistoryIsolationApi {
  const bridge = window.apiHistoryIsolation
  if (bridge === undefined) {
    throw new Error('课题历史隔离传输不可用')
  }
  for (const method of TOPIC_BRIDGE_METHODS) {
    if (typeof bridge[method] !== 'function') {
      throw new Error('课题历史隔离传输不可用')
    }
  }
  return bridge
}

/**
 * 隔离构建活动谓词（02b/c/d 各业务位点逐一去门——删除最后一个调用点后随 C/E3
 * 清除）。语义与 01 批逐字等价：构建宏＋桥在场＋backend 非 off（原
 * topicBusinessAssemblyActive 的桥/backend 判读内联展开，谓词本体随 02a 删除）。
 */
export function topicHistoryIsolationActive(): boolean {
  return HISTORY_ISOLATION_BUILD && window.apiHistoryIsolation !== undefined
    && currentReaderHistoryBackend() !== 'off'
}
