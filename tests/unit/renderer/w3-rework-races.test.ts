// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
makeApiStub({ lineage: { graph: vi.fn(), patchNode: vi.fn() } })

import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { lineageGlobalHistoryPort } from '../../../src/renderer/features/lineage/lineage-global-history-port'
import { prepareTopicHistoryUnitReverse } from '../../../src/renderer/shared/history/topic-history-client'
import { readTopicReverseTop } from '../../../src/renderer/shared/history/topic-reverse-top'
import {
  configureReaderHistoryBackend,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { lineagePageMounted, lineagePageUnmounted } from '../../../src/renderer/features/lineage/lineage-page-presence'
import { makeLineageDb, seedPaper } from '../../utils/lineage-history-db'
import { defaultLineTypeNames } from '../../../src/shared/models/lineage'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import {
  topicHistoryResponseSchema,
  topicHistorySnapshotSchema
} from '../../../src/shared/history/topic-isolation-surface'
import type { TopicHistoryRequest } from '../../../src/shared/history/topic-contract'
// [T6.3-B 旧合约接线] 局部真实主端两半（renderer 安装＋主端四字段核实/live repos）。
import { resetFixtureFolder, installFixtureFolder, rendererFixtureFolderPorts } from '../../utils/renderer-fixture-folder'

type SubmitCall = { requestId: number }

beforeEach(() => { lineagePageMounted() })
afterEach(() => { lineagePageUnmounted(); resetFixtureFolder() })

function installApi(input: {
  generation: string
  coordinator: ReturnType<typeof createTopicHistoryCoordinator>
  dropRequestIds?: number[]
  submitCalls: SubmitCall[]
}): void {
  const dropped = new Set(input.dropRequestIds ?? [])
  window.apiHistoryIsolation = {
    start: async () => ({
      ok: true,
      data: {
        workspaceId: 'default',
        acknowledgedRequestId: input.coordinator.getAcknowledgedRequestId(input.generation)!,
        snapshot: topicHistorySnapshotSchema.parse(input.coordinator.getSnapshot(input.generation))
      }
    }),
    submit: async req => {
      input.submitCalls.push({ requestId: req.request.requestId })
      await input.coordinator.submit(req.generation, req.request)
      if (dropped.delete(req.request.requestId)) {
        throw new Error('回执丢失')
      }
      const data = topicHistoryResponseSchema.parse(await input.coordinator.submit(req.generation, req.request))
      return { ok: true, data }
    },
    snapshot: async req => ({
      ok: true,
      data: topicHistorySnapshotSchema.parse(input.coordinator.getSnapshot(req.generation))
    }),
    acknowledge: async req => ({
      ok: true,
      data: { ok: input.coordinator.acknowledgeThrough(req.generation, req.requestId) }
    }),
  cancel: async () => ({ ok: true as const, data: { generation: 'g', requestId: 1, status: 'cancelled' as const, currentGeneration: 'g', currentVersion: 0 } }),
  }
}

function resetGraph(nodeFolderId: string, x: number | null, y: number | null): void {
  useLineageStore.setState({
    // 行名整组与会话同缝复位：registry 条目跨用例存活（模块级单例），残留行名
    // 会泄入正向意图冻结的 expected 载荷（新库默认行≠残留值=提交必拒）。其余
    // 字段按原口径（[W12-E1 回炉 F2] 新增负测同缝需要，既有两例值恒等不受影响）
    lineTypeNames: defaultLineTypeNames(),
    nodes: [{
      id: 'n', paperId: 'p', title: '图卡文本', year: 2026, month: 1, slot: 0,
      folderId: nodeFolderId, x, y, createdAt: '', updatedAt: ''
    }],
    folderId: nodeFolderId,
    status: 'ready',
    queue: [],
    undoStack: [],
    redoStack: [],
    saveStatus: 'clean',
    lastWriteError: null,
    lastWriteErrorSource: null,
    flushing: false,
    inflight: null,
    unfinalized: false,
    editRevision: 0
  })
}

function fixture(folderId = '__main__') {
  const { db, repos } = makeLineageDb()
  seedPaper(db, 'p', folderId)
  repos.lineage.upsertNode({
    id: 'n', paperId: 'p', title: '图卡文本', year: 2026, month: 1, slot: 0,
    folderId, x: null, y: null
  })
  const coordinator = createTopicHistoryCoordinator({
    domainAdapters: new Map([[
      'lineage',
      createLineageTopicAdapter({ repos, currentWorkspaceId: () => 'default' })
    ]]),
    withTransaction: <T,>(fn: () => T): T => repos.withTransaction(fn),
    ...rendererFixtureFolderPorts(repos)
  })
  const generation = coordinator.newSession('default').sessionGeneration
  installFixtureFolder('default', generation, folderId)
  return { db, repos, coordinator, generation, folderId }
}

async function beginIsolation(_generation: string): Promise<void> {
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  resetTopicHistoryClientForTests()
  expect(await window.apiHistoryIsolation!.start()).toMatchObject({ ok: true })
  expect(window.apiHistoryIsolation).toBeDefined()
}

/** [批二 T6] runGlobalHistory 图分支三段的真实入口同径封装：未决核账门→读顶→
 *  prepare 冻结身份→store.isolationHistoryFromTop（retained 同号核账=真实入口同门）。 */
/** [W12-E1②] 正向建栈换保留成员 line-type-names 的整组种子（恰六行契约）。 */
const NAMES_A = ['甲', '乙', '丙', '丁', '戊', '己']
const NAMES_B = ['甲b', '乙b', '丙b', '丁b', '戊b', '己b']
const NAMES_DEFAULT = ['待命名', '待命名', '待命名', '待命名', '待命名', '待命名']

async function undoFromTop(): Promise<boolean> {
  const reconciled = await lineageGlobalHistoryPort.reconcileUnresolved('undo')
  if (reconciled !== null) return reconciled
  const s = useLineageStore.getState()
  const identity = { folderId: s.folderId, sessionGeneration: s.sessionGeneration, invalidationEpoch: s.invalidationEpoch }
  const top = await readTopicReverseTop('undo')
  if (!top.done) return false
  const prepared = await prepareTopicHistoryUnitReverse({ workspaceId: 'default', domain: 'lineage', scopeId: identity.folderId, direction: 'undo', originInstance: String(identity.sessionGeneration), top: top.top })
  if (!prepared.done) return false
  return useLineageStore.getState().isolationHistoryFromTop(prepared.prepared, identity)
}

it('逆向回执丢失后，同一方向复用原请求，不撤下一条历史', async () => {
  const f = fixture()
  try {
    const submitCalls: SubmitCall[] = []
    installApi({ generation: f.generation, coordinator: f.coordinator, dropRequestIds: [2], submitCalls })
    await beginIsolation(f.generation)
    resetGraph(f.folderId, null, null)
    // [W12-E1②] 正向建栈换保留成员 line-type-names（node-move 专链退役——库实字
    // 代理由节点坐标换色行名整组；逆向重试语义不变）
    useLineageStore.getState().saveLineTypeNames(NAMES_A)
    await useLineageStore.getState().save()
    await vi.waitFor(() => expect(JSON.stringify(f.repos.lineage.getLineTypeNames(f.folderId))).toBe(JSON.stringify(NAMES_A)))
    expect(useLineageStore.getState().lineTypeNames).toEqual(NAMES_A)

    expect(await undoFromTop()).toBe(false)
    await useLineageStore.getState().save()
    expect(f.repos.lineage.getLineTypeNames(f.folderId)).toEqual(NAMES_DEFAULT)

    expect(await undoFromTop()).toBe(true)
    expect(submitCalls.map((call) => call.requestId)).toEqual([1, 2, 2])
    expect(f.repos.lineage.getLineTypeNames(f.folderId)).toEqual(NAMES_DEFAULT)
    expect(useLineageStore.getState().lineTypeNames).toEqual(NAMES_DEFAULT)
    expect(f.coordinator.getSnapshot(f.generation)).toMatchObject({ version: 2 })
    expect(f.coordinator.getSnapshot(f.generation).future).toHaveLength(1)
    expect(useLineageStore.getState().unfinalized).toBe(true)
    expect(useLineageStore.getState().editRevision).toBe(2)
    expect(useLineageStore.getState().saveStatus).toBe('clean')
  } finally {
    f.db.close()
    delete window.apiHistoryIsolation
    configureReaderHistoryBackend('off')
    resetTopicHistoryClientForTests()
  }
})

it('已提交撤销切图后，迟到回显入原会话且后续位移可通过前置', async () => {
  const f = fixture()
  try {
    const submitCalls: SubmitCall[] = []
    let releaseUndo: (() => void) | null = null
    const original = window.apiHistoryIsolation
    installApi({ generation: f.generation, coordinator: f.coordinator, submitCalls })
    await beginIsolation(f.generation)
    resetGraph(f.folderId, null, null)
    useLineageStore.getState().saveLineTypeNames(NAMES_A)
    await useLineageStore.getState().save()

    const submit = window.apiHistoryIsolation!.submit
    window.apiHistoryIsolation!.submit = async (req: { generation: string; request: TopicHistoryRequest }) => {
      if (!('direction' in req.request) || req.request.direction !== 'undo') {
        return await submit(req as Parameters<typeof submit>[0])
      }
      submitCalls.push({ requestId: req.request.requestId })
      const committed = topicHistoryResponseSchema.parse(
        await f.coordinator.submit(req.generation, req.request)
      )
      await new Promise<void>((resolve) => { releaseUndo = resolve })
      return { ok: true, data: committed }
    }

    const undo = undoFromTop()
    await vi.waitFor(() => expect(releaseUndo).not.toBeNull())
    // 图仍存活且代际未换；真实业务已在事务内提交。
    useLineageStore.getState().setFolder('graph-b')
    useLineageStore.setState({ status: 'ready', nodes: [], folderId: 'graph-b' })
    releaseUndo!()
    expect(await undo).toBe(true)
    lineageRegistry.activate('__main__')
    await vi.waitFor(() => expect(useLineageStore.getState().flushing).toBe(false))

    useLineageStore.getState().saveLineTypeNames(NAMES_B)
    await useLineageStore.getState().save()

    expect(f.repos.lineage.getLineTypeNames(f.folderId)).toEqual(NAMES_B)
    expect(useLineageStore.getState().lineTypeNames).toEqual(NAMES_B)
    expect(f.coordinator.getSnapshot(f.generation)).toMatchObject({ version: 3 })
    expect(useLineageStore.getState().unfinalized).toBe(true)
    expect(useLineageStore.getState().editRevision).toBe(3)
    expect(submitCalls.map((call) => call.requestId)).toEqual([1, 2, 3])
    void original
  } finally {
    f.db.close()
    delete window.apiHistoryIsolation
    configureReaderHistoryBackend('off')
    resetTopicHistoryClientForTests()
  }
})

// [W12-E1 回炉 F2] HEAD :236「逆向选顶快照异常走方向错误反馈且零派发」负测经
// FromTop 真实路径承接（W2 受控入口已退役）。现产品合同：读顶失败在共享读顶
// （readTopicReverseTop）按失败原因收口→命令以拒绝语义结算（resolve false），
// 不写图域错误面、不滞留 IO 相位——方向错误反馈=rejected/false 语义；可派发
// 顶在场仍零 submit 派发（放宽拒绝语义变异下此例取红）。
it('逆向选顶快照异常零派发且按拒绝语义结算（FromTop 真实路径）', async () => {
  const f = fixture()
  try {
    const submitCalls: SubmitCall[] = []
    installApi({ generation: f.generation, coordinator: f.coordinator, submitCalls })
    await beginIsolation(f.generation)
    resetGraph(f.folderId, null, null)
    // 正向可撤顶在场（真实提交）——「零派发」非空栈平凡真
    useLineageStore.getState().saveLineTypeNames(NAMES_A)
    await useLineageStore.getState().save()
    await vi.waitFor(() => expect(JSON.stringify(f.repos.lineage.getLineTypeNames(f.folderId))).toBe(JSON.stringify(NAMES_A)))
    submitCalls.length = 0

    window.apiHistoryIsolation!.snapshot = async () => {
      throw new Error('权威快照读取失败')
    }
    await expect(undoFromTop()).resolves.toBe(false)
    expect(submitCalls).toEqual([]) // 读顶失败零派发（不占请求号）
    // 拒绝语义结算：不写图域错误面、IO 相位不滞留（saveStatus 停留 clean）
    expect(useLineageStore.getState().saveStatus).toBe('clean')
    expect(useLineageStore.getState().lastWriteError).toBeNull()
    expect(useLineageStore.getState().lastWriteErrorSource).toBeNull()
  } finally {
    f.db.close()
    delete window.apiHistoryIsolation
    configureReaderHistoryBackend('off')
    resetTopicHistoryClientForTests()
  }
})
