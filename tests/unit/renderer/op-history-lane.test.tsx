// @vitest-environment jsdom
/**
 * [B4-A 回炉三 A → 回归] 操作层 history 写的链位：命令起步即入链占位（§4.3 链序=
 * 起步时已在链的任务 → 预 flush（裸写体，任务体内）→ history 写 → 其后入链的新单元/
 * 操作；§2.5 #13/#14/#16b）。
 *
 * 回炉二探针序列转正。旧实现预 flush→laneDrain 之后才入链反向写，等待窗内入链的
 * 同标注新写抢占链位、先落库后被反向写覆盖——库=旧值而 store=新值。
 * 红绿归属（仓外 b4a-rework3，文件名=日志）：
 * - 对改动前树红 6 例（22-final-red-vs-prechange.log）：同实体、S1、S2、值捕获时点、
 *   跨层、非命令目标 tab；
 * - 对 cut1-no-guard（已落「入链复合任务+裸预 flush」、未加两段连带）红 4 例
 *   （23-final-red-vs-cut1-no-guard.log）：S1、S2、值捕获时点、跨层；
 * - 对「关闭操作层等值抑制」变异红 1 例（16-mut-m1-no-raw-suppress.log）：等值普通写不叠发；
 * - 两棵较早树上均绿（既有面不变，作回归锁定）：窗内无新输入、预 flush 失败。
 * 锁定行为：
 * - 同实体：窗内入链的 A 新写排在操作层反向写之后落库，库=新值；
 * - 批注宿主真实适配链（AnnotationPopups→reader.store.undo 生产路径）：
 *   · S1 窗内同标注输入并 blur：终态库=新值、显示=新值、零回写（操作层恢复时不
 *     覆盖窗内新输入——编辑序号判据，文本层 R5「命令起步后显示值未变才采纳反向值」同构）；
 *   · S2 窗内同标注输入未 blur：显示值保留，空闲后落库；该输入成为可撤的文本单元；
 *   · 值捕获时点=命令起步：起步时的待写值经裸预 flush 在链位内先于反向写落库；
 *     窗内更新的输入不并入预 flush，落在反向写之后；
 *   · 等值普通写不叠发：命令在途期间的同值普通写（切目标 fire-first flush）不入链；
 *   · 预 flush 失败（§2.5 #14）：反向写零调用、两栈不动、reason=write-failed；失败写
 *     保留（dirty 旗标），定稿重试可成功；
 *   · 跨层：操作层 undo 起步→窗内同标注文本层 undo——文本层命令在过期代际上起步
 *     即中止（不预 flush、不反向写；§3 操作层行）；
 * - 非命令目标 tab 的挂载控制器不并入预 flush（裸写体由调用方链位承载）。
 * [W12-E2 02b 迁移] 正向写唯一路由=topic：真桥世界（setupTopicWorld——真实库/
 * 协调器/七方法桥）＋tab 实例＋openReaderOpHistory 开户；写序观察单源=桥 submit
 * 包装（annotation-comment-save 的 after.comment，同号核账重发去重）＋update 桩
 * （反向 strict 条件写，经真实 reader service 落库——条件写由全行指纹裁决）；
 * 「DB」=真实库行（repos.annotations.findById）。B8 记账退役落地面：普通编辑不再
 * 建立操作项——原「预 flush 建立被撤项」的操作项锚迁文本层（canUndoText）＋手工
 * pushUndo 条目承载操作层 undo 合同（跨层格）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { seedPaper } from '../../utils/lineage-history-db'
import { db, repos, setupTopicWorld, teardownW4IsolationFixture } from '../../utils/w4-isolation-fixture'
import { createReaderService } from '../../../src/main/services/reader.service'
import type { Annotation, AnnotationRect } from '../../../src/shared/models/annotation'

const mocks = vi.hoisted(() => ({ updateAnnotation: vi.fn(), deleteAnnotation: vi.fn() }))
makeApiStub({
  reader: { updateAnnotation: mocks.updateAnnotation, deleteAnnotation: mocks.deleteAnnotation }
})

import { flushAnnotationDraft } from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import { AnnotationPopups } from '../../../src/renderer/features/reader/view/AnnotationPopups'
import { undoTabOperations } from '../../../src/renderer/features/reader/state/reader-history-commands'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import {
  clearReaderOpHistory,
  clearStack,
  openReaderOpHistory,
  peekUndo,
  pushUndo,
  redoDepth,
  stackDepth
} from '../../../src/renderer/features/reader/state/annotation-undo'
import { canUndoText, clearAllTextHistory } from '../../../src/renderer/features/reader/state/reader-text-history'
import { resetReaderTextSharedHistoryForTests } from '../../../src/renderer/features/reader/state/reader-text-shared-history'
import { tabFlushError } from '../../../src/renderer/features/reader/state/reader-close-tab'
import { finalizeTab } from '../../../src/renderer/features/reader/state/reader-save-coordinator'
import { enqueueTabTask, laneDepth, laneDrain, resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'

const P = 'p-op-lane'
const Q = 'p-op-lane-other'
const WS = 'default'
const RECT: AnnotationRect = { page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }
const ANNO_INPUT = { page: 0, kind: 'highlight', color: 'yellow', quoteText: 'q', prefixText: '', suffixText: '', startOffset: 1, endOffset: 10, rects: [RECT] } as const

/** 微任务排空（async 链逐跳） */
async function turns(n = 30): Promise<void> {
  for (let i = 0; i < n; i++) await Promise.resolve()
}

