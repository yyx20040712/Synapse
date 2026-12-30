// @vitest-environment jsdom
/**
 * [F-VISFB-12] 批注草稿/flush 注册表测试（新建，always-active）。
 *
 * 锁三链（票面：卸载后可重试的最新草稿/取消·Escape·切目标先 flush/删除跳过
 * flush 且防迟到写复活）：
 * ① 注册表单件——take 一次性消费/discard+代际/墓碑拒注册拒恢复/等值清；
 * ② AnnotationEditor——失败草稿卸载→重挂载恢复最新值+failed 态可重试（验收
 *   主链）/取消·Escape 先 flush（await 后再收层：写挂起时不收层）/clean·busy
 *   同步收层/saving 卸载注册→重挂载 dirty+timer 自动重试/等值自愈；
 * ③ AnnotationPopups+AnnotationLayer——删除跳过 flush（dirty 零派发）+迟到写
 *   判废零复活（代际守卫）/切目标点击他条即发起立存（fire-first）不阻菜单。
 * 模块态隔离：注册表为模块级（生产语义）——本件各用例一律用互异 annotation id
 * （spread 覆写），不依赖 reset。api/Toast 桩=api-client-mock 工厂；React act
 * 与输入模拟对齐 annotation-editor-ux 既有形态。
 */
import { annotationFailure, expectCommentSettled } from './save-feedback-assert'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeAnnotation } from '../../utils/factories'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import type { Annotation, AnnotationRect } from '../../../src/shared/models/annotation'
import { AnnotationEditor } from '../../../src/renderer/features/reader/view/AnnotationEditor'
import {
  annotationDraftSaved,
  annotationWriteGen,
  discardAnnotationDraft,
  flushAnnotationDraft,
  isAnnotationWriteLive,
  markAnnotationDeleted,
  registerDraftFlush,
  saveAnnotationDraft,
  takeAnnotationDraft,
  unregisterDraftFlush
} from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { setupW4IsolationFixture, teardownW4IsolationFixture, type W4SubmitGate } from '../../utils/w4-isolation-fixture'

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

// [W12-E2 02b] 统一真桥世界旋钮＋桥 submit 观测（③真实链面用；②stub 通道用例零触）
const workspaceRef = { current: 'default' }
let submitIds: number[] = []
let submitCommands: string[] = []
let contentLog: string[] = [] // ③迁出——本件 ② 桩通道格保留世界布线（载荷观测面随迁）
let failIds = new Set<number>()
let holdGate: W4SubmitGate | null = null
let gateArmed = false

