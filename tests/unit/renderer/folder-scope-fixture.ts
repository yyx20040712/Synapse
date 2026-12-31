/**
 * [T6.1 局部夹具] 已核活动夹 C 造数与 App 宿主 folderContext 桥桩单点。
 * 入参与返回均为 shared 契约类型（folderContextSchema 严格解析——不手写等价形状）；
 * 调用方显式传课题/夹/代/序号，store/组件面经生产通道 installActiveContext 安装，
 * App 宿主面经 makeFolderBridge 接入具名单函数桥——本件不设默认值、不向 store
 * 全局注入、不提供绕过就绪门的旁路。仅测试面可 import。
 */
import {
  folderContextSchema,
  type FolderContext,
  type FolderContextRequest
} from '../../../src/shared/history/folder-context'

/** 构造已核活动夹 C（schema 严格解析——字段/约束单源=shared/history/folder-context） */
export function makeFolderContext(seed: FolderContext): FolderContext {
  return folderContextSchema.parse(seed)
}

const reject = (message: string): { ok: false; error: { code: string; message: string } } => ({
  ok: false,
  error: { code: 'CONFLICT', message }
})

/**
 * [T6.1 局部夹具] App 宿主具名 workspaces.folderContext 单函数桥桩（三处以上
 * 宿主共用本收口）。resolve 按请求课题核验（课题≠装配即拒绝）后回当前实际 C；
 * select 按完整 expected CAS（课题/代/夹/序号全等才受理；宿主世界仅当前实夹
 * 可达——同夹 select〔含带篇定位〕核通过后序号不变，目标≠实夹拒绝），不无条件
 * 放行。ready 仍只能由组合根真实核实链到达（首屏核前不预伪造），失败面按拒因
 * 上抛由被测代码自守。
 */
export function makeFolderBridge(
  seed: FolderContext
): (req: FolderContextRequest) => Promise<{ ok: true; data: FolderContext } | { ok: false; error: { code: string; message: string } }> {
  const base = folderContextSchema.parse(seed)
  return async (req) => {
    if (req.kind === 'resolve') {
      if (req.workspaceId !== base.workspaceId) return reject('课题与当前装配不符')
      return { ok: true as const, data: folderContextSchema.parse({ ...base }) }
    }
    if (
      req.expected.workspaceId !== base.workspaceId ||
      req.expected.generation !== base.generation ||
      req.expected.folderId !== base.folderId ||
      req.expected.folderEpoch !== base.folderEpoch
    ) {
      return reject(`expected 与主端实夹不符：主端=${JSON.stringify(base)}`)
    }
    if (req.targetFolderId !== base.folderId) return reject('目标夹不存在')
    return { ok: true as const, data: folderContextSchema.parse({ ...base }) }
  }
}
