/**
 * [F-FOLDERFLOW-01] 主进程核实当前文件夹，执行 ADR-0036 已采纳的范围确定与失效规则。
 *
 * ── 行为层 ──
 * 进程内持两份状态：本代已核实范围（installed——每代首次安装，序号从 0 起）与
 * 每课题最近有效夹记忆（跨代保留——切库往返后仍可恢复同课题仍有效的夹）。
 * resolve=范围查询：优先恢复记忆夹（实库复验存在），否则核实主图；已绑定夹
 * 确已丢失且主图已核实=结构回退一次、序号 +1（重复通知与删除完成再核不再加）；
 * 主图也缺失则保留失效事实并报错，不授权旧夹。select=按完整 expected 比较并
 * 交换（CAS）：错代、旧序号、非本次进入、来源消失、目标丢失、带篇归属不符
 * 一律拒绝且零状态变化；真实不同夹成功才 +1（甲→乙→甲后两次甲序号不同）。
 * 同夹重选不定稿、不改序号。
 *
 * ── 失效门（resolve/select 共用，全部在判定前）──
 * 未装配、课题不符、未绑定、代不活动=明确失败，既不改范围也不清账。查询抛错
 * 原样上抛——查询抛错不等于查无此夹，不得当缺失推断。
 *
 * ── [T6.2-D1] 工作事实查询与异夹终检 ──
 * readWork=workspaces.folderWork 只读查询：无副作用 requireCurrent（四门+已
 * 安装 C 四项相等+来源在场，不安装不改记忆）+ checkTarget（目标实存+带篇归
 * 属）后同步取来源工作事实（hasHistory/hasRecoverableRemount/hasInFlight），
 * Res 严格解析。selectScope 异夹在最后一次目标核实与交换同一同步段重读事实，
 * 任一标志真或归属不清均不改范围、序号、记忆；同夹保持 A 行为不读事实。查
 * 询不装范围；查询结果是成功事实，冲突/锁/故障/读库异常原样上抛不当无工作。
 *
 * ── 架构层 ──
 * 端口注入（组合根=composition/topic-history-assembly 构造一次）：课题/绑定/
 * 代活读与代活跃检查复用协调器现成 getSnapshot，不重建会话；repo 读口经容器
 * 活取（访问即取当前课题层）；readFolderHistory 闭包读已绑定协调器（缺失=
 * 关门）。判定与库读在同一同步段完成（句柄内无 await），不跨 await 持有旧
 * repo 或先发布后核实。不做跨重启持久化。范围不代表页面写权。
 */
import { MAIN_GRAPH_ID } from '../../../shared/models/lineage'
import {
  folderContextSchema,
  folderWorkSchema,
  type FolderContext,
  type FolderContextRequest,
  type FolderContextSelectRequest,
  type FolderWork,
  type FolderWorkRequest
} from '../../../shared/history/folder-context'
import type { Folder } from '../../../shared/models/folder'
import type { FolderHistoryFacts } from './folder-history-scope'
import { DomainError } from '../shared/domain-error'

/** 域错误载体（基类一行继承=services/shared/domain-error——F-DEDUP-01 单源） */
class ActiveFolderScopeError extends DomainError {}

export interface ActiveFolderScopePorts {
  /** 当前课题 id 活读（bootstrap let——切换成功后指向新课题） */
  currentWorkspaceId(): string
  /** 已绑定历史会话的课题 id（attachCoordinator 后非空） */
  boundWorkspaceId(): string | null
  /** 当前会话代（未绑定=null） */
  generation(): string | null
  /** 会话代是否活跃（组合根接协调器 getSnapshot 现成检查） */
  isGenerationActive(generation: string): boolean
  /** 数据层装配态（坏库/未装配=明确失败，不读库） */
  isAssembled(): boolean
  /** 实库核夹在场（folders.repo.findById；异常原样上抛） */
  findFolder(folderId: string): Folder | null
  /** 篇实际归属（papers.repo.folderIdOf——select 带篇定位时核目标） */
  folderIdOfPaper(paperId: string): string | null
  /**
   * [T6.2-D1] 来源夹工作事实只读口（组合根闭包读已绑定协调器
   * readFolderHistory；缺失=关门明确失败）。同步零 await——异夹 select 的
   * 事实重读与交换同段；读库异常/归属冲突原样上抛，不当无工作。
   */
  readFolderHistory(source: FolderContext): FolderHistoryFacts
}

export interface ActiveFolderScope {
  /** folderContext IPC 服务方法（register 层已校验 Req；返回前再解析 Res） */
  handle(req: FolderContextRequest): Promise<FolderContext>
  /**
   * [T6.2-D1] workspaces.folderWork 只读工作事实查询：核来源与可选目标后取
   * main 判定事实（hasHistory/hasRecoverableRemount/hasInFlight）。查询不装
   * 范围、不改记忆、不动账本；Res 经 folderWorkSchema 解析（服务侧自证形状）。
   */
  readWork(req: FolderWorkRequest): Promise<FolderWork>
  /**
   * [T6.3-B] 无副作用同步核实（读工作事实与写前来源核共用同一判定）：不
   * resolve、不安装范围、不改记忆、不纠正过期请求；不符以 DomainError 同步
   * 抛出（错代/越界/来源消失/未核实）。组合根把本方法注入协调器作为写前
   * requireCurrent 端口——同一实例、同一判据。
   */
  requireCurrent(expected: FolderContext): void
  /** 只读已安装的来源。原夹是否仍存在由写入口判定，不能在写入时自动回退到主图。 */
  installedSource(): FolderContext
}

