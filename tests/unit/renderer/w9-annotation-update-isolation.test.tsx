// @vitest-environment jsdom
/**
 * W9② 批注更新隔离回执验证（矩阵②行 renderer 面；真实 SQLite＋真实 W1 协调器
 * 经隔离桥桩，夹具单源=tests/utils/w4-isolation-fixture.ts）：
 * 1) 扣住 A 篇回执、切活跃篇、B 篇写入后释放晚回执——A 回显落原 tab 且携带真库
 *    实际锚（quote/页/rect=落库行非冻结载荷）、B 篇零串写、活跃篇不被劫持；
 * 2) 同篇换实例后释放晚回执——只结算本号（零第二写请求）、重开实例收实际已提交行；
 * 3) 目标已被改键（旧 id 缺席、新 id 在场）的晚回执——main 拒绝零写、零回显、
 *    新行零污染（不写已被改键的旧行）；
 * 4) 重复回执（丢回执同号核账）零新项零重复关联登记；
 * 5) 矩阵④ no_change 界面基线过时——回显行取 main 权威行通道实读行，不以旧
 *    store 行证明真实锚（W9② 实证缺口修复面；判别力经仓外探针 MUT 还原旧分支取红）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { replaceStoredAnchor } from '../../utils/annotation-parts'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))

import { makeApiStub, toastSpy } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { seedPaper } from '../../utils/lineage-history-db'
import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  paperId,
  tabInstanceId,
  db,
  repos,
  generation,
  coordinator,
  insertAnnotation,
  seedStoreRow,
  dbRow,
  type W4SubmitGate
} from '../../utils/w4-isolation-fixture'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import {
  dispatchCommentSave
} from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import { listCommentAssociationUnitIds } from '../../../src/renderer/features/reader/interact/annotation-comment-reconcile'
import type { Annotation } from '../../../src/shared/models/annotation'

let submitCalls: number[] = []
let submitGate: W4SubmitGate | null = null
let failRequestIds: Set<number> = new Set()
const workspaceRef = { current: 'default' }

/** B 篇行（独立篇锚可区分） */
function insertPaper2Annotation(comment: string): Annotation {
  return repos.annotations.insert('p-2', {
    page: 0, kind: 'highlight', color: 'yellow', quoteText: 'B篇引文', prefixText: '', suffixText: '',
    startOffset: 0, endOffset: 1, rects: [{ page: 0, x: 0.7, y: 0.8, w: 0.1, h: 0.01 }], comment
  })
}

/** A 篇真库改锚（freeze 后合法锚变化——与冻结载荷逐项可区分） */
function reanchorA(row: Annotation): Annotation {
  return {
    ...row, page: 5, quoteText: 'A篇真库改锚', startOffset: 3, endOffset: 8,
    rects: [{ page: 5, x: 0.4, y: 0.5, w: 0.2, h: 0.02 }], updatedAt: new Date().toISOString()
  }
}

beforeEach(() => {
  submitCalls = []
  submitGate = null
  failRequestIds = new Set()
  setupW4IsolationFixture({
    workspaceRef,
    submitCalls: () => submitCalls,
    submitCommands: () => [],
    submitGate: () => submitGate,
    failRequestIds: () => failRequestIds
  })
  // main 权威行通道（readAuthorityRow 同型读面）：桩只替换 IPC 传输，数据源=真实
  // 迁移 SQLite（实读行单源）
  makeApiStub({})
  ;(window as unknown as Record<string, unknown>).api = {
    reader: {
      listAnnotations: async () => ({ ok: true as const, data: repos.annotations.listByPaper(paperId) })
    }
  }
})

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).api
  teardownW4IsolationFixture()
})

