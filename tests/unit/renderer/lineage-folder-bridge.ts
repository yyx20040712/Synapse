/** [T6.1] 图页测试的局部多夹桥。已核范围只经真实 resolve/select 回执换装；
 *  与历史同代，选择核来源四键与目标是否在册。工作事实由各用例显式装配。 */
import { CLEAN_FOLDER_WORK, makeFolderWorkBridge, type FolderWorkFacts } from './local-entry-fixture'
import { vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import type { FolderContext, FolderContextRequest } from '../../../src/shared/history/folder-context'
import {
  createLibraryStoreInitialState,
  useLibraryStore
} from '../../../src/renderer/features/library/library.store'
import {
  createWorkspaceStoreInitialState,
  useWorkspaceStore
} from '../../../src/renderer/features/workspaces/workspace.store'
import { ensureActiveFolderVerified, requestActiveFolderRecheck } from '../../../src/renderer/app/folder-navigation'
import { peekTopicHistorySession } from '../../../src/renderer/shared/history/topic-history-client'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const BRIDGE_WS_ID = 'default'
/** 未绑定历史时的桩基代（一旦绑定即取绑定代——verifyContext 核回包代与绑定一致） */
const FALLBACK_GEN = 'graph-folder-gen'

// 本桩经 makeApiStub 并入库域桩面，不替换其他域。
const folderContextStub = vi.fn()
const folderWorkStub = vi.fn()
makeApiStub({
  workspaces: {
    folderContext: folderContextStub as unknown as () => Promise<unknown>,
    folderWork: folderWorkStub as unknown as () => Promise<unknown>
  }
})

/** 主端实夹（本桩状态——resolve/select 回执唯一来源） */
let cur: FolderContext = {
  workspaceId: BRIDGE_WS_ID,
  generation: FALLBACK_GEN,
  folderId: '__main__',
  folderEpoch: 0
}
/** 在册夹全集（select 目标实存判据——不在册=拒绝零改） */
let knownFolders: readonly string[] = ['__main__']

const reject = (message: string): { ok: false; error: { code: string; message: string } } => ({
  ok: false,
  error: { code: 'CONFLICT', message }
})

/** 回包代恒取已绑定历史代（未绑定=桩基代）——与 verifyContext 的代核对同源 */
const boundGeneration = (): string => peekTopicHistorySession()?.generation ?? FALLBACK_GEN

const dispatch = async (req: FolderContextRequest): Promise<unknown> => {
  const base: FolderContext = { ...cur, generation: peekTopicHistorySession()?.generation ?? cur.generation }
  if (req.kind === 'resolve') {
    if (req.workspaceId !== base.workspaceId) return reject('课题与当前装配不符')
    return { ok: true as const, data: base }
  }
  if (!knownFolders.includes(req.targetFolderId)) return reject('目标夹不存在')
  const same =
    req.expected.workspaceId === base.workspaceId &&
    req.expected.generation === base.generation &&
    req.expected.folderId === base.folderId &&
    req.expected.folderEpoch === base.folderEpoch
  if (!same) return reject(`expected 与主端实夹不符：主端=${JSON.stringify(base)}`)
  if (req.targetFolderId === base.folderId) return { ok: true as const, data: base }
  cur = { ...base, folderId: req.targetFolderId, folderEpoch: base.folderEpoch + 1 }
  return { ok: true as const, data: { ...cur } }
}

/**
 * 每用例装配桥（beforeEach 调用）：显式在册夹全集与初始实夹——桥状态复位；
 * 已建库的宿主显式传实际会话代，首次绑定后按绑定代核实。
 */
export function bindGraphFolderBridge(seed: { folders: readonly string[]; folderId: string; generation?: string }): void {
  knownFolders = seed.folders
  cur = { workspaceId: BRIDGE_WS_ID, generation: seed.generation ?? boundGeneration(), folderId: seed.folderId, folderEpoch: 0 }
  folderContextStub.mockReset()
  folderContextStub.mockImplementation(dispatch)
  // folderWork 事实桥复位为未装配态（缺桥负例环境保留——正例/事实格经
  // bindFolderWorkBridge 显式装配，防跨用例事实泄漏）
  folderWorkStub.mockReset()
}

export const graphResolveCount = (): number =>
  folderContextStub.mock.calls.filter(([req]) => req.kind === 'resolve').length

/** 模拟主端已确认当前夹消失。页面只能从下一次真实 resolve 回执得知回退。 */
export function confirmGraphFolderGone(folderId: string): void {
  if (cur.folderId !== folderId || folderId === '__main__' || !knownFolders.includes('__main__')) {
    throw new Error('不能从指定夹回退到主图')
  }
  knownFolders = knownFolders.filter(id => id !== folderId)
  cur = { ...cur, folderId: '__main__', folderEpoch: cur.folderEpoch + 1 }
}

/** [T6.2] workspaces.folderWork 只读事实桥（显式装配）。严格核对完整来源
 *  expected 四键（与 folderContext 桥同一实夹状态机+绑定沿代对齐）与目标在册；
 *  事实由调用方显式给：自然干净正例=全假显式装，原「无凭证」只读签负例迁移=
 *  准确 hasHistory 真。查询不改变选择、不预放行——目标篇归属与真实交换仍由
 *  select 终核（readFolderWork 客户端只交叉核对来源）。 */
export function bindFolderWorkBridge(facts: Partial<FolderWorkFacts> = {}): void {
  folderWorkStub.mockImplementation(makeFolderWorkBridge(
    () => ({ ...cur, generation: peekTopicHistorySession()?.generation ?? cur.generation }),
    { ...CLEAN_FOLDER_WORK, ...facts }, (target, paperId) => !paperId && knownFolders.includes(target)
  ))
}

/**
 * 真实首核入口（每用例恰一次）：库/课题 store 复位到待核态→
 * ensureActiveFolderVerified→resolve 回执→installActiveContext 换装；C 不符即抛
 * （不以手改 ctx 伪造已核范围）。
 */
export async function verifyGraphFolder(folderId: string): Promise<void> {
  useWorkspaceStore.setState({ ...createWorkspaceStoreInitialState(), currentId: BRIDGE_WS_ID })
  useLibraryStore.setState({ ...createLibraryStoreInitialState() })
  await ensureActiveFolderVerified()
  const ctx = useLibraryStore.getState().ctx
  if (ctx === null || ctx.folderId !== folderId || ctx.workspaceId !== BRIDGE_WS_ID) {
    throw new Error(`已核 C 未按实夹安装（真实 resolve 回执沿）：期望 ${folderId}，实得 ${JSON.stringify(ctx)}`)
  }
}

/**
 * 凭证建立重绑历史代后的真实代同步：走 requestActiveFolderRecheck→resolve 回执
 * →installActiveContext（原值不被手改）；有界轮转等待 ctx 代=当前绑定代。
 */
export async function resyncContextToBoundGeneration(turns = 60): Promise<void> {
  requestActiveFolderRecheck()
  for (let i = 0; i < turns; i += 1) {
    const state = useLibraryStore.getState()
    if (state.ctx !== null && state.ctx.generation === boundGeneration() && state.ctxState === 'ready') return
    await Promise.resolve()
  }
  throw new Error('已核 C 未按重绑后的历史代同步（真实重核回执沿超界）')
}
