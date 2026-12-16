// @vitest-environment jsdom
/**
 * [F-VISFB-13·W12-E2 02b] 保存反馈写链观察面迁移件（自 save-state-button.test.tsx
 * 拆出 2026-12-12——母件行数锁回收；四格共因=普通写唯一路由=topic 正向）。
 *
 * 锁链（等强迁移——零删用例、断言观察面随写点迁移）：
 * - A1 闸 failed 链（popups 级真卸载锚）：取消 flush 失败→不收层+failed 标记可见
 *   →Escape flush 重试；失败注入=release 后执行刻 workspace 陈旧（严格条件写拒绝
 *   ——真实失败路）；重试恢复装配后真实落库（apiUpdate/apiDelete 作旧正向零调用哨兵）；
 * - Escape 同链平价锚（W2）：Escape flush 失败→不收层→二次 Escape 再 flush 重试
 *   （重试发=第二请求号），成功落库后收层；
 * - 删除钮逃生：failed 不收层时点删除→annotation-delete topic（真实库行移除）+
 *   收层+草稿零复活；
 * - 切目标 fire-first：failed 态点他条标注→注册表承接立存第二发+菜单即开（承接写
 *   恢复装配后真实落库）。
 * 统一真桥世界（setupW4IsolationFixture＋门扣/陈旧注入＋真实 store/DB），标注行=
 * 真实 DB 行（store 行与冻结载荷同对象——comment 写执行体核账需行在场）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import type { Annotation, AnnotationRect } from '../../../src/shared/models/annotation'
import { AnnotationLayer } from '../../../src/renderer/features/reader/view/AnnotationLayer'
import { AnnotationPopups } from '../../../src/renderer/features/reader/view/AnnotationPopups'
import { takeAnnotationDraft } from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { seedPaper } from '../../utils/lineage-history-db'
import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  db,
  repos,
  type W4SubmitGate
} from '../../utils/w4-isolation-fixture'

const mocks = vi.hoisted(() => ({
  // [W12-E2 02b] 旧普通正向写零调用哨兵（topic 路径不触 update/delete IPC）
  apiUpdate: vi.fn(),
  apiDelete: vi.fn()
}))
makeApiStub({
  reader: { updateAnnotation: mocks.apiUpdate, deleteAnnotation: mocks.apiDelete }
})

const RECT: AnnotationRect = { page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }

const sbsWorkspaceRef = { current: 'default' }
const sbsSubmitIds: number[] = []
const sbsCommands: string[] = []
let sbsHoldGate: W4SubmitGate | null = null
let sbsGateArmed = false
let sbsWorldUp = false
const sbsArmGate = (): void => { sbsGateArmed = true }
const sbsReleaseGateStale = (): void => {
  sbsHoldGate?.release(); sbsHoldGate = null; sbsGateArmed = false
  sbsWorkspaceRef.current = 'stale' // release 后续跑下一微任务才读装配——同步置值窗口成立
}
function setupSaveStateWorld(): void {
  sbsSubmitIds.length = 0; sbsCommands.length = 0
  sbsHoldGate = null; sbsGateArmed = false
  sbsWorkspaceRef.current = 'default'
  setupW4IsolationFixture({
    workspaceRef: sbsWorkspaceRef,
    submitCalls: () => sbsSubmitIds,
    submitCommands: () => sbsCommands,
    submitGate: () => {
      if (sbsHoldGate !== null) return sbsHoldGate
      if (sbsGateArmed && sbsSubmitIds.length > 0) {
        sbsHoldGate = { requestId: sbsSubmitIds[sbsSubmitIds.length - 1] ?? 0, release: () => undefined, armed: false }
      }
      return sbsHoldGate
    },
    failRequestIds: () => new Set<number>()
  })
  sbsWorldUp = true
  const bridge = window.apiHistoryIsolation!
  const real = bridge.submit.bind(bridge)
  bridge.submit = async (req) => {
    try {
      return await real(req)
    } finally {
      sbsHoldGate = null
    }
  }
}
/** 真实标注行（store 行与冻结载荷同对象——comment 写执行体核账需行在场） */
function insertRealSbsAnno(paperId: string): Annotation {
  if (db.prepare('SELECT id FROM papers WHERE id = ?').get(paperId) === undefined) seedPaper(db, paperId)
  return repos.annotations.insert(paperId, {
    page: 0, kind: 'highlight', color: 'yellow', quoteText: '被标注的引文内容',
    prefixText: '', suffixText: '', startOffset: 1, endOffset: 10,
    rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }], comment: ''
  })
}

let root: Root | null = null
let host: HTMLDivElement | null = null