describe('W9② 批注更新隔离回执', () => {
  it('矩阵③a 扣 A 篇回执＋切活跃篇＋B 篇写入：晚回执落原 tab 且携带真库实际锚', async () => {
    seedPaper(db, 'p-2')
    const rowA = insertAnnotation('A')
    const rowC = insertPaper2Annotation('')
    useReaderStore.setState({
      tabs: {
        [paperId]: makeTab(paperId, { instanceId: tabInstanceId, annotations: [rowA] }),
        'p-2': makeTab('p-2', { instanceId: 'tab-p2', annotations: [rowC] })
      },
      activeId: paperId
    })
    submitGate = { requestId: 1, release: () => undefined, armed: false }
    const flightA = dispatchCommentSave({ annotation: rowA, comment: 'B', isGenerationCurrent: () => true })
    await vi.waitFor(() => expect(submitGate?.armed).toBe(true))
    // freeze 后 A 篇锚被合法写入改变；用户切到 B 篇并写入
    replaceStoredAnchor(db, reanchorA(rowA))
    useReaderStore.setState({ activeId: 'p-2' })
    expect((await flightC(rowC)).ok).toBe(true)
    expect(dbRow(rowC.id).comment).toBe('C 已落')
    // 释放 A 的晚回执：落 A 篇原 tab、携带实读锚（非冻结 X0）
    submitGate.release()
    expect((await flightA as { ok: boolean }).ok).toBe(true)
    const echoA = useReaderStore.getState().tabs[paperId]?.annotations[0]
    expect(echoA).toMatchObject({ id: rowA.id, comment: 'B', quoteText: 'A篇真库改锚', page: 5 })
    expect(echoA?.rects).toEqual([{ page: 5, x: 0.4, y: 0.5, w: 0.2, h: 0.02 }])
    // B 篇零串写：A 的回显不进 B 篇 tab，活跃篇不被劫持
    const echoC = useReaderStore.getState().tabs['p-2']?.annotations[0]
    expect(echoC).toMatchObject({ id: rowC.id, comment: 'C 已落', quoteText: 'B篇引文' })
    expect(useReaderStore.getState().activeId).toBe('p-2')
    expect(dbRow(rowA.id)).toMatchObject({ comment: 'B', quoteText: 'A篇真库改锚', page: 5 })
    expect(coordinator.getSnapshot(generation).past).toHaveLength(2)
  })

  it('矩阵③b 同篇换实例：晚回执只结算本号，重开实例收实际已提交行（实际锚）', async () => {
    const rowA = insertAnnotation('A')
    seedStoreRow(rowA)
    submitGate = { requestId: 1, release: () => undefined, armed: false }
    const flightA = dispatchCommentSave({ annotation: rowA, comment: 'B', isGenerationCurrent: () => true })
    await vi.waitFor(() => expect(submitGate?.armed).toBe(true))
    replaceStoredAnchor(db, reanchorA(rowA))
    // 同篇关闭重开：新 tab 实例持加载刻快照（旧值旧行）
    useReaderStore.setState({
      tabs: { [paperId]: makeTab(paperId, { instanceId: 'tab-w4-reopen', annotations: [rowA] }) },
      activeId: paperId
    })
    submitGate.release()
    expect((await flightA as { ok: boolean }).ok).toBe(true)
    // 只结算本号：恰一次提交（零第二写请求零重复单元）
    expect(submitCalls).toEqual([1])
    expect(coordinator.getSnapshot(generation).past).toHaveLength(1)
    // 重开实例收实际已提交行：comment 与锚均真库值（非冻结 X0 非旧 store 行）
    const echoA = useReaderStore.getState().tabs[paperId]?.annotations[0]
    expect(echoA).toMatchObject({ comment: 'B', quoteText: 'A篇真库改锚', page: 5 })
    expect(listCommentAssociationUnitIds()).toHaveLength(1)
  })

  it('矩阵③c 改键旧行的晚回执：main 拒绝零写零回显，新 id 行零污染', async () => {
    const rowOld = insertAnnotation('A')
    seedStoreRow(rowOld)
    submitGate = { requestId: 1, release: () => undefined, armed: false }
    const flightA = dispatchCommentSave({ annotation: rowOld, comment: 'B', isGenerationCurrent: () => true })
    await vi.waitFor(() => expect(submitGate?.armed).toBe(true))
    // 目标已被改键（旧 id 出库、新 id 在场——③改键完成态）
    repos.annotations.delete(rowOld.id)
    const rowNew = repos.annotations.insert(paperId, {
      page: 0, kind: 'highlight', color: 'yellow', quoteText: '改键新行', prefixText: '', suffixText: '',
      startOffset: 0, endOffset: 1, rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment: ''
    })
    submitGate.release()
    expect((await flightA as { ok: boolean }).ok).toBe(false)
    // 新行零污染、旧 id 不复活、零单元零关联、失败呈现走既有 toast+dirty
    expect(dbRow(rowNew.id).comment).toBe('')
    expect(repos.annotations.findById(rowOld.id)).toBeNull()
    expect(coordinator.getSnapshot(generation).past).toHaveLength(0)
    expect(listCommentAssociationUnitIds()).toHaveLength(0)
    expect(toastSpy).toHaveBeenCalled()
    expect(useReaderStore.getState().tabs[paperId]?.dirty).toBe(true)
  })

  it('矩阵③ 重复回执零新项：丢回执同号核账只结算一次、单关联', async () => {
    const rowA = insertAnnotation('A')
    seedStoreRow(rowA)
    failRequestIds.add(1)
    const result = await dispatchCommentSave({ annotation: rowA, comment: 'B', isGenerationCurrent: () => true }) as { ok: boolean }
    expect(result.ok).toBe(true)
    expect(submitCalls).toEqual([1, 1])
    expect(coordinator.getSnapshot(generation).past).toHaveLength(1)
    expect(coordinator.getSnapshot(generation).version).toBe(1)
    expect(listCommentAssociationUnitIds()).toHaveLength(1)
    expect(dbRow(rowA.id).comment).toBe('B')
  })

  it('矩阵④ no_change 界面基线过时：回显行取实读行，不以旧 store 行证明真实锚', async () => {
    const rowA = insertAnnotation('A')
    seedStoreRow(rowA)
    // 界面基线过时：真库已落 B＋锚已变（旧写已提交、本实例回执丢失），store 仍持旧值旧锚
    replaceStoredAnchor(db, { ...reanchorA(rowA), comment: 'B' })
    const realRow = dbRow(rowA.id)
    const echo = await dispatchCommentSave({ annotation: rowA, comment: 'B', isGenerationCurrent: () => true }) as { ok: boolean; row: Annotation | null }
    expect(echo.ok).toBe(true)
    // 回显行=实读行：comment 与锚均为真库现值（零新单元——no_change 零项）
    expect(echo.row?.updatedAt).toBe(realRow.updatedAt)
    expect(echo.row).toMatchObject({ comment: 'B', quoteText: 'A篇真库改锚', page: 5 })
    const storeRow = useReaderStore.getState().tabs[paperId]?.annotations[0]
    expect(storeRow).toMatchObject({ comment: 'B', quoteText: 'A篇真库改锚', page: 5 })
    expect(coordinator.getSnapshot(generation).past).toHaveLength(0)
    expect(listCommentAssociationUnitIds()).toHaveLength(0)
    expect(dbRow(rowA.id).comment).toBe('B')
  })
})

/** B 篇写入（独立篇链，不受 A 篇 submit 门拦截） */
async function flightC(rowC: Annotation): Promise<{ ok: boolean }> {
  const result = await dispatchCommentSave({ annotation: rowC, comment: 'C 已落', isGenerationCurrent: () => true })
  return result as { ok: boolean }
}