/** 本代已核实范围（folderId=null=本代尚未核实任何夹） */
interface InstalledScope {
  workspaceId: string
  generation: string
  folderId: string | null
  folderEpoch: number
}

export function createActiveFolderScope(ports: ActiveFolderScopePorts): ActiveFolderScope {
  let installed: InstalledScope | null = null
  /** 每课题本进程记住的最近有效夹 id（跨代保留——异课题重装换代后仍可恢复） */
  const rememberedByWorkspace = new Map<string, string>()

  /**
   * 失效门前四项（装配/课题/绑定/代活）——gateFor（装安装）与 requireCurrent
   * （只读核实）共用；通过返回当前活跃代。
   */
  function requireGuards(workspaceId: string): string {
    if (!ports.isAssembled()) {
      throw new ActiveFolderScopeError('CONFLICT', '课题库尚未就绪，无法核实当前文件夹')
    }
    if (workspaceId !== ports.currentWorkspaceId()) {
      throw new ActiveFolderScopeError('NOT_FOUND', `课题不匹配：${workspaceId} 不是当前装配课题`)
    }
    const bound = ports.boundWorkspaceId()
    if (bound === null || bound !== workspaceId) {
      throw new ActiveFolderScopeError('CONFLICT', '课题历史会话未绑定到该课题')
    }
    const generation = ports.generation()
    if (generation === null || !ports.isGenerationActive(generation)) {
      throw new ActiveFolderScopeError('CONFLICT', '课题历史会话不活跃')
    }
    return generation
  }

  /**
   * 失效门：未装配/课题不符/未绑定/代不活动=明确失败（不改范围不清账）；通过
   * 后确保本代安装态（新代首次安装序号从 0 起，每课题记忆跨代保留）。
   */
  function gateFor(workspaceId: string): InstalledScope {
    const generation = requireGuards(workspaceId)
    if (installed === null || installed.generation !== generation || installed.workspaceId !== workspaceId) {
      installed = { workspaceId, generation, folderId: null, folderEpoch: 0 }
    }
    return installed
  }

  /**
   * [T6.2-D1] 无副作用核实（folderWork 查询用）：四门 + 已安装 C 四项逐一
   * 相等 + 来源在场。检查不得安装、改记忆、纠正过期请求——只允许 resolve
   * 首装或按 A 结构回退安装。
   */
  function installedSource(workspaceId = ports.currentWorkspaceId()): FolderContext {
    const generation = requireGuards(workspaceId)
    if (!installed || installed.generation !== generation || installed.workspaceId !== workspaceId || installed.folderId === null) {
      throw new ActiveFolderScopeError('CONFLICT', '当前课题尚未核实任何文件夹，请先核实当前夹')
    }
    return { workspaceId, generation, folderId: installed.folderId, folderEpoch: installed.folderEpoch }
  }

  function requireCurrent(expected: FolderContext): void {
    const current = installedSource(expected.workspaceId)
    if (
      expected.generation !== current.generation ||
      expected.folderId !== current.folderId ||
      expected.folderEpoch !== current.folderEpoch
    ) {
      throw new ActiveFolderScopeError('CONFLICT', '文件夹已切换或已重新核实，请按最新核实结果重试')
    }
    if (ports.findFolder(expected.folderId) === null) {
      throw new ActiveFolderScopeError('NOT_FOUND', '来源夹已不存在，请重新核实当前夹')
    }
  }

  /**
   * [T6.2-D1] 目标核实（无副作用，resolve/select/readWork 共用形状）：目标
   * 实存；带篇定位时实际归属必须等于目标（图回库定位）。
   */
  function checkTarget(target: { targetFolderId: string; paperId?: string }): void {
    if (ports.findFolder(target.targetFolderId) === null) {
      throw new ActiveFolderScopeError('NOT_FOUND', `目标文件夹不存在：${target.targetFolderId}`)
    }
    if (target.paperId !== undefined && ports.folderIdOfPaper(target.paperId) !== target.targetFolderId) {
      throw new ActiveFolderScopeError('NOT_FOUND', '文献不在目标文件夹中')
    }
  }

  /** 返回前解析 Res（makeChannelHandler 不校验 Res——服务侧自证形状） */
  function emit(scope: InstalledScope, folderId: string, folderEpoch: number): FolderContext {
    return folderContextSchema.parse({
      workspaceId: scope.workspaceId,
      generation: scope.generation,
      folderId,
      folderEpoch
    })
  }

  /** 结构回退/首装兜底：主图已核实才退（已绑定夹丢失=序号 +1；首装从 0 起） */
  function fallbackToMain(scope: InstalledScope, firstInstall: boolean): FolderContext {
    if (ports.findFolder(MAIN_GRAPH_ID) === null) {
      // 主图也缺失：保留失效事实（installed 不动），不能授权旧夹
      throw new ActiveFolderScopeError('NOT_FOUND', '无可用文件夹：当前夹与主图均未核实')
    }
    if (!firstInstall) scope.folderEpoch += 1
    scope.folderId = MAIN_GRAPH_ID
    rememberedByWorkspace.set(scope.workspaceId, MAIN_GRAPH_ID)
    return emit(scope, MAIN_GRAPH_ID, scope.folderEpoch)
  }

  function resolveScope(workspaceId: string): FolderContext {
    const scope = gateFor(workspaceId)
    if (scope.folderId === null) {
      // 本代首次安装：优先恢复同课题仍有效的最近夹（实库复验），否则核实主图
      const remembered = rememberedByWorkspace.get(workspaceId)
      if (remembered !== undefined && ports.findFolder(remembered) !== null) {
        scope.folderId = remembered
        return emit(scope, remembered, scope.folderEpoch)
      }
      return fallbackToMain(scope, true)
    }
    // 同代已核实：复验在场（改名、刷新、同夹重选均不变）
    if (ports.findFolder(scope.folderId) !== null) {
      rememberedByWorkspace.set(workspaceId, scope.folderId)
      return emit(scope, scope.folderId, scope.folderEpoch)
    }
    // 已绑定夹确已丢失：结构回退一次（重复通知与删除完成再核不再加）
    return fallbackToMain(scope, false)
  }

  function selectScope(req: FolderContextSelectRequest): FolderContext {
    const scope = gateFor(req.expected.workspaceId)
    // CAS：必须仍是该次进入（错代→旧序号→非当前夹，逐项拒绝且零状态变化）
    if (req.expected.generation !== scope.generation) {
      throw new ActiveFolderScopeError('CONFLICT', '课题已重新打开，请重新选择文件夹')
    }
    if (req.expected.folderId !== scope.folderId) {
      throw new ActiveFolderScopeError('CONFLICT', '当前文件夹已变更，请重新选择')
    }
    if (req.expected.folderEpoch !== scope.folderEpoch) {
      throw new ActiveFolderScopeError('CONFLICT', '文件夹已切换，请重新选择')
    }
    // 来源仍存在；消失不按原目标续切，另走 resolve
    if (ports.findFolder(scope.folderId) === null) {
      throw new ActiveFolderScopeError('NOT_FOUND', '来源夹已不存在，请重新核实当前夹')
    }
    // 目标实存 + 带篇归属（checkTarget 与 folderWork 查询共用同一形状）
    checkTarget(req)
    if (req.targetFolderId === scope.folderId) {
      // 同夹重选：不定稿、序号不变（不读工作事实——同夹离场另行保存）
      return emit(scope, scope.folderId, scope.folderEpoch)
    }
    // [T6.2-D1] 异夹：在最后一次目标核实与交换的同一同步段重读来源工作事实
    // （判定单源=folder-history-scope，经组合根闭包到协调器）。任一标志真或
    // 归属不清（冲突/锁/故障/读库异常上抛）都不改范围、序号、记忆；不把查询
    // 结果当通行证，不因「刚查过」跳过此次复核。
    const facts = ports.readFolderHistory(emit(scope, scope.folderId, scope.folderEpoch))
    if (facts.hasHistory || facts.hasRecoverableRemount || facts.hasInFlight) {
      throw new ActiveFolderScopeError('CONFLICT', '来源文件夹仍有未完成工作，请先定稿或取消')
    }
    // 真实不同夹：交换并推进序号（甲→乙→甲后两次甲不可互换）
    scope.folderId = req.targetFolderId
    scope.folderEpoch += 1
    rememberedByWorkspace.set(scope.workspaceId, scope.folderId)
    return emit(scope, scope.folderId, scope.folderEpoch)
  }

  return {
    installedSource,
    requireCurrent,
    async handle(req) {
      // 判定与库读同同步段（内部无 await——不跨 await 持有旧 repo；async 形态
      // 把同步判定异常折叠为拒绝回执，不向 IPC 层同步抛出）
      if (req.kind === 'resolve') return resolveScope(req.workspaceId)
      return selectScope(req)
    },
    async readWork(req) {
      // [T6.2-D1] 只读工作事实：核来源（无副作用 requireCurrent）与可选目标后
      // 同步取事实——不装范围、不改记忆、不动请求账本；查询发现工作是成功
      // 事实，冲突/锁/故障/读库异常上抛不折叠为无工作回包。
      requireCurrent(req.expected)
      if (req.target !== undefined) checkTarget(req.target)
      const facts = ports.readFolderHistory(req.expected)
      // 返回前解析 Res（服务侧自证形状——与 handle 的 emit 同型）
      return folderWorkSchema.parse({
        source: req.expected,
        version: facts.version,
        hasHistory: facts.hasHistory,
        hasRecoverableRemount: facts.hasRecoverableRemount,
        hasInFlight: facts.hasInFlight
      })
    }
  }
}
