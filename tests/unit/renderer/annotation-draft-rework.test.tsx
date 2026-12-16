// @vitest-environment jsdom
/**
 * [F-VISFB-12 回炉轮 1] 批注草稿域回炉测试（新建，always-active——门一 k2
 * B-2/B-1/W-1/N-1 四下发项；与 annotation-draft-flush.test.tsx 分件=行数关卡）。
 *
 * 锁四链：
 * - S2-busy（B-2 阻断）：busy 在途手动写+取消（H3 同步收层）→草稿显式入
 *   注册表（failed=false——在途结果未知）→写失败（无等值清）→重挂载恢复
 *   dirty+timer 自动重试（S5 同语义）。
 * - S2-failed（B-1）：flush 失败→onCancel 仍被调（await 后收层语义保持）→
 *   注册表 failed=true 条目在场→重挂载恢复 failed 态（三通道呈现：toast/灰点
 *   在写路径链内建、failed 条目在卸载注册、failed 态在重挂载）。
 * - S8（W-1 删除失败序列）：在途写 gen=g→删除确认（gen=g+1+条目出表）→删除
 *   API 失败→在途写成功返回→isWriteLive=false 静默判废（单发成功写的 store
 *   同步丢弃=既定边界——服务器已有值，store 陈旧至下次事件自愈）→目标仍活：
 *   新编辑+保存成功（新 gen 写 live）→store 更新正常。
 * - S9（N-1 StrictMode 实证）：StrictMode 包裹双挂载→恢复携带草稿经模拟卸载
 *   重挂自洽（第二次挂载 take 回草稿+存活位回真——写入链正常出「已保存」）。
 * 模块态隔离：互异 annotation id（spread 覆写）。api/Toast 桩=api-client-mock
 * 工厂；act/输入模拟对齐 annotation-editor-ux 既有形态。
 */
import { StrictMode, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeAnnotation, makeTab } from '../../utils/factories'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import type { Annotation, AnnotationRect } from '../../../src/shared/models/annotation'
import { AnnotationPopups } from '../../../src/renderer/features/reader/view/AnnotationPopups'
import { AnnotationEditor } from '../../../src/renderer/features/reader/view/AnnotationEditor'
import {
  saveAnnotationDraft,
  takeAnnotationDraft
} from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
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

// [W12-E2 02b] 统一真桥世界旋钮＋桥 submit 观测（到达≠结算两种等待）——批注正向
// 写唯一路由=annotation-comment-save/annotation-delete topic 提交
const workspaceRef = { current: 'default' }
let submitIds: number[] = []
let settledSubmits = 0
let failIds = new Set<number>()
let holdGate: W4SubmitGate | null = null
let gateArmed = false
const armGate = (): void => { gateArmed = true }
const releaseGate = (): void => { holdGate?.release(); holdGate = null; gateArmed = false }
const drain = async (turns = 40): Promise<void> => { for (let i = 0; i < turns; i++) await Promise.resolve() }
const idle = (): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS); await drain() })
const waitForSubmits = async (n: number): Promise<void> => {
  for (let i = 0; i < 5000 && submitIds.length < n; i++) await Promise.resolve()
  await drain(200)
}
const waitForSettles = async (n: number): Promise<void> => {
  for (let i = 0; i < 5000 && settledSubmits < n; i++) await Promise.resolve()
  await drain(200)
}
/** 真实 DB 行（id 由 repo 生成——store 行/冻结载荷均持同一行对象） */
const insertRealRow = (): Annotation => {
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
    comment: ''
  })
}
/** 覆写 id 的标注（stub 通道用例——S2/S9 不触真实链，零 DB 依赖） */
function annoOf(id: string, comment = ''): Annotation {
  return { ...makeAnnotation(comment), id }
}

/** 篇 → 标注集 → tab 实例（dispatchCommentSave fail-closed 需 instanceId） */
const seed = (a: Annotation, instance: string): void => useReaderStore.setState({
  tabs: { [a.paperId]: makeTab(a.paperId, { annotations: [a], instanceId: instance }) },
  order: [a.paperId], activeId: a.paperId
})

