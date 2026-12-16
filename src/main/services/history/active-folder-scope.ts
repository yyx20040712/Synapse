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
 * ── 架构层 ──
 * 端口注入（组合根=composition/topic-history-assembly 构造一次）：课题/绑定/
 * 代活读与代活跃检查复用协调器现成 getSnapshot，不重建会话；repo 读口经容器
 * 活取（访问即取当前课题层）。判定与库读在同一同步段完成（句柄内无 await），
 * 不跨 await 持有旧 repo 或先发布后核实。不做跨重启持久化。
 * 范围不代表页面写权，也不是 D1 放行证明。
 */
import { MAIN_GRAPH_ID } from '../../../shared/models/lineage'
import {
  folderContextSchema,
  type FolderContext,
  type FolderContextRequest,
  type FolderContextSelectRequest
} from '../../../shared/history/folder-context'
import type { Folder } from '../../../shared/models/folder'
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
}

export interface ActiveFolderScope {
  /** folderContext IPC 服务方法（register 层已校验 Req；返回前再解析 Res） */
  handle(req: FolderContextRequest): Promise<FolderContext>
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
   * 失效门：未装配/课题不符/未绑定/代不活动=明确失败（不改范围不清账）；通过
   * 后确保本代安装态（新代首次安装序号从 0 起，每课题记忆跨代保留）。
   */
  function gateFor(workspaceId: string): InstalledScope {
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
    if (installed === null || installed.generation !== generation || installed.workspaceId !== workspaceId) {
      installed = { workspaceId, generation, folderId: null, folderEpoch: 0 }
    }
    return installed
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
    // 目标实存
    if (ports.findFolder(req.targetFolderId) === null) {
      throw new ActiveFolderScopeError('NOT_FOUND', `目标文件夹不存在：${req.targetFolderId}`)
    }
    // 带篇定位：实际归属必须等于目标（图回库定位）
    if (req.paperId !== undefined && ports.folderIdOfPaper(req.paperId) !== req.targetFolderId) {
      throw new ActiveFolderScopeError('NOT_FOUND', '文献不在目标文件夹中')
    }
    if (req.targetFolderId === scope.folderId) {
      // 同夹重选：不定稿、序号不变
      return emit(scope, scope.folderId, scope.folderEpoch)
    }
    // 真实不同夹：交换并推进序号（甲→乙→甲后两次甲不可互换）
    scope.folderId = req.targetFolderId
    scope.folderEpoch += 1
    rememberedByWorkspace.set(scope.workspaceId, scope.folderId)
    return emit(scope, scope.folderId, scope.folderEpoch)
  }

  return {
    async handle(req) {
      // 判定与库读同同步段（内部无 await——不跨 await 持有旧 repo；async 形态
      // 把同步判定异常折叠为拒绝回执，不向 IPC 层同步抛出）
      if (req.kind === 'resolve') return resolveScope(req.workspaceId)
      return selectScope(req)
    }
  }
}