beforeEach(() => {
  vi.useFakeTimers()
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  submitIds = []; submitCommands = []; contentLog = []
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
    try { return await real(req) } finally { /* 结算计数随 ③ 迁出——本件 ② 格零到达依赖 */ }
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

/** 可控 promise（在途写挂起用） */
function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

function textarea(): HTMLTextAreaElement {
  const ta = host!.querySelector('textarea')
  expect(ta).not.toBeNull()
  return ta as HTMLTextAreaElement
}


function buttonByLabel(label: string): HTMLButtonElement {
  const btn = [...host!.querySelectorAll('button')].find((b) => b.textContent === label)
  expect(btn, `按钮存在：${label}`).toBeDefined()
  return btn as HTMLButtonElement
}

/** 覆写 id 的标注（stub 通道用例——②零触真实链，零 DB 依赖） */
function annoOf(id: string, comment = ''): Annotation {
  return { ...makeAnnotation(comment), id }
}

/** 真实行 → tab 实例（dispatchCommentSave fail-closed 需 instanceId） */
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

describe('F-VISFB-12 ① 注册表单件 —— annotation-draft-registry', () => {
  it('take 一次性消费：save → take 得最新值+failed → 再 take 为 null', () => {
    saveAnnotationDraft('f12-u1', '草稿值', true)
    expect(takeAnnotationDraft('f12-u1')).toEqual({ comment: '草稿值', failed: true })
    expect(takeAnnotationDraft('f12-u1')).toBeNull()
  })

  it('删除发起 discard：条目出注册表；代际自增使先捕获的写判废，新写 live', () => {
    saveAnnotationDraft('f12-u2', 'x', false)
    const genBefore = annotationWriteGen('f12-u2')
    discardAnnotationDraft('f12-u2')
    expect(takeAnnotationDraft('f12-u2')).toBeNull()
    expect(isAnnotationWriteLive('f12-u2', genBefore)).toBe(false)
    const genAfter = annotationWriteGen('f12-u2')
    expect(isAnnotationWriteLive('f12-u2', genAfter)).toBe(true)
  })

  it('墓碑（删除成功）：save 拒绝入表、take 恒 null、在途写全判废', () => {
    const id = 'f12-u3'
    const gen = annotationWriteGen(id)
    markAnnotationDeleted(id)
    saveAnnotationDraft(id, 'y', true)
    expect(takeAnnotationDraft(id)).toBeNull()
    expect(isAnnotationWriteLive(id, gen)).toBe(false)
  })

  it('等值清（annotationDraftSaved）：同值条目清除、异值条目保留', () => {
    saveAnnotationDraft('f12-u4', 'v1', false)
    saveAnnotationDraft('f12-u5', 'v2', false)
    annotationDraftSaved('f12-u4', 'v1')
    expect(takeAnnotationDraft('f12-u4')).toBeNull()
    annotationDraftSaved('f12-u5', '他值')
    expect(takeAnnotationDraft('f12-u5')).toEqual({ comment: 'v2', failed: false })
  })

  it('flush 句柄注册表：注册后 flushAnnotationDraft 发起调用，注销后返回 null', async () => {
    const flush = vi.fn(async () => 'clean')
    registerDraftFlush('f12-u6', flush)
    await expect(flushAnnotationDraft('f12-u6')).resolves.toBe('clean')
    expect(flush).toHaveBeenCalledTimes(1)
    unregisterDraftFlush('f12-u6')
    expect(flushAnnotationDraft('f12-u6')).toBeNull()
  })
})

describe('F-VISFB-12 ② AnnotationEditor —— 卸载恢复与取消先 flush', () => {
  it('验收主链：失败草稿卸载入注册表 → 重挂载恢复最新值+failed 态 → 再输入重试成功', async () => {
    const a = annoOf('f12-e1')
    const outcomes = [false, true]
    const onAutosave = vi.fn((_comment: string) => Promise.resolve(outcomes.shift() ?? true))
    renderEditor(a, { onAutosave })
    typeInto(textarea(), '奶龙草稿')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
    })
    expect(annotationFailure(host!)?.textContent).toBe('保存失败')
    act(() => {
      root?.render(<div />)
    })
    renderEditor(a, { onAutosave })
    expect(textarea().value).toBe('奶龙草稿')
    expect(annotationFailure(host!)?.textContent).toBe('保存失败')
    typeInto(textarea(), '奶龙草稿重试')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
    })
    expect(onAutosave.mock.lastCall?.[0]).toBe('奶龙草稿重试') // 02b：恒携 (comment,key,context)——值断言取首参
    expectCommentSettled(host!)
  })

  it('取消先 flush：dirty 点取消 → 立即派发写（不等 800ms）→ 写挂起期间不收层 → resolve 后收层', async () => {
    const d1 = deferred<boolean>()
    const onAutosave = vi.fn((_comment: string) => d1.promise)
    const { onCancel } = renderEditor(annoOf('f12-e2'), { onAutosave })
    typeInto(textarea(), 'a')
    act(() => {
      buttonByLabel('取消').click()
    })
    expect(onAutosave).toHaveBeenCalledTimes(1)
    expect(onAutosave.mock.calls[0]?.[0]).toBe('a') // 02b：值断言取首参
    expect(onCancel).not.toHaveBeenCalled()
    await act(async () => {
      d1.resolve(true)
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('Escape 同路径：flush 在途不收层；resolve false 不收层（B-1 实质查态）→ 真卸载后草稿入注册表可重试', async () => {
    const a = annoOf('f12-e3')
    const d1 = deferred<boolean>()
    const onAutosave = vi.fn((_comment: string) => d1.promise)
    const { onCancel } = renderEditor(a, { onAutosave })
    typeInto(textarea(), 'b')
    act(() => {
      textarea().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      )
    })
    expect(onAutosave).toHaveBeenCalledTimes(1)
    expect(onCancel).not.toHaveBeenCalled()
    await act(async () => {
      d1.resolve(false)
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(onCancel).not.toHaveBeenCalled()
    expect(annotationFailure(host!)?.textContent).toBe('保存失败')
    act(() => {
      root?.render(<div />)
    })
    renderEditor(a)
    expect(textarea().value).toBe('b')
    expect(annotationFailure(host!)?.textContent).toBe('保存失败')
  })

  it('clean 取消零跳变：无待存时点取消同步收层、零写派发', () => {
    const onAutosave = vi.fn(() => Promise.resolve(true))
    const { onCancel } = renderEditor(annoOf('f12-e4'), { onAutosave })
    act(() => {
      buttonByLabel('取消').click()
    })
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onAutosave).not.toHaveBeenCalled()
  })

  it('busy 期取消：同步收层零 flush（在途手动写承接，卸载注册面兜底）', () => {
    const onAutosave = vi.fn(() => Promise.resolve(true))
    const { onCancel } = renderEditor(annoOf('f12-e5'), { busy: true, onAutosave })
    typeInto(textarea(), 'c')
    act(() => {
      textarea().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      )
    })
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onAutosave).not.toHaveBeenCalled()
  })

  it('saving 卸载注册（failed=false）→ 重挂载恢复 dirty+timer 自动重试', async () => {
    const a = annoOf('f12-e6')
    const d1 = deferred<boolean>()
    const onAutosave = vi.fn((_comment: string) => d1.promise)
    renderEditor(a, { onAutosave })
    typeInto(textarea(), 'v')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
    })
    expect(onAutosave).toHaveBeenCalledTimes(1)
    act(() => {
      root?.render(<div />)
    })
    await act(async () => {
      d1.resolve(false)
      await vi.advanceTimersByTimeAsync(0)
    })
    renderEditor(a, { onAutosave })
    expect(textarea().value).toBe('v')
    expect(annotationFailure(host!)).toBeNull()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
    })
    expect(onAutosave).toHaveBeenCalledTimes(2)
    expect(onAutosave.mock.lastCall?.[0]).toBe('v') // 02b：值断言取首参
  })

  it('等值自愈：条目值==服务器值时恢复为 clean（零标记零 timer 零写）', async () => {
    const a = annoOf('f12-e7', '已落盘值')
    saveAnnotationDraft(a.id, '已落盘值', true)
    const onAutosave = vi.fn(() => Promise.resolve(true))
    renderEditor(a, { onAutosave })
    expect(textarea().value).toBe('已落盘值')
    expect(annotationFailure(host!)).toBeNull()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1600)
    })
    expect(onAutosave).not.toHaveBeenCalled()
  })

  it('未尝试 dirty 卸载不入注册表（锁定锚语义保持）：重挂载零恢复', async () => {
    const a = annoOf('f12-e8')
    const onAutosave = vi.fn(() => Promise.resolve(true))
    renderEditor(a, { onAutosave })
    typeInto(textarea(), 'z')
    act(() => {
      root?.render(<div />)
    })
    renderEditor(a, { onAutosave })
    expect(textarea().value).toBe('')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1600)
    })
    expect(onAutosave).not.toHaveBeenCalled()
  })
})
