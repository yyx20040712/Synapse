// @vitest-environment jsdom
/**
 * [F-VISFB-12 ③·W12-E2 02b 拆件] 删除链与切目标 —— AnnotationPopups/AnnotationLayer
 * （自 annotation-draft-flush.test.tsx 拆出 2026-12-12——母件行数锁回收；
 * describe 整段迁出+自持夹具，行为面零变化）。
 *
 * 锁链（等强迁移——零删用例）：
 * - 删除跳过 flush：dirty 草稿零派发写、条目出注册表、重挂载不复活；
 * - 迟到写判废（代际守卫）：删除发起后在途写 resolve → 零 store 同步零复活；
 * - 切目标先 flush（AnnotationLayer）：编辑 A 中点击他条 B → 立即立存 A 草稿且
 *   菜单即开（fire-first 句柄经 per-tab lane 入链——正向写=comment-save topic
 *   真实落库）。
 * 统一真桥世界（setupW4IsolationFixture＋桥 submit 观测包装＋真实 store/DB）；
 * 标注行=真实 DB 行（store 行与冻结载荷同对象）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import type { Annotation, AnnotationRect } from '../../../src/shared/models/annotation'
import { AnnotationLayer } from '../../../src/renderer/features/reader/view/AnnotationLayer'
import { AnnotationPopups } from '../../../src/renderer/features/reader/view/AnnotationPopups'
import { AnnotationEditor } from '../../../src/renderer/features/reader/view/AnnotationEditor'
import { takeAnnotationDraft } from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { setupW4IsolationFixture, teardownW4IsolationFixture, db, repos, type W4SubmitGate } from '../../utils/w4-isolation-fixture'
import { seedPaper } from '../../utils/lineage-history-db'

const mocks = vi.hoisted(() => ({
  // [W12-E2 02b] 旧普通正向写零调用哨兵（topic 路径不触 update/delete IPC）
  apiUpdate: vi.fn(),
  apiDelete: vi.fn()
}))
makeApiStub({
  reader: { updateAnnotation: mocks.apiUpdate, deleteAnnotation: mocks.apiDelete }
})

const RECT: AnnotationRect = { page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }

let root: Root | null = null
let host: HTMLDivElement | null = null

// 统一真桥世界旋钮＋桥 submit 观测（到达计数/载荷/结算分记）
const workspaceRef = { current: 'default' }
let submitIds: number[] = []
let submitCommands: string[] = []
let contentLog: string[] = []
let settledSubmits = 0
let failIds = new Set<number>()
let holdGate: W4SubmitGate | null = null
let gateArmed = false
const armGate = (): void => { gateArmed = true }
const releaseGate = (): void => { holdGate?.release(); holdGate = null; gateArmed = false }
const drain = async (turns = 40): Promise<void> => { for (let i = 0; i < turns; i++) await Promise.resolve() }
const idle = (): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(1500); await drain() })
const waitForSubmits = async (n: number): Promise<void> => {
  for (let i = 0; i < 5000 && submitIds.length < n; i++) await Promise.resolve()
  await drain(200)
}
const waitForSettles = async (n: number): Promise<void> => {
  for (let i = 0; i < 5000 && settledSubmits < n; i++) await Promise.resolve()
  await drain(200)
}
/** 真实 DB 行（id 由 repo 生成——store 行/冻结载荷均持同一行对象） */
const insertRealRow = (comment = ''): Annotation => {
  const pid = 'paper-1'
  if (db.prepare('SELECT id FROM papers WHERE id = ?').get(pid) === undefined) seedPaper(db, pid)
  return repos.annotations.insert(pid, {
    page: 0,
    kind: 'highlight',
    color: 'yellow',
    quoteText: '被标注的引文内容',
    prefixText: '',
    suffixText: '',
    startOffset: 1,
    endOffset: 10,
    rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }],
    comment
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  submitIds = []; submitCommands = []; contentLog = []; settledSubmits = 0
  failIds = new Set(); holdGate = null; gateArmed = false
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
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
    const unit = (req.request as { unit?: { command?: string; forward?: { after?: { comment?: string } } } }).unit
    submitCommands.push(unit?.command ?? '')
    if (unit?.command === 'annotation-comment-save') contentLog.push(unit.forward?.after?.comment ?? '')
    try { return await real(req) } finally { settledSubmits += 1 }
  }
})

