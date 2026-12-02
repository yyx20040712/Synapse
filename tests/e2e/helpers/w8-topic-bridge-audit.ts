/**
 * W8 返工 r1 错图联验的桥面观察件（非阻断收口拆件申报：w8-history-fixture 行数
 * 预算 ≤190 不扩——本件仅错图 spec 消费，沿「超限先申报再拆件」先例）。
 * - fullSnapshot：隔离桥完整单元快照（含 forward/inverse 载荷与版本——错图键按
 *   前后两侧完整单元逐字段比对基线；topicSnapshot 的投影视图不含载荷）。
 * - lowNumberUnregistered：renderer 低位号在 main 账本无可确认终态的读面——经
 *   现有 acknowledge 通道取 acknowledgeThrough 连续前缀校验的 false（连续前缀
 *   完整=该号已有已登记终态；false=低位号无「可确认」终态——已派发但在途、未
 *   获终态同样返回 false，故本信号不能单独证明零派发，零派发由单测提交计数另
 *   行承载；false 路径零确认水位副作用，不 mutation）。按键拒因据此为「低位号
 *   无可确认终态」，而非注入响应的 reason（对照 request-payload-conflict 假阳
 *   的独立面）。
 */
import type { Page } from '@playwright/test'

export interface W8FullSnapshot {
  generation: string
  version: number
  past: unknown[]
  future: unknown[]
}

export async function fullSnapshot(win: Page): Promise<W8FullSnapshot> {
  return win.evaluate(async () => {
    const api = window.apiHistoryIsolation
    if (api === undefined) throw new Error('隔离桥缺失')
    const started = await api.start()
    if (!started.ok) throw new Error(started.error.message)
    const snapshot = await api.snapshot({ generation: started.data.snapshot.generation })
    if (!snapshot.ok) throw new Error(snapshot.error.message)
    if (snapshot.data.status !== 'active') throw new Error('课题历史会话过期')
    return {
      generation: snapshot.data.generation,
      version: snapshot.data.version,
      past: JSON.parse(JSON.stringify(snapshot.data.past)) as unknown[],
      future: JSON.parse(JSON.stringify(snapshot.data.future)) as unknown[]
    }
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
