// @vitest-environment jsdom
/**
 * [B4-A R2 §2.5 #19 → 审查 8 回归] 批注普通写的迟到回显归属：写/remove 回显写
 * 标注归属的原 tab，不读 activeId（真实 annotation-popups-actions 动作链）。
 *
 * 锁链：
 * - A 批注写在途→切 B→A 成功回执：只更新 A（A.comment=回显值）；B 原样；
 * - A 删除在途→切 B→删除成功回执：只移除 A 的标注；B 原样；
 * - 对照：无切换时回显照常写活动 tab（寻址改变不破坏常规路径）。
 * [W12-E2 02b] 观察面迁移：正向写/删除唯一路由=annotation-comment-save/annotation-
 * delete topic 提交——统一真桥世界（submit 门控扣住在途＋真实 store/DB 回显寻址）；
 * api.reader.update/delete 作旧正向零调用哨兵。
 * 模块态隔离：lane/注册表逐用例经夹具复位；弹层动作经 Probe 组件取 hook 面。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'

const mocks = vi.hoisted(() => ({
  updateAnnotation: vi.fn(),
  deleteAnnotation: vi.fn()
}))
makeApiStub({
  reader: { updateAnnotation: mocks.updateAnnotation, deleteAnnotation: mocks.deleteAnnotation }
})

import { useAnnotationPopupActions, type AnnotationPopupActions } from '../../../src/renderer/features/reader/interact/annotation-popups-actions'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { setupW4IsolationFixture, teardownW4IsolationFixture, db, repos, type W4SubmitGate } from '../../utils/w4-isolation-fixture'
import { seedPaper } from '../../utils/lineage-history-db'
import { resetRetainedTopicAnnotationDeletesForTests } from '../../../src/renderer/shared/history/topic-annotation-delete-client'
import type { Annotation } from '../../../src/shared/models/annotation'

const A = 'p-late-a'
const B = 'p-late-b'

// [W12-E2 02b] 统一真桥世界旋钮＋桥 submit 观测
const workspaceRef = { current: 'default' }
let submitIds: number[] = []
let contentLog: string[] = []
let failIds = new Set<number>()
let holdGate: W4SubmitGate | null = null
let gateArmed = false
const armGate = (): void => { gateArmed = true }
const releaseGate = (): void => { holdGate?.release(); holdGate = null; gateArmed = false }

async function turns(n = 30): Promise<void> {
  for (let i = 0; i < n; i++) await Promise.resolve()
}

let root: Root | null = null
let host: HTMLDivElement | null = null

beforeEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  workspaceRef.current = 'default'
  submitIds = []; contentLog = []; failIds = new Set(); holdGate = null; gateArmed = false
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  setupW4IsolationFixture({
    workspaceRef,
    submitCalls: () => [],
    submitCommands: () => [],
    submitGate: () => {
      if (holdGate !== null) return holdGate
      if (gateArmed && submitIds.length > 0) holdGate = { requestId: submitIds[submitIds.length - 1] ?? 0, release: () => undefined, armed: false }
      return holdGate
    },
    failRequestIds: () => failIds
  })
  const bridge = window.apiHistoryIsolation!
  const real = bridge.submit.bind(bridge)
  bridge.submit = async (req) => {
    submitIds.push(req.request.requestId)
    const fwd = (req.request as { unit?: { forward?: { after?: { comment?: string } } } }).unit?.forward
    contentLog.push(fwd?.after?.comment ?? '')
    try { return await real(req) } finally { /* 观测面只记到达——本件无结算计数 */ }
  }
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  workspaceRef.current = 'default'
  resetRetainedTopicAnnotationDeletesForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  teardownW4IsolationFixture()
})

