/**
 * W7d/R3（单相协议）作用域边界客户端（renderer 侧）。关页（W7d reader）/真实
 * 替换（W7c lineage）后由隔离编排器调用：同 scope 串行交接、单 boundaryId 幂
 * 等提交、丢回执同号重试（main 服务侧幂等记账返回原终态——重试不会二次清除，
 * W7c 已 replace 后回执未知=续同号查/补 commit，禁止重跑 replace 当重试）。
 * 回执丢失按 R3.3 是良性降级：旧单元短暂残留可撤（自愈于同号重试/会话结束），
 * 不阻塞关闭/替换流程；W7 返工 F5：重试耗尽=本轮 failed 返出＋保留待确认记
 * 录；F5 残留（r2）：待确认记录保存完整冻结提交载荷——重试只在完整身份元组
 * 精确匹配（同一关闭动作在途）时按原载荷续试，绝不复用旧号发新实例载荷（两
 * 号分账互不掩盖——main 同号幂等账本下旧号复用新载荷会让新实例被旧 committed
 * 掩盖或旧身份被新载荷消耗）；F5 残留（r3）：待确认记录按实例分账为同 scope
 * 有序集合（closedInstance→冻结请求，插入序=入队序）——runner 对该 scope 全
 * 部未确认记录按入队顺序逐个独立续试至终态（终态摘除该条），新入队请求先行
 * 持久化、任何提前返回路径（含在途续试耗尽/传输异常）都保住本轮关闭的完整
 * 载荷，后续轮次恢复后各实例边界独立收口、互不丢弃；F5 残留（r4）：迟到终态
 * （任何 committed/stale/failed 回执）只摘自身边界条目——响应处理内零代际剪
 * 枝（以旧调用代次剪全表会误伤新代待确认记录）；代际剪枝单点=
 * notifyTopicScopeBoundaryGenerationSwitch（权威当前代绑定切换观察口——
 * topic-history-client 绑定安装新代时调用，丢弃严格更旧代全部条目）。换代后
 * 随会话消亡；**不置全局锁**——传输故障≠一致性故障，F1/F3 的 historyFault
 * 锁只收 main 侧 evict 一致性异常。常规构建/桥缺席零通道（不触 api）。
 */
import { HISTORY_ISOLATION_BUILD } from '../../../shared/history/isolation-build'
import type {
  TopicScopeBoundaryRequest,
  TopicScopeBoundaryResponse
} from '../../../shared/history/topic-scope-boundary'
import { topicScopeBoundaryResSchema } from '../../../shared/history/topic-scope-boundary'
import { unwrap } from '../../api/client'
import { api, topicHistoryIsolationActive } from './topic-history-client'

/** 丢回执重试上限：单轮提交内的传输重试次数（超限=本轮 failed＋保留待确认
 *  记录，原载荷在该代后续提交续跑——不无限循环、不丢原号）。 */
const MAX_ATTEMPTS = 3

let faulted = false
/** 同 scope 串行链（domain:workspaceId:generation:scopeId → 前一提交的 promise）。 */
const scopeChains = new Map<string, Promise<TopicScopeBoundaryOutcome>>()
/**
 * W7 返工 F5 残留（r2/r3）：待确认记录——scopeKey→按实例分账的有序集合
 * （closedInstance→完整冻结提交载荷：原 boundaryId＋closedInstance＋domain＋
 * scopeId＋workspaceId＋sessionGeneration 整体冻结；Map 插入序=入队序）。每个
 * 尚未确认的关闭动作各自保留：重试耗尽后原位不动，新入队请求先行持久化（任
 * 何提前返回路径都保住本轮关闭）；runner 按入队顺序逐个独立续试至终态（终态
 * 摘除该条）；同一 closedInstance 已在队列=同一关闭动作在途，沿用原记录原号
 * 不重复入队（完整身份元组精确匹配口径）；条目消亡只经两条路=自身终态摘除／
 * 权威当前代切换剪枝（r4——响应处理内零代际剪枝，换代随会话消亡）。
 */
const pendingBoundaries = new Map<string, Map<string, TopicScopeBoundaryRequest>>()

