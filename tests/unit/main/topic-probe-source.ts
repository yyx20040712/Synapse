/**
 * [T6.3-B 夹具] 课题历史探针的来源构造单点（test-only，不接生产入口）。
 *
 * 严格来源门（topic-history-submit-gate / topic-history-write-source /
 * topic-reconcile-gate）要求非定稿请求携带顶层 source（FolderContext 四元组）
 * 与 originInstance，并经 requireCurrent 端口与整栈归属核拒绝缺省/越界/异属。
 * 本件只做既有 harness 的局部接线：
 * - 判定面按协调器对象隔离：installProbeSession 以 WeakMap 记录「该协调器当前
 *   活动夹」，端口调用点显式传各自 coordinator 闭包（probeScopePorts(() =>
 *   coordinator) / probeFolderPorts(repos, () => coordinator)），current() 只从
 *   本协调器读——比较逻辑完全复用 fixtureScopePorts/fixtureFolderPorts，不在本
 *   件复制；一个协调器的新会话/另一协调器的安装互不可见，请求不能自选旧代上
 *   下文（旧代请求在协调器层已 stale，到不了 requireCurrent）；
 * - 构造面（requestOf/undoRequest/redoRequest/currentProbeFolder）取最近安装
 *   值：调用点必须保持「安装本代→构造本代请求」相邻；跨会话场景须显式保留旧
 *   来源对象，不得在二次安装后改签旧请求（现测试均满足该次序）；
 * - 合成读口按夹具已知明细精确映射（paper-1→folder-1、folder-1 在场），不在场
 *   ID 一律缺席，不按请求现编权限；信封实例：声明了 sourceInstance 的单元沿用
 *   其声明值（冻结/截止/双身份负例不改签），未声明单元用统一标准实例使正向
 *   盖章与逆向信封等值。
 */
import type { FolderContext } from '../../../src/shared/history/folder-context'
import type { FolderHistoryReads } from '../../../src/main/services/history/folder-history-scope'
import type { Repos } from '../../../src/main/db/repos'
import { fixtureFolderPorts, fixtureScopePorts, fixtureSource } from '../../utils/history-folder-fixture'

/** 合成探针的固定单夹与已知篇（与 makeUnit/depUnit 的 scopeId 单源一致）。 */
export const PROBE_WORKSPACE_ID = 'workspace-1'
export const PROBE_FOLDER_ID = 'folder-1'
export const PROBE_PAPER_ID = 'paper-1'
/** 实库探针的当前夹：迁移链播种的主图行（papers.folder_id 默认锚）。 */
export const REAL_MAIN_FOLDER_ID = '__main__'
/** 无声明实例单元的标准来源实例（正向盖章与逆向/和解信封同值——实例等值通过）。 */
export const PROBE_ORIGIN_INSTANCE = 'inst-1'

const probeFolder = { id: PROBE_FOLDER_ID, name: '探针夹', position: 0, paperCount: 1 }

/** 固定单夹合成读口：仅映射已知篇/图；其余 ID 缺席（不现编权限、不全量放行）。 */
const probeReads: FolderHistoryReads = {
  folderIdOfPaper: (paperId) => (paperId === PROBE_PAPER_ID ? PROBE_FOLDER_ID : null),
  findFolder: (folderId) => (folderId === PROBE_FOLDER_ID ? probeFolder : null),
  findAnnotation: () => null,
  findNoteByPaper: () => null
}

/** 协调器最小形状（WeakMap 键=协调器对象本身，来源核随对象隔离）。 */
type CoordinatorRef = { newSession(workspaceId: string): { sessionGeneration: string } }

/** 各协调器独立的活动夹（installProbeSession 写入；判定面按对象取，互不可见）。 */
const installedByCoordinator = new WeakMap<CoordinatorRef, FolderContext>()

/** 构造面最近安装值（requestOf 系列；约束见文件头「构造面」条）。 */
let latestInstalled: FolderContext | undefined

/**
 * 开新会话并登记该协调器的本代活动夹（实库探针显式传 REAL_MAIN_FOLDER_ID）。
 * 返回该代会话代——请求构造按夹具实际课题与该代精确映射。
 */
export function installProbeSession(
  coordinator: CoordinatorRef,
  workspaceId: string,
  folderId: string = PROBE_FOLDER_ID
): string {
  const { sessionGeneration } = coordinator.newSession(workspaceId)
  const installed = fixtureSource(workspaceId, sessionGeneration, folderId)
  installedByCoordinator.set(coordinator, installed)
  latestInstalled = installed
  return sessionGeneration
}

/**
 * 请求构造面取最近安装夹（未安装=夹具次序错误：先经 fixture newSession 再
 * 构造请求）。判定面不消费本值——各协调器经 probe*Ports 闭包独立取自己的安装。
 */
export function currentProbeFolder(): FolderContext {
  if (latestInstalled === undefined) throw new Error('探针来源未安装：先经 fixture newSession 再构造请求')
  return latestInstalled
}

function requireInstalled(coordinator: CoordinatorRef): FolderContext {
  const installed = installedByCoordinator.get(coordinator)
  if (installed === undefined) throw new Error('探针来源未安装：先经 installProbeSession 再核来源')
  return installed
}

/** 合成探针端口（固定单夹读口；requireCurrent 复用 fixtureScopePorts——按本协调器取安装）。 */
export function probeScopePorts(getCoordinator: () => CoordinatorRef) {
  return fixtureScopePorts(probeReads, () => requireInstalled(getCoordinator()))
}

/** 实库探针端口（活仓储读口；requireCurrent 复用 fixtureFolderPorts——按本协调器取安装）。 */
export function probeFolderPorts(repos: Repos, getCoordinator: () => CoordinatorRef) {
  return fixtureFolderPorts(repos, () => requireInstalled(getCoordinator()))
}
