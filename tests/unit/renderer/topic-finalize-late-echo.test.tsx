// @vitest-environment jsdom
/**
 * W5r1 审核 #2：迟到业务回执按定稿边界判读。定稿清史后到达的 create/redo 提交
 * 回执不得把「定稿移栈」误判为「已撤销实体/无回显」——边界前提交的回执用
 * settledUnit 回显仍存在的权威行；无边界时保留 W2「不复活已撤销实体」语义。
 * 附 W3 图回显边界判读与边界件行为。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { makeApiStub } from '../../utils/api-client-mock'
makeApiStub({})
// [T6.3-B 旧合约补接线] 协议试件的信封来源 C：经生产通道安装已核活动夹（真实
// 世界代际=本世界 generation 常量＋固定主图夹；装配单源=tests/utils/renderer-fixture-folder）
import { installFixtureFolder, resetFixtureFolder } from '../../utils/renderer-fixture-folder'

import {
  peekTopicHistorySession,
  prepareTopicAnnotationCreate,
  resetTopicHistoryClientForTests,
  submitPreparedTopicAnnotationCreate
} from '../../../src/renderer/shared/history/topic-history-client'
import {
  peekTopicFinalizeBoundary,
  recordTopicFinalizeBoundary,
  resetTopicFinalizeBoundaryForTests
} from '../../../src/renderer/shared/history/topic-finalize-boundary'
import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests, setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import { topicHistoryResponseSchema, topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'
import { annotationSchema as annotationRowSchema } from '../../../src/shared/models/annotation'
import type { TopicHistoryUnit } from '../../../src/shared/history/topic-contract'

const generation = 'w5-late-echo:1'

function unitOf(id: string, annotationId: string): TopicHistoryUnit {
  void annotationId
  return {
    unitId: id,
    domain: 'reader',
    scopeId: ['p-1'],
    command: 'annotation-create',
    forward: {
      kind: 'annotation-create',
      workspaceId: 'default',
      paperId: 'p-1',
      input: {
        page: 0, kind: 'highlight', color: 'yellow', quoteText: 'W5r1', prefixText: '', suffixText: '',
        startOffset: 0, endOffset: 1, rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment: ''
      }
    },
    inverse: {
      undo: {
        kind: 'annotation-delete', workspaceId: 'default', paperId: 'p-1', annotationId,
        annotation: {
          id: annotationId, paperId: 'p-1', page: 0, kind: 'highlight', color: 'yellow',
          quoteText: 'W5r1', prefixText: '', suffixText: '', startOffset: 0, endOffset: 1,
          rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment: '', createdAt: '', updatedAt: ''
        }
      },
      redo: { kind: 'pending' }
    }
  }
}

let bridgeVersion = 0
let postFinalize = false
/** 当前权威业务行（stub listAnnotations 返回——用例按场景设定）。 */
let authorityRows: Array<Record<string, unknown>> = []
function currentAuthorityRows(): Array<Record<string, unknown>> {
  return authorityRows
}
/** reverse 请求的结算单元（真实 main 按 top 返回——测试由用例设置）。 */
let lastReverseUnit: TopicHistoryUnit | undefined = undefined