export type TopicScopeBoundaryOutcome =
  | { phase: 'committed'; epoch: number; version: number }
  | { phase: 'stale' }
  | { phase: 'failed'; reason: string }

interface BoundaryInput {
  workspaceId: string
  sessionGeneration: string
  domain: 'reader' | 'lineage'
  scopeId: string
  closedInstance: string
}

/** 同 scope 串行入链（链头恒为已决 promise；终态后链头仍是本任务则摘除）。 */
function enqueueScopeBoundary(scopeKey: string, run: () => Promise<TopicScopeBoundaryOutcome>): Promise<TopicScopeBoundaryOutcome> {
  const previous = scopeChains.get(scopeKey) ?? Promise.resolve<TopicScopeBoundaryOutcome>({ phase: 'stale' })
  // run 把一切失败折叠为 outcome（不 reject）——串行链头恒为已决 promise
  const task = previous.catch(() => ({ phase: 'stale' as const })).then(run)
  scopeChains.set(scopeKey, task)
  void task.finally(() => {
    if (scopeChains.get(scopeKey) === task) scopeChains.delete(scopeKey)
  })
  return task
}

/**
 * W7d：提交关页作用域边界（reader 域）。boundaryId 在首试时生成，重试共用同
 * 号；调用方不等待本函数（fire-and-forget——关闭结果不依赖清除回执）。
 */
export function commitReaderScopeClosedInstance(input: {
  workspaceId: string
  sessionGeneration: string
  paperId: string
  closedInstance: string
}): Promise<TopicScopeBoundaryOutcome> {
  const scopeKey = JSON.stringify(['reader', input.workspaceId, input.sessionGeneration, input.paperId])
  return enqueueScopeBoundary(scopeKey, () => runWithRetries({
    workspaceId: input.workspaceId,
    sessionGeneration: input.sessionGeneration,
    domain: 'reader',
    scopeId: input.paperId,
    closedInstance: input.closedInstance
  }))
}

/**
 * W7c：提交恢复替换作用域边界（lineage 域，closedInstance=被替换图旧会话
 * sessionGeneration 字符串形）。调用方（恢复替换载入端口）等待本函数——等待
 * 权威收口后再续原序 onLoaded/takeOver；回执未知沿同号重试，不回滚替换。
 */
export function commitLineageScopeClosedInstance(input: {
  workspaceId: string
  sessionGeneration: string
  folderId: string
  closedInstance: string
}): Promise<TopicScopeBoundaryOutcome> {
  const scopeKey = JSON.stringify(['lineage', input.workspaceId, input.sessionGeneration, input.folderId])
  return enqueueScopeBoundary(scopeKey, () => runWithRetries({
    workspaceId: input.workspaceId,
    sessionGeneration: input.sessionGeneration,
    domain: 'lineage',
    scopeId: input.folderId,
    closedInstance: input.closedInstance
  }))
}

/**
 * 单轮提交：沿给定载荷重试至终态或耗尽（F5 残留 r2——载荷由调用方冻结，本件
 * 不改写任何字段，重试恒发同一载荷同一号）。终态=outcome；耗尽=null（调用方
 * 决定待确认记录去留——main 幂等账本保证同载荷同号重试安全）。
 */
async function submitUntilTerminal(
  bridge: Pick<ReturnType<typeof api>, 'scopeBoundary'>,
  request: TopicScopeBoundaryRequest
): Promise<TopicScopeBoundaryOutcome | null> {
  const scopeBoundary = bridge.scopeBoundary
  if (scopeBoundary === undefined) return null
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const response = topicScopeBoundaryResSchema.parse(await unwrap(scopeBoundary(request)))
      return toOutcome(response)
    } catch (error) {
      // 传输失败=回执未知：同号重试（main 幂等）。非传输错误（unwrap 解包失
      // 败含 schema 兜底拒绝）同路径降级——结果未知一律重试至耗尽。
      if (attempt === MAX_ATTEMPTS) {
        console.warn(
          `[topic-scope-boundary] 边界回执未确认（boundaryId=${request.boundaryId}）：`,
          error instanceof Error ? error.message : error
        )
        return null
      }
    }
  }
  return null
}