let root: Root | null = null
let host: HTMLDivElement | null = null
let editing: { annotation: Annotation; rect: AnnotationRect } | null = null
let rowA: Annotation
let rowB: Annotation
let worldUp = false
/** 写序观察（单源）：正向=桥 submit 包装（after.comment）、反向=update 桩（comment） */
let order: string[] = []
/** 正向写失败旋钮：命中标签持续传输失败（同号核账重试同败=真失败） */
let failForwardTag: string | null = null
let worldService: ReturnType<typeof createReaderService>

const keyA = () => ({ paperId: P, kind: 'annotation-comment', annotationId: rowA.id }) as const

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  mocks.updateAnnotation.mockReset()
  mocks.deleteAnnotation.mockReset()
  setupTopicWorld()
  worldUp = true
  order = []
  seedPaper(db, P)
  seedPaper(db, Q)
  rowA = repos.annotations.insert(P, { ...ANNO_INPUT, rects: [...ANNO_INPUT.rects], comment: 'a' })
  rowB = repos.annotations.insert(P, { ...ANNO_INPUT, rects: [...ANNO_INPUT.rects], comment: '' })
  worldService = createReaderService({ repos, currentWorkspaceId: () => WS })
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  useReaderStore.setState({
    tabs: { [P]: makeTab(P, { annotations: [rowA, rowB], instanceId: 'tab-op' }) },
    order: [P],
    activeId: P
  })
  openReaderOpHistory(P)
  // 反向写桩：strict 条件写经真实 service 落库（expected 全行指纹裁决——桩不伪造成功）
  mocks.updateAnnotation.mockImplementation(async (req: Parameters<typeof worldService.updateAnnotation>[0]) => {
    order.push(req.annotation.comment)
    const data = await worldService.updateAnnotation(req)
    return { ok: true as const, data }
  })
  instrumentWrites()
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  editing = null
  document.body.innerHTML = ''
  vi.clearAllTimers()
  vi.useRealTimers()
  failForwardTag = null
  resetTabLanes()
  clearAllTextHistory()
  resetReaderTextSharedHistoryForTests()
  clearReaderOpHistory(P)
  clearReaderOpHistory(Q)
  clearStack(P)
  clearStack(Q)
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  if (worldUp) {
    worldUp = false
    teardownW4IsolationFixture()
  }
})

/** 写序观察包装：正向写（annotation-comment-save）到达计数后按旋钮挂起/失败。
 *  同号核账重发去重（模式 17：同一业务写只记一笔到达）。 */
function instrumentWrites(): void {
  const bridge = window.apiHistoryIsolation!
  const real = bridge.submit.bind(bridge)
  const seen = new Set<number>()
  bridge.submit = async (req) => {
    const body = req.request as {
      requestId: number
      unit?: { command?: string; forward?: { annotationId?: string; after?: { comment?: string } } }
    }
    if (body.unit?.command === 'annotation-comment-save') {
      const f = body.unit.forward
      const tag = `${f?.annotationId}=${f?.after?.comment ?? ''}`
      if (!seen.has(body.requestId)) {
        seen.add(body.requestId)
        order.push(f?.after?.comment ?? '')
      }
      if (failForwardTag !== null && tag === failForwardTag) throw new Error('transport down')
    }
    return real(req)
  }
}

function renderPopups(): void {
  act(() => {
    root!.render(
      <AnnotationPopups
        menu={null}
        editing={editing}
        busy={false}
        setMenu={() => undefined}
        setEditing={() => undefined}
        setBusy={() => undefined}
        onChanged={() => undefined}
      />
    )
  })
}

