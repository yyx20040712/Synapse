/**
 * [W11-T 回炉 B1] W5 定稿参与者真实 IO 测试世界（unit 侧）——重建于真实
 * test-owned coordinator＋SQLite（w4-isolation-fixture 先例：真实协调器/按号
 * 扣交付机制；w4-comment-isolation-rework REV6-1 先例：触发器中止真实写事务
 * →协调器真实终态失败回执）。旧 `__synapseW5FinalizeTestHooks` 已退役；本件
 * 不再有合成回执路径：
 *
 * - 世界（setupFinalizeIoWorld）：内存真库（完整迁移链）＋真实
 *   createTopicHistoryCoordinator＋reader 域适配器＋隔离桥按 IPC 合约直调
 *   coordinator.submit——批注写与定稿封口都是真实库事务。每世界独立 db，用例
 *   末 closeFinalizeIoWorlds 统一关闭（afterEach 挂钩）。
 * - D（延迟）：installCommentWriteGate({holdReply:true}) 包装当前桥 submit——
 *   匹配 annotation-comment-save 的请求**扣在委托之前**（gate.release 后继续
 *   调真实 coordinator.submit 原句柄），只委托一次；记录扣交付与实际提交时点；
 *   放回**原结果对象**——returnedAsDelegated() 以委托时刻/返回时刻两次字节
 *   序列化对比承担「原样放回、不补写任何字段」判别（ settledUnit 由真实协调
 *   器回执自带，测试世界不再补写）。
 * - I（拒一次）：installCommentWriteGate({rejectOnceFor:{paperId,annotationId}})
 *   在真库目标批注行上装 BEFORE UPDATE 触发器（WHEN 限定目标行键）→真实写
 *   事务中止→协调器按真实写故障 finishRecord 返回真实终态失败回执（failed/
 *   rolled-back；非传输 throw、无原号重试——notes-topic-write/annotation-
 *   comment-isolation 的同号重试陷阱不触发）。观察到第一笔真实失败终态后立即
 *   解除触发器；delegateRaw() 暴露真实协调器回执（合成回执替代=该判别红）。
 * - 写目标行由夹具种子提供（真实库行 seedCommentTarget——seedStoreRow 同型）；
 *   startRealCommentWrite 对无种子行直接抛错，store 造行路径已删除。
 *
 * 纪律：不替换 window.api 的其余通道（只包装 test-owned 桥的 submit）、不伪造
 * phase/credential/终态、无计时睡眠（等扣交付时点用微任务轮询）。
 */
import { makeTab } from './factories'
import { makeLineageDb, seedPaper, type Db, type Repos } from './lineage-history-db'
// [T6.3-B 旧合约补接线] 真实协调器补写前来源核端口＋已核活动夹 C（真实会话代
// ＋固定主图夹；装配单源=renderer-fixture-folder——严格四字段比较＋live 仓储）
import { installFixtureFolder, rendererFixtureFolderPorts, resetFixtureFolder } from './renderer-fixture-folder'
import { createReaderTopicAdapter } from '../../src/main/services/history/reader-topic-adapter'
import { createReaderTextReconcileJudge } from '../../src/main/services/history/reader-text-reconcile-judge'
import { createTopicHistoryCoordinator } from '../../src/main/services/history/topic-history-coordinator'
import {
  topicHistoryCancelResSchema,
  topicHistoryResponseSchema,
  topicHistorySnapshotSchema
} from '../../src/shared/history/topic-isolation-surface'
import { useReaderStore } from '../../src/renderer/features/reader/state/reader.store'
import { dispatchCommentSave } from '../../src/renderer/features/reader/interact/annotation-comment-isolation'
import type { TopicHistoryRequest } from '../../src/shared/history/topic-contract'
import type { Annotation } from '../../src/shared/models/annotation'

/** 最终化（封口）请求判别——零封口断言用（参与者写≠封口）。 */
export function isFinalizeRequest(req: { request: TopicHistoryRequest }): boolean {
  return 'finalize' in req.request && req.request.finalize !== undefined
}