beforeEach(() => {
  vi.useFakeTimers()
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  submitIds = []; settledSubmits = 0; failIds = new Set(); holdGate = null; gateArmed = false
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

/** 可控 promise（在途写挂起用；reject=失败路径注入） */
function deferred<T>(): {
  promise: Promise<T>
  resolve: (v: T) => void
  reject: (e: unknown) => void
} {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((r, j) => {
    resolve = r
    reject = j
  })
  return { promise, resolve, reject }
}

function textarea(): HTMLTextAreaElement {
  const ta = host!.querySelector('textarea')
  expect(ta).not.toBeNull()
  return ta as HTMLTextAreaElement
}

function savedFlag(): Element | null {
  return host!.querySelector('[data-testid="annotation-saved-flag"]')
}

function buttonByLabel(label: string): HTMLButtonElement {
  const btn = [...host!.querySelectorAll('button')].find((b) => b.textContent === label)
  expect(btn, `按钮存在：${label}`).toBeDefined()
  return btn as HTMLButtonElement
}

function renderEditor(
  annotation: Annotation,
  props: Partial<Parameters<typeof AnnotationEditor>[0]> = {}
): { onAutosave: ReturnType<typeof vi.fn>; onCancel: ReturnType<typeof vi.fn> } {
  const onAutosave = (props.onAutosave ?? vi.fn(() => Promise.resolve(true))) as ReturnType<typeof vi.fn>
  const onCancel = (props.onCancel ?? vi.fn()) as ReturnType<typeof vi.fn>
  // [B4-A 回炉 R5 fixture migration] 裸写体端口必选：夹具写体本就不入链，同一桩兼作裸通道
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

/** [回炉轮 2 W] race 挂载器：setBusy/setEditing 回灌 props 重渲染（删除在途 busy=true 真实回灌面） */
function mountPopupsRace(annotation: Annotation): { setEditingSpy: ReturnType<typeof vi.fn> } {
  const props: Parameters<typeof AnnotationPopups>[0] = {
    menu: null,
    editing: { annotation, rect: RECT },
    busy: false,
    setMenu: vi.fn(),
    setEditing: vi.fn(),
    setBusy: vi.fn(),
    onChanged: vi.fn()
  }
  const rerender = (): void => {
    act(() => {
      root!.render(<AnnotationPopups {...props} />)
    })
  }
  const setEditingSpy = props.setEditing as unknown as ReturnType<typeof vi.fn>
  props.setBusy = (v: boolean): void => {
    props.busy = v
    rerender()
  }
  props.setEditing = (v: typeof props.editing): void => {
    setEditingSpy(v)
    props.editing = v
    rerender()
  }
  rerender()
  return { setEditingSpy }
}

describe('F-VISFB-12 回炉轮 1 —— 草稿恢复缺口/查态/删除失败/StrictMode', () => {
  it('S2-busy（B-2）：busy 在途手动写+Escape 同步收层 → 草稿显式入注册表 → 重挂载 dirty+timer 自动重试', async () => {
    const a = annoOf('f12r-b1')
    const onAutosave = vi.fn(() => Promise.resolve(true))
    const { onCancel } = renderEditor(a, { busy: true, onAutosave })
    typeInto(textarea(), 'x')
    act(() => {
      textarea().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      )
    })
    expect(onCancel).toHaveBeenCalledTimes(1)
    const entry = takeAnnotationDraft(a.id)
    expect(entry).toEqual({ comment: 'x', failed: false })
    // 写失败=条目不被等值清（生产语义：W3 等值清仅成功路径触发）——回填后验证恢复面
    saveAnnotationDraft(a.id, entry!.comment, entry!.failed)
    renderEditor(a, { onAutosave })
    expect(textarea().value).toBe('x')
    expect(savedFlag()).toBeNull()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
    })
    expect(onAutosave).toHaveBeenCalledTimes(1)
    if (true) {
      expect((onAutosave.mock.calls.at(-1) as unknown[] | undefined)?.[2]).toMatchObject({ historyScope: expect.any(Object), operationUnitId: expect.any(String) })
    } else {
      expect(onAutosave).toHaveBeenLastCalledWith('x')
    }
  })

  it('S2-failed（B-1 实质查态）：flush 失败 → onCancel 不被调（停留编辑器呈现 failed 态）→ 二次 Escape 再 flush 重试仍失败仍留 → 真卸载后注册表 failed 条目在场', async () => {
    const a = annoOf('f12r-b2')
    const d1 = deferred<boolean>()
    const d2 = deferred<boolean>()
    const onAutosave = vi.fn(() => (onAutosave.mock.calls.length === 1 ? d1.promise : d2.promise))
    const { onCancel } = renderEditor(a, { onAutosave })
    typeInto(textarea(), 'f')
    act(() => {
      buttonByLabel('取消').click()
    })
    expect(onAutosave).toHaveBeenCalledTimes(1)
    await act(async () => {
      d1.resolve(false)
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(onCancel).not.toHaveBeenCalled()
    expect(savedFlag()?.textContent).toBe('保存失败')
    expect(host!.querySelector('[data-testid="annotation-editor"]')).not.toBeNull()
    act(() => {
      textarea().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      )
    })
    expect(onAutosave).toHaveBeenCalledTimes(2)
    await act(async () => {
      d2.resolve(false)
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(onCancel).not.toHaveBeenCalled()
    expect(savedFlag()?.textContent).toBe('保存失败')
    act(() => {
      root?.render(<div />)
    })
    expect(takeAnnotationDraft(a.id)).toEqual({ comment: 'f', failed: true })
  })

  it('S8（W-1 删除失败序列）：[B4-A R1 lane 顺序] 删除排在在途写之后——写在删除发起后落定即判废静默丢弃，删除失败后目标仍活新写 live 自愈', async () => {
    // [W12-E2 02b] 真桥世界：首写提交门扣住=在途写；删除发起（代际自增）排在篇链
    // 写任务之后；执行刻装配陈旧=写/删除双双真实失败（workspace-stale）——观察点
    // =桥提交序列＋真实 store/DB；api.update/delete 作旧正向零调用哨兵
    const a = insertRealRow()
    seed(a, 'i-f12r-d1')
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const setEditingSpy = vi.fn()
    act(() => {
      root!.render(
        <AnnotationPopups
          menu={null}
          editing={{ annotation: a, rect: RECT }}
          busy={false}
          setMenu={vi.fn()}
          setEditing={setEditingSpy}
          setBusy={vi.fn()}
          onChanged={vi.fn()}
        />
      )
    })
    typeInto(textarea(), 'x')
    armGate()
    await idle()
    await waitForSubmits(1)                    // 首写提交在途（门扣住）
    act(() => {
      buttonByLabel('删除').click()
    })
    await drain()
    // 同目标删除与在途写不并发：删除任务入 per-tab lane 排在该写之后——写未落定前零删除派发
    expect(submitIds).toHaveLength(1)
    // 删除发起→写代际自增；执行刻装配陈旧=写在删除发起后落定即判废静默丢弃
    // （拒绝零回显——零 store 同步零复活）
    workspaceRef.current = 'stale'
    releaseGate()
    await waitForSettles(2)
    expect(useReaderStore.getState().tabs[a.paperId]?.annotations.find((x) => x.id === a.id)?.comment).toBe('')
    expect(submitIds).toHaveLength(2)          // 写落定后删除任务起步（第二笔派发）
    // 删除失败=行仍在（目标仍活）＋tab dirty＋零收层
    expect(repos.annotations.findById(a.id)).not.toBeNull()
    expect(useReaderStore.getState().tabs[a.paperId]?.dirty).toBe(true)
    expect(setEditingSpy).not.toHaveBeenCalled()
    // 新写 live 自愈：装配恢复后真实写落库回显
    workspaceRef.current = 'default'
    typeInto(textarea(), 'x2')
    await idle()
    await waitForSettles(3)
    expect(useReaderStore.getState().tabs[a.paperId]?.annotations.find((x) => x.id === a.id)?.comment).toBe('x2')
    expect(savedFlag()?.textContent).toBe('已保存')
    expect(mocks.apiUpdate).not.toHaveBeenCalled()
    expect(mocks.apiDelete).not.toHaveBeenCalled()
    confirmSpy.mockRestore()
  })

  it('W（删除在途×Escape）：busy 分支重建条目→删除成功墓碑清+拒后续 save；删除失败条目留存重挂载恢复', async () => {
    // [W12-E2 02b] 真桥世界：删除提交门扣住=删除在途；Escape 卸载收口补写意图排在
    // 删除任务之后（成功=判废取消零提交，失败=同因拒绝）；观察点=真实 store/DB
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    // 主例：删除成功——Escape 于删除在途重建条目，成功后墓碑清+拒后续
    const a1 = insertRealRow()
    seed(a1, 'i-f12r-w1')
    armGate()
    const { setEditingSpy: setEditing1 } = await mountPopupsRace(a1)
    typeInto(textarea(), 'x')
    act(() => {
      buttonByLabel('删除').click()
    })
    await waitForSubmits(1)                    // 删除提交在途（门扣住）
    act(() => {
      textarea().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      )
    })
    expect(setEditing1).toHaveBeenCalledWith(null)
    const rebuilt = takeAnnotationDraft(a1.id)
    expect(rebuilt).toEqual({ comment: 'x', failed: false })
    saveAnnotationDraft(a1.id, rebuilt!.comment, rebuilt!.failed)
    releaseGate()                              // 删除 committed→墓碑
    await waitForSettles(1)
    await drain()
    expect(submitIds).toHaveLength(1)          // 排队收口写判废取消（零提交）
    expect(takeAnnotationDraft(a1.id)).toBeNull()
    saveAnnotationDraft(a1.id, 'late', true)
    expect(takeAnnotationDraft(a1.id)).toBeNull()   // 墓碑拒入双保险
    // 姊妹子例：删除失败——条目留存（annotation 活→重挂载恢复=正确语义）
    const a2 = insertRealRow()
    seed(a2, 'i-f12r-w2')
    armGate()
    const { setEditingSpy: setEditing2 } = await mountPopupsRace(a2)
    typeInto(textarea(), 'y')
    act(() => {
      buttonByLabel('删除').click()
    })
    await waitForSubmits(2)                    // 删除提交在途（门扣住）
    act(() => {
      textarea().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      )
    })
    expect(setEditing2).toHaveBeenCalledWith(null)
    const kept = takeAnnotationDraft(a2.id)
    expect(kept).toEqual({ comment: 'y', failed: false })
    // 删除执行刻装配陈旧=真实业务失败（workspace-stale）——排队收口写同因拒绝
    workspaceRef.current = 'stale'
    releaseGate()
    await waitForSettles(2)
    await drain()
    expect(useReaderStore.getState().tabs[a2.paperId]?.annotations.some((x) => x.id === a2.id)).toBe(true)
    // 排队收口写真实派发但同因拒绝（annotation 活→gen 未变→过判废检查→装配拒绝）
    // ——条目留存（「y」未落库），重挂载恢复面完整
    expect(submitIds).toHaveLength(3)
    expect(useReaderStore.getState().tabs[a2.paperId]?.annotations.find((x) => x.id === a2.id)?.comment).toBe('')
    workspaceRef.current = 'default'
    saveAnnotationDraft(a2.id, kept!.comment, kept!.failed)
    renderEditor(a2)
    expect(textarea().value).toBe('y')
    confirmSpy.mockRestore()
  })

  it('S9（N-1 StrictMode）：双挂载下恢复携带草稿自洽——第二次挂载取回草稿+存活位回真（写入链出「已保存」）', async () => {
    const a = annoOf('f12r-s1')
    saveAnnotationDraft(a.id, 'sm', true)
    const onAutosave = vi.fn(() => Promise.resolve(true))
    act(() => {
      root!.render(
        <StrictMode>
          <AnnotationEditor
            annotation={a}
            rect={RECT}
            busy={false}
            onCancel={vi.fn()}
            onDelete={vi.fn()}
            onAutosave={onAutosave}
            onAutosaveRaw={onAutosave}
          />
        </StrictMode>
      )
    })
    expect(textarea().value).toBe('sm')
    expect(savedFlag()?.textContent).toBe('保存失败')
    typeInto(textarea(), 'sm2')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
    })
    expect(onAutosave).toHaveBeenCalledTimes(1)
    if (true) {
      expect((onAutosave.mock.calls.at(-1) as unknown[] | undefined)?.[2]).toMatchObject({ historyScope: expect.any(Object), operationUnitId: expect.any(String) })
    } else {
      expect(onAutosave).toHaveBeenLastCalledWith('sm2')
    }
    expect(savedFlag()?.textContent).toBe('已保存')
  })
})