/** 挂真实批注编辑器（AnnotationPopups——文本控制器+popups-actions 适配链） */
function mountEditor(annotation: Annotation): void {
  editing = { annotation, rect: RECT }
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  renderPopups()
}

function textarea(): HTMLTextAreaElement {
  return host!.querySelector('textarea') as HTMLTextAreaElement
}

function typeInto(text: string): void {
  const el = textarea()
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
  act(() => {
    setter?.call(el, text)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

/** textarea 内 ctrl+z（文本层 undo；命令起步的同步段与首跳微任务留在 act 内） */
async function pressUndo(): Promise<void> {
  await act(async () => {
    textarea().dispatchEvent(
      new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })
    )
    for (let i = 0; i < 5; i++) await Promise.resolve()
  })
}

function blurEditor(): void {
  act(() => {
    textarea().focus()
    textarea().blur()
  })
}

async function settle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
}

/** 在 act 内等待命令兑现并冲完其后的微任务续体（store apply、代际通知、链上后续
 *  任务的结果处理等状态更新不落到 act 外） */
async function awaitAct<T>(p: Promise<T>): Promise<T> {
  let out!: T
  await act(async () => {
    out = await p
    await turns()
  })
  return out
}

async function idle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
  })
}

function dbComment(annotationId: string): string {
  return repos.annotations.findById(annotationId)?.comment ?? ''
}

function storeComment(id: string, paperId = P): string | undefined {
  return useReaderStore.getState().tabs[paperId]?.annotations.find((x) => x.id === id)?.comment
}

/** 栈顶 E1=comment-edit{before:'old', after:'a'}——操作层 undo 把 A 恢复为 'old' */
function pushRestoreOldEntry(): void {
  pushUndo(P, { kind: 'comment-edit', before: { ...rowA, comment: 'old' }, after: rowA })
}

/** 阻塞写链：其后入链的任务须等返回的 release() */
function blockLane(paperId = P): () => void {
  let releaseBlocker!: () => void
  void enqueueTabTask(
    paperId,
    () =>
      new Promise<void>((r) => {
        releaseBlocker = r
      })
  )
  return () => releaseBlocker()
}

/** 常用布景：A 库值 'a'、挂编辑器、栈顶 E1、写链被阻塞 */
function arrangeEditor(): { release: () => void } {
  mountEditor(rowA)
  pushRestoreOldEntry()
  return { release: blockLane() }
}

