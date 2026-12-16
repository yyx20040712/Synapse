// @vitest-environment jsdom
/**
 * [F-VISFB-15] AnnotationPopups busy 等待复判+删除失败补偿测试（新建，
 * always-active；自 annotation-draft-flush.test.tsx 拆出 2026-10-17——该件超
 * ESLint max-lines 500〔tests 豁免 override 只盖 .test.ts 不盖 .tsx〕，拆件
 * 先例=annotation-popups-autosave 自 annotation-editor-ux 拆出同因）。
 *
 * 锁链（票面②busy 清单 1-4+③W-1 正身）——[W12-E2 02b] 观察面迁移：批注正向写
 * 唯一路由=W1 正向 topic 命令（annotation-comment-save/annotation-delete），删除
 * 旧普通 IPC＋push 分支已删——统一真桥世界（setupW4IsolationFixture＋桥 submit
 * 观测包装＋真实 store/DB），api.reader.update/delete 作旧正向零调用哨兵：
 * - ② R2 值双证：autosave/raw 同值写不短路——重复提交到达桥，main 侧同值折叠
 *   no_change（零 SQL 写、零新单元），回显取权威通道实读行；
 * - ② 删除在途×失败：注释写经篇链排队等删除 settle 后复判存活→真实写落库（值
 *   落库非错像；删除失败注入=执行刻 workspace 装配陈旧——严格条件写拒绝，
 *   workspace-stale 真实失败路）；删除在途×成功：复判已死→零写返回 false
 *   （墓碑判废——不复活）；
 * - ② quit/切目标 flush 撞 busy（句柄消费形态）：等待 settle→重发真实写→句柄
 *   真实终态（stillDirty 判定真实——丢稿级面）；
 * - ③ 删除失败：出表前快照回填（恢复面不丢→重挂载恢复可重试；失败注入=
 *   workspace-stale）；删除成功：零回填（现状语义——墓碑拒入双保险）。
 * 真 busy 接线宿主（useState 持 busy/editing/menu——setBusy/setEditing 回灌
 * 重渲染，对齐 annotation-popups-autosave 的 mountPopupsRace 形）。模块态
 * 隔离：草稿注册表/收口表逐用例经夹具 reset；标注行=真实 DB 行（id 由 repo
 * 生成——store 行与冻结载荷同对象）。
 */
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import type { Annotation, AnnotationRect } from '../../../src/shared/models/annotation'
import { AnnotationPopups, type PopupTarget } from '../../../src/renderer/features/reader/view/AnnotationPopups'
import { AnnotationEditor } from '../../../src/renderer/features/reader/view/AnnotationEditor'
import {
  allDraftFlushHandles,
  saveAnnotationDraft,
  takeAnnotationDraft
} from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import { enqueueTabTask } from '../../../src/renderer/shared/tab-write-lane'
import type * as annotationPopupsActionsModule from '../../../src/renderer/features/reader/interact/annotation-popups-actions'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { resetRetainedTopicAnnotationDeletesForTests } from '../../../src/renderer/shared/history/topic-annotation-delete-client'
import { setupW4IsolationFixture, teardownW4IsolationFixture, db, repos, type W4SubmitGate } from '../../utils/w4-isolation-fixture'
import { seedPaper } from '../../utils/lineage-history-db'

const mocks = vi.hoisted(() => ({
  // [W12-E2 02b] 旧普通正向写零调用哨兵（topic 路径不触 update/delete IPC）
  apiUpdate: vi.fn(),
  apiDelete: vi.fn(),
  popupActions: undefined as unknown
}))
makeApiStub({
  reader: { updateAnnotation: mocks.apiUpdate, deleteAnnotation: mocks.apiDelete }
})

vi.mock('../../../src/renderer/features/reader/interact/annotation-popups-actions', async (importOriginal) => {
  const real = await importOriginal<typeof annotationPopupsActionsModule>()
  return {
    useAnnotationPopupActions: (...args: Parameters<typeof real.useAnnotationPopupActions>) => {
      const actions = real.useAnnotationPopupActions(...args)
      mocks.popupActions = actions
      return actions
    }
  }
})

