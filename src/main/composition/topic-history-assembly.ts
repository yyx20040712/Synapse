/**
 * 课题业务历史能力清单（W11 片 A 建立；W12-E1② 起为无条件唯一装配）。
 *
 * bootstrap 启动只经本件生成一份「实际能力与获准面」决定，由同一决定驱动各端：
 * 删除足迹端口绑定（数据层每次装库消费）、两域 adapter、协调器首代与换代、
 * 隔离 IPC 注册。W12-E1② 删除原四条件门（显式 SYNAPSE_USER_DATA＋非打包＋
 * 隔离构建＋rollout 非 off）；W12-E2 02a 删仅供 argv 的 enabled 字段（窗口
 * 常显原桥，无附加参数链）：统一课题历史是唯一撤销/重做系统，常规启动即完整
 * 装配，缺件即启动/使用失败，不降级、不回退 B8；装配序列异常向上抛。
 *
 * 接缝：bootstrap.ts（工厂调用与各消费点）——本件不解析环境档位（解析单点仍在
 * bootstrap，诊断打印随装配点），不持有 db（删除足迹 repo 每次 assemble 由
 * bootstrap 以本件绑定创建）。
 */
import type { DataLayerContainer } from '../data-layer.container'
import type { HistoryDeleteEvictBinding } from '../services/history/history-delete-boundary'
import { createActiveFolderScope, type ActiveFolderScope } from '../services/history/active-folder-scope'
import { DomainError } from '../services/shared/domain-error'
import { createLineageTopicAdapter } from '../services/history/lineage-topic-adapter'
import { createReaderTopicAdapter } from '../services/history/reader-topic-adapter'
import { createReaderTextReconcileJudge } from '../services/history/reader-text-reconcile-judge'
import { createTopicHistoryCoordinator } from '../services/history/topic-history-coordinator'
import { createTopicScopeBoundaryService } from '../services/history/topic-scope-boundary'
import { registerTopicHistoryIsolationIpc, sendTopicHistoryEvicted } from '../ipc/topic-isolation'

export interface TopicHistoryCapabilityInputs {
  /** 当前课题 id 活读口（bootstrap let——切换后指向新课题） */
  currentWorkspaceId: () => string
  /** 数据层容器 facade（两域 adapter 与事务执行面访问即取当前课题层） */
  container: DataLayerContainer
}

export interface TopicHistoryCapability {
  /** [W7a] 删除入口清除绑定（每库经 bootstrap 以本绑定创建删除足迹端口） */
  readonly historyDeleteTarget: HistoryDeleteEvictBinding
  /**
   * [T6.1-A] 活动夹范围服务（构造一次随清单常驻）：workspaces.folderContext
   * 的 main 侧实现，闭包活读绑定课题/当前代与协调器现成检查，repo 读口经
   * 容器活取。范围不代表页面写权，也不是 D1 放行证明。
   */
  readonly activeFolderScope: ActiveFolderScope
  /** 首装装配后创建协调器并绑定首代（缺此步=后续使用失败向上抛） */
  attachCoordinator(): void
  /** 课题切换成功后的换代（课题未变=零行为） */
  rotateGeneration(workspaceId: string): void
  /** 注册隔离 IPC（须在窗口创建前；协调器未装配=抛错向上） */
  registerIpc(): void
}

