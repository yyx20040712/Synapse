// @vitest-environment jsdom
/**
 * [F-A11] AnnotationPopups 自动保存接线面测试（自 annotation-editor-ux.test.tsx
 * 拆出 2026-09-09 门二轮——该件超 ESLint max-lines 500；本件锁接线行为）。
 *
 * 锁——[W12-E2 02b] 合同迁移：自动保存唯一路由=annotation-comment-save topic
 * 正向提交（每次真实变更恰一笔、重复同值由 main 折叠 no_change 零新项、blur
 * 分界按实际保存立存），不另记操作栈（B8 记账退役——旧 pushUndo 会话合并分型
 * 退役）；delete 冻结删除前完整行（载荷断言迁桥提交单元面）；busy 仍零并发、
 * 失败实字（workspace-stale 真实失败路）/可重试、回显写 store 原 tab。统一真桥
 * 世界（真实 coordinator＋reader adapter＋真实 DB 行）；api.reader.update/delete
 * 作旧正向零调用哨兵。React act 环境对齐 annotation-layer.test.tsx；输入模拟对齐
 * lineage-tag-edit。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Annotation, AnnotationRect } from '../../../src/shared/models/annotation'
import { makeApiStub, toastSpy } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import { AnnotationPopups } from '../../../src/renderer/features/reader/view/AnnotationPopups'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { clearStack } from '../../../src/renderer/features/reader/state/annotation-undo'
import { setupW4IsolationFixture, teardownW4IsolationFixture, db, repos, type W4SubmitGate } from '../../utils/w4-isolation-fixture'
import { seedPaper } from '../../utils/lineage-history-db'

const mocks = vi.hoisted(() => ({
  // [W12-E2 02b] 旧普通正向写零调用哨兵（topic 路径不触 update/delete IPC）
  apiUpdate: vi.fn(),
  apiDelete: vi.fn()
}))
makeApiStub({ reader: { updateAnnotation: mocks.apiUpdate, deleteAnnotation: mocks.apiDelete } })

/** 完整形态最小标注（comment 可覆写——终值断言用） */
const RECT: AnnotationRect = { page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }
const P = 'paper-1'

// [W12-E2 02b] 统一真桥世界旋钮＋桥 submit 观测（到达/结算/终态/删除载荷分记）
const workspaceRef = { current: 'default' }
let submitIds: number[] = []
let contentLog: string[] = []
let statusLog: string[] = []
let deleteRowLog: string[] = []
let settledSubmits = 0
let failIds = new Set<number>()
let holdGate: W4SubmitGate | null = null
let gateArmed = false
const armGate = (): void => { gateArmed = true }
const releaseGate = (): void => { holdGate?.release(); holdGate = null; gateArmed = false }
const drain = async (turns = 40): Promise<void> => { for (let i = 0; i < turns; i++) await Promise.resolve() }
const waitForSettles = async (n: number): Promise<void> => {
  for (let i = 0; i < 5000 && settledSubmits < n; i++) await Promise.resolve()
  await drain(200)
}
const idle = (): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS); await drain() })