/** 真实 DB 行（id 由 repo 生成；篇按需播种） */
function insertRealRow(paperId: string): Annotation {
  if (db.prepare('SELECT id FROM papers WHERE id = ?').get(paperId) === undefined) seedPaper(db, paperId)
  return repos.annotations.insert(paperId, {
    page: 0,
    kind: 'highlight',
    color: 'yellow',
    quoteText: '被标注的引文内容',
    prefixText: '',
    suffixText: '',
    startOffset: 1,
    endOffset: 10,
    rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }],
    comment: ''
  })
}

/** 两 tab 夹具：A 含待写标注 a，B 含自身标注 bAnno；活动=A（tab 恒带 instanceId） */
function seedTwoTabs(a: Annotation, bAnno: Annotation): void {
  useReaderStore.setState({
    tabs: {
      [A]: makeTab(A, { annotations: [a], instanceId: `i-${a.id}` }),
      [B]: makeTab(B, { annotations: [bAnno], instanceId: `i-${bAnno.id}` })
    },
    order: [A, B],
    activeId: A
  })
}

/** Probe：取弹层动作 hook 面（真实 annotation-popups-actions） */
function mountActions(): AnnotationPopupActions {
  let actions: AnnotationPopupActions | null = null
  function Probe(): null {
    actions = useAnnotationPopupActions({
      busy: false,
      setBusy: () => undefined,
      closeEditing: () => undefined,
      closeMenu: () => undefined,
      onChanged: () => undefined
    })
    return null
  }
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root!.render(<Probe />)
  })
  return actions!
}

describe('批注普通写迟到回显归属（§2.5 #19）—— 写原 tab 不读 activeId', () => {
  it('A 批注写在途→切 B→A 成功回执：只更新 A，B 原样', async () => {
    const a = insertRealRow(A)
    const bAnno = insertRealRow(B)
    seedTwoTabs(a, bAnno)
    armGate()
    const actions = mountActions()
    const writing = actions.autosaveComment(a, '新批注')
    await turns()
    expect(submitIds).toHaveLength(1) // 提交在途（门扣住）
    expect(contentLog).toEqual(['新批注'])
    // await 窗内切到 B
    useReaderStore.getState().activateTab(B)
    releaseGate()
    expect(await writing).toBe(true)
    await turns()
    const tabs = useReaderStore.getState().tabs
    expect(tabs[A]?.annotations[0]?.comment).toBe('新批注')
    expect(tabs[B]?.annotations[0]?.comment).toBe(bAnno.comment)
    expect(useReaderStore.getState().activeId).toBe(B)
    expect(mocks.updateAnnotation).not.toHaveBeenCalled()
  })

  it('A 删除在途→切 B→删除成功回执：只移除 A 的标注，B 原样', async () => {
    const a = insertRealRow(A)
    const bAnno = insertRealRow(B)
    seedTwoTabs(a, bAnno)
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    armGate()
    const actions = mountActions()
    void actions.deleteAnnotation(a)
    await turns()
    expect(submitIds).toHaveLength(1) // 删除提交在途（门扣住）
    useReaderStore.getState().activateTab(B)
    releaseGate()
    await turns()
    const tabs = useReaderStore.getState().tabs
    expect(tabs[A]?.annotations).toHaveLength(0)
    expect(tabs[B]?.annotations).toHaveLength(1)
    expect(repos.annotations.findById(a.id)).toBeNull()
    expect(useReaderStore.getState().activeId).toBe(B)
    expect(mocks.deleteAnnotation).not.toHaveBeenCalled()
  })

  it('对照：无切换时成功回显照常写活动 tab（A）', async () => {
    const a = insertRealRow(A)
    const bAnno = insertRealRow(B)
    seedTwoTabs(a, bAnno)
    const actions = mountActions()
    expect(await actions.autosaveComment(a, '同篇批注')).toBe(true)
    await turns()
    expect(useReaderStore.getState().tabs[A]?.annotations[0]?.comment).toBe('同篇批注')
    expect(useReaderStore.getState().tabs[B]?.annotations[0]?.comment).toBe(bAnno.comment)
  })
})
