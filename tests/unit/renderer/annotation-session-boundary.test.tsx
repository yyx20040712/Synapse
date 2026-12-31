// @vitest-environment jsdom
/**
 * [F-UNDOTEST-01 ④] U4 切目标/卸载结束 comment-edit 编辑会话（onSessionEnd 真实
 * 接线：AnnotationPopups→AnnotationEditor→use-annotation-draft→注册表绑定 dispose
 * →endCommentEditSession）。两独立 UI 例：①编辑目标 A→B→A；②整棵编辑器卸载→
 * 同 A 重挂。前置=在 A 等原编辑实写成功；不手工 blur/finalize/endSession/先写 B。
 * [W12-E2 02b] 合同迁移：正向写唯一路由=annotation-comment-save topic 提交，B8
 * 记账退役（§5.3「不另记操作栈」）——会话边界（切目标/卸载）的可观察面=W1 单元
 * 边界：每次真实变更恰一笔提交落库；正向写全程不写操作栈（stackDepth 恒 0——
 * 旧「新操作项/合并」分型随记账退役，三例同合同）。写端=真桥世界（真实
 * coordinator＋reader adapter＋真实 DB 行；api.reader.update 作旧正向零调用哨兵）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
makeApiStub({ reader: { updateAnnotation: vi.fn() } }) // 旧正向零调用哨兵（本件断言在观测面）

import { clearReaderOpHistory, stackDepth } from '../../../src/renderer/features/reader/state/annotation-undo'
import type { W4SubmitGate } from '../../utils/w4-isolation-fixture'
import { clearAllTextHistory } from '../../../src/renderer/features/reader/state/reader-text-history'
import { resetReaderTextSharedHistoryForTests } from '../../../src/renderer/features/reader/state/reader-text-shared-history'
import { setupW4IsolationFixture, teardownW4IsolationFixture, db, repos } from '../../utils/w4-isolation-fixture'
import { seedPaper } from '../../utils/lineage-history-db'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { AnnotationPopups } from '../../../src/renderer/features/reader/view/AnnotationPopups'
import type { Annotation, AnnotationRect } from '../../../src/shared/models/annotation'

const P = 'p-u4-boundary'
const RECT: AnnotationRect = { page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }

// [W12-E2 02b] 统一真桥世界观测面
const workspaceRef = { current: 'default' }
let submitIds: number[] = []
let contentLog: string[] = []
let failIds = new Set<number>()
let holdGate: W4SubmitGate | null = null
let gateArmed = false

let root: Root | null = null
let host: HTMLDivElement | null = null
/** 实库预置行（服务端 id/时间戳；切目标的旁行同形预置） */
let makeRow: (comment?: string) => Annotation

const drain = async (turns = 40): Promise<void> => { for (let i = 0; i < turns; i++) await Promise.resolve() }
let settledSubmits = 0
const waitForSettles = async (n: number): Promise<void> => {
  for (let i = 0; i < 5000 && settledSubmits < n; i++) await Promise.resolve()
  await drain(200)
}

beforeEach(() => {
  vi.useFakeTimers()
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  submitIds = []; contentLog = []; failIds = new Set(); holdGate = null; gateArmed = false
  settledSubmits = 0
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
    try { return await real(req) } finally { settledSubmits += 1 }
  }
  makeRow = (comment = 'A'): Annotation => {
    if (db.prepare('SELECT id FROM papers WHERE id = ?').get(P) === undefined) seedPaper(db, P)
    return repos.annotations.insert(P, {
      page: 0, kind: 'highlight', color: 'yellow', quoteText: 'U4 引文', prefixText: '前',
      suffixText: '后', startOffset: 1, endOffset: 10, rects: [RECT], comment
    })
  }
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  document.body.innerHTML = ''
  clearReaderOpHistory(P)
  clearAllTextHistory()
  resetReaderTextSharedHistoryForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  teardownW4IsolationFixture()
  vi.useRealTimers()
  vi.clearAllMocks()
})

