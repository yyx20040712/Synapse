// @vitest-environment jsdom
/**
 * [W10-F 返工2] 三个「确证 committed 但回显早退」出口的片段失效补发（主控亲核阻断点）：
 * ① B8 反向 applyResult tab 缺席早退（reader-store-history）——undo committed 期间关 tab；
 * ② W8 方向逆写实例不符/权威代际不符早退（topic-reader-reverse）——undo committed 期间
 *    关 tab / 推进结构代；
 * ③ 隔离档 comment 判废取消早退（annotation-comment-isolation）——响应已收、committed、
 *    行在，删除已发起判废取消先于 applyCommentEcho。
 * 正例=真组件挂载侧板＋早退触发＋SQLite 独立实读对账＋补发后重读新值；负控=失败/
 * 未收到响应零发布（subscribePaperFragmentInvalidation 计数）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))

import { makeApiStub } from '../../utils/api-client-mock'
import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  paperId,
  repos,
  insertAnnotation,
  dbRow,
  seedStoreRow,
  type W4SubmitGate
} from '../../utils/w4-isolation-fixture'
import { bindHistoryReader } from './reader-entry-fixture'
// [W11-T] W2 受控对象退役：undo 经 H=runGlobalHistorySurface（真实钮/键同一生产
// 入场槽）——committed 早退出口的布尔/时序语义由同一共享执行体承载，不降强度。
import { runGlobalHistorySurface, resetGlobalHistorySurfaceForTests } from '../../../src/renderer/app/topic-history/global-history-surface'
import { resetGlobalHistoryCommandForTests } from '../../../src/renderer/app/topic-history/global-history-command'
import { resetReaderReverseForTests } from '../../../src/renderer/features/reader/state/topic-reader-reverse'
import {
  installFragmentReadApi,
  uninstallFragmentReadApi,
  resetFragmentProjectionFixture,
  writeOk
} from '../../utils/w10-projection-fixture'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { pushUndo } from '../../../src/renderer/features/reader/state/annotation-undo'
import { dispatchCommentSave } from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import { markAnnotationDeleted } from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import { LineageSideFragments } from '../../../src/renderer/features/lineage/LineageSideFragments'
import {
  subscribePaperFragmentInvalidation,
  resetPaperFragmentInvalidationForTests
} from '../../../src/renderer/shared/paper-fragment-invalidation'
import { bumpReaderAuthorityEpoch } from '../../../src/renderer/shared/history/reader-history-backend'

let submitGate: W4SubmitGate | null = null
let failRequestIds: Set<number> = new Set()
let holdDelete: ((settle: (ok: boolean) => void) => void) | null = null
let host: HTMLElement
let root: Root
const dblClick = vi.fn()
const invalidations = vi.fn()

// B8 create-undo 的删行桩（提交窗即桩窗）：挂起后按 resolve(ok) 放行或失败
const heldDelete = vi.fn(async (req: { annotationId: string }) => {
  if (holdDelete !== null) {
    const ok = await new Promise<boolean>((resolve) => { holdDelete!(resolve) })
    if (!ok) return { ok: false as const, error: { code: 'HELD_FAIL', message: '桩失败' } }
  }
  repos.annotations.delete(req.annotationId)
  return { ok: true as const, data: { ok: true as const } }
})
// 侧板读桩（实读真实迁移 SQLite——替换 installFragmentReadApi 的 hold 面为直读面）
const fragmentRead = vi.fn(async (req: { paperId: string }) => ({
  ok: true as const,
  data: repos.annotations.listByPaper(req.paperId)
}))
const armGate = (requestId: number): void => { submitGate = { requestId, release: () => undefined, armed: false } }
/** [W11-T] H 入口（原 w2Commands().undo 的替换宿主——同一生产入场槽）。 */
const w2Undo = (): Promise<boolean> => runGlobalHistorySurface('undo')

const mountAt = async (id: string): Promise<void> => {
  await act(async () => { root.render(<LineageSideFragments paperId={id} onFragmentDblClick={dblClick} />) })
}
const settle = async (): Promise<void> => {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
}
const rows = (): string[] =>
  Array.from(host.querySelectorAll('li[data-fragment-id]')).map((e) => e.textContent ?? '')

