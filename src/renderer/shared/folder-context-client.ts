/**
 * [T6.1-A] workspaces.folderContext 严格客户端（renderer 侧，工单 F-FOLDERFLOW-01）。
 *
 * 职责：出站解析 Req（本地拒畸形载荷——不发就拒）→ 经具名白名单桥调用 →
 * unwrap 后解析 C（严格 schema——错形拒绝）→ 交叉核对返回上下文与该次请求
 * 相符（课题、已知代、目标、预期序号）。桥缺失、拒绝包、错形一律抛错，
 * 不能猜主图；已绑定历史时比对 peekTopicHistorySession()（不为取夹分配历史
 * 请求号，也不重绑客户端——代不符=绑定过期，交调用方决定重核路径）。
 *
 * readFolderWork 只查询本次来源的历史事实，可一并核实同课题的目标。查询不改变
 * 范围，也不是下一次 select 的放行凭据。
 */
import {
  folderContextRequestSchema,
  folderContextSchema,
  folderWorkRequestSchema,
  folderWorkSchema,
  type FolderContext,
  type FolderContextRequest,
  type FolderContextSelectRequest,
  type FolderWork,
  type FolderWorkRequest
} from '../../shared/history/folder-context'

// B 段消费的类型再导出（单一真相源=shared/history/folder-context——非第二定义）
export type { FolderContext, FolderContextRequest, FolderContextSelectRequest }
import type { PreloadApi } from '../../shared/ipc/api-surface'
import { api, unwrap } from '../api/client'
import { peekTopicHistorySession } from './history/topic-history-client'

/** 具名桥读口（缺失/非函数=装配失败——不静默降级、不猜主图） */
function folderContextBridge(): PreloadApi['workspaces']['folderContext'] {
  const bridge = (api as Partial<PreloadApi> | undefined)?.workspaces?.folderContext
  if (typeof bridge !== 'function') {
    throw new Error('workspaces.folderContext 桥不可用')
  }
  return bridge
}

/**
 * 解包后交叉核对：返回 C 必须与该次请求相符——课题一致；已知代一致（请求自带
 * expected.generation；已绑定历史时与绑定会话代一致）；select 另核目标夹与预期
 * 序号（同夹重选=原序号；真实切夹=+1）。不符=错包，抛错不采用。
 */
function verifyContext(req: FolderContextRequest, ctx: FolderContext): void {
  const workspaceId = req.kind === 'resolve' ? req.workspaceId : req.expected.workspaceId
  if (ctx.workspaceId !== workspaceId) {
    throw new Error('folderContext 返回课题与请求不符')
  }
  if (req.kind === 'select' && ctx.generation !== req.expected.generation) {
    throw new Error('folderContext 返回会话代与请求不符')
  }
  const session = peekTopicHistorySession()
  if (session !== null && ctx.generation !== session.generation) {
    throw new Error('folderContext 返回会话代与已绑定历史不符')
  }
  if (req.kind === 'select') {
    if (ctx.folderId !== req.targetFolderId) {
      throw new Error('folderContext 返回夹与目标不符')
    }
    const expectedEpoch =
      req.targetFolderId === req.expected.folderId ? req.expected.folderEpoch : req.expected.folderEpoch + 1
    if (ctx.folderEpoch !== expectedEpoch) {
      throw new Error('folderContext 返回切夹序号与预期不符')
    }
  }
}

/** 查询时和回包时的来源必须相同。即使已经切回同名同夹，也不能使用旧序号的结果。 */
export async function readFolderWork(req: FolderWorkRequest): Promise<FolderWork> {
  const parsed = folderWorkRequestSchema.parse(req)
  const bridge = (api as Partial<PreloadApi> | undefined)?.workspaces?.folderWork
  if (typeof bridge !== 'function') throw new Error('workspaces.folderWork 桥不可用')
  const facts = folderWorkSchema.parse(await unwrap(bridge(parsed)))
  const { source } = facts
  const { expected } = parsed
  if (source.workspaceId !== expected.workspaceId || source.generation !== expected.generation ||
      source.folderId !== expected.folderId || source.folderEpoch !== expected.folderEpoch) {
    throw new Error('返回的工作范围与本次来源文件夹不符')
  }
  const session = peekTopicHistorySession()
  if (session && (session.workspaceId !== source.workspaceId || session.generation !== source.generation)) {
    throw new Error('文件夹工作范围与已绑定历史不符')
  }
  return facts
}

/** 通用入口：出站解析 Req→桥调用→解包→严格解析 C→交叉核对 */
export async function requestFolderContext(req: FolderContextRequest): Promise<FolderContext> {
  const parsed = folderContextRequestSchema.parse(req)
  const data = await unwrap(folderContextBridge()(parsed))
  const ctx = folderContextSchema.parse(data)
  verifyContext(parsed, ctx)
  return ctx
}

/** 范围查询：核当前课题的已核实活动夹（未核实/不可用=抛错，不猜主图） */
export function resolveActiveFolderContext(workspaceId: string): Promise<FolderContext> {
  return requestFolderContext({ kind: 'resolve', workspaceId })
}

/**
 * 选择活动夹：按完整 expected 比较并交换（CAS）。带 paperId 时 main 核实际
 * 归属=目标夹（图回库定位）。错代/旧序号/目标丢失=main 拒绝（ApiClientError），
 * 本件不重试、不改写目标。
 */
export function selectActiveFolderContext(req: FolderContextSelectRequest): Promise<FolderContext> {
  return requestFolderContext(req)
}