beforeEach(() => {
  bridgeVersion = 0
  postFinalize = false
  authorityRows = []
  // 权威行读面 stub（readAuthorityRowExists 消费——用例按场景设定 authorityRows）
  ;(window as unknown as { api: { reader: { listAnnotations: (req: { paperId: string }) => Promise<{ ok: boolean; data?: unknown }> } } }).api = {
    reader: { listAnnotations: async (_req: { paperId: string }) => ({ ok: true, data: authorityRows }) }
  }
  resetReaderHistoryBackendForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeBoundaryForTests()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  const snapshot = topicHistorySnapshotSchema.parse({
    status: 'active', generation, version: 0, past: [], future: [],
    currentGeneration: generation, currentVersion: 0
  })
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: 'default', acknowledgedRequestId: 0, snapshot } }),
    submit: async (req: { generation: string; request: { requestId: number; unit?: TopicHistoryUnit; direction?: string; expectedUnitId?: string; expectedHistoryVersion?: number } }) => {
      bridgeVersion += 1
      const committedVersion = bridgeVersion
      // settledUnit.forward 按真实 main 回执形状携带回显行（create-change 的
      // annotation 字段=事务内实读行=提交时点的行，不代表当前权威值——
      // W5r4 回显值判读在消费侧按权威行取当前值）
      const echoRow = {
        // 实体 id 恒定（提交不改 id）；comment=提交时点旧值——与权威行当前值
        // （W5r4 用例的 authorityRows）分离，锁定「回显值来源」判据
        id: 'a-8', paperId: 'p-1',
        page: 0, kind: 'highlight', color: 'yellow', quoteText: 'W5r1', prefixText: '', suffixText: '',
        startOffset: 0, endOffset: 1, rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment: '',
        createdAt: '', updatedAt: ''
      }
      const settledUnit = req.request.unit === undefined
        ? (lastReverseUnit === undefined
          ? undefined
          : { ...lastReverseUnit, forward: { ...lastReverseUnit.forward, annotation: echoRow } })
        : { ...req.request.unit, forward: { ...req.request.unit.forward, annotation: echoRow } }
      return {
        ok: true as const,
        data: topicHistoryResponseSchema.parse({
          generation, requestId: req.request.requestId, status: 'committed', committedVersion,
          settledUnit, currentGeneration: generation, currentVersion: committedVersion
        })
      }
    },
    listAnnotations: async () => ({ ok: true as const, data: currentAuthorityRows() }),
    snapshot: async () => ({
      ok: true as const,
      data: postFinalize
        ? topicHistorySnapshotSchema.parse({ status: 'active', generation, version: bridgeVersion + 1, past: [], future: [], currentGeneration: generation, currentVersion: bridgeVersion + 1 })
        : topicHistorySnapshotSchema.parse({ status: 'active', generation, version: bridgeVersion, past: [], future: [], currentGeneration: generation, currentVersion: bridgeVersion })
    }),
    acknowledge: async () => ({ ok: true as const, data: { ok: true } }),
    cancel: async () => ({ ok: true as const, data: { generation, requestId: 1, status: 'cancelled' as const, currentGeneration: generation, currentVersion: 0 } })
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
  // [T6.3-B] prepare 接纳刻冻结的已核活动夹 C（生产读口经 library.store 读本值）
  installFixtureFolder('default', generation)
})

afterEach(() => {
  resetTopicHistoryClientForTests()
  resetTopicFinalizeBoundaryForTests()
  resetReaderHistoryBackendForTests()
  // [T6.3-B] 已核 C 随夹具拆装复位（初始无夹——不跨题保留默认核实）
  resetFixtureFolder()
  delete (window as unknown as { api?: unknown }).api
  delete window.apiHistoryIsolation
})


/** [W11-T] W2 指名 prepare 退役：低层协议试件改「一次真实读顶＋FromTop 预置」——
 * 仍走原 prepared/submit 结算与实际 DB/回执判读；专用夹具不是新增正常 UI 正证。 */
async function prepareReverseViaRealTop(direction: 'undo' | 'redo', originInstance = 'tab-late') {
  const client = await import('../../../src/renderer/shared/history/topic-history-client')
  const { readTopicReverseTop } = await import('../../../src/renderer/shared/history/topic-reverse-top')
  const top = await readTopicReverseTop(direction)
  if (!top.done) throw new Error(`读顶失败：${top.reason}`)
  const prepared = await client.prepareTopicHistoryReverseFromTop({ workspaceId: 'default', top: top.top, originInstance })
  if (!prepared.done) throw new Error(`${direction} prepare 失败`)
  return prepared.prepared
}