beforeEach(() => {
  vi.useFakeTimers()
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  setupSaveStateWorld()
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
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.clearAllMocks()
  mocks.apiUpdate.mockReset()
  mocks.apiDelete.mockReset()
  resetTabLanes()
  sbsReleaseGateSafe()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  if (sbsWorldUp) {
    sbsWorldUp = false
    teardownW4IsolationFixture()
  }
})
function sbsReleaseGateSafe(): void {
  if (sbsHoldGate !== null) {
    sbsHoldGate.release()
    sbsHoldGate = null
  }
  sbsGateArmed = false
  sbsWorkspaceRef.current = 'default'
}

/** textarea 输入（annotation-editor-ux 同款：native setter + input 事件） */
function typeInto(el: HTMLTextAreaElement, text: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
  act(() => {
    setter?.call(el, text)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

/** textarea 上派发 Escape keydown（12 号件同款形态——取消/Escape 同链锚） */
function pressEscape(): void {
  act(() => {
    textarea().dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    )
  })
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

/** race 挂载器（母件同形态）：setEditing 回灌 props 重渲染——收层后编辑器真卸载 */
function renderPopups(editing: Annotation): ReturnType<typeof vi.fn> {
  const props: Parameters<typeof AnnotationPopups>[0] = {
    menu: null,
    editing: { annotation: editing, rect: RECT },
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
  props.setEditing = (v: typeof props.editing): void => {
    setEditingSpy(v)
    props.editing = v
    rerender()
  }
  rerender()
  return setEditingSpy
}

function seedTab(paperId: string, a: Annotation, annotations?: Annotation[]): void {
  useReaderStore.setState({
    tabs: { [paperId]: makeTab(paperId, { annotations: annotations ?? [a], instanceId: `tab-${paperId}` }) },
    order: [paperId],
    activeId: paperId
  })
}

describe('F-VISFB-13 写链（W12-E2 02b 迁移）—— A1 闸/Escape 同链/failed 逃生径', () => {
  it('A1 闸 failed 链（popups 级真卸载锚）：取消 flush 失败→不收层+failed 标记可见→Escape flush 重试', async () => {
    const paperId = 'p-sbs-a1'
    const a = insertRealSbsAnno(paperId)
    seedTab(paperId, a)
    sbsArmGate()
    const setEditingSpy = renderPopups(a)
    typeInto(textarea(), '重试稿')
    // [B4-A R1 迁移·async 调用] flush 写经 per-tab lane 入链——提交在微任务
    await act(async () => {
      buttonByLabel('取消').click()
      await vi.advanceTimersByTimeAsync(0)
      for (let i = 0; i < 12; i++) await Promise.resolve()
    })
    expect(sbsSubmitIds).toHaveLength(1)
    expect(sbsCommands).toEqual(['annotation-comment-save'])
    expect(mocks.apiUpdate).not.toHaveBeenCalled()
    expect(setEditingSpy).not.toHaveBeenCalled()
    await act(async () => {
      sbsReleaseGateStale()
      await vi.advanceTimersByTimeAsync(0)
      for (let i = 0; i < 12; i++) await Promise.resolve()
    })
    // 回炉轮 1 B1：直挂编辑器无父级回灌时「编辑器在场」恒过=假绿——本锚走
    // popups 级（setEditing 回灌真卸载）：failed 终态不得收层
    expect(setEditingSpy).not.toHaveBeenCalledWith(null)
    expect(host!.querySelector('[data-testid="annotation-editor"]')).not.toBeNull()
    expect(host!.querySelector('[data-testid="annotation-editor-save"]')).toBeNull()
    expect(savedFlag()?.textContent).toBe('保存失败')
    // 失败重试统一走 Escape flush；界面级保存入口在工具栏。
    sbsWorkspaceRef.current = 'default'
    await act(async () => {
      pressEscape()
      await vi.advanceTimersByTimeAsync(0)
      for (let i = 0; i < 12; i++) await Promise.resolve()
    })
    expect([...new Set(sbsSubmitIds)]).toHaveLength(2)
    expect(repos.annotations.findById(a.id)?.comment).toBe('重试稿')
    expect(mocks.apiUpdate).not.toHaveBeenCalled()
    expect(setEditingSpy).toHaveBeenCalledWith(null)
  })

  it('Escape 同链平价锚（W2）：Escape flush 失败→不收层→二次 Escape 再 flush 重试（重试发）', async () => {
    const paperId = 'p-sbs-e1'
    const a = insertRealSbsAnno(paperId)
    seedTab(paperId, a)
    sbsArmGate()
    const setEditingSpy = renderPopups(a)
    typeInto(textarea(), 'esc 稿')
    await act(async () => {
      pressEscape()
      await vi.advanceTimersByTimeAsync(0)
      for (let i = 0; i < 12; i++) await Promise.resolve()
    })
    expect(sbsSubmitIds).toHaveLength(1)
    expect(mocks.apiUpdate).not.toHaveBeenCalled()
    await act(async () => {
      sbsReleaseGateStale()
      await vi.advanceTimersByTimeAsync(0)
      for (let i = 0; i < 12; i++) await Promise.resolve()
    })
    expect(setEditingSpy).not.toHaveBeenCalledWith(null)
    expect(host!.querySelector('[data-testid="annotation-editor"]')).not.toBeNull()
    // 头注子句「二次 Escape=再 flush 重试」的锚：failed 态 Escape 再走
    // requestCancel→flush（与取消钮同链——接线面 keydown Escape）
    sbsWorkspaceRef.current = 'default'
    await act(async () => {
      pressEscape()
      await vi.advanceTimersByTimeAsync(0)
      for (let i = 0; i < 12; i++) await Promise.resolve()
    })
    expect([...new Set(sbsSubmitIds)]).toHaveLength(2)
    expect(repos.annotations.findById(a.id)?.comment).toBe('esc 稿')
    expect(mocks.apiUpdate).not.toHaveBeenCalled()
    // 重试发成功落库→收层（与失败不收层锚分界——失败态锚在上方已断）
    expect(setEditingSpy).toHaveBeenCalledWith(null)
  })

  it('删除钮逃生：failed 不收层时点删除→api 删除派发+收层+草稿零复活', async () => {
    // [W12-E2 02b] 首写失败注入=执行刻 workspace 陈旧（恢复装配后删除可执行）；
    // 删除唯一路由=annotation-delete topic（真实库行移除）；apiDelete 作旧正向零调用哨兵
    const paperId = 'p-sbs-n1'
    const a = insertRealSbsAnno(paperId)
    seedTab(paperId, a)
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    sbsWorkspaceRef.current = 'stale'
    const setEditingSpy = renderPopups(a)
    typeInto(textarea(), '逃生稿')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
      for (let i = 0; i < 12; i++) await Promise.resolve()
    })
    sbsWorkspaceRef.current = 'default'
    expect(savedFlag()?.textContent).toBe('保存失败')
    act(() => {
      buttonByLabel('删除').click()
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
      for (let i = 0; i < 12; i++) await Promise.resolve()
    })
    expect(mocks.apiDelete).not.toHaveBeenCalled()
    expect(repos.annotations.findById(a.id)).toBeNull()
    expect(setEditingSpy).toHaveBeenCalledWith(null)
    expect(host!.querySelector('[data-testid="annotation-editor"]')).toBeNull()
    expect(takeAnnotationDraft(a.id)).toBeNull()
    confirmSpy.mockRestore()
  })

  it('切目标 fire-first：failed 态点他条标注→注册表承接立存第二发+菜单即开', async () => {
    // [W12-E2 02b] 首写失败注入=执行刻 workspace 陈旧；fire-first 承接写恢复装配
    // 后真实落库（comment 普通写唯一路由=topic 正向）
    const paperId = 'p-sbs-l1'
    const a = insertRealSbsAnno(paperId)
    const b = repos.annotations.insert(paperId, {
      page: 0, kind: 'highlight', color: 'yellow', quoteText: '第二条引文',
      prefixText: '', suffixText: '', startOffset: 2, endOffset: 6,
      rects: [{ page: 0, x: 0.4, y: 0.3, w: 0.2, h: 0.04 }], comment: ''
    })
    seedTab(paperId, a, [a, b])
    sbsWorkspaceRef.current = 'stale'
    act(() => {
      root!.render(<AnnotationLayer annotations={[a, b]} page={0} pageRoot={null} onChanged={vi.fn()} />)
    })
    const rects = (): HTMLElement[] =>
      [...host!.querySelectorAll('[data-testid="annotation-rect"]')] as HTMLElement[]
    act(() => {
      rects()[0]!.click()
    })
    act(() => {
      buttonByLabel('添加笔记').click()
    })
    typeInto(textarea(), '切目标稿')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
      for (let i = 0; i < 12; i++) await Promise.resolve()
    })
    sbsWorkspaceRef.current = 'default'
    expect(savedFlag()?.textContent).toBe('保存失败')
    // [B4-A R1 迁移·async 调用] fire-first 句柄经 per-tab lane 入链——提交在微任务
    await act(async () => {
      rects()[1]!.click()
      await vi.advanceTimersByTimeAsync(0)
      for (let i = 0; i < 12; i++) await Promise.resolve()
    })
    expect([...new Set(sbsSubmitIds)]).toHaveLength(2)
    expect(repos.annotations.findById(a.id)?.comment).toBe('切目标稿')
    expect(mocks.apiUpdate).not.toHaveBeenCalled()
    expect(host!.querySelector('[data-testid="annotation-editor"]')).toBeNull()
    expect(host!.querySelector('[data-testid="annotation-menu"]')).not.toBeNull()
  })
})