/**
 * 权威当前代切换观察口（topic-history-client 绑定安装新代时调用——绑定刷新
 * 路径）：对照当前绑定的 sessionGeneration，丢弃严格更旧代（≠当前绑定代）的
 * 全部作用域边界待确认条目——换代随会话消亡（F5 残留 r4：代际剪枝单点在此；
 * 响应处理内不做代际剪枝，迟到终态只摘自身条目）。同代刷新=当前代条目原位保
 * 留（零变化）。
 */
export function notifyTopicScopeBoundaryGenerationSwitch(currentGeneration: string): void {
  for (const [key, queue] of pendingBoundaries) {
    const sample = queue.values().next()
    if (!sample.done && sample.value.sessionGeneration !== currentGeneration) pendingBoundaries.delete(key)
  }
}

async function runWithRetries(input: BoundaryInput): Promise<TopicScopeBoundaryOutcome> {
  // F5 残留（r3）：新入队请求先行持久化（按实例分账、入队序=Map 插入序）——
  // 下方任何提前返回路径（锁/隔离不可用/在途续试耗尽）都保住本次关闭的完整
  // 冻结载荷；同一 closedInstance 已在队列=同一关闭动作在途（完整身份元组精
  // 确匹配，r2 口径），沿用原记录原号不重复入队。
  const scopeKey = JSON.stringify([input.domain, input.workspaceId, input.sessionGeneration, input.scopeId])
  let queue = pendingBoundaries.get(scopeKey)
  if (queue === undefined) {
    queue = new Map()
    pendingBoundaries.set(scopeKey, queue)
  }
  if (!queue.has(input.closedInstance)) {
    queue.set(input.closedInstance, {
      workspaceId: input.workspaceId,
      sessionGeneration: input.sessionGeneration,
      domain: input.domain,
      scopeId: input.scopeId,
      closedInstance: input.closedInstance,
      boundaryId: crypto.randomUUID()
    })
  }
  if (faulted) return { phase: 'failed', reason: 'history-fault' }
  if (!HISTORY_ISOLATION_BUILD || !topicHistoryIsolationActive()) {
    return { phase: 'failed', reason: 'isolation-unavailable' }
  }
  const bridge = api()
  if (bridge.scopeBoundary === undefined) return { phase: 'failed', reason: 'isolation-unavailable' }
  // F5 残留（r2/r3）：对该 scope 全部未确认记录按入队顺序逐个独立续试至终态
  // （终态只摘自身该条——r4：响应处理内零代际剪枝）；任一条耗尽=整轮 failed
  // 返出、未决记录原位保留（先入队者先收口，顺序不乱，调用方自己的载荷已在
  // 案顺延）。循环恒会到达调用方自己的记录（入队时置队尾）——其终态即本轮返
  // 回值。
  let ownOutcome: TopicScopeBoundaryOutcome | null = null
  for (const [closedInstance, request] of queue) {
    const outcome = await submitUntilTerminal(bridge, request)
    if (outcome === null) return { phase: 'failed', reason: 'scope-boundary-unconfirmed' }
    queue.delete(closedInstance)
    if (queue.size === 0) pendingBoundaries.delete(scopeKey)
    if (closedInstance === input.closedInstance) ownOutcome = outcome
  }
  return ownOutcome!
}

function toOutcome(response: TopicScopeBoundaryResponse): TopicScopeBoundaryOutcome {
  if (response.phase === 'committed') {
    return { phase: 'committed', epoch: response.epoch, version: response.version }
  }
  if (response.phase === 'stale') return { phase: 'stale' }
  return { phase: 'failed', reason: response.reason }
}

/**
 * F6：关页收尾回调异常处置的锁面（记日志由调用方负责；本件只置锁）。锁定期
 * 后续边界提交零调用——已关闭实例的旧单元残留可撤，自愈于会话结束。
 */
export function markTopicScopeBoundaryFault(): void {
  faulted = true
}

/** 测试复位：清锁与串行链。生产代码不调用。 */
export function resetTopicScopeBoundaryForTests(): void {
  faulted = false
  scopeChains.clear()
  pendingBoundaries.clear()
}