const RECT: AnnotationRect = { page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }

let root: Root | null = null
let host: HTMLDivElement | null = null

// [W12-E2 02b] 统一真桥世界旋钮＋桥 submit 观测（到达≠结算两种等待）
const workspaceRef = { current: 'default' }
let submitIds: number[] = []
let submitCommands: string[] = []
let contentLog: string[] = []
let statusLog: string[] = []
let settledSubmits = 0
let running = 0
let submitPeak = 0
let failIds = new Set<number>()
let holdGate: W4SubmitGate | null = null
let gateArmed = false
const armGate = (): void => { gateArmed = true }
/** 释放门控：resolve 后被扣提交的装配判在下一微任务——同步置 stale 可令其拒绝 */
const releaseGate = (): void => { holdGate?.release(); holdGate = null; gateArmed = false }

const drain = async (turns = 40): Promise<void> => { for (let i = 0; i < turns; i++) await Promise.resolve() }
/** 等待第 n 笔提交到达桥（有界自旋——提交到达即同步入 wrapper 计数） */
const waitForSubmits = async (n: number): Promise<void> => {
  for (let i = 0; i < 5000 && submitIds.length < n; i++) await Promise.resolve()
  await drain(200)
}
/** 等待前 n 笔提交全部结算（回执应用完成） */
const waitForSettles = async (n: number): Promise<void> => {
  for (let i = 0; i < 5000 && settledSubmits < n; i++) await Promise.resolve()
  await drain(200)
}
/** 只等计数到位、不排空续链（失败注入后须先恢复装配再放行后续提交的时序锚） */
const waitForSettlesExact = async (n: number): Promise<void> => {
  for (let i = 0; i < 5000 && settledSubmits < n; i++) await Promise.resolve()
}
const idle = (): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS); await drain() })

