/**
 * [T6.2/F-FOLDERFLOW-01 局部入口装配夹具] local-entry-fixture —— 独立挂载
 * （不经 App 组合根）的测试件显式装配统一进入判定端口与 folderWork 事实桥。
 *
 * 依据 renderer-plan §1「单独挂载的测试显式装配端口，不设全局默认成功」：
 * 本件只导出装配函数，由各测试件 beforeEach 显式调用；不调用=发布端口缺席
 * （open-paper-bus 请求端按产品语义拒绝），缺桥负例环境原样保留。本件不 mock
 * 被测功能、不预设放行——端口实现=App 组合根同款薄导入（useViewBridges 的
 * 真实 app/folder-navigation 函数），事实由调用方显式给出。
 *
 * - bindLocalEntryPorts：装配 reader-navigation 统一导航端口（真实进入判定链）
 *   并接上 open-paper-bus 发布端口；返回解绑（幂等）。
 * - makeFolderWorkBridge：workspaces.folderWork 具名单函数桥桩（来源 C 四键
 *   CAS——expected 与来源不全等即拒绝；历史事实由调用方显式传入，缺省=干净：
 *   无历史/无重挂资格/无在途）。folderWork 是只读检查，不改变选择、不预放行
 *   ——目标实存与篇归属仍由 select 终核。
 * - flushAct：显式 act 交接（有界微任务轮转）——真实异步核准链落定沿观察点，
 *   不靠超时制造红例，不放慢正常点击。
 * 仅测试面可 import。
 */
import { act } from 'react'
import { makeFolderContext } from './folder-scope-fixture'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { bindReaderNavigation } from '../../../src/renderer/features/reader/reader-navigation'
import { canLeaveEditor, currentNavigationId, requestFolderNavigation } from '../../../src/renderer/app/folder-navigation'
import {
  folderWorkSchema,
  type FolderContext,
  type FolderWork,
  type FolderWorkRequest
} from '../../../src/shared/history/folder-context'

type BridgeResult =
  | { ok: true; data: FolderWork }
  | { ok: false; error: { code: string; message: string } }

/** [T6.2] 独立挂载宿主的统一导航端口装配（App useViewBridges 同款薄导入实装） */
export function bindLocalEntryPorts(): () => void {
  return bindReaderNavigation({
    requestFolderNavigation,
    currentNavigationId,
    canLeaveEditor,
    activeFolderId: () => useLibraryStore.getState().ctx?.folderId ?? null
  })
}

/** folderWork 事实入参（显式选择——调用方声明本件世界的历史事实，不自动推导） */
export type FolderWorkFacts = Pick<FolderWork, 'hasHistory' | 'hasRecoverableRemount' | 'hasInFlight'>

/** 缺省干净事实（无历史/无重挂资格/无在途——正例放行链的最小显式事实集） */
export const CLEAN_FOLDER_WORK: FolderWorkFacts = {
  hasHistory: false,
  hasRecoverableRemount: false,
  hasInFlight: false
}

/** [T6.2] workspaces.folderWork 单函数桥桩：来源 C 按四键全等 CAS（不全等=
 *  拒绝——不把给甲的工作事实复用于乙）；facts 显式传入（缺省=干净）。 */
export function makeFolderWorkBridge(
  seed: FolderContext | (() => FolderContext),
  facts: FolderWorkFacts = CLEAN_FOLDER_WORK,
  owns?: (id: string, paperId?: string) => boolean
) {
  return async (req: FolderWorkRequest): Promise<BridgeResult> => {
    const source = makeFolderContext(typeof seed === 'function' ? seed() : seed)
    const same =
      req.expected.workspaceId === source.workspaceId &&
      req.expected.generation === source.generation &&
      req.expected.folderId === source.folderId &&
      req.expected.folderEpoch === source.folderEpoch
    if (!same) {
      return {
        ok: false,
        error: { code: 'CONFLICT', message: `expected 与主端实夹不符：主端=${JSON.stringify(source)}` }
      }
    }
    if (req.target && owns && !owns(req.target.targetFolderId, req.target.paperId)) {
      return { ok: false, error: { code: 'NOT_FOUND', message: '目标已变化' } }
    }
    return {
      ok: true,
      data: folderWorkSchema.parse({ source, version: 1, ...facts })
    }
  }
}

/** 显式 act 交接：真实异步核准链的落定沿（有界微任务轮转+一次 0ms 宏任务边界
 *  排空在途链——非超时等待，不制造红例也不放慢正常点击） */
export async function flushAct(turns = 6): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await act(async () => {
      await Promise.resolve()
    })
  }
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}
