/**
 * W8 返工 r1 错图联验的桥面观察件（非阻断收口拆件申报：w8-history-fixture 行数
 * 预算 ≤190 不扩——本件仅错图 spec 消费，沿「超限先申报再拆件」先例）。
 * - fullSnapshot：隔离桥完整单元快照（含 forward/inverse 载荷与版本——异夹写
 *   拒绝前后逐字段比对；topicSnapshot 的投影视图不含载荷）。
 * - lowNumberUnregistered：renderer 低位号在 main 账本无可确认终态的读面——经
 *   现有 acknowledge 通道取 acknowledgeThrough 连续前缀校验的 false（连续前缀
 *   完整=该号已有已登记终态；false=低位号无「可确认」终态——已派发但在途、未
 *   获终态同样返回 false，故本信号不能单独证明零派发，零派发由单测提交计数另
 *   行承载；false 不推进确认水位）。跨夹拒因单独检查真实回包。
 */
import type { Page } from '@playwright/test'
import type { TopicHistorySnapshotResponse } from '../../../src/shared/history/topic-isolation-surface'

export async function fullSnapshot(win: Page): Promise<TopicHistorySnapshotResponse> {
  return win.evaluate(async () => {
    const api = window.apiHistoryIsolation
    if (api === undefined) throw new Error('隔离桥缺失')
    const started = await api.start()
    if (!started.ok) throw new Error(started.error.message)
    const snapshot = await api.snapshot({ generation: started.data.snapshot.generation })
    if (!snapshot.ok) throw new Error(snapshot.error.message)
    if (snapshot.data.status !== 'active') throw new Error('课题历史会话过期')
    return snapshot.data
  })
}

export async function lowNumberUnregistered(win: Page, generation: string, requestId: number): Promise<boolean> {
  return win.evaluate(async (payload) => {
    const api = window.apiHistoryIsolation
    if (api === undefined) throw new Error('隔离桥缺失')
    const res = await api.acknowledge({ generation: payload.generation, requestId: payload.requestId })
    if (!res.ok) throw new Error(res.error.message)
    return res.data.ok === false
  }, { generation, requestId })
}