beforeEach(() => {
  submitGate = null
  failRequestIds = new Set()
  holdDelete = null
  dblClick.mockReset()
  invalidations.mockClear()
  setupW4IsolationFixture({
    bindReaderEntry: bindHistoryReader,
    workspaceRef: { current: 'default' },
    submitCalls: () => [],
    submitCommands: () => [],
    submitGate: () => submitGate,
    failRequestIds: () => failRequestIds
  })
  installFragmentReadApi()
  makeApiStub({ reader: { listAnnotations: fragmentRead, deleteAnnotation: heldDelete } })
  resetFragmentProjectionFixture()
  // store 为模块级单例：清上个用例残留 tabs，保证本用例 seedStoreRow 是首载
  // （投影 prev=undefined 首载零发布语义）——负控的零发布断言才不被污染
  useReaderStore.setState({ tabs: {}, activeId: null })
  resetPaperFragmentInvalidationForTests()
  subscribePaperFragmentInvalidation(paperId, invalidations)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => { await root.unmount() })
  host.remove()
  uninstallFragmentReadApi()
  resetReaderReverseForTests()
  resetGlobalHistorySurfaceForTests()
  resetGlobalHistoryCommandForTests()
  teardownW4IsolationFixture()
})

describe('W10-F 返工2：committed 回显早退出口的片段失效补发', () => {
  it('出口①：B8 create-undo committed 期间关 tab——applyResult 早退仍按冻结篇补失效', async () => {
    const row = insertAnnotation('原')
    seedStoreRow(row)
    pushUndo(paperId, { kind: 'create', annotation: row })
    await mountAt(paperId)
    expect(rows()).toHaveLength(1)
    let releaseDelete: (() => void) | null = null
    holdDelete = (resolve) => { releaseDelete = () => resolve(true) }
    let flight!: Promise<boolean>
    act(() => { flight = useReaderStore.getState().undo() })
    await vi.waitFor(() => expect(releaseDelete).not.toBeNull())
    useReaderStore.setState({ tabs: {}, activeId: null }) // 期间关 tab——store 数组无处落
    releaseDelete!()
    await act(async () => { expect(await flight).toBe(true) })
    expect(repos.annotations.listByPaper(paperId)).toHaveLength(0) // SQLite 独立实读：行已删
    await settle()
    expect(rows()).toHaveLength(0) // 红：当前实现侧板滞旧仍显示 1 条
    expect(invalidations).toHaveBeenCalled()
  })

  it('出口①负控：undo 删行失败（done:false）——applyResult 不达，零发布 DB 未变', async () => {
    const row = insertAnnotation('原')
    seedStoreRow(row)
    pushUndo(paperId, { kind: 'create', annotation: row })
    await mountAt(paperId)
    expect(rows()).toHaveLength(1)
    let failDelete: (() => void) | null = null
    holdDelete = (resolve) => { failDelete = () => resolve(false) }
    let flight!: Promise<boolean>
    act(() => { flight = useReaderStore.getState().undo() })
    await vi.waitFor(() => expect(failDelete).not.toBeNull())
    failDelete!()
    await act(async () => { expect(await flight).toBe(false) })
    expect(repos.annotations.listByPaper(paperId)).toHaveLength(1)
    await settle()
    expect(rows()).toHaveLength(1)
    expect(invalidations).not.toHaveBeenCalled()
  })

  it('出口②a：W8 undo committed 期间关 tab——实例不符早退仍按冻结篇补失效', async () => {
    const row = insertAnnotation('原')
    seedStoreRow(row)
    await mountAt(paperId)
    expect(rows()[0]).toContain('原')
    armGate(1)
    let w!: Promise<boolean | { ok: boolean }>
    act(() => { w = dispatchCommentSave({ annotation: row, comment: '甲', isGenerationCurrent: () => true }) })
    await vi.waitFor(() => expect(submitGate?.armed).toBe(true))
    submitGate?.release()
    await act(async () => { expect(writeOk(await w)).toBe(true) })
    await settle()
    expect(rows()[0]).toContain('甲') // 正常回显链：tab 在场投影已发布
    invalidations.mockClear()
    armGate(2)
    let flight!: Promise<boolean>
    act(() => { flight = w2Undo() })
    await vi.waitFor(() => expect(submitGate?.armed).toBe(true))
    useReaderStore.setState({ tabs: {}, activeId: null }) // 实例不符：tab 已关
    submitGate?.release()
    await act(async () => { expect(await flight).toBe(false) })
    expect(dbRow(row.id).comment).toBe('原') // SQLite 独立实读：undo 已 committed
    await settle()
    expect(rows()[0]).toContain('原') // 红：当前实现侧板滞旧仍显示 '甲'
    expect(invalidations).toHaveBeenCalled()
  })

  it('出口②b：W8 undo committed 期间结构代推进——权威代际不符早退仍补失效', async () => {
    const row = insertAnnotation('原')
    seedStoreRow(row)
    await mountAt(paperId)
    expect(rows()[0]).toContain('原')
    armGate(1)
    let w!: Promise<boolean | { ok: boolean }>
    act(() => { w = dispatchCommentSave({ annotation: row, comment: '甲', isGenerationCurrent: () => true }) })
    await vi.waitFor(() => expect(submitGate?.armed).toBe(true))
    submitGate?.release()
    await act(async () => { expect(writeOk(await w)).toBe(true) })
    await settle()
    expect(rows()[0]).toContain('甲')
    invalidations.mockClear()
    armGate(2)
    let flight!: Promise<boolean>
    act(() => { flight = w2Undo() })
    await vi.waitFor(() => expect(submitGate?.armed).toBe(true))
    bumpReaderAuthorityEpoch() // tab 保持在场（实例相符）——仅权威代际不符
    submitGate?.release()
    await act(async () => { expect(await flight).toBe(true) })
    expect(dbRow(row.id).comment).toBe('原') // SQLite 独立实读：undo 已 committed
    await settle()
    expect(rows()[0]).toContain('原') // 红：当前实现侧板滞旧仍显示 '甲'
    expect(invalidations).toHaveBeenCalled()
  })

  it('出口②负控：无可逆单元（prepare 失败）——零发布 DB 不变', async () => {
    const row = insertAnnotation('原')
    seedStoreRow(row)
    await mountAt(paperId)
    armGate(1)
    let w!: Promise<boolean | { ok: boolean }>
    act(() => { w = dispatchCommentSave({ annotation: row, comment: '甲', isGenerationCurrent: () => true }) })
    await vi.waitFor(() => expect(submitGate?.armed).toBe(true))
    submitGate?.release()
    await act(async () => { expect(writeOk(await w)).toBe(true) })
    let first!: Promise<boolean>
    act(() => { first = w2Undo() })
    await act(async () => { expect(await first).toBe(true) }) // past 清空
    invalidations.mockClear()
    let second!: Promise<boolean>
    act(() => { second = w2Undo() })
    await act(async () => { expect(await second).toBe(false) })
    expect(dbRow(row.id).comment).toBe('原')
    await settle()
    expect(rows()[0]).toContain('原')
    expect(invalidations).not.toHaveBeenCalled()
  })

  it('出口③：comment committed 后删除已发起判废——cancelled 早退仍按冻结篇补失效', async () => {
    const row = insertAnnotation('原')
    seedStoreRow(row)
    await mountAt(paperId)
    expect(rows()[0]).toContain('原')
    armGate(1)
    let w!: Promise<boolean | { ok: boolean }>
    act(() => { w = dispatchCommentSave({ annotation: row, comment: '判废前新字', isGenerationCurrent: () => true }) })
    await vi.waitFor(() => expect(submitGate?.armed).toBe(true))
    markAnnotationDeleted(row.id) // 删除已发起：墓碑判废（意图非真删 DB 行）
    submitGate?.release()
    await act(async () => { expect(writeOk(await w)).toBe(false) }) // cancelled 回报
    expect(dbRow(row.id).comment).toBe('判废前新字') // SQLite 独立实读：写已 committed
    await settle()
    expect(rows()[0]).toContain('判废前新字') // 红：当前实现侧板滞旧仍显示 '原'
    expect(invalidations).toHaveBeenCalled()
  })

  it('出口③负控：未收到响应即判废（结果未知）——cancelPrepared 零发布 DB 未变', async () => {
    const row = insertAnnotation('原')
    seedStoreRow(row)
    await mountAt(paperId)
    expect(rows()[0]).toContain('原')
    armGate(1)
    failRequestIds.add(1)
    let w!: Promise<boolean | { ok: boolean }>
    act(() => { w = dispatchCommentSave({ annotation: row, comment: '未知窗新字', isGenerationCurrent: () => true }) })
    await vi.waitFor(() => expect(submitGate?.armed).toBe(true))
    markAnnotationDeleted(row.id) // 挂起期间判废——首发失败后 catch 段判废取消（responseReceived=false）
    submitGate?.release()
    await act(async () => { expect(writeOk(await w)).toBe(false) })
    expect(dbRow(row.id).comment).toBe('原') // 结果未知：提交未到达，DB 未变
    await settle()
    expect(rows()[0]).toContain('原')
    expect(invalidations).not.toHaveBeenCalled()
  })
})