afterEach(() => {
  workspaceRef.current = 'default'
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  document.body.innerHTML = ''
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.clearAllMocks()
  teardownW4IsolationFixture()
})

/** textarea 输入（annotation-editor-ux 同款：native setter + input 事件） */
function typeInto(el: HTMLTextAreaElement, text: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
  act(() => {
    setter?.call(el, text)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function textarea(): HTMLTextAreaElement {
  const ta = host!.querySelector('textarea')
  expect(ta).not.toBeNull()
  return ta as HTMLTextAreaElement
}

function makeTabOf(...rows: Annotation[]): ReturnType<typeof makeTab> {
  return makeTab('paper-1', { annotations: rows, instanceId: `i-${rows[0]!.id}` })
}

function renderEditor(
  annotation: Annotation,
  props: Partial<Parameters<typeof AnnotationEditor>[0]> = {}
): { onAutosave: ReturnType<typeof vi.fn>; onCancel: ReturnType<typeof vi.fn> } {
  const onAutosave = (props.onAutosave ?? vi.fn(() => Promise.resolve(true))) as ReturnType<typeof vi.fn>
  const onCancel = (props.onCancel ?? vi.fn()) as ReturnType<typeof vi.fn>
  act(() => {
    root!.render(
      <AnnotationEditor
        annotation={annotation}
        rect={RECT}
        busy={props.busy ?? false}
        onCancel={onCancel}
        onDelete={props.onDelete ?? vi.fn()}
        onAutosave={onAutosave}
        onAutosaveRaw={onAutosave}
      />
    )
  })
  return { onAutosave, onCancel }
}

function buttonByLabel(label: string): HTMLButtonElement {
  const btn = [...host!.querySelectorAll('button')].find((b) => b.textContent === label)
  expect(btn, `按钮存在：${label}`).toBeDefined()
  return btn as HTMLButtonElement
}

describe('F-VISFB-12 ③ 删除链与切目标 —— AnnotationPopups/AnnotationLayer', () => {
  /** 直渲染 AnnotationPopups（setBusy/setEditing 不回灌=模拟无 busy 串行的收口面写） */
  function renderPopups(editing: Annotation): ReturnType<typeof vi.fn> {
    const setEditingSpy = vi.fn()
    act(() => {
      root!.render(
        <AnnotationPopups
          menu={null}
          editing={{ annotation: editing, rect: RECT }}
          busy={false}
          setMenu={vi.fn()}
          setEditing={setEditingSpy}
          setBusy={vi.fn()}
          onChanged={vi.fn()}
        />
      )
    })
    return setEditingSpy
  }

  it('删除跳过 flush：dirty 草稿零派发写、条目出注册表、重挂载不复活', async () => {
    // [W12-E2 02b] 真桥世界：删除=annotation-delete topic 正向提交；dirty 草稿零
    // comment-save 派发（删除发起代际自增——卸载收口补写被 gen 判废零意图）
    const a = insertRealRow()
    useReaderStore.setState({
      tabs: { [a.paperId]: makeTabOf(a) }, order: [a.paperId], activeId: a.paperId
    })
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const setEditingSpy = renderPopups(a)
    typeInto(textarea(), '待删草稿')
    act(() => {
      buttonByLabel('删除').click()
    })
    await waitForSettles(1)
    expect(submitCommands).toEqual(['annotation-delete'])
    expect(contentLog).toEqual([])
    expect(mocks.apiDelete).not.toHaveBeenCalled()
    expect(mocks.apiUpdate).not.toHaveBeenCalled()
    expect(repos.annotations.findById(a.id)).toBeNull()
    expect(useReaderStore.getState().tabs[a.paperId]?.annotations.some((x) => x.id === a.id)).toBe(false)
    expect(setEditingSpy).toHaveBeenCalledWith(null)
    act(() => {
      root?.render(<div />)
    })
    renderEditor(a)
    expect(textarea().value).toBe('')
    confirmSpy.mockRestore()
  })

  it('迟到写判废（代际守卫）：删除发起后在途写 resolve → 零 store 同步零复活', async () => {
    const a = insertRealRow()
    useReaderStore.setState({
      tabs: { [a.paperId]: makeTabOf(a) }, order: [a.paperId], activeId: a.paperId
    })
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderPopups(a)
    typeInto(textarea(), 'w')
    armGate()
    await idle()
    await waitForSubmits(1)                    // 首写提交在途（门扣住）
    act(() => {
      buttonByLabel('删除').click()
    })
    await drain()
    expect(submitIds).toHaveLength(1)          // 删除排在在途写之后（零派发）
    releaseGate()                              // 写 committed（装配现行）；删除任务随后执行
    await waitForSettles(2)
    await drain()
    // 删除发起→写代际已变→迟到回显判废：零 store 同步（提交已落库由片段失效补发承接）
    expect(useReaderStore.getState().tabs[a.paperId]?.annotations.find((x) => x.id === a.id)?.comment).toBe('')
    expect(submitCommands).toEqual(['annotation-comment-save', 'annotation-delete'])
    // [W12-E2 02b 真链语义] 删除任务以冻结整行核指纹——写在删除发起后已改行
    // （comment ''→'w'）=真实条件写冲突，删除拒绝行保留（严格并发安全语义）；
    // 迟到写零复活锚不变：store 回显判废＋注册表零条目
    expect(repos.annotations.findById(a.id)).toMatchObject({ comment: 'w' })
    expect(useReaderStore.getState().tabs[a.paperId]?.annotations.some((x) => x.id === a.id)).toBe(true)
    expect(useReaderStore.getState().tabs[a.paperId]?.dirty).toBe(true)
    expect(takeAnnotationDraft(a.id)).toBeNull()
    confirmSpy.mockRestore()
  })

  it('切目标先 flush（AnnotationLayer）：编辑 A 中点击他条 B → 立即立存 A 草稿且菜单即开', async () => {
    const a = insertRealRow()
    const b = insertRealRow()
    useReaderStore.setState({
      tabs: { [a.paperId]: makeTabOf(a, b) }, order: [a.paperId], activeId: a.paperId
    })
    act(() => {
      root!.render(
        <AnnotationLayer annotations={[a, b]} page={0} pageRoot={null} onChanged={vi.fn()} />
      )
    })
    const rects = (): HTMLElement[] =>
      [...host!.querySelectorAll('[data-testid="annotation-rect"]')] as HTMLElement[]
    act(() => {
      rects()[0]!.click()
    })
    act(() => {
      buttonByLabel('添加笔记').click()
    })
    expect(host!.querySelector('[data-testid="annotation-editor"]')).not.toBeNull()
    typeInto(textarea(), '切目标草稿')
    // [B4-A R1 迁移·async 调用] fire-first 句柄经 per-tab lane 入链——提交派发在
    // 微任务（不阻点击：菜单即开同步成立）；正向写=comment-save topic 真实落库
    await act(async () => {
      rects()[1]!.click()
      await vi.advanceTimersByTimeAsync(0)
    })
    await waitForSettles(1)
    expect(contentLog).toEqual(['切目标草稿'])
    expect(host!.querySelector('[data-testid="annotation-editor"]')).toBeNull()
    expect(host!.querySelector('[data-testid="annotation-menu"]')).not.toBeNull()
    // 回显写标注归属的原 tab（store 按 paperId/id 寻址）
    expect(useReaderStore.getState().tabs[a.paperId]?.annotations.find((x) => x.id === a.id)?.comment).toBe('切目标草稿')
    expect(mocks.apiUpdate).not.toHaveBeenCalled()
  })
})
