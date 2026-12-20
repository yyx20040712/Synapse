/**
 * [T6.1-B 对照候选] W6 门隔离档共用基建（folder-nav-switch-gate /
 * library-store-switch-gate；文件级 vi.mock(isolation-build)=true 由各测试文件
 * 自行申报——vi.mock 不可跨件共享，本件只供可共享的桥桩/定稿链/复位，零断言面）。
 *
 * - prepareGateBackend：隔离档 backend=reader + 课题 id（与生产隔离装配同形）。
 * - installHistoryIsolationStub：隔离档缺省桥（start 恒 ok 空快照）——blocked
 *   判定不消费定稿链，仅补挂载面缺座；要真实定稿凭证时换 installFinalizeBridge。
 * - seedReaderTab：〔裁决 13〕blocked 前提=课题有可定稿对象（reader order 非空
 *   ——topic-work-empty ①；空课题走豁免直 pass，blocked 判不了）。
 * - installFinalizeBridge：W9① 桥——总评落库走 W1 paper-note-save，回执按真实
 *   coordinator 合约 committed＋settledUnit（回显行=载荷 after 同源），冻结载荷
 *   捕获=「真实落库证据」断言单源（noteForwardsSeen）；其余命令通用 committed。
 * - installReaderNoteBridge：reader→notes 组合端口装桥（总评 W1 正向信封
 *   originInstance 来源——生产残余测试驱动安装面同查表）。
 * - finalizeSuccessfully：真实定稿凭证（runTopicGlobalFinalize success）。[T6.4]
 *   定稿来源=已核活动夹且须与本桥同代：调用方先绑定历史桥、再经世界真实首核
 *   装夹（folderContext 桥随绑定代回执），本件不另装夹具夹——预装会让首核
 *   （ensureActiveFolderVerified 只在 idle 时核实）跳过，世界主端实夹代不随绑定沿对齐。
 * - clearReaderTabs / resetGateInfra：afterEach 复位（reader tabs、历史后端 off、
 *   协调器/意图/历史客户端清零、桥摘除）。
 */
import { expect } from 'vitest'
import { makeTab } from '../../utils/factories'
import { MAIN_GRAPH_ID } from '../../../src/shared/models/lineage'
import {
  topicHistoryResponseSchema,
  topicHistorySnapshotSchema
} from '../../../src/shared/history/topic-isolation-surface'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import {
  configureReaderHistoryBackend,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { installNoteTopicBridge } from '../../../src/renderer/shared/history/note-topic-ports'
import { resetTopicFinalizeIntentsForTests } from '../../../src/renderer/shared/history/topic-finalize-intent-registry'
import {
  resetTopicFinalizeCoordinatorForTests,
  runTopicGlobalFinalize
} from '../../../src/renderer/app/topic-finalize/finalize-coordinator'

const GENERATION = 'w6-lib-store:1'
let bridgeVersion = 0

/** [W9① 观察面] W1 paper-note-save 冻结载荷捕获（真实落库证据单源） */
export interface NoteForwardCapture {
  paperId: string
  contentMd: string
  expectedRow: unknown
}
let noteForwards: NoteForwardCapture[] = []
export const noteForwardsSeen = (): NoteForwardCapture[] => noteForwards

/** 隔离档 backend=reader（与生产隔离装配同形；verdict 判定读 backend 档位） */
export function prepareGateBackend(): void {
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
}

/** 隔离档缺省桥：start 恒 ok 空快照（blocked 判定不消费定稿链——缺座防护面） */
export function installHistoryIsolationStub(): void {
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: 'default', snapshot: null as never } })
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
}

/** 〔裁决 13〕blocked 前提：课题有可定稿对象（reader order 非空） */
export function seedReaderTab(paperId: string, unfinalized = false): void {
  resetTabLanes()
  useReaderStore.setState((s) => ({
    tabs: {
      ...s.tabs,
      // [T6.4] 签归来源夹：定稿只收口来源夹的参与者，种子签显式带主图夹 ID
      [paperId]: makeTab(paperId, { folderId: MAIN_GRAPH_ID, instanceId: 'i1', editRevision: 0, unfinalized } as never)
    },
    order: [...s.order, paperId],
    activeId: paperId
  }))
}