/** 渲染编辑目标（换 annotation=换 key=卸载重挂；tab 标注数组与该行合并） */
function renderPopups(annotation: Annotation): void {
  const current = useReaderStore.getState().tabs[P]?.annotations ?? []
  const exists = current.some((x) => x.id === annotation.id)
  const annotations = exists ? current.map((x) => (x.id === annotation.id ? annotation : x)) : [...current, annotation]
  useReaderStore.setState({ tabs: { ...useReaderStore.getState().tabs, [P]: makeTab(P, { annotations, instanceId: `i-${annotation.id}` }) }, order: [P], activeId: P })
  act(() => {
    root?.render(
      <AnnotationPopups
        menu={null} editing={{ annotation, rect: RECT }} busy={false}
        setMenu={vi.fn()} setEditing={vi.fn()} setBusy={vi.fn()} onChanged={vi.fn()}
      />
    )
  })
}

/** 整棵编辑器卸载（同 root 换渲染空树——dispose 通知经绑定 cleanup 触发） */
function unrenderPopups(): void {
  act(() => {
    root?.render(<div />)
  })
}

/** store 现行（断言在场后返回——避免可选链后非空断言） */
function tabRow(id: string): Annotation {
  const row = useReaderStore.getState().tabs[P]?.annotations.find((x) => x.id === id)
  expect(row).toBeDefined()
  return row as Annotation
}

/** textarea 输入（native setter + input 事件——editor-ux 同款） */
function typeComment(hostEl: HTMLDivElement, text: string): void {
  const el = hostEl.querySelector('textarea')
  expect(el).not.toBeNull()
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
  act(() => {
    setter?.call(el as HTMLTextAreaElement, text)
    ;(el as HTMLTextAreaElement).dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function advanceIdle(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
  await drain(200)
}

/** 首次实写（等原编辑落库成功）并返回实写值与 store 行 */
async function writeFirst(target: Annotation, value: string): Promise<{ storeRow: Annotation }> {
  renderPopups(target)
  typeComment(host!, value)
  await advanceIdle(IDLE_FLUSH_MS)
  await waitForSettles(1)
  expect(contentLog).toEqual([value]) // 每次真实变更恰一笔 comment-save 提交
  const storeRow = tabRow(target.id)
  expect(storeRow.comment).toBe(value)
  return { storeRow }
}

/** [W12-E2 02b] 共同事实：第二值恰一笔新提交落库；正向写全程不写操作栈 */
async function expectSecondWriteDistinct(firstValue: string): Promise<void> {
  expect(contentLog).toEqual([firstValue, 'C'])
  expect(stackDepth(P)).toBe(0) // 正向写不另记操作栈（B8 记账退役）
}

it('①切目标 A→B→A：会话终止，随后写 A 第二值恰一笔新提交落库', async () => {
  const a = makeRow()
  await writeFirst(a, 'B')
  renderPopups({ ...a, id: 'anno-u4-other', comment: '' }) // 切到 B（不编辑——不写 B）
  unrenderPopups()
  renderPopups(tabRow(a.id)) // 切回 A（携已落库行）
  typeComment(host!, 'C')
  await advanceIdle(IDLE_FLUSH_MS)
  await waitForSettles(2)
  await expectSecondWriteDistinct('B')
  expect(repos.annotations.findById(a.id)?.comment).toBe('C') // 实库终值
})

it('②整棵编辑器卸载→同 A 重挂：dispose 通知终止会话，第二值恰一笔新提交落库', async () => {
  const a = makeRow()
  await writeFirst(a, 'B')
  unrenderPopups() // 整棵卸载（不经 blur/finalize/endSession）
  renderPopups(tabRow(a.id)) // 同 A 重挂
  typeComment(host!, 'C')
  await advanceIdle(IDLE_FLUSH_MS)
  await waitForSettles(2)
  await expectSecondWriteDistinct('B')
  expect(repos.annotations.findById(a.id)?.comment).toBe('C')
})

it('对照：同挂载同 A 续写与边界例同合同（每变更恰一笔；操作栈恒零——旧合并分型随记账退役）', async () => {
  const a = makeRow()
  await writeFirst(a, 'B')
  typeComment(host!, 'C') // 同挂载续写，无任何会话终止边界
  await advanceIdle(IDLE_FLUSH_MS)
  await waitForSettles(2)
  await expectSecondWriteDistinct('B')
  expect(repos.annotations.findById(a.id)?.comment).toBe('C')
})
