/**
 * 课题业务历史能力清单（W11 片 A——业务装配与测试能力分离）。
 *
 * bootstrap 启动只经本件生成一份「实际能力与获准面」决定，由同一决定驱动各端：
 * 删除足迹端口绑定（数据层每次装库消费）、两域 adapter、协调器首代与换代、
 * 隔离 IPC 注册、窗口 preload argv（`--synapse-history-isolation`）与 renderer
 * query 档位（main-window 的 undoRollout 实参）。四条件门＝显式
 * SYNAPSE_USER_DATA＋非打包＋隔离构建＋已解析档非 off；门关闭＝常规 B8 行为
 * （零注册零装配零通道）。
 *
 * 接缝：bootstrap.ts（工厂调用与各消费点）——本件不解析环境档位（解析单点仍在
 * bootstrap，诊断打印随装配点），不持有 db（删除足迹 repo 每次 assemble 由
 * bootstrap 以本件绑定创建）。
 */
import { HISTORY_ISOLATION_BUILD } from '../../shared/history/isolation-build'
import type { UndoRollout } from '../../shared/undo-rollout'
import type { DataLayerContainer } from '../data-layer.container'
import type { HistoryDeleteEvictBinding } from '../services/history/history-delete-boundary'
import { createLineageTopicAdapter } from '../services/history/lineage-topic-adapter'
import { createReaderTopicAdapter } from '../services/history/reader-topic-adapter'
import { createReaderTextReconcileJudge } from '../services/history/reader-text-reconcile-judge'
import { createTopicHistoryCoordinator } from '../services/history/topic-history-coordinator'
import { createTopicScopeBoundaryService } from '../services/history/topic-scope-boundary'
import { registerTopicHistoryIsolationIpc, sendTopicHistoryEvicted } from '../ipc/topic-isolation'

export interface TopicHistoryCapabilityInputs {
  /** bootstrap 单一解析点的已解析档位（本件不重复解析、不回退） */
  rollout: UndoRollout
  /** SYNAPSE_USER_DATA 原值（非空=显式 override——四条件门第一条件） */
  userDataOverride: string | undefined
  isPackaged: boolean
  /** 当前课题 id 活读口（bootstrap let——切换后指向新课题） */
  currentWorkspaceId: () => string
  /** 数据层容器 facade（两域 adapter 与事务执行面访问即取当前课题层） */
  container: DataLayerContainer
}

export interface TopicHistoryCapability {
  /**
   * 本次启动是否实际装配课题业务历史（四条件门结果）。窗口 preload argv 与
   * 各端驱动同值同源——已运行不能热降档，装配失败不在同一会话试另一写路。
   */
  readonly enabled: boolean
  /** 已解析档位（renderer query 与窗口实参同源） */
  readonly rollout: UndoRollout
  /** [W7a] 删除入口清除绑定（门关闭=恒 null——常规根零删除历史接线） */
  readonly historyDeleteTarget: HistoryDeleteEvictBinding | null
  /** 首装装配后创建协调器并绑定首代（门关闭=零创建零代） */
  attachCoordinator(): void
  /** 课题切换成功后的换代（未装配或课题未变=零行为） */
  rotateGeneration(workspaceId: string): void
  /** 注册隔离 IPC（门关闭=零注册；scopeBoundary 业务端口恒随装配提供） */
  registerIpc(): void
}