/** 真实 DB 行（id 由 repo 生成——store 行/冻结载荷均持同一行对象） */
const insertRealRow = (comment = ''): Annotation => {
  if (db.prepare('SELECT id FROM papers WHERE id = ?').get(P) === undefined) seedPaper(db, P)
  return repos.annotations.insert(P, {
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
/** 篇 → 标注集 → tab 实例（dispatchCommentSave fail-closed 需 instanceId） */
const seedStore = (a: Annotation): void => useReaderStore.setState({
  tabs: { [P]: makeTab(P, { annotations: [a], instanceId: `i-${a.id}` }) },
  order: [P], activeId: P
})

let root: Root | null = null
let host: HTMLDivElement | null = null

beforeEach(() => {
  vi.useFakeTimers()
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  clearStack(P)
  submitIds = []; contentLog = []; statusLog = []; deleteRowLog = []; settledSubmits = 0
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
    const unit = (req.request as { unit?: { command?: string; forward?: { after?: { comment?: string }, annotation?: { comment?: string } } } }).unit
    if (unit?.command === 'annotation-comment-save') contentLog.push(unit.forward?.after?.comment ?? '')
    if (unit?.command === 'annotation-delete') deleteRowLog.push(unit.forward?.annotation?.comment ?? '')
    try {
      const res = await real(req)
      statusLog.push(((res as { data?: { status?: string } }).data?.status) ?? '')
      return res
    } finally {
      settledSubmits += 1
    }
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

/** textarea 输入（lineage-tag-edit 同款：native setter + input 事件） */
function typeInto(el: HTMLTextAreaElement, text: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
  act(() => {
    setter?.call(el, text)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function savedFlag(): Element | null {
  return host!.querySelector('[data-testid="annotation-saved-flag"]')
}

function storeRow(id: string): Annotation | undefined {
  return useReaderStore.getState().tabs[P]?.annotations.find((x) => x.id === id)
}

describe('F-A11 接线 —— AnnotationPopups 自动保存（静默变体）', () => {
  it('成功链：每次真实变更恰一 comment-save、回显写 store 原 tab、不收层、标记已保存', async () => {
    const a = insertRealRow()
    seedStore(a)
    const setEditing = vi.fn()
    act(() => {
      root!.render(
        <AnnotationPopups
          menu={null}
          editing={{ annotation: a, rect: RECT }}
          busy={false}
          setMenu={vi.fn()}
          setEditing={setEditing}
          setBusy={vi.fn()}
          onChanged={vi.fn()}
        />
      )
    })
    const ta = host!.querySelector('textarea') as HTMLTextAreaElement
    expect(ta).not.toBeNull()
    typeInto(ta, '笔记一')
    await idle()
    await waitForSettles(1)
    expect(contentLog).toEqual(['笔记一'])
    expect(storeRow(a.id)?.comment).toBe('笔记一') // 回显写原 tab（store 按 paperId/id 寻址）
    expect(useReaderStore.getState().tabs[P]?.dirty).toBe(false)
    expect(setEditing).not.toHaveBeenCalled()
    expect(host!.querySelector('[data-testid="annotation-editor"]')).not.toBeNull()
    expect(savedFlag()?.textContent).toBe('已保存')
    typeInto(ta, '笔记一续')
    await idle()
    await waitForSettles(2)
    expect(contentLog).toEqual(['笔记一', '笔记一续']) // 每次真实变更恰一笔（旧合并语义随 B8 记账退役）
    expect(setEditing).not.toHaveBeenCalled()
    expect(mocks.apiUpdate).not.toHaveBeenCalled()
  })

  it('[B4-A R1 §4.2 迁移] blur 分界按实际保存：blur 立存收口同值折叠 no_change，续写恰一笔新提交', async () => {
    const a = insertRealRow()
    seedStore(a)
    const setEditing = vi.fn()
    act(() => {
      root!.render(
        <AnnotationPopups
          menu={null}
          editing={{ annotation: a, rect: RECT }}
          busy={false}
          setMenu={vi.fn()}
          setEditing={setEditing}
          setBusy={vi.fn()}
          onChanged={vi.fn()}
        />
      )
    })
    const ta = host!.querySelector('textarea') as HTMLTextAreaElement
    typeInto(ta, '一')
    await idle()
    await waitForSettles(1)
    typeInto(ta, '一续')
    await idle()
    await waitForSettles(2)
    expect(contentLog).toEqual(['一', '一续'])
    // blur（同步关闭单元+立存收口）——结束值已在库=同值折叠 no_change（零 SQL 零新单元）
    await act(async () => {
      ta.blur()
      await vi.advanceTimersByTimeAsync(0)
    })
    await waitForSettles(3)
    expect(statusLog[2]).toBe('no_change')
    expect(contentLog).toEqual(['一', '一续', '一续'])
    // 会话二：续写恰一笔新提交落库（旧 pushUndo 会话分型随 B8 记账退役）
    typeInto(ta, '二')
    await idle()
    await waitForSettles(4)
    expect(contentLog).toEqual(['一', '一续', '一续', '二'])
    expect(storeRow(a.id)?.comment).toBe('二')
    expect(setEditing).not.toHaveBeenCalled()
  })

  it('[B4-A R1 §4.2 迁移] delete 载荷=删除前的标注现值（含本编辑会话已落库批注）——桥提交单元面断言', async () => {
    const a = insertRealRow()
    seedStore(a)
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    try {
      act(() => {
        root!.render(
          <AnnotationPopups
            menu={null}
            editing={{ annotation: a, rect: RECT }}
            busy={false}
            setMenu={vi.fn()}
            setEditing={vi.fn()}
            setBusy={vi.fn()}
            onChanged={vi.fn()}
          />
        )
      })
      const ta = host!.querySelector('textarea') as HTMLTextAreaElement
      typeInto(ta, '本会话批注')
      await idle()
      await waitForSettles(1)
      expect(savedFlag()?.textContent).toBe('已保存')
      const del = host!.querySelector<HTMLButtonElement>('button[title="删除"]')!
      await act(async () => {
        del.click()
        await vi.advanceTimersByTimeAsync(0)
      })
      await waitForSettles(2)
      // delete 冻结整行=删除前现值（store 回显已含本会话批注——undo 重建不丢语义由
      // W1 单元载荷承载：B8 delete push 分支退役）
      expect(deleteRowLog).toEqual(['本会话批注'])
      expect(repos.annotations.findById(a.id)).toBeNull()
      expect(storeRow(a.id)).toBeUndefined()
    } finally {
      confirmSpy.mockRestore()
    }
  })

  it('失败链：真实失败（workspace-stale）→ markTabDirty+toast 实字、编辑器在场、「保存失败」', async () => {
    const a = insertRealRow()
    seedStore(a)
    const setEditing = vi.fn()
    workspaceRef.current = 'stale' // 执行刻装配陈旧=严格条件写拒绝（真实失败路）
    act(() => {
      root!.render(
        <AnnotationPopups
          menu={null}
          editing={{ annotation: a, rect: RECT }}
          busy={false}
          setMenu={vi.fn()}
          setEditing={setEditing}
          setBusy={vi.fn()}
          onChanged={vi.fn()}
        />
      )
    })
    typeInto(host!.querySelector('textarea') as HTMLTextAreaElement, 'x')
    await idle()
    await waitForSettles(1)
    expect(useReaderStore.getState().tabs[P]?.dirty).toBe(true)
    expect(toastSpy).toHaveBeenCalledWith('标注保存失败（workspace-stale）', 'error')
    expect(setEditing).not.toHaveBeenCalled()
    expect(host!.querySelector('[data-testid="annotation-editor"]')).not.toBeNull()
    expect(savedFlag()?.textContent).toBe('保存失败')
  })

  /** W-A 竞态用挂载器：setBusy/setEditing 回灌 props 重渲染（模拟宿主 state 往返） */
  async function mountPopupsRace(a: Annotation): Promise<{ setEditingSpy: ReturnType<typeof vi.fn> }> {
    const props: Parameters<typeof AnnotationPopups>[0] = {
      menu: null,
      editing: { annotation: a, rect: RECT },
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

  it('W-A 竞态（正向）：autosave 在途置 busy → 局部保存入口不在场、零并发写', async () => {
    const a = insertRealRow()
    seedStore(a)
    await mountPopupsRace(a)
    armGate()
    const ta = host!.querySelector('textarea') as HTMLTextAreaElement
    typeInto(ta, '自动值')
    await idle()
    await drain(200)
    expect(submitIds).toHaveLength(1) // 提交在途（门扣住）
    expect(host!.querySelector('[data-testid="annotation-editor-save"]')).toBeNull()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
    })
    expect(submitIds).toHaveLength(1) // busy 在途零并发写（lane 排队不叠发）
    releaseGate()
    await waitForSettles(1)
    expect(contentLog).toEqual(['自动值'])
    expect(storeRow(a.id)?.comment).toBe('自动值')
    expect(host!.querySelector('[data-testid="annotation-editor"]')).not.toBeNull()
    expect(savedFlag()?.textContent).toBe('已保存')
  })

  it('W-A 竞态（反向）：idle 写在途 busy → 后续 idle 定时零并发', async () => {
    const a = insertRealRow()
    seedStore(a)
    await mountPopupsRace(a)
    armGate()
    const ta = host!.querySelector('textarea') as HTMLTextAreaElement
    typeInto(ta, '在途值')
    await idle()
    await drain(200)
    expect(submitIds).toHaveLength(1)
    expect(host!.querySelector('[data-testid="annotation-editor-save"]')).toBeNull()
    // 写链在途期间，再次防抖到期也被 busy 挡，不并发写（lane 排队零第二提交）。
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
    })
    expect(submitIds).toHaveLength(1)
    releaseGate()
    await waitForSettles(1)
    expect(contentLog).toEqual(['在途值'])
    expect(storeRow(a.id)?.comment).toBe('在途值')
    expect(host!.querySelector('[data-testid="annotation-editor"]')).not.toBeNull()
  })

})
