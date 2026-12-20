/**
 * [T6.1 局部夹具] lineage-picker-host —— 直接 picker 用例的真实宿主+本地多夹桥
 * （本件独立于 lineage-folder-scope-world——那件归 picker/goto/flush-first/
 * side-jumps 四件共用，不改他人夹具；六件迁移格经本件接同一生产链）。
 *
 * ── 真假分界（沿 lineage-folder-scope-world 口径）──
 * 真：folder-context 严格客户端（resolveActiveFolderContext/selectActiveFolder
 *     Context→出站解析+unwrap+回包交叉核对 verifyContext）、真实选夹入口
 *     requestFolderSelection（原 W6 门在 select 提交前）、真实生产投影
 *     useActiveGraphProjection（宿主祖先组件调用——真实 LineagePage 同一
 *     hook，本宿主不与 LineagePage 双装）、真实 library/lineage/registry store。
 * 假（局部桥+主端模拟）：workspaces.folderContext 为单个函数桥，只做主端分派
 *     语义：resolve 回当前实夹（代=已绑定历史代，未绑定=桩基代）；select=目标
 *     在册+expected 四键（课题/当前代/夹/序号）全等 CAS→真实跨夹才推进序号→
 *     回新 C；错代/旧序号/不在册目标一律拒绝零改。workspaces.folderWork 为
 *     只读事实桥（bindFolderWorkBridge 显式装配——完整来源四键+目标在册严格
 *     核对，事实由用例显式给；bindPickerHostBridge 复位为未装配态，缺桥负例
 *     环境保留）。类型 type-only 引自
 *     src/shared/history/folder-context——不手写等价跨进程类型。
 *
 * ── 禁全局默认核成 ──C 只经真实核实回执进 renderer：verifyPickerHostFolder 走
 * ensureActiveFolderVerified→resolve 回执→installActiveContext 换装。凭证建立
 * 重绑历史代后，ctx 代经 resyncContextToBoundGeneration 走真实重核
 * （requestActiveFolderRecheck→resolve 回执）同步——不手改 store ctx。
 */
import { CLEAN_FOLDER_WORK, makeFolderWorkBridge, type FolderWorkFacts } from './local-entry-fixture'
import type { ReactNode } from 'react'
import { vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import type { FolderContext, FolderContextRequest } from '../../../src/shared/history/folder-context'
import { NavGraphPicker } from '../../../src/renderer/features/lineage/nav-graph-picker'
import { useActiveGraphProjection } from '../../../src/renderer/features/lineage/use-active-graph-projection'
import {
  createLibraryStoreInitialState,
  useLibraryStore
} from '../../../src/renderer/features/library/library.store'
import {
  createWorkspaceStoreInitialState,
  useWorkspaceStore
} from '../../../src/renderer/features/workspaces/workspace.store'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { ensureActiveFolderVerified, requestActiveFolderRecheck } from '../../../src/renderer/app/folder-navigation'
import { peekTopicHistorySession } from '../../../src/renderer/shared/history/topic-history-client'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

export const PICKER_HOST_WS_ID = 'default'
/** 未绑定历史时的桩基代（一旦绑定即取绑定代——verifyContext 核回包代与绑定一致） */
export const PICKER_HOST_FALLBACK_GEN = 'picker-host-gen'

// 本桩经 makeApiStub 并入库域桩面（四迁移件均未自桩 workspaces 域——合入不覆盖他人桩）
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
  workspaceId: PICKER_HOST_WS_ID,
  generation: PICKER_HOST_FALLBACK_GEN,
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
const boundGeneration = (): string => peekTopicHistorySession()?.generation ?? PICKER_HOST_FALLBACK_GEN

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
export function bindPickerHostBridge(seed: { folders: readonly string[]; folderId: string; generation?: string }): void {
  knownFolders = seed.folders
  cur = { workspaceId: PICKER_HOST_WS_ID, generation: seed.generation ?? boundGeneration(), folderId: seed.folderId, folderEpoch: 0 }
  folderContextStub.mockReset()
  folderContextStub.mockImplementation(dispatch)
  // folderWork 事实桥复位为未装配态（缺桥负例环境保留——正例/事实格经
  // bindFolderWorkBridge 显式装配，防跨用例事实泄漏）
  folderWorkStub.mockReset()
}

export const pickerResolveCount = (): number =>
  folderContextStub.mock.calls.filter(([req]) => req.kind === 'resolve').length

/** 模拟主端已确认当前夹消失。页面只能从下一次真实 resolve 回执得知回退。 */
export function confirmPickerFolderGone(folderId: string): void {
  if (cur.folderId !== folderId || folderId === '__main__' || !knownFolders.includes('__main__')) {
    throw new Error('不能从指定夹回退到主图')
  }
  knownFolders = knownFolders.filter(id => id !== folderId)
  cur = { ...cur, folderId: '__main__', folderEpoch: cur.folderEpoch + 1 }
}

/** [T6.2 F6 对照] workspaces.folderWork 只读事实桥（显式装配）。严格核对完整来源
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
export async function verifyPickerHostFolder(folderId: string): Promise<void> {
  useWorkspaceStore.setState({ ...createWorkspaceStoreInitialState(), currentId: PICKER_HOST_WS_ID })
  useLibraryStore.setState({ ...createLibraryStoreInitialState() })
  await ensureActiveFolderVerified()
  const ctx = useLibraryStore.getState().ctx
  if (ctx === null || ctx.folderId !== folderId || ctx.workspaceId !== PICKER_HOST_WS_ID) {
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

/** 有界轮转等待生产投影激活目标图（等回执后立刻激活——不靠固定延时制造绿） */
export async function waitForActiveGraph(folderId: string, turns = 60): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    if (useLineageStore.getState().folderId === folderId) return
    await Promise.resolve()
  }
  throw new Error(`生产投影未按已核 C 激活目标图（轮转耗尽）：${folderId}`)
}

/**
 * 真实宿主：祖先组件单装生产投影 hook（真实 LineagePage 同一 hook——不双装），
 * 缺省子件=NavGraphPicker（切图入口经 requestFolderSelection 提交选夹链）。
 */
export function PickerHost(props: { children?: ReactNode }): JSX.Element {
  useActiveGraphProjection()
  return <>{props.children ?? <NavGraphPicker />}</>
}