export function assembleTopicHistoryCapability(inputs: TopicHistoryCapabilityInputs): TopicHistoryCapability {
  // [W7a] F1 historyFault 锁=进程级终态：evict 抛错后隔离 submit 一律拒绝
  //（关闭该隔离全局接线——禁受影响动作），删除事实与双播照常。
  let topicHistoryFault = false
  let topicHistoryCoordinator: ReturnType<typeof createTopicHistoryCoordinator> | null = null
  let topicHistoryGeneration: string | null = null
  /** 协调器已绑定的课题 id（换代只在切换成功且课题实际变化时发生）。 */
  let boundWorkspaceId: string | null = null

  // [W7a] 删除入口清除接线：惰性 coordinator binding——绑定创建先于
  // attachCoordinator，闭包直引上方 let（TDZ 不可能触发：删除 IPC 必然
  // 晚于 registerIpc 到达）。
  const historyDeleteTarget: HistoryDeleteEvictBinding = {
    currentGeneration: () => topicHistoryGeneration,
    evict: (generation, cause) => {
      if (topicHistoryFault) return undefined
      return topicHistoryCoordinator?.evict(generation, cause)
    },
    markHistoryFault: () => {
      topicHistoryFault = true
    }
  }

  function attachCoordinator(): void {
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
      isHistoryFaulted: () => topicHistoryFault,
      // [T6.3-B] 写前来源核端口：同一 ActiveFolderScope 实例的 requireCurrent
      // （同步无副作用，不 resolve 不安装）——闭包活读下方常量（TDZ 不可能
      // 触发：attachCoordinator 由 bootstrap 调用，必然晚于装配常量初始化）；
      // 生产缺失由协调器按 source-missing fail-closed 拒绝。
      // [T6.4 去重] 第二参=协调器每次准入新建的局部实读表，原样透传。
      requireCurrent: (source, table) => activeFolderScope.requireCurrent(source, table),
      // [T6.2-D1] 工作事实读口按实际仓储活取（访问即取当前课题层——switch
      // 热换后指向新库；只读，不参与 submit/cancel/evict 路径）
      folderHistoryReads: {
        folderIdOfPaper: (paperId) => inputs.container.repos.papers.folderIdOf(paperId),
        findFolder: (folderId) => inputs.container.repos.folders.findById(folderId),
        findAnnotation: (annotationId) => inputs.container.repos.annotations.findById(annotationId),
        findNoteByPaper: (paperId) => inputs.container.repos.notes.findByPaper(paperId)
      }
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

  // [T6.1-A] 活动夹范围服务（构造一次随清单常驻）：闭包活读上方 let（绑定
  // 课题/当前代——TDZ 不可能触发：folderContext IPC 必然晚于 attachCoordinator
  // 到达）；代活跃=复用协调器 getSnapshot 现成检查（不重建会话）；repo 读口经
  // 容器活取（访问即取当前课题层——switch 热换后指向新库）。
  const activeFolderScope: ActiveFolderScope = createActiveFolderScope({
    currentWorkspaceId: inputs.currentWorkspaceId,
    boundWorkspaceId: () => boundWorkspaceId,
    generation: () => topicHistoryGeneration,
    isGenerationActive: (generationValue) =>
      topicHistoryCoordinator !== null &&
      topicHistoryCoordinator.getSnapshot(generationValue).status === 'active',
    isAssembled: () => inputs.container.isAssembled(),
    findFolder: (folderId) => inputs.container.repos.folders.findById(folderId),
    folderIdOfPaper: (paperId) => inputs.container.repos.papers.folderIdOf(paperId),
    // [T6.2-D1] 必填 readFolderHistory 端口闭包读已绑定协调器；缺失（未
    // attachCoordinator）明确失败关门，不猜无工作。
    // [T6.4 去重] 第二参=范围服务本次判定（select/readWork）的局部实读表，
    // 原样透传给协调器的工作事实查询。
    readFolderHistory: (source, table) => {
      if (topicHistoryCoordinator === null) {
        throw new DomainError('CONFLICT', '课题历史协调器未装配，无法读取工作事实')
      }
      return topicHistoryCoordinator.readFolderHistory(source, table)
    }
  })

  function registerIpc(): void {
    if (topicHistoryCoordinator === null) throw new Error('课题历史协调器未装配，IPC 注册失败')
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
      // evict 沿 F1 同型 fault 门（异常置进程级锁，零清除）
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
    historyDeleteTarget,
    activeFolderScope,
    attachCoordinator,
    rotateGeneration,
    registerIpc
  }
}