describe('W5r1 迟到回显按定稿边界判读', () => {
  it('audit: 定稿后到达的 create 提交回执回显仍存在的权威行（不判 null）', async () => {
    const session = await (await import('../../../src/renderer/shared/history/topic-history-client')).ensureTopicHistorySession()
    const prepared = await prepareTopicAnnotationCreate({
      workspaceId: 'default',
      paperId: 'p-1',
      originInstance: 'tab-late',
      annotation: {
        page: 0, kind: 'highlight', color: 'yellow', quoteText: 'W5r1', prefixText: '', suffixText: '',
        startOffset: 0, endOffset: 1, rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment: ''
      }
    })
    if (!prepared.done) throw new Error('prepare 失败')
    // 定稿先发生：renderer 先读到定稿后的空栈（v2），边界登记 sealedVersion=2
    postFinalize = true
    session.projection.refresh(topicHistorySnapshotSchema.parse({
      status: 'active', generation, version: 2, past: [], future: [],
      currentGeneration: generation, currentVersion: 2
    }))
    recordTopicFinalizeBoundary({ generation, sealedVersion: 2, finalizeRequestId: 99 })
    expect(peekTopicFinalizeBoundary(generation)?.sealedVersion).toBe(2)
    // 权威行仍在库（迟到回执=仍存行回显）且内容已演进（comment=当前权威值，
    // 与 stub settledUnit 载荷的旧正文分离——W5r4 回显值来源判据）
    authorityRows = [annotationRowSchema.parse({
      id: 'a-8', paperId: 'p-1', page: 0, kind: 'highlight', color: 'yellow',
      quoteText: 'W5r1', prefixText: '', suffixText: '', startOffset: 0, endOffset: 1,
      rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }],
      comment: 'create 当前权威正文', createdAt: '', updatedAt: ''
    })]
    // 迟到回执：create 在 v1 提交（行仍在库）
    const outcome = await submitPreparedTopicAnnotationCreate(prepared.prepared)
    expect(outcome.done).toBe(true)
    if (!outcome.done) return
    // 回显仍存在的行（边界前提交——不从空栈判死），而非 annotation:null；
    // W5r4：回显值=当前权威行（正文取当前行）
    expect(outcome.annotation).not.toBeNull()
    if (outcome.annotation === null) return
    expect(outcome.annotation.quoteText).toBe('W5r1')
    expect(outcome.annotation.comment).toBe('create 当前权威正文')
  })

  it('audit: 定稿后到达的 redo 提交回执回显恢复的行（不判 none）', async () => {
    const client = await import('../../../src/renderer/shared/history/topic-history-client')
    const session = await client.ensureTopicHistorySession()
    const unit = unitOf('late-redo', 'a-1')
    // reader op 逆向的选顶来源=投影 future 顶（scope=p-1）
    session.projection.refresh(topicHistorySnapshotSchema.parse({
      status: 'active', generation, version: 1, past: [], future: [unit],
      currentGeneration: generation, currentVersion: 1
    }))
    const prepared = await prepareReverseViaRealTop('redo')
    lastReverseUnit = prepared.selected
    postFinalize = true
    session.projection.refresh(topicHistorySnapshotSchema.parse({
      status: 'active', generation, version: 4, past: [], future: [],
      currentGeneration: generation, currentVersion: 4
    }))
    recordTopicFinalizeBoundary({ generation, sealedVersion: 4, finalizeRequestId: 98 })
    authorityRows = [annotationRowSchema.parse({
      id: 'a-8', paperId: 'p-1', page: 0, kind: 'highlight', color: 'yellow',
      quoteText: 'W5r1', prefixText: '', suffixText: '', startOffset: 0, endOffset: 1,
      rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment: '', createdAt: '', updatedAt: ''
    })]
    const outcome = await client.submitPreparedTopicHistoryReverse(prepared)
    expect(outcome.done).toBe(true)
    if (!outcome.done) return
    // redo 提交（边界前）的行已恢复——回显 upsert 而非 none
    expect(outcome.apply.type).toBe('upsert')
    if (outcome.apply.type === 'upsert') expect(outcome.apply.annotation).not.toBeNull()
  })

  it('audit5: 关联按原提交版本对封口版本判旧——提交先于封口但登记晚于封口的旧提交也清除', async () => {
    const reconcile = await import('../../../src/renderer/features/reader/interact/annotation-comment-reconcile')
    await (await import('../../../src/renderer/shared/history/topic-history-client')).ensureTopicHistorySession()
    const session = peekTopicHistorySession()
    if (session === null) throw new Error('会话未绑定')
    const { listCommentAssociationUnitIds } = reconcile
    const row = (comment: string) => ({
      id: 'a-1', paperId: 'p-1', page: 0, kind: 'highlight', color: 'yellow',
      quoteText: 'W5r1', prefixText: '', suffixText: '', startOffset: 0, endOffset: 1,
      rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment, createdAt: '', updatedAt: ''
    })
    const saveUnit = (unitId: string): TopicHistoryUnit => ({
      unitId, domain: 'reader', scopeId: ['p-1'], command: 'annotation-comment-save',
      forward: { kind: 'annotation-comment-save', workspaceId: 'default', paperId: 'p-1', annotationId: 'a-1', before: row('旧正文'), after: row('新正文') },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    })
    // 场景一（r1 已覆盖）：投影 v1 时登记、提交版本=1（旧提交旧登记）
    session.projection.refresh(topicHistorySnapshotSchema.parse({ status: 'active', generation, version: 1, past: [], future: [], currentGeneration: generation, currentVersion: 1 }))
    reconcile.recordCommentUnitAssociation('a-1', 'p-1', saveUnit('old-v1'), 1)
    // 场景二（r2 R2-P2）：v1 提交、登记延后至投影 v2（已读定稿边界）——显式提交版本=1
    session.projection.refresh(topicHistorySnapshotSchema.parse({ status: 'active', generation, version: 2, past: [], future: [], currentGeneration: generation, currentVersion: 2 }))
    reconcile.recordCommentUnitAssociation('a-2', 'p-1', saveUnit('old-commit-v1-late'), 1)
    // 场景三：边界后的新提交（提交版本=3）
    session.projection.refresh(topicHistorySnapshotSchema.parse({ status: 'active', generation, version: 3, past: [], future: [], currentGeneration: generation, currentVersion: 3 }))
    reconcile.recordCommentUnitAssociation('a-3', 'p-1', saveUnit('new-v3'), 3)
    expect(listCommentAssociationUnitIds()).toEqual(['old-v1', 'old-commit-v1-late', 'new-v3'])
    // 定稿封口=sealedVersion 2：两个 v1 提交的旧关联（含晚登记）全清，v3 新关联保留
    reconcile.clearCommentAssociationsBeforeBoundary({ generation, sealedVersion: 2 })
    expect(listCommentAssociationUnitIds()).toEqual(['new-v3'])
    // 边界代不匹配=零清理
    reconcile.clearCommentAssociationsBeforeBoundary({ generation: 'other-gen', sealedVersion: 99 })
    expect(listCommentAssociationUnitIds()).toEqual(['new-v3'])
    const { resetCommentIsolationForTests } = await import('../../../src/renderer/features/reader/interact/annotation-comment-isolation')
    resetCommentIsolationForTests()
  })

  it('audit-r3p1: 撤销后重做的仍在库行——迟到回执按当前权威行回显（不被曾撤销标记吞掉）', async () => {
    const client = await import('../../../src/renderer/shared/history/topic-history-client')
    const session = await client.ensureTopicHistorySession()
    const unit = unitOf('undone-then-redone', 'a-8')
    // v1：单元在 past；v2：undo（行删）；v3：redo（行恢复在库）
    session.projection.refresh(topicHistorySnapshotSchema.parse({
      status: 'active', generation, version: 1, past: [unit], future: [],
      currentGeneration: generation, currentVersion: 1
    }))
    const undoPrepared = await prepareReverseViaRealTop('undo')
    lastReverseUnit = undoPrepared.selected
    await client.submitPreparedTopicHistoryReverse(undoPrepared)
    session.projection.refresh(topicHistorySnapshotSchema.parse({
      status: 'active', generation, version: 2, past: [], future: [unit],
      currentGeneration: generation, currentVersion: 2
    }))
    const redoPrepared = await prepareReverseViaRealTop('redo')
    lastReverseUnit = redoPrepared.selected
    const redoOutcome = await client.submitPreparedTopicHistoryReverse(redoPrepared)
    expect(redoOutcome.done).toBe(true)
    // 权威行仍在库（redo 恢复）且内容已演进（comment=当前值）——定稿清栈后
    // 迟到回执必须按当前权威行回显（旧回执载荷仅定位 ID）
    authorityRows = [annotationRowSchema.parse({
      id: 'a-8', paperId: 'p-1', page: 0, kind: 'highlight', color: 'yellow',
      quoteText: 'W5r1', prefixText: '', suffixText: '', startOffset: 0, endOffset: 1,
      rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }],
      comment: '重做后的权威正文', createdAt: '', updatedAt: ''
    })]
    postFinalize = true
    session.projection.refresh(topicHistorySnapshotSchema.parse({
      status: 'active', generation, version: 4, past: [], future: [],
      currentGeneration: generation, currentVersion: 4
    }))
    recordTopicFinalizeBoundary({ generation, sealedVersion: 4, finalizeRequestId: 96 })
    // 迟到 redo 回执处理：曾撤销标记不得吞掉仍在库的行
    const outcome = await client.submitPreparedTopicHistoryReverse(redoPrepared)
    expect(outcome.done).toBe(true)
    if (!outcome.done) return
    expect(outcome.apply.type).toBe('upsert')
    if (outcome.apply.type === 'upsert') {
      expect(outcome.apply.annotation).not.toBeNull()
      // W5r4：回显值=当前权威行（旧回执载荷的空正文不得覆盖当前正文）
      if (outcome.apply.annotation !== null) {
        expect(outcome.apply.annotation.comment).toBe('重做后的权威正文')
        expect(outcome.apply.annotation.id).toBe('a-8')
      }
    }
  })

  it('audit-r3p2: 定稿清理完成后的迟到旧回执登记被入口拒绝（表保持空）', async () => {
    const reconcile = await import('../../../src/renderer/features/reader/interact/annotation-comment-reconcile')
    await (await import('../../../src/renderer/shared/history/topic-history-client')).ensureTopicHistorySession()
    const { listCommentAssociationUnitIds } = reconcile
    const row = (comment: string) => ({
      id: 'a-1', paperId: 'p-1', page: 0, kind: 'highlight', color: 'yellow',
      quoteText: 'W5r1', prefixText: '', suffixText: '', startOffset: 0, endOffset: 1,
      rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment, createdAt: '', updatedAt: ''
    })
    const saveUnit = (unitId: string): TopicHistoryUnit => ({
      unitId, domain: 'reader', scopeId: ['p-1'], command: 'annotation-comment-save',
      forward: { kind: 'annotation-comment-save', workspaceId: 'default', paperId: 'p-1', annotationId: 'a-1', before: row('旧正文'), after: row('新正文') },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    })
    // 定稿封口=sealedVersion 2 已登记（清理先执行——表清空）
    recordTopicFinalizeBoundary({ generation, sealedVersion: 2, finalizeRequestId: 95 })
    reconcile.clearCommentAssociationsBeforeBoundary({ generation, sealedVersion: 2 })
    expect(listCommentAssociationUnitIds()).toEqual([])
    // 清理完成后才执行的旧 comment 后置步骤：v1 提交的关联登记——入口拒绝
    reconcile.recordCommentUnitAssociation('a-1', 'p-1', saveUnit('old-after-clear'), 1)
    expect(listCommentAssociationUnitIds()).toEqual([])
    // 边界后新提交（v3）正常登记
    reconcile.recordCommentUnitAssociation('a-1', 'p-1', saveUnit('new-v3'), 3)
    expect(listCommentAssociationUnitIds()).toEqual(['new-v3'])
    const { resetCommentIsolationForTests } = await import('../../../src/renderer/features/reader/interact/annotation-comment-isolation')
    resetCommentIsolationForTests()
  })

  it('audit-r2p3: 业务终态+ack 成功但刷新失败——意图不永久残留且业务行正常返回', async () => {
    const client = await import('../../../src/renderer/shared/history/topic-history-client')
    const intents = await import('../../../src/renderer/shared/history/topic-finalize-intent-registry')
    const session = await client.ensureTopicHistorySession()
    const prepared = await client.prepareTopicAnnotationCreate({
      workspaceId: 'default', paperId: 'p-1', originInstance: 'tab-late',
      annotation: {
        page: 0, kind: 'highlight', color: 'yellow', quoteText: 'P3', prefixText: '', suffixText: '',
        startOffset: 0, endOffset: 1, rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment: ''
      }
    })
    if (!prepared.done) throw new Error('prepare 失败')
    expect(intents.hasUnsettledTopicFinalizeIntents()).toBe(true)
    // 桥：submit committed（响应观察→需要刷新：currentVersion 高于投影）；
    // snapshot 持续拒绝（刷新失败）；acknowledge 返回 ok（确认成功）
    const bridge = window.apiHistoryIsolation!
    bridge.snapshot = (async () => ({
      ok: false as const, error: { code: 'FAILED', message: 'snapshot 失败' }
    })) as unknown as typeof bridge.snapshot
    bridge.acknowledge = async () => ({ ok: true as const, data: { ok: true } })
    const outcome = await client.submitPreparedTopicAnnotationCreate(prepared.prepared)
    expect(outcome.done).toBe(true)
    if (!outcome.done) return
    // 业务行正常返回（已获终态确认——不得被刷新失败吞掉）
    expect(outcome.annotation).not.toBeNull()
    // 已获终态确认的意图不再永久残留假在途（确认证据=ack ok；刷新失败由
    // main 严格确认水位门兜底，不阻塞本表释放）
    expect(intents.hasUnsettledTopicFinalizeIntents()).toBe(false)
    void session
  })

  it('audit-r2p1: 定稿边界前的提交若已撤销——迟到回执不得复活已撤销行（判空）', async () => {
    const client = await import('../../../src/renderer/shared/history/topic-history-client')
    const session = await client.ensureTopicHistorySession()
    const unit = unitOf('undone-create', 'a-9')
    // 业务端在 v2 已撤销该 create：投影 past=[unit] → 真实 undo 命令提交成功
    session.projection.refresh(topicHistorySnapshotSchema.parse({
      status: 'active', generation, version: 1, past: [unit], future: [],
      currentGeneration: generation, currentVersion: 1
    }))
    const undoPrepared = await prepareReverseViaRealTop('undo')
    lastReverseUnit = undoPrepared.selected
    postFinalize = true
    session.projection.refresh(topicHistorySnapshotSchema.parse({
      status: 'active', generation, version: 3, past: [], future: [],
      currentGeneration: generation, currentVersion: 3
    }))
    recordTopicFinalizeBoundary({ generation, sealedVersion: 3, finalizeRequestId: 97 })
    const undoOutcome = await client.submitPreparedTopicHistoryReverse(undoPrepared)
    expect(undoOutcome.done).toBe(true)
    // 撤销未重做——权威业务行不存在（行已删除）
    authorityRows = []
    // 同一 unitId 的 create 迟到回执：已撤销的行不得因旧回执复活
    const prepared = await client.prepareTopicAnnotationCreate({
      workspaceId: 'default', paperId: 'p-1', originInstance: 'tab-late',
      annotation: {
        page: 0, kind: 'highlight', color: 'yellow', quoteText: 'W5r1', prefixText: '', suffixText: '',
        startOffset: 0, endOffset: 1, rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment: ''
      }
    })
    if (!prepared.done) throw new Error('prepare 失败')
    // 强制使用同一 unitId（迟到回执=同一冻结载荷的同号核账重试形态）
    const envelope = prepared.prepared.request
    if (!('unit' in envelope.request)) throw new Error('预期为正向新增标注请求')
    const lateOutcome = await client.submitPreparedTopicAnnotationCreate({
      session: prepared.prepared.session,
      // 保留原号、原实例及冻结的文件夹来源。
      request: { ...envelope, request: { ...envelope.request, unit } },
      unitId: unit.unitId
    })
    expect(lateOutcome.done).toBe(true)
    if (!lateOutcome.done) return
    // 已撤销——回显判空（不复活）；「仍存在」对照见上一用例
    expect(lateOutcome.annotation).toBeNull()
  })

  it('无边界时保留 W2 已撤销实体语义：newer 且投影缺席判空回显', async () => {
    const client = await import('../../../src/renderer/shared/history/topic-history-client')
    const session = await client.ensureTopicHistorySession()
    const prepared = await client.prepareTopicAnnotationCreate({
      workspaceId: 'default', paperId: 'p-1', originInstance: 'tab-late',
      annotation: {
        page: 0, kind: 'highlight', color: 'yellow', quoteText: 'W2', prefixText: '', suffixText: '',
        startOffset: 0, endOffset: 1, rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment: ''
      }
    })
    if (!prepared.done) throw new Error('prepare 失败')
    // 无定稿边界：更新投影缺席=已撤销实体（不复活）
    session.projection.refresh(topicHistorySnapshotSchema.parse({
      status: 'active', generation, version: 3, past: [], future: [],
      currentGeneration: generation, currentVersion: 3
    }))
    const outcome = await client.submitPreparedTopicAnnotationCreate(prepared.prepared)
    expect(outcome.done).toBe(true)
    if (!outcome.done) return
    expect(outcome.annotation).toBeNull()
  })
})
