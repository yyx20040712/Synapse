// @vitest-environment jsdom
/**
 * Task 8 / A：文件夹写投影（useFolderPaperWrites）与总评面板的未决文案（R21、V08）。
 *
 * 世界复用两件私有夹具：批注=reader-save-detached-world（真实批注编辑器、W1 协调
 * 器与内存 SQLite），总评=reader-note-reconcile-world（真实面板、工具栏、协调器与
 * 迁移 SQLite）。投影经探针组件读取：挂载先于状态变化，同一夹不重复渲染，此后
 * 读到的都是「上次渲染值」——它的更新只可能来自订阅。夹具自带的等待窗口较短，
 * 迟到的写回执会落在 act 之外，故异步步骤一律用本件的静默排空（推时间后在同一
 * act 内排空微任务）。断言只取标量与逐字段的小结果，不展开 DOM 或 React 树。
 *
 * 锁定：
 * - 五档与来源：待写、普通在途（原号已取仍在传输，不算未确认）、真实失败、
 *   原请求未决、已保存；均由订阅驱动更新；
 * - 面板：仅「保存失败且原请求未决」显示「笔记保存结果待确认」，真实回滚照旧；
 *   未决之后另有新稿仍显示「未保存」，全夹仍报未确认；
 * - 只看当前夹、同实例、后台篇；未定稿标记不是 IO；
 * - 只读：投影不撤离体身份，不改写显式保存的结论。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../utils/api-client-mock'
import { beginDetachedSaveWorld, type DetachedSaveWorld } from './reader-save-detached-world'
import { beginNoteWorld, createNoteWorld, endNoteWorld, type NoteWorld } from './reader-note-reconcile-world'
import { typeUntilIdle } from './reader-note-reconcile-assert'
import { makeTab } from '../../utils/factories'
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import { useFolderPaperWrites } from '../../../src/renderer/features/reader/state/use-folder-paper-writes'
import type { FolderPaperWrites } from '../../../src/renderer/features/reader/state/folder-paper-writes'
import { detachedDraftHost, tabNoteAwaitingVerify } from '../../../src/renderer/features/reader/state/reader-close-tab'
import { peekDetachedDraftFailures } from '../../../src/renderer/features/reader/interact/annotation-draft-retry'
import { finalizeTab } from '../../../src/renderer/features/reader/state/reader-save-coordinator'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import { discardAnnotationDraft, mountedDraftSaveStates } from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import { abandonCommentCloseout } from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import { COMMENT_SAVE_PENDING, hasPendingCommentSave } from '../../../src/renderer/features/reader/interact/annotation-comment-receipt'
import type { Annotation } from '../../../src/shared/models/annotation'

const FOLDER = '__main__'
const COND_TOAST = '标注保存失败（conditional-write-conflict）'
const COND_REPLY = 'rejected:conditional-write-conflict'
/** 探针上次渲染得到的投影 */
let latest: FolderPaperWrites = { state: 'saved', issues: [] }
let root: Root | null = null
let mountedFolder: string | null = null
const host = document.createElement('div')

function Probe(props: { folderId: string }): null {
  latest = useFolderPaperWrites(props.folderId)
  return null
}

/** 挂载探针；同一夹已挂载则不重复渲染 */
function mount(folderId = FOLDER): void {
  if (root === null) root = createRoot(host)
  if (mountedFolder === folderId) return
  mountedFolder = folderId
  act(() => { root!.render(<Probe folderId={folderId} />) })
}

/** 夹具直接改动注册表（不经产品写路径、无通知）之后强制重渲染一次再读 */
function refresh(): FolderPaperWrites {
  mountedFolder = null
  mount()
  return latest
}

function unmountProbe(): void {
  act(() => { root?.unmount() })
  root = null
  mountedFolder = null
}

/** issue 逐字段的小数组（篇、标题、原因、档位） */
function issueRows(w: FolderPaperWrites): string[][] {
  return w.issues.map((issue) => [issue.paperId, issue.title, issue.message, issue.state])
}

/** 微任务排空到静默（须在 act 回调内调用） */
async function quiet(turns = 1500): Promise<void> {
  for (let i = 0; i < turns; i += 1) await Promise.resolve()
}

/** 推进假计时器后在同一 act 内排空（迟到的写回执留在 act 窗口内） */
async function pass(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
    await quiet()
  })
}

/** act 内等到条件成立后排空（夹具 until 在条件成立时即退出，后续回调会落到 act 外） */
async function untilQuiet(check: () => boolean): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 20000 && !check(); i += 1) await Promise.resolve()
    await quiet()
  })
  expect(check(), '等待条件超时').toBe(true)
}