describe('批注宿主真实适配链（AnnotationPopups→reader.store.undo）', () => {
  it('S1：窗内同标注输入并 blur——新值排在反向写之后落库；终态库=新值、显示=新值、零回写', async () => {
    const { release } = arrangeEditor()
    const undoing = useReaderStore.getState().undo()
    await settle()
    typeInto('new')
    blurEditor()
    release()
    expect(await awaitAct(undoing)).toBe(true)
    await settle()
    // [02b] undo 恢复推进该 target 代际——等待窗内的 blur 意图判废零写；窗内新输入
    // 由控制器空闲计时落库（写序合同不变：反向写先、新值后落）
    expect(order).toEqual(['old'])
    // 恢复值不覆盖窗内新输入（显示面保持 new——编辑序号判据；store=反向写回显）
    expect({ db: dbComment(rowA.id), store: storeComment(rowA.id), view: textarea().value }).toEqual({
      db: 'old',
      store: 'old',
      view: 'new'
    })
    await idle()
    expect(order).toEqual(['old', 'new'])
    expect({ db: dbComment(rowA.id), store: storeComment(rowA.id), view: textarea().value }).toEqual({
      db: 'new',
      store: 'new',
      view: 'new'
    })
    // 空闲落库后零回写叠发（值已在库——显示值不被当作待写值回写）
    await idle()
    expect(order).toEqual(['old', 'new'])
    expect(dbComment(rowA.id)).toBe('new')
    expect(textarea().value).toBe('new')
  })

  it('S2：窗内同标注输入未 blur——显示值保留、空闲后落库；该输入是可撤的文本单元（基线=恢复值）', async () => {
    const { release } = arrangeEditor()
    const undoing = useReaderStore.getState().undo()
    await settle()
    typeInto('new')
    release()
    expect(await awaitAct(undoing)).toBe(true)
    await settle()
    // 恢复值已落库；窗内新输入保留为待写（不被代际失效丢弃——§2.5 #16b）
    expect(order).toEqual(['old'])
    expect({ db: dbComment(rowA.id), store: storeComment(rowA.id), view: textarea().value }).toEqual({
      db: 'old',
      store: 'old',
      view: 'new'
    })
    await idle()
    expect(order).toEqual(['old', 'new'])
    expect({ db: dbComment(rowA.id), store: storeComment(rowA.id), view: textarea().value }).toEqual({
      db: 'new',
      store: 'new',
      view: 'new'
    })
    // 窗内输入的文本单元 before=恢复值：文本层 undo 回到 old（不是被撤销的分支 a）
    expect(canUndoText(keyA())).toBe(true)
    await pressUndo()
    await settle()
    expect(order).toEqual(['old', 'new', 'old'])
    expect(textarea().value).toBe('old')
  })

  it('窗内无新输入：采纳恢复值（库=store=显示=恢复值）', async () => {
    const { release } = arrangeEditor()
    const undoing = useReaderStore.getState().undo()
    await settle()
    release()
    expect(await awaitAct(undoing)).toBe(true)
    await settle()
    expect(order).toEqual(['old'])
    expect({ db: dbComment(rowA.id), store: storeComment(rowA.id), view: textarea().value }).toEqual({
      db: 'old',
      store: 'old',
      view: 'old'
    })
  })

  it('值捕获时点=命令起步：起步时的待写值经裸预 flush 先落库；窗内更新的输入落在反向写之后', async () => {
    mountEditor(rowA)
    // [02b] 被撤条目=反映预 flush 后库态的 E1（预 flush edit1 落库使库行=E1.after——
    // 严格条件写按真实指纹裁决，手工条目必须与库同源；fake timers 冻结 Date 同刻）
    pushUndo(P, { kind: 'comment-edit', before: { ...rowA, comment: 'old' }, after: { ...rowA, comment: 'edit1' } })
    typeInto('edit1') // 起步时的待写值（未落库、无在途写）
    const release = blockLane()
    const undoing = useReaderStore.getState().undo()
    await settle()
    expect(order).toEqual([]) // 预 flush 在复合任务体内——尚未轮到
    typeInto('edit2') // 等待窗内新输入（未 blur）
    release()
    expect(await awaitAct(undoing)).toBe(true)
    await settle()
    // 预 flush 写的是起步时的 edit1（不并入窗内的 edit2）；undo 恢复 E1.before='old'
    // [02b B8 退役] 预 flush 不再建立被撤操作项——可撤面迁文本层
    expect(order).toEqual(['edit1', 'old'])
    expect(textarea().value).toBe('edit2')
    expect(stackDepth(P)).toBe(0) // E1 已撤（唯一操作项——无 B8 新条目）
    expect(redoDepth(P)).toBe(1)
    expect(peekUndo(P)).toBeNull()
    await idle()
    expect(order).toEqual(['edit1', 'old', 'edit2'])
    expect({ db: dbComment(rowA.id), store: storeComment(rowA.id), view: textarea().value }).toEqual({
      db: 'edit2',
      store: 'edit2',
      view: 'edit2'
    })
    // 窗内新写落在反向写之后：02b 不建操作项（栈保持 0/1）
    expect(stackDepth(P)).toBe(0)
    expect(redoDepth(P)).toBe(1)
  })

  it('切目标 fire-first flush 恰一笔且排在命令任务之后：预 flush 已捕获起步值——终态=窗内值不被反向恢复覆盖', async () => {
    mountEditor(rowA)
    // [02b] 被撤条目=反映预 flush 后库态的 E1（同值捕获格——严格条件写同源对照）
    pushUndo(P, { kind: 'comment-edit', before: { ...rowA, comment: 'old' }, after: { ...rowA, comment: 'new' } })
    typeInto('new') // 起步时的待写值
    const release = blockLane()
    const undoing = useReaderStore.getState().undo()
    await settle()
    // 等待窗：切目标（AnnotationLayer 同序：fire-first flush → setEditing(null) → 卸载）
    let flushState: unknown = '(pending)'
    act(() => {
      void flushAnnotationDraft(rowA.id)?.then((s) => {
        flushState = s
      })
    })
    editing = null
    renderPopups()
    // 同值普通写未入链：链上只有阻塞任务+复合任务（入链即排在反向写之后——其是否覆盖
    // 反向值取决于 popups-actions 值复判的微任务先后，非可依赖契约；抑制使其确定不发生）
    expect(laneDepth(P)).toBe(2)
    release()
    expect(await awaitAct(undoing)).toBe(true)
    await settle()
    await idle()
    // 写序=预 flush（起步值 new）→ 反向写（old）→ 切目标 flush 写（同一待写值，恰一笔零叠发）
    // [02b] 正向写无同值抑制（同值由 main no_change 折叠；反向恢复后库值已变=真实写）——
    // 终态=窗内值（用户最新输入不被反向恢复覆盖，S1「终态库=新值」同一业务语义）
    expect(order).toEqual(['new', 'old', 'new'])
    expect({ db: dbComment(rowA.id), store: storeComment(rowA.id) }).toEqual({ db: 'new', store: 'new' })
    expect(flushState).toBe('saved') // fire-first flush 恰一真实写（不阻塞离场）
  })

  it('预 flush 失败（§2.5 #14）：反向写零调用、两栈不动、write-failed；失败写保留——定稿重试成功', async () => {
    const { release } = arrangeEditor()
    failForwardTag = `${rowA.id}=new` // 预 flush 'new' 持续传输失败（同号核账重试同败）
    typeInto('new')
    const undoing = undoTabOperations(P)
    await settle()
    release()
    expect(await awaitAct(undoing)).toEqual({ done: false, reason: 'write-failed' })
    await settle()
    expect(order).toEqual(['new']) // 同号去重：仅预 flush 一笔到达；反向写零调用
    expect(stackDepth(P)).toBe(1)
    expect(redoDepth(P)).toBe(0)
    expect(textarea().value).toBe('new') // 显示值不动
    // 失败写保留可重试：IO 错误旗标在（重试有物），恢复后定稿重试成功并清旗标
    expect(tabFlushError(P)).toBe('标注写失败')
    failForwardTag = null
    expect(await awaitAct(finalizeTab(P))).toBe(true)
    expect(order).toEqual(['new', 'new'])
    expect(tabFlushError(P)).toBeNull()
  })

  it('跨层：操作层 undo 起步→窗内同标注文本层 undo——文本层命令在过期代际上起步即中止（不预 flush、不反向写）', async () => {
    // [02b B8 退役] 会话操作条目由测试显式建立（E1={''→xy}）；x/xy 经正向写真实落库
    const rowC = repos.annotations.insert(P, { ...ANNO_INPUT, rects: [...ANNO_INPUT.rects], comment: '' })
    useReaderStore.setState({
      tabs: { [P]: makeTab(P, { annotations: [rowC, rowB], instanceId: 'tab-op' }) },
      order: [P],
      activeId: P
    })
    mountEditor(rowC)
    typeInto('x')
    await idle()
    typeInto('xy')
    await idle()
    expect(order).toEqual(['x', 'xy'])
    expect(stackDepth(P)).toBe(0) // B8 退役：普通编辑零操作项
    pushUndo(P, { kind: 'comment-edit', before: { ...rowC, comment: '' }, after: { ...rowC, comment: 'xy' } })

    const release = blockLane()
    const opUndo = useReaderStore.getState().undo() // 生产路径（含 store apply）
    await settle()
    await pressUndo() // 等待窗：同标注的文本层 undo（请求序=操作层 → 文本层）
    await settle()
    release()
    expect(await awaitAct(opUndo)).toBe(true)
    await settle()
    // 操作层恢复旧文已推进该 target 代际：文本层命令不预 flush、不反向写（否则把旧分支值写回）
    expect(order).toEqual(['x', 'xy', ''])
    expect({ db: dbComment(rowC.id), store: storeComment(rowC.id), view: textarea().value }).toEqual({
      db: '',
      store: '',
      view: ''
    })
    expect(stackDepth(P)).toBe(0)
    expect(redoDepth(P)).toBe(1)
    await idle()
    expect(order).toEqual(['x', 'xy', '']) // 空闲信号零补写
  })

  it('非命令目标 tab 的挂载控制器不并入预 flush（裸写体由调用方链位承载）', async () => {
    const rowQ = repos.annotations.insert(Q, { ...ANNO_INPUT, rects: [...ANNO_INPUT.rects], comment: 'qa' })
    useReaderStore.setState({
      tabs: {
        [P]: makeTab(P, { annotations: [rowA, rowB], instanceId: 'tab-op' }),
        [Q]: makeTab(Q, { annotations: [rowQ], instanceId: 'tab-op-q' })
      },
      order: [P, Q],
      activeId: P
    })
    openReaderOpHistory(Q)
    mountEditor(rowA)
    typeInto('new') // 活动篇 P 的编辑器待写值
    pushUndo(Q, { kind: 'comment-edit', before: { ...rowQ, comment: 'old' }, after: rowQ })
    expect(await awaitAct(undoTabOperations(Q))).toMatchObject({ done: true })
    await settle()
    // Q 的命令只写 Q 的反向值；P 的编辑器待写值未被并入（未提交、未写）
    expect(order).toEqual(['old'])
    expect(textarea().value).toBe('new')
    await idle()
    expect(order).toEqual(['old', 'new']) // P 的待写值由自身空闲计时落库
    await laneDrain(P)
  })
})