/** 已记录请求中的封口计数（零封口/一次封口断言）。 */
export function finalizeSubmitCount(list: Array<{ request: TopicHistoryRequest }>): number {
  return list.filter(isFinalizeRequest).length
}

export interface CommentWriteRecord {
  requestId: number
  op: string
  paperId: string
  /** 写目标批注行（unit.forward.annotationId——真实载荷）。 */
  annotationId: string
  /** 外层提交信封代际。 */
  generation: string
  /** 扣交付时点序（holdReply 世界：1=首个被扣请求）。 */
  holdSeq?: number
}

export interface CommentWriteGate {
  /** 放行被扣的真实写（D——release 后继续调真实 coordinator.submit 原句柄）。 */
  release(): void
  /** 实际收到的匹配写请求（到达序）。 */
  requests(): CommentWriteRecord[]
  /** 匹配写已到达扣交付点（尚未委托真实提交）。 */
  held(): boolean
  /** 匹配写已委托真实提交（真实事务已落定）。 */
  committed(): boolean
  /** 委托时刻与返回时刻的字节序列化是否一致（原样放回判别——补写即红）。 */
  returnedAsDelegated(): boolean
  /** 真实协调器回执（I：{status:'failed',...}；合成回执替代=undefined 即红）。 */
  delegateRaw(): { ok: boolean; data?: unknown } | undefined
}

export interface CommentWriteGateOptions {
  /** D：首个匹配写扣在委托之前（release 放行后调真实 coordinator.submit）。 */
  holdReply?: boolean
  /** I：目标批注行的真实写事务拒一次（触发器中止→协调器真实终态失败回执）；
   *  观察到第一笔真实失败终态后立即解除触发器。 */
  rejectOnceFor?: { paperId: string; annotationId: string }
}

interface BridgeSubmitResult {
  ok: boolean
  data?: unknown
  error?: unknown
}

interface WorldState {
  db: Db
  repos: Repos
  coordinator: ReturnType<typeof createTopicHistoryCoordinator>
  generation: string
  submits: Array<{ generation: string; request: TopicHistoryRequest }>
  commentTargets: Map<string, Annotation>
}

let currentWorld: WorldState | null = null
const openWorlds: WorldState[] = []

export interface FinalizeIoWorld {
  /** 种子真实写目标：真库 papers＋annotations 行＋store tab（行=库行同源）。 */
  seedCommentTarget(paperId: string, opts: { instanceId: string; unfinalized?: boolean; editRevision?: number }): Annotation
  /** 本世界全部 submit（世界桥记录——零封口/计数断言单源）。 */
  submits(): Array<{ generation: string; request: TopicHistoryRequest }>
  /** 真库句柄（进度态只读核对面）。 */
  db(): Db
}

/**
 * 建真实 IO 世界（每用例一个）：内存真库＋真实协调器（reader 域适配器＋和解
 * 裁判）＋test-owned 隔离桥（submit 直调 coordinator.submit 并按 IPC 合约折叠
 * Result；snapshot/acknowledge/cancel 同真实协调器）。workspace 恒 default。
 */