describe('Task 8 A 文件夹写投影：批注', () => {
  const P = 'p-fpw-anno'
  let world: DetachedSaveWorld
  let x: Annotation
  beforeEach(() => {
    world = beginDetachedSaveWorld()
    x = world.insertAnnotation(P, '基线')
    world.seedTabs([{ paperId: P, annotations: [x], instanceId: 'i' }], P)
  })
  afterEach(async () => {
    unmountProbe()
    await world.dispose()
  })
  /** x 的 comment 保存已到达协调器的终态序列 */
  const settledX = (): string[] => world.log.sent
    .filter((call) => call.command === 'annotation-comment-save' && call.annotationId === x.id && call.reply !== 'unknown')
    .map((call) => (call.reason === null ? call.reply : `${call.reply}:${call.reason}`))
  /** x 挂载写失败后卸载编辑器：收口再失败，留下离体失败稿 */
  const failedThenUnmount = async (text: string): Promise<void> => {
    expect(world.removeRow(x.id)).toBe(true)
    world.edit(x)
    world.type(text)
    await pass(IDLE_FLUSH_MS)
    await untilQuiet(() => world.savedFlagText().includes('保存失败'))
    world.edit(null)
    await untilQuiet(() => settledX().length === 2)
  }

  it('挂载批注输入后空闲窗内待写；写入在途为保存中；完成后已保存', async () => {
    world.edit(x)
    world.type('甲批注')
    mount()
    expect(latest.state).toBe('pending')
    const bridge = window.apiHistoryIsolation!
    const submit = bridge.submit.bind(bridge)
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    let entered = false
    bridge.submit = async (req) => {
      entered = true
      await gate
      return submit(req)
    }
    try {
      await pass(IDLE_FLUSH_MS)
      expect(entered).toBe(true)
      expect(latest.state).toBe('saving')
      expect(latest.issues).toHaveLength(0)
    } finally {
      await act(async () => {
        bridge.submit = submit
        release()
        await quiet()
      })
    }
    expect(latest.state).toBe('saved')
  })

  it('批注真实失败：挂载期与离体后均为失败，离体后呈真实原因', async () => {
    mount()
    expect(latest.state).toBe('saved')
    await failedThenUnmount('失败稿')
    expect(settledX()).toEqual([COND_REPLY, COND_REPLY])
    expect(world.tab(P).dirty).toBe(true)
    expect(latest.state).toBe('failed')
    expect(issueRows(latest)).toEqual([[P, P, COND_TOAST, 'failed']])
  })

  it('同实例：关闭重开的新实例不计旧实例的离体失败', async () => {
    mount()
    await failedThenUnmount('旧实例稿')
    expect(latest.state).toBe('failed')
    world.seedTabs([{ paperId: P, annotations: [x], instanceId: 'i2' }], P)
    expect(latest.state).toBe('saved')
    expect(latest.issues).toHaveLength(0)
  })

  it('批注原请求未决：未确认，不按失败呈报', async () => {
    mount()
    world.setFaults({ afterMain: 2, annotationId: x.id })
    world.edit(x)
    world.type('未决稿')
    await pass(IDLE_FLUSH_MS)
    expect(hasPendingCommentSave(P, x.id, 'i')).toBe(true)
    // 挂载控制器此时是失败态：原请求未决仍按未确认报，不并入失败
    expect(mountedDraftSaveStates(P)).toEqual(['failed'])
    expect(latest.state).toBe('unknown')
    expect(issueRows(latest)).toEqual([[P, P, COMMENT_SAVE_PENDING, 'unknown']])
  })

  it('重开失败稿：失败转为挂载态后仍报失败与原原因（他稿成功清脏不改结论）', async () => {
    mount()
    const y = world.insertAnnotation(P, 'y基线')
    world.seedTabs([{ paperId: P, annotations: [x, y], instanceId: 'i' }], P)
    // X 显式保存失败（实库行缺席→条件写拒绝）→ 切走后 X 卸载收口再失败，留下离体失败稿
    expect(world.removeRow(x.id)).toBe(true)
    world.edit(x)
    world.type('显式保存失败稿')
    await world.pressCtrlS()
    await untilQuiet(() => world.savedFlagText().includes('保存失败'))
    world.edit(null)
    await untilQuiet(() => settledX().length === 2)
    // Y 保存成功清整篇脏位：失败只剩 X 的离体失败稿
    world.edit(y)
    world.type('y成功稿')
    await pass(IDLE_FLUSH_MS)
    await untilQuiet(() => world.rowComment(y.id) === 'y成功稿')
    expect(world.tab(P).dirty).toBe(false)
    expect(latest.state).toBe('failed')
    // 重开 X：卸载草稿恢复进挂载编辑器（待写），离体失败身份由挂载身份接管（不再离体）
    world.edit(x)
    await pass(0)
    expect(mountedDraftSaveStates(P)).toEqual(['dirty'])
    expect(peekDetachedDraftFailures(P, detachedDraftHost)).toEqual([])
    expect(latest.state).toBe('pending')
    // 挂载稿按空闲窗重试再被拒：失败留在挂载态、不再有离体条目——报失败并呈原原因
    await pass(IDLE_FLUSH_MS)
    await untilQuiet(() => settledX().length === 3)
    expect(world.savedFlagText()).toBe('保存失败')
    expect(mountedDraftSaveStates(P)).toEqual(['failed'])
    expect(peekDetachedDraftFailures(P, detachedDraftHost)).toEqual([])
    expect(latest.state).toBe('failed')
    expect(issueRows(latest)).toEqual([[P, P, COND_TOAST, 'failed']])
  })

  it('挂载失败稿不因他稿重试成功清整篇脏位而显示已保存', async () => {
    mount()
    const y = world.insertAnnotation(P, 'y基线')
    world.seedTabs([{ paperId: P, annotations: [x, y], instanceId: 'i' }], P)
    await failedThenUnmount('x失败稿')
    // Y 同样失败并离体
    expect(world.removeRow(y.id)).toBe(true)
    world.edit(y)
    world.type('y失败稿')
    await pass(IDLE_FLUSH_MS)
    await untilQuiet(() => world.savedFlagText().includes('保存失败'))
    world.edit(null)
    await untilQuiet(() => world.log.sent.filter((call) => call.command === 'annotation-comment-save' && call.annotationId === y.id && call.reply !== 'unknown').length === 2)
    // 重开 X：恢复进挂载编辑器，空闲重试再被拒——失败留在挂载态
    world.edit(x)
    await pass(IDLE_FLUSH_MS)
    await untilQuiet(() => settledX().length === 3)
    expect(mountedDraftSaveStates(P)).toEqual(['failed'])
    expect(latest.state).toBe('failed')
    // Y 行恢复后点保存：Y 的离体失败重试成功并清整篇脏位，X 仍失败
    world.restoreRow(y)
    await world.saveClick()
    expect(world.rowComment(y.id)).toBe('y失败稿')
    expect(mountedDraftSaveStates(P)).toEqual(['failed'])
    expect(latest.state).toBe('failed')
    expect(issueRows(latest)).toEqual([[P, P, COND_TOAST, 'failed']])
  })

  it('只读：离体失败稿不因他稿成功清脏而消失；投影不撤离体身份、不改写显式保存的结论', async () => {
    mount()
    const y = world.insertAnnotation(P, 'y基线')
    world.seedTabs([{ paperId: P, annotations: [x, y], instanceId: 'i' }], P)
    await failedThenUnmount('x失败稿')
    world.edit(y)
    world.type('y成功稿')
    await pass(IDLE_FLUSH_MS)
    await untilQuiet(() => world.rowComment(y.id) === 'y成功稿')
    // 他稿成功已清该篇脏位：失败只剩离体失败稿这一来源
    expect(world.tab(P).dirty).toBe(false)
    expect(latest.state).toBe('failed')
    expect(issueRows(latest)).toEqual([[P, P, COND_TOAST, 'failed']])
    // 删除放弃该批注：草稿出表、写代际自增（身份失效）、收口记录清除——不再是可呈报的失败
    discardAnnotationDraft(x.id)
    abandonCommentCloseout(x.id)
    expect(refresh().state).toBe('saved')
    expect(latest.issues).toHaveLength(0)
    // 显式保存的起点快照仍捕获该失效身份并判失败：投影读取没有替它清理
    // （带惰性清理的读面会先撤走它，使这次保存直接成功并清账）
    let accepted = true
    await act(async () => {
      accepted = await finalizeTab(P)
      await quiet()
    })
    expect(accepted).toBe(false)
  })
})