/** 真实 DB 行（id 由 repo 生成——store 行/冻结载荷均持同一行对象） */
const insertRealRow = (comment = ''): Annotation => {
  const pid = 'paper-1'
  if (dbPaperExists(pid) === false) seedPaper(db!, pid)
  return repos!.annotations.insert(pid, {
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
function dbPaperExists(id: string): boolean {
  return (db?.prepare('SELECT id FROM papers WHERE id = ?').get(id)) !== undefined
}
/** 篇 → 标注集 → tab 实例（dispatchCommentSave fail-closed 需 instanceId） */
const seedStore = (a: Annotation): void => useReaderStore.setState({
  tabs: { [a.paperId]: makeTab(a.paperId, { annotations: [a], instanceId: `i-${a.id}` }) },
  order: [a.paperId], activeId: a.paperId
})

beforeEach(() => {
  vi.useFakeTimers()
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  mocks.apiUpdate.mockReset()
  mocks.apiDelete.mockReset()
  mocks.popupActions = undefined
  submitIds = []; submitCommands = []; contentLog = []; statusLog = []
  settledSubmits = 0; running = 0; submitPeak = 0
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
  // 桥 submit 观测包装：到达（id/命令/注释值/终态）与结算（finally 计数）分记
  const bridge = window.apiHistoryIsolation!
  const real = bridge.submit.bind(bridge)
  bridge.submit = async (req) => {
    submitIds.push(req.request.requestId)
    const unit = (req.request as { unit?: { command?: string; forward?: { after?: { comment?: string } } } }).unit
    submitCommands.push(unit?.command ?? '')
    if (unit?.command === 'annotation-comment-save') contentLog.push(unit.forward?.after?.comment ?? '')
    submitPeak = Math.max(submitPeak, ++running)
    try {
      const res = await real(req)
      statusLog.push(((res as { data?: { status?: string } }).data?.status) ?? '')
      return res
    } finally {
      running -= 1
      settledSubmits += 1
    }
  }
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
  workspaceRef.current = 'default'
  resetRetainedTopicAnnotationDeletesForTests()
  teardownW4IsolationFixture()
})

/** textarea 输入（native setter + input 事件——annotation-editor-ux 同款） */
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
): void {
  const onCancel = vi.fn()
  // [B4-A 回炉 R5 fixture migration] 裸写体端口必选：夹具写体本就不入链，同一桩兼作裸通道
  act(() => {
    root!.render(
      <AnnotationEditor
        annotation={annotation}
        rect={RECT}
        busy={props.busy ?? false}
        onCancel={onCancel}
        onDelete={props.onDelete ?? vi.fn()}
        onAutosave={vi.fn(() => Promise.resolve(true))}
        onAutosaveRaw={vi.fn(() => Promise.resolve(true))}
      />
    )
  })
}

/** 真 busy 接线宿主：useState 持 busy/editing/menu——setBusy/setEditing 回灌重渲染 */
function LivePopups(props: { annotation: Annotation }): JSX.Element {
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<PopupTarget | null>({ annotation: props.annotation, rect: RECT })
  const [menu, setMenu] = useState<PopupTarget | null>(null)
  return (
    <AnnotationPopups
      menu={menu}
      editing={editing}
      busy={busy}
      setMenu={setMenu}
      setEditing={setEditing}
      setBusy={setBusy}
      onChanged={vi.fn()}
    />
  )
}

/** 菜单态宿主（③删除补偿——注册表条目在场=编辑器未挂载形） */
function LiveMenu(props: { annotation: Annotation }): JSX.Element {
  const [busy, setBusy] = useState(false)
  const [menu, setMenu] = useState<PopupTarget | null>({ annotation: props.annotation, rect: RECT })
  return (
    <AnnotationPopups
      menu={menu}
      editing={null}
      busy={busy}
      setMenu={setMenu}
      setEditing={vi.fn()}
      setBusy={setBusy}
      onChanged={vi.fn()}
    />
  )
}

/** 菜单删除钮（menu 容器内定位——静态编辑器宿主下菜单/编辑器双删除钮并存） */
function menuDeleteButton(): HTMLButtonElement {
  const menu = host!.querySelector('[data-testid="annotation-menu"]')
  const btn = [...(menu?.querySelectorAll('button') ?? [])].find((b) => b.textContent === '删除')
  expect(btn, '菜单删除钮存在').toBeDefined()
  return btn as HTMLButtonElement
}

/**
 * [回炉 R4] 菜单 live+编辑器静态宿主：删除经菜单发起、closeEditing 走 noop——
 * 删除成功后编辑器不随层收起（终态可观测面：等待者返 false→'保存失败'态）
 */
function LiveMenuWithEditor(props: { annotation: Annotation }): JSX.Element {
  const [busy, setBusy] = useState(false)
  const [menu, setMenu] = useState<PopupTarget | null>({ annotation: props.annotation, rect: RECT })
  return (
    <AnnotationPopups
      menu={menu}
      editing={{ annotation: props.annotation, rect: RECT }}
      busy={busy}
      setMenu={setMenu}
      setEditing={vi.fn()}
      setBusy={setBusy}
      onChanged={vi.fn()}
    />
  )
}

describe('F-VISFB-15 ② busy 等待复判 + ③ 删除失败补偿 —— AnnotationPopups', () => {
  it('[R2] lastPersisted 命中但 store 现值≠请求值：autosave/raw 同值写不短路', async () => {
    const a = insertRealRow()
    seedStore(a)
    act(() => {
      root!.render(<LivePopups annotation={a} />)
    })
    const actions = mocks.popupActions as ReturnType<typeof annotationPopupsActionsModule.useAnnotationPopupActions>
    expect(actions).toBeDefined()
    typeInto(textarea(), 'v')
    await idle()
    await waitForSettles(1)
    // 首写：comment-save 正向提交真实落库（旧 update IPC 零调用）
    expect(submitIds).toHaveLength(1)
    expect(submitCommands).toEqual(['annotation-comment-save'])
    expect(contentLog).toEqual(['v'])
    expect(repos.annotations.findById(a.id)).toMatchObject({ comment: 'v' })
    expect(savedFlag()?.textContent).toBe('已保存')
    // raw 同值写不短路：提交照发，main 侧同值折叠 no_change（零 SQL 写、零新单元）
    const rawFlight = enqueueTabTask(a.paperId, () => actions.autosaveCommentRaw(a, 'v'))
    await waitForSettles(2)
    await rawFlight
    expect(submitIds).toHaveLength(2)
    expect(contentLog).toEqual(['v', 'v'])
    expect(statusLog[1]).toBe('no_change')
    expect(repos.annotations.findById(a.id)).toMatchObject({ comment: 'v' })
    expect(savedFlag()?.textContent).toBe('已保存')
    expect(mocks.apiUpdate).not.toHaveBeenCalled()
    expect(mocks.apiDelete).not.toHaveBeenCalled()
  })

  it('②busy-2 删除在途×失败：autosave 等待 settle 后复判存活→真实写（值落库非 believing-saved）', async () => {
    const a = insertRealRow()
    seedStore(a)
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    armGate()
    act(() => {
      root!.render(<LivePopups annotation={a} />)
    })
    typeInto(textarea(), 'y')
    act(() => {
      buttonByLabel('删除').click()
    })
    // 删除提交到达桥并被门扣住（busy=删除链任务在途）
    await waitForSubmits(1)
    expect(submitCommands).toEqual(['annotation-delete'])
    // 注释写在删除在途期派发——入篇链排队（零提交）
    await idle()
    expect(submitIds).toHaveLength(1)
    expect(contentLog).toEqual([])
    // 删除执行刻装配陈旧=真实业务失败（严格条件写拒绝 workspace-stale）；
    // 注释写装配前恢复——复判存活后真实落库走现行装配
    workspaceRef.current = 'stale'
    releaseGate()
    await waitForSettlesExact(1)
    workspaceRef.current = 'default'
    await waitForSettles(2)
    expect(submitCommands).toEqual(['annotation-delete', 'annotation-comment-save'])
    expect(contentLog).toEqual(['y'])
    expect(repos.annotations.findById(a.id)).toMatchObject({ comment: 'y' })
    expect(savedFlag()?.textContent).toBe('已保存')
    expect(submitPeak).toBe(1)
    expect(mocks.apiDelete).not.toHaveBeenCalled()
    expect(mocks.apiUpdate).not.toHaveBeenCalled()
    confirmSpy.mockRestore()
  })

  it('②busy-A6 删除在途×成功：autosave 等待 settle 后复判存活→零写返回 false（不复活）', async () => {
    const a = insertRealRow()
    seedStore(a)
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    armGate()
    act(() => {
      root!.render(<LiveMenuWithEditor annotation={a} />)
    })
    typeInto(textarea(), 'w')
    act(() => {
      menuDeleteButton().click()
    })
    await waitForSubmits(1)
    // 注释写在删除在途期派发——排队（零提交）
    await idle()
    expect(submitIds).toHaveLength(1)
    expect(contentLog).toEqual([])
    // 删除 committed→墓碑→排队注释写判废（cancelPrepared 零提交）
    releaseGate()
    await waitForSettles(1)
    await drain(200)
    expect(submitIds).toHaveLength(1)
    expect(submitCommands).toEqual(['annotation-delete'])
    expect(repos.annotations.findById(a.id)).toBeNull()
    expect(useReaderStore.getState().tabs[a.paperId]?.annotations.some((x) => x.id === a.id)).toBe(false)
    // [回炉 R4] 终态断言：等待者返 false→编辑器 '保存失败' 态（m1 乐观 true
    // 变异下此格转 '已保存'——必须红）
    expect(savedFlag()?.textContent).toBe('保存失败')
    expect(mocks.apiDelete).not.toHaveBeenCalled()
    expect(mocks.apiUpdate).not.toHaveBeenCalled()
    confirmSpy.mockRestore()
  })

  it('②busy-3/4 flush 撞 busy（quit·切目标句柄消费形态）：等待 settle→真实写→句柄真实终态', async () => {
    const a = insertRealRow()
    seedStore(a)
    armGate()
    act(() => {
      root!.render(<LivePopups annotation={a} />)
    })
    typeInto(textarea(), 'z')
    // 首写提交被门扣住（busy 在途）
    await idle()
    await waitForSubmits(1)
    let flushState: string | undefined
    const flushed = (async () => {
      const handles = allDraftFlushHandles()
      flushState = (await handles[0]!()) as string
    })()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    await drain(40)
    // flush 未 settle（等待 busy——旧代码此格即乐观终态 'saved'=stillDirty 失真→丢稿级）
    expect(flushState).toBeUndefined()
    expect(submitIds).toHaveLength(1)
    expect(submitCommands).toEqual(['annotation-comment-save'])
    // 首写执行刻装配陈旧=真实失败；flush 重发前恢复——重发真实写落库
    workspaceRef.current = 'stale'
    releaseGate()
    await waitForSettlesExact(1)
    workspaceRef.current = 'default'
    await waitForSettles(2)
    await flushed
    // settle→真实写→真实终态 saved（仅真实落库后）
    expect(flushState).toBe('saved')
    expect(submitCommands).toEqual(['annotation-comment-save', 'annotation-comment-save'])
    expect(contentLog).toEqual(['z', 'z'])
    expect(repos.annotations.findById(a.id)).toMatchObject({ comment: 'z' })
    expect(mocks.apiUpdate).not.toHaveBeenCalled()
  })

  it('③删除失败补偿：出表前快照回填（恢复面不丢）→重挂载恢复可重试', async () => {
    const a = insertRealRow()
    seedStore(a)
    saveAnnotationDraft(a.id, '残留恢复', true)
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    // 删除执行刻装配陈旧=真实失败（workspace-stale——墓碑未打路径）
    workspaceRef.current = 'stale'
    act(() => {
      root!.render(<LiveMenu annotation={a} />)
    })
    act(() => {
      buttonByLabel('删除').click()
    })
    await waitForSettles(1)
    expect(submitIds).toHaveLength(1)
    expect(submitCommands).toEqual(['annotation-delete'])
    // 失败回填：快照恢复入表（墓碑未打路径）——take 出表校验后回表续挂载链
    expect(takeAnnotationDraft(a.id)).toEqual({ comment: '残留恢复', failed: true })
    expect(repos.annotations.findById(a.id)).not.toBeNull()
    saveAnnotationDraft(a.id, '残留恢复', true)
    // 重挂载恢复链：编辑器挂载消费条目→failed 态可重试
    act(() => {
      root!.render(<div />)
    })
    renderEditor(a)
    expect(textarea().value).toBe('残留恢复')
    expect(savedFlag()?.textContent).toBe('保存失败')
    expect(mocks.apiDelete).not.toHaveBeenCalled()
    confirmSpy.mockRestore()
  })

  it('③删除成功：零回填（现状语义——墓碑拒入双保险）', async () => {
    const a = insertRealRow()
    seedStore(a)
    saveAnnotationDraft(a.id, '成功不留', false)
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    act(() => {
      root!.render(<LiveMenu annotation={a} />)
    })
    act(() => {
      buttonByLabel('删除').click()
    })
    await waitForSettles(1)
    expect(submitCommands).toEqual(['annotation-delete'])
    expect(repos.annotations.findById(a.id)).toBeNull()
    expect(useReaderStore.getState().tabs[a.paperId]?.annotations.some((x) => x.id === a.id)).toBe(false)
    expect(takeAnnotationDraft(a.id)).toBeNull()
    expect(mocks.apiDelete).not.toHaveBeenCalled()
    confirmSpy.mockRestore()
  })
})