export function setupFinalizeIoWorld(): FinalizeIoWorld {
  const made = makeLineageDb()
  const repos = made.repos
  const db = made.db
  function withTransaction<T>(fn: () => T): T {
    return repos.withTransaction(fn)
  }
  const coordinator = createTopicHistoryCoordinator({
    processEpoch: 'w11t-finalize-io-epoch',
    domainAdapters: new Map([['reader', createReaderTopicAdapter({ repos, currentWorkspaceId: () => 'default' })]]),
    withTransaction,
    reconcileJudge: createReaderTextReconcileJudge(),
    // [T6.3-B] 非定稿请求写前来源核（生产缺失按 source-missing 拒——夹具同形装配）
    ...rendererFixtureFolderPorts(repos)
  })
  const generation = coordinator.newSession('default').sessionGeneration
  // [T6.3-B] 已核活动夹 C 按真实会话代安装（参与者写 prepare 冻结同一现值）
  installFixtureFolder('default', generation)
  const world: WorldState = { db, repos, coordinator, generation, submits: [], commentTargets: new Map() }
  openWorlds.push(world)
  currentWorld = world
  window.apiHistoryIsolation = {
    start: async () => ({
      ok: true as const,
      data: { workspaceId: 'default', acknowledgedRequestId: coordinator.getAcknowledgedRequestId(generation)!, snapshot: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(generation)) }
    }),
    submit: async (req: { generation: string; request: TopicHistoryRequest }) => {
      world.submits.push(req)
      const data = topicHistoryResponseSchema.parse(await coordinator.submit(req.generation, req.request))
      return { ok: true as const, data }
    },
    snapshot: async (req: { generation: string }) => ({
      ok: true as const,
      data: topicHistorySnapshotSchema.parse(coordinator.getSnapshot(req.generation))
    }),
    acknowledge: async (req: { generation: string; requestId: number }) => ({
      ok: true as const,
      data: { ok: coordinator.acknowledgeThrough(req.generation, req.requestId) }
    }),
    cancel: async (req: { generation: string; request: TopicHistoryRequest }) => ({
      ok: true as const,
      data: topicHistoryCancelResSchema.parse(coordinator.cancelRequest(req.generation, req.request))
    })
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
  return {
    seedCommentTarget(paperId, opts) {
      seedPaper(db, paperId)
      const row = repos.annotations.insert(paperId, {
        page: 0,
        kind: 'highlight',
        color: 'yellow',
        quoteText: 'W11-T 真实写目标引文',
        prefixText: '',
        suffixText: '',
        startOffset: 0,
        endOffset: 1,
        rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }],
        comment: ''
      })
      world.commentTargets.set(paperId, row)
      useReaderStore.setState((s) => ({
        tabs: {
          ...s.tabs,
          [paperId]: makeTab(paperId, { folderId: '__main__',
            instanceId: opts.instanceId,
            editRevision: opts.editRevision ?? 0,
            unfinalized: opts.unfinalized ?? false,
            annotations: [row]
          } as never)
        },
        order: [...s.order.filter((id) => id !== paperId), paperId],
        activeId: paperId
      }))
      return row
    },
    submits: () => [...world.submits],
    db: () => db
  }
}

/** 用例末关闭本文件建出的全部真实世界（afterEach 挂钩；触发器随内存库消亡）。 */
export function closeFinalizeIoWorlds(): void {
  for (const world of openWorlds) world.db.close()
  openWorlds.length = 0
  currentWorld = null
  // [T6.3-B] 已核 C 随世界拆装复位（初始无夹——不跨题保留默认核实）
  resetFixtureFolder()
}

