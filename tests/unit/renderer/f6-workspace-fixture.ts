/**
 * [T6.2 §6 人工门后夹具 F6 单独裁决] f6-workspace-fixture —— App 组合根课题切换
 * 链测试的进入门隔离装配（renderer-plan §6 F6 条）。
 *
 * 职责边界：
 * - F6 前段一律真门：本件不提供任何前段放行。前段拦截证据=真实判据在已核 C 上
 *   的可观察面（settle 等待提示文本 + 零来源查询），拦截因确有工作，不是未核夹。
 * - 仅 F6 后段（手注测试状态出现前）由测试件以 vi.mock 组合层单点 spy 应用注入的
 *   blockWorkspaceEntry/recheckWorkspaceEntry：包装默认逐字透传真实实现并记录真实
 *   判定；armF6Admit 后仅当真实判定为拦时放行——隔离的只是门决策本身，不 mock
 *   App、prepare、写链或任何业务状态。「人工让准入通过后检验全量保存，并非业务
 *   允许两夹工作」——放行面必须先有真实判拦记录（f6Entry.blockVerdicts/recheck
 *   Verdicts），漏记或真实放行面冒充拦截都会被断言检出。
 * - F6 来源 C 单源（严格实核）：workspaceId=实际装配课题 w1，generation=本件定稿
 *   桥代 ws-flush-gate:1。folderContext 桥与 folderWork 事实桥同源消费同一 C——
 *   folder-context-client 对返回上下文与已绑定历史做课题/代交叉核对，C 与实际
 *   装配冲突会在真门内失败，不会静默放行。
 * - 文件夹切换提示读数与取消（App 组合根渲染面）供前段断言与清理。
 * 仅测试面可 import；公用 local-entry-fixture / folder-scope-fixture 只复用不修改。
 */
import { act } from 'react'
import { makeFolderBridge, makeFolderContext } from './folder-scope-fixture'
import { makeFolderWorkBridge, type FolderWorkFacts } from './local-entry-fixture'
import type { FolderContext } from '../../../src/shared/history/folder-context'
import type * as WorkspaceEntry from '../../../src/renderer/app/workspace-entry'

/** F6 实际装配来源 C 的三个身份键（workspaceId=stubApi.workspaces.list 的 currentId） */
export const F6_WORKSPACE_ID = 'w1'
/** 本件定稿桥代（establishCredential 的 installGateBridge 用同一值——绑定会话代与 C 一致） */
export const F6_GATE_GENERATION = 'ws-flush-gate:1'
export const F6_FOLDER_ID = '__main__'

/** F6 已核来源 C（schema 严格解析——与 App 宿主真实装配同源） */
export const F6_CTX: FolderContext = makeFolderContext({
  workspaceId: F6_WORKSPACE_ID,
  generation: F6_GATE_GENERATION,
  folderId: F6_FOLDER_ID,
  folderEpoch: 0
})

/** App 宿主面 folderContext 桥桩单点（folder-scope-fixture 收口；resolve 按 w1 核验） */
export const makeF6FolderContextBridge = () => makeFolderBridge(F6_CTX)

/** folderWork 事实桥单点（local-entry-fixture 收口；来源 C 四键 CAS——缺省=严格洁净） */
export const makeF6FolderWorkBridge = (facts?: FolderWorkFacts) => makeFolderWorkBridge(F6_CTX, facts)

/** [T6.2 §6] workspace-entry 模块形状（vi.mock 组合层 spy 的类型面） */
export type WorkspaceEntryModule = typeof WorkspaceEntry

/** F6 后段准入隔离状态：真实判定记录 + 放行开关（默认关=真门逐字透传） */
export interface F6EntryState {
  admit: boolean
  blockVerdicts: boolean[]
  recheckVerdicts: boolean[]
}
export const f6Entry: F6EntryState = { admit: false, blockVerdicts: [], recheckVerdicts: [] }

/** F6 后段专用：手注测试状态出现前武装——清判定记录；armed 期间真实判拦的调用被放行 */
export function armF6Admit(): void {
  f6Entry.admit = true
  f6Entry.blockVerdicts.length = 0
  f6Entry.recheckVerdicts.length = 0
}

/** 恢复真门（自然洁净正例前必须调用）：停用放行；判定记录保留作轨迹断言面 */
export function disarmF6Admit(): void {
  f6Entry.admit = false
}

/** 测试隔离锚：停用放行并清判定记录（beforeEach/afterEach 卫生） */
export function resetF6EntryVerdicts(): void {
  f6Entry.admit = false
  f6Entry.blockVerdicts.length = 0
  f6Entry.recheckVerdicts.length = 0
}

/** vi.mock 工厂：包装真实实现——默认逐字透传并记录真实判定；armed 时仅放行真实判拦的调用 */
export function makeF6EntryModule(actual: WorkspaceEntryModule): WorkspaceEntryModule {
  return {
    ...actual,
    async blockWorkspaceEntry(targetId: string): Promise<boolean> {
      const verdict = await actual.blockWorkspaceEntry(targetId)
      f6Entry.blockVerdicts.push(verdict)
      return f6Entry.admit ? false : verdict
    },
    async recheckWorkspaceEntry(targetId: string): Promise<boolean> {
      const verdict = await actual.recheckWorkspaceEntry(targetId)
      f6Entry.recheckVerdicts.push(verdict)
      return f6Entry.admit ? false : verdict
    }
  }
}

/** 文件夹切换提示读数（App 组合根渲染 FolderNavigationNotice；null=不在场） */
export function noticeText(): string | null {
  const el = document.querySelector('[data-testid="folder-navigation-notice"]')
  return el === null ? null : (el.textContent ?? '')
}

/** 点提示「取消」钮（真实点击；提示不在场即失败——不以等待迁就实现） */
export async function clickNoticeCancel(): Promise<void> {
  const button = document.querySelector<HTMLButtonElement>('[data-testid="folder-navigation-notice"] button')
  if (button === null) throw new Error('文件夹切换提示不在场')
  await act(async () => {
    button.click()
  })
}