describe('Task 8 A 文件夹写投影：总评', () => {
  let world: NoteWorld
  beforeEach(async () => { await beginNoteWorld() })
  afterEach(async () => {
    unmountProbe()
    await endNoteWorld()
  })

  it('无 IO 即已保存；未定稿标记不是 IO；旁夹 tab 不计入当前夹', async () => {
    const A = 'p-fpw-clean'
    world = createNoteWorld()
    world.open(A, `tab-${A}`)
    mount()
    await pass(IDLE_FLUSH_MS + 1)
    expect(latest.state).toBe('saved')
    act(() => { useReaderStore.getState().markTabUnfinalized(A) })
    expect(latest.state).toBe('saved')
    const other = makeTab('p-fpw-other', { folderId: '__other__', instanceId: 'inst-other', title: '旁夹篇', dirty: true })
    act(() => {
      const s = useReaderStore.getState()
      useReaderStore.setState({ tabs: { ...s.tabs, [other.paperId]: other }, order: [...s.order, other.paperId] })
    })
    expect(latest.state).toBe('saved')
    expect(latest.issues).toHaveLength(0)
    mount('__other__')
    expect(latest.state).toBe('failed')
    expect(issueRows(latest)).toEqual([['p-fpw-other', '旁夹篇', '标注写失败', 'failed']])
  })

  it('订阅：待写 → 普通在途（原号已取）不报未确认 → 保存完成', async () => {
    const A = 'p-fpw-inflight'
    world = createNoteWorld()
    await typeUntilIdle(world, A, '总评-在途')
    await pass(0)
    mount()
    expect(latest.state).toBe('pending')
    world.hold(1)
    await pass(IDLE_FLUSH_MS + 1)
    expect(world.log.held).toBe(1)
    // 对照：取号即登记原件，但该写仍在传输
    expect(tabNoteAwaitingVerify(A)).toBe(true)
    expect(latest.state).toBe('saving')
    expect(latest.issues).toHaveLength(0)
    await act(async () => {
      world.releaseHeld()
      await quiet()
    })
    expect(latest.state).toBe('saved')
  })

  it('丢回执未决：未确认；面板显示「笔记保存结果待确认」', async () => {
    const A = 'p-fpw-unresolved'
    world = createNoteWorld({ faults: { afterMain: 2 } })
    world.open(A, `tab-${A}`)
    await pass(0)
    mount()
    world.type('总评-未决')
    await pass(IDLE_FLUSH_MS + 1)
    expect(world.log.dropped).toBe(2)
    expect(tabNoteAwaitingVerify(A)).toBe(true)
    expect(world.sample(A).display).toBe('笔记保存结果待确认')
    expect(latest.state).toBe('unknown')
    expect(issueRows(latest)).toEqual([[A, A, '笔记保存结果待确认', 'unknown']])
  })

  it('明确回滚：失败，面板照旧「保存失败」', async () => {
    const A = 'p-fpw-rollback'
    world = createNoteWorld({ abortInsert: true })
    world.open(A, `tab-${A}`)
    await pass(0)
    mount()
    world.type('总评-回滚')
    // 实际失焦触发立即写：事务插入后中止=明确失败零写，原件不保留
    await act(async () => {
      document.querySelector<HTMLTextAreaElement>('textarea[aria-label="笔记正文"]')!.blur()
      await quiet()
    })
    await pass(0)
    expect(world.sample(A).abortHits).toBe(1)
    expect(tabNoteAwaitingVerify(A)).toBe(false)
    expect(world.sample(A).display).toBe('保存失败')
    expect(latest.state).toBe('failed')
    expect(issueRows(latest)).toEqual([[A, A, '笔记保存失败', 'failed']])
  })

  it('未决之后另有新稿：面板「未保存」不改，全夹仍报未确认', async () => {
    const A = 'p-fpw-newer'
    world = createNoteWorld({ faults: { afterMain: 2 } })
    world.open(A, `tab-${A}`)
    await pass(0)
    mount()
    world.type('总评-未决一稿')
    await pass(IDLE_FLUSH_MS + 1)
    expect(latest.state).toBe('unknown')
    world.type('总评-未决后的新稿')
    await pass(0)
    expect(world.sample(A).display).toBe('未保存')
    expect(latest.state).toBe('unknown')
  })

  it('后台篇（无挂载句柄）的总评未决按篇计入', async () => {
    const A = 'p-fpw-front'
    const B = 'p-fpw-background'
    world = createNoteWorld({ faults: { afterMain: 2, papers: [B] } })
    await typeUntilIdle(world, A, '总评-前台')
    await pass(IDLE_FLUSH_MS + 1)
    mount()
    expect(latest.state).toBe('saved')
    world.openDetached(B, `tab-${B}`)
    await act(async () => {
      useNotesStore.getState().markAuthoritativeLoaded(B)
      useNotesStore.getState().edit(B, { contentMd: '总评-后台' })
      await useNotesStore.getState().flushNow(B)
      await quiet()
    })
    expect(world.log.dropped).toBe(2)
    expect(tabNoteAwaitingVerify(B)).toBe(true)
    expect(latest.state).toBe('unknown')
    expect(issueRows(latest)).toEqual([[B, B, '笔记保存结果待确认', 'unknown']])
  })
})