function sqlQuote(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

/**
 * 包装**当前真实世界桥**的 submit（先 setupFinalizeIoWorld 再装门）。仅匹配
 * annotation-comment-save；其余透传。不做任何字段补写、不合成回执：
 * - holdReply：匹配写扣在委托之前（release 后调真实 coordinator.submit——真实
 *   事务时点），委托结果原对象原样返回；
 * - rejectOnceFor：安装即对目标行装真库触发器（只围这一次既有写、观察到第一
 *   笔真实失败终态后立即解除），写照常委托真实协调器——终态失败回执=真实库
 *   事务中止的真实产物。
 */
export function installCommentWriteGate(options: CommentWriteGateOptions): CommentWriteGate {
  const world = currentWorld
  if (world === null) throw new Error('真实 IO 世界未建立（先 setupFinalizeIoWorld）')
  const bridge = window.apiHistoryIsolation
  if (bridge === undefined) throw new Error('隔离桥未安装（先 setupFinalizeIoWorld 再装写门）')
  const inner = bridge.submit.bind(bridge) as (req: unknown) => Promise<BridgeSubmitResult>
  let armedHold = options.holdReply === true
  let release!: () => void
  const heldPromise = new Promise<void>((resolve) => {
    release = resolve
  })
  const requests: CommentWriteRecord[] = []
  let heldSeq = 0
  let committed = false
  let delegateJson: string | undefined
  let returnJson: string | undefined
  let delegateOut: { ok: boolean; data?: unknown } | undefined
  let rejectTrigger: string | null = null
  const disarmRejection = (): void => {
    if (rejectTrigger === null) return
    world.db.exec(`DROP TRIGGER IF EXISTS ${rejectTrigger}`)
    rejectTrigger = null
  }
  if (options.rejectOnceFor !== undefined) {
    // 目标行键触发器（WHEN 限定 NEW.id＋NEW.paper_id——只围该行这一次写）
    rejectTrigger = 'w11t_reject_anno_update'
    world.db.exec(
      `CREATE TRIGGER ${rejectTrigger} BEFORE UPDATE ON annotations ` +
      `WHEN NEW.id = ${sqlQuote(options.rejectOnceFor.annotationId)} AND NEW.paper_id = ${sqlQuote(options.rejectOnceFor.paperId)} ` +
      `BEGIN SELECT RAISE(ABORT, 'w11-t 真实写事务拒收'); END`
    )
  }
  const gated = async (req: { generation: string; request: TopicHistoryRequest }): Promise<BridgeSubmitResult> => {
    const unit = 'unit' in req.request ? req.request.unit : undefined
    const forward = unit?.forward as { annotationId?: string } | undefined
    if (unit === undefined || unit.command !== 'annotation-comment-save') return await inner(req)
    requests.push({
      requestId: req.request.requestId,
      op: unit.command,
      paperId: unit.scopeId[0] ?? '',
      annotationId: forward?.annotationId ?? '',
      generation: req.generation,
      ...(armedHold ? { holdSeq: ++heldSeq } : {})
    })
    if (armedHold) {
      armedHold = false
      await heldPromise // D：扣在委托之前（release 后继续真实提交）
    }
    delegateOut = await inner(req) // 只委托一次（真实 coordinator.submit——真实库事务）
    committed = true
    delegateJson = JSON.stringify(delegateOut)
    if (rejectTrigger !== null && delegateOut.ok === true) {
      const data = delegateOut.data as { status?: string } | undefined
      if (data?.status === 'failed') disarmRejection() // 第一笔真实失败终态已观察——立即解除
    }
    returnJson = JSON.stringify(delegateOut)
    return delegateOut
  }
  bridge.submit = gated as unknown as typeof bridge.submit
  return {
    release: () => release(),
    requests: () => [...requests],
    held: () => requests.some((r) => r.holdSeq !== undefined),
    committed: () => committed,
    returnedAsDelegated: () => delegateJson !== undefined && delegateJson === returnJson,
    delegateRaw: () => delegateOut
  }
}

/** 等匹配写到达扣交付点（微任务轮询——无固定睡眠）。 */
export async function waitForCommentWriteHeld(gate: CommentWriteGate, maxTurns = 200): Promise<void> {
  for (let i = 0; i < maxTurns && !gate.held(); i += 1) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
  }
  if (!gate.held()) throw new Error('真实写未到达扣交付点（门未记录匹配请求）')
}

/**
 * 在 paperId tab 上发起一笔真实批注 comment 写（生产写链 dispatchCommentSave
 * →prepare→真实世界桥→真实协调器→真库事务）。写目标行必须由
 * seedCommentTarget 种子提供（真实库行）；无种子行=夹具装配错误，直接抛错。
 */
export function startRealCommentWrite(paperId: string, comment: string, annotationId?: string): Promise<unknown> {
  const world = currentWorld
  if (world === null) throw new Error('真实 IO 世界未建立（先 setupFinalizeIoWorld）')
  const state = useReaderStore.getState()
  const tab = state.tabs[paperId]
  if (tab === undefined) throw new Error(`写目标 tab 缺失：${paperId}`)
  const row = annotationId === undefined
    ? world.commentTargets.get(paperId)
    : tab.annotations.find((item) => item.id === annotationId)
  if (row === undefined) throw new Error(`写目标行未由夹具种子提供：${paperId}（真实库行必需——store 造行路径已删除）`)
  return dispatchCommentSave({ annotation: row, comment })
}