export function assembleTopicHistoryCapability(inputs: TopicHistoryCapabilityInputs): TopicHistoryCapability {
  // W2 隔离能力只允许显式 SYNAPSE_USER_DATA + 非打包构建；误用默认课题路径
  // 或打包产物启动时保持常规 B8 行为，不注册隔离 IPC。
  const enabled =
    Boolean(inputs.userDataOverride) && !inputs.isPackaged && HISTORY_ISOLATION_BUILD && inputs.rollout !== 'off'

  // [W7a] F1 historyFault 锁=进程级终态：evict 抛错后隔离 submit 一律拒绝
  //（关闭该隔离全局接线——禁受影响动作），删除事实与双播照常。
  let topicHistoryFault = false
  let topicHistoryCoordinator: ReturnType<typeof createTopicHistoryCoordinator> | null = null
  let topicHistoryGeneration: string | null = null
  /** 协调器已绑定的课题 id（换代只在切换成功且课题实际变化时发生）。 */
  let boundWorkspaceId: string | null = null

  // [W7a] 删除入口清除接线（仅隔离档）：惰性 coordinator binding——绑定创建
  // 先于 attachCoordinator，闭包直引上方 let（TDZ 不可能触发：删除 IPC 必然
  // 晚于 registerIpc 到达）。
  const historyDeleteTarget: HistoryDeleteEvictBinding | null = enabled
    ? {
        currentGeneration: () => topicHistoryGeneration,
        evict: (generation, cause) => {
          if (topicHistoryFault) return undefined
          return topicHistoryCoordinator?.evict(generation, cause)
        },
        markHistoryFault: () => {
          topicHistoryFault = true
        }
      }
    : null

  function attachCoordinator(): void {
    if (!enabled) return
    topicHistoryCoordinator = createTopicHistoryCoordinator({
      domainAdapters: new Map([
        ['reader', createReaderTopicAdapter({ repos: inputs.container.repos, currentWorkspaceId: inputs.currentWorkspaceId })],
        ['lineage', createLineageTopicAdapter({ repos: inputs.container.repos, currentWorkspaceId: inputs.currentWorkspaceId })]
      ]),
      withTransaction: <T>(fn: () => T): T => inputs.container.repos.withTransaction(fn),
      reconcileJudge: createReaderTextReconcileJudge(),
      // G 投影缺口：清除同步段登记后的单向事件出口（IPC 单口，无请求响应）
      onEvicted: sendTopicHistoryEvicted,
      // [W7 返工 F3] historyFault 锁在协调器内三面闭合：入口未登记拒
      // 绝、领域执行面/事务准入复核（已入队未提交登记拒绝终态零 SQL）、已提
      // 交账本同号核对不受锁影响——原 gate 包装件（只拦新 submit）删除。
      isHistoryFaulted: () => topicHistoryFault
    })
    boundWorkspaceId = inputs.currentWorkspaceId()
    topicHistoryGeneration = topicHistoryCoordinator.newSession(boundWorkspaceId).sessionGeneration
  }

  function rotateGeneration(workspaceId: string): void {
    if (topicHistoryCoordinator !== null && workspaceId !== boundWorkspaceId) {
      topicHistoryGeneration = topicHistoryCoordinator.newSession(workspaceId).sessionGeneration
      boundWorkspaceId = workspaceId
    }
  }

  function registerIpc(): void {
    if (topicHistoryCoordinator === null) return
    const coordinator = topicHistoryCoordinator
    registerTopicHistoryIsolationIpc({
      // [W7 返工 F3] historyFault 锁在协调器内复核（入口/执行面/事务准入）——
      // IPC 直连协调器本体，不再包 gate 包装件
      coordinator,
      workspaceId: inputs.currentWorkspaceId,
      generation: () => {
        if (topicHistoryGeneration === null) throw new Error('课题历史会话未绑定')
        return topicHistoryGeneration
      },
      // [W7d/R3] 关页作用域边界（单相协议）：store 移除后 renderer 幂等提交；
      // evict 沿 F1 同型 fault 门（异常置进程级锁，零清除），常规根零装配零通道
      scopeBoundary: createTopicScopeBoundaryService({
        isGenerationActive: (generationValue) =>
          coordinator.getSnapshot(generationValue).status === 'active',
        currentWorkspaceId: inputs.currentWorkspaceId,
        isHistoryFaulted: () => topicHistoryFault,
        evict: (generationValue, cause) => {
          if (topicHistoryFault) {
            return { status: 'stale', removedPastUnitIds: [], removedFutureUnitIds: [], removedGrantIds: [], version: 0 }
          }
          return coordinator.evict(generationValue, cause)
        },
        markHistoryFault: () => {
          topicHistoryFault = true
        }
      }).apply
    })
  }

  return {
    enabled,
    rollout: inputs.rollout,
    historyDeleteTarget,
    attachCoordinator,
    rotateGeneration,
    registerIpc
  }
}