export function clearReaderTabs(): void {
  resetTabLanes()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
}

/** reader→notes 组合端口装桥（总评 W1 正向信封 originInstance 来源查表面） */
export function installReaderNoteBridge(): void {
  installNoteTopicBridge({
    tabInstanceIdOf: (paperId) => useReaderStore.getState().tabs[paperId]?.instanceId
  })
}

/** W9① 隔离档定稿桥（总评落库走 W1 paper-note-save——冻结载荷捕获断言单源） */
export function installFinalizeBridge(): void {
  bridgeVersion = 0
  noteForwards = []
  const snapshotOf = (version: number) =>
    topicHistorySnapshotSchema.parse({
      status: 'active', generation: GENERATION, version, past: [], future: [],
      currentGeneration: GENERATION, currentVersion: version
    })
  window.apiHistoryIsolation = {
    start: async () => ({
      ok: true as const,
      data: { workspaceId: 'default', acknowledgedRequestId: 0, snapshot: snapshotOf(bridgeVersion) }
    }),
    submit: async (req: { request: { requestId: number; unit?: { unitId: string; command: string; forward?: Record<string, unknown> } } }) => {
      bridgeVersion += 1
      const unit = req.request.unit
      if (unit?.command === 'paper-note-save') {
        const forward = unit.forward as { workspaceId: string; paperId: string; contentMd: string; expectedRow: unknown }
        noteForwards.push({ paperId: forward.paperId, contentMd: forward.contentMd, expectedRow: forward.expectedRow })
        const baseline = forward.expectedRow as { id: string; createdAt: string } | null
        const echo = {
          id: baseline?.id ?? 'n-w6lib',
          paperId: forward.paperId,
          contentMd: forward.contentMd,
          createdAt: baseline?.createdAt ?? 't0',
          updatedAt: 't2'
        }
        const restore = (expected: unknown, row: unknown) => ({
          kind: 'paper-note-restore', workspaceId: forward.workspaceId, paperId: forward.paperId,
          noteId: echo.id, expected, row
        })
        const undoRow = baseline ?? { ...echo, contentMd: '' }
        return {
          ok: true as const,
          data: topicHistoryResponseSchema.parse({
            generation: GENERATION, requestId: req.request.requestId, status: 'committed', committedVersion: bridgeVersion,
            currentGeneration: GENERATION, currentVersion: bridgeVersion,
            settledUnit: {
              unitId: unit.unitId, domain: 'reader', scopeId: [forward.paperId], command: 'paper-note-save',
              forward: { kind: 'paper-note-save', workspaceId: forward.workspaceId, paperId: forward.paperId, before: baseline, after: echo },
              inverse: { undo: restore(echo, undoRow), redo: restore(undoRow, echo) }
            }
          })
        }
      }
      return {
        ok: true as const,
        data: topicHistoryResponseSchema.parse({
          generation: GENERATION, requestId: req.request.requestId, status: 'committed', committedVersion: bridgeVersion,
          currentGeneration: GENERATION, currentVersion: bridgeVersion
        })
      }
    },
    snapshot: async () => ({ ok: true as const, data: snapshotOf(bridgeVersion) }),
    acknowledge: async () => ({ ok: true as const, data: { ok: true } }),
    cancel: async () => ({ ok: true as const, data: { generation: GENERATION, requestId: 1, status: 'cancelled' as const, currentGeneration: GENERATION, currentVersion: 0 } })
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
}

/** 真实定稿凭证（runTopicGlobalFinalize success——W6 门放行的合法凭证面）；
 *  调用前提见头注（先绑历史桥、经真实首核装夹——定稿来源=该已核 C）。 */
export async function finalizeSuccessfully(): Promise<void> {
  seedReaderTab('p-w6lib', true)
  const outcome = await runTopicGlobalFinalize()
  expect(outcome.outcome).toBe('success')
}

/** afterEach 复位（历史客户端/意图/协调器清零、backend off、桥摘除） */
export function resetGateInfra(): void {
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  configureReaderHistoryBackend('off')
  delete window.apiHistoryIsolation
}
