// @vitest-environment jsdom
/**
 * [B4 L2 设计稿 §8.2「B｜A error｜…」行、§8.4「folder 离场失败」行；回炉 A2 链2 门后集成
 * 职责] 双图隔离：A（原图）的写落不了库时切到 B——A 的错误与 B 的编辑分开呈现，
 * B 的编辑照常落库。本件不验证用户点击切图的路径；该路径属于 A2 链2 的真窗验收。
 * [Task 4／R23] 磁盘恢复副本读写退役：原「恢复副本单槽归属」（owner 认领、槽内载荷
 * 核验、落定后释放）与「多图未受保护」chip、恢复条宿主随功能退役。下列行为保留：
 * A 真实失败后的两种未解决态、B 的结构动作与正文照常落库、A 的错误驻留且不写进
 * B 的会话、B 的成功不清 A 的错误、A 自己重试后落库并清错。文件名沿用（可追溯的
 * 历史测试名）。
 *
 * 世界（全部真件）：w9-edge-scope-fixture 同库双图（FOLDER=A、FOLDER_B=B）＋真 SQLite 与
 * 课题协调器；悬浮笔记编辑与写失败告警=真组件。
 *
 * A 未解决时真实入口拦住切图，用户可留在原夹重试。门后隔离另测：只在 A 未提交、
 * 历史为空且已验证真实拦截后，受控安装 B 并直调 store.setFolder。此状态用户到不了。
 * 返回 A 后，原回滚命令仍属进入 B 之前的来源，不能借新序号重写或清掉 B 的历史。
 * 普通队列不经课题历史，保留原有门后重试对照，不据此推断允许跨夹编辑。
 *
 * 面划分（约束取舍）：真实图切换走选夹链统一入口（requestFolderNavigation
 * kind='picker'——nav-graph-picker 同型 reselect），按真实工作事实判定。A 未解决
 * 时的拦截前提=真实本地在途（两形失败残留：失败稿占用原图命令槽/队首失败写），
 * 洁净 folderWork 桥在装仍拦且零来源查询、零 select 提交——本地待写拦在来源
 * 检查之前。原错误与活动夹不变，后段人工切 B 隔离重试照旧。
 * topicSwitchGateVerdict 保留断言——结构写仍真实消费。
 *
 * A 的两种未解决态：
 * - text：A 的正文写经课题链真实回滚（库只读），失败稿保留；
 * - queue：A 普通队列里的写真实 flush 失败（库只读），Q=1 保留；库到 A 离场之后才恢复可写，
 *   离场 flush-first 同样失败（§8.4「folder 离场失败」）。
 *
 * 结构动作不单独构成 B 的待写：B 删节点经课题链即时落库，落库后 B 没有未落库写；
 * B 有真实正文草稿时才有。
 *
 * text 形只验证错误隔离。A 的失败正文仍占用唯一草稿位置，直调切图时，
 * useNoteDraftBridge 在登记前检查失败关联，不能据此假设两个编辑器可同时登记草稿。
 * 草稿并存的断言使用 queue 形，使 B 的草稿确实成为 B 的未落库正文。若将来允许用户
 * 带着失败正文换图，须先定义两份未写入的正文各自的归属。
 * always-active 裸 describe（K3）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import {
  api,
  bypassSql,
  dbNode,
  dbNote,
  dbNoteRows,
  entryData,
  FOLDER,
  FOLDER_B,
  seedFrameNode,
  seedFramePaper,
  seedNote,
  setupEdgeScope,
  show,
  snap,
  teardownEdgeScope
} from './w9-edge-scope-fixture'

import { makeApiStub, toastStoreSpy } from '../../utils/api-client-mock'
import { currentFixtureFolder, installFixtureFolder } from '../../utils/renderer-fixture-folder'
import { CLEAN_FOLDER_WORK, makeFolderWorkBridge } from './local-entry-fixture'

// [T6.2 §6 真实图入口装桩] 真实门需已核 C（library.store ctx）与可计数来源查询面：
// 洁净事实桥显式装配（makeFolderWorkBridge 单点——来源 C 四键 CAS）；本地在途先判
// 时两桩都应零调用（零 folderWork 与 select——本地待写拦在来源检查之前）。
const folderWork = vi.fn(makeFolderWorkBridge(currentFixtureFolder, CLEAN_FOLDER_WORK))
const folderContext = vi.fn()
makeApiStub({ workspaces: { folderWork, folderContext } })

import { TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, topicSwitchGateVerdict } from '../../../src/renderer/app/topic-finalize/switch-gate'
import { requestFolderNavigation } from '../../../src/renderer/app/folder-navigation'
import { dismissFolderNotice } from '../../../src/renderer/app/FolderNavigationNotice'
import { LineageFloatingNotes } from '../../../src/renderer/features/lineage/LineageFloatingNotes'
import { LineageWriteErrorAlert } from '../../../src/renderer/features/lineage/LineageWriteErrorAlert'
import { noteDraftSnapshot, setNoteDraftSnapshot } from '../../../src/renderer/features/lineage/lineage-note-draft'
import { runWithNoteWriteSource } from '../../../src/renderer/features/lineage/lineage-note-draft-identity'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { defaultLineTypeNames } from '../../../src/shared/models/lineage'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const NOTE_A = 'note-a'
const NOTE_B = 'note-b'
const NODE_B1 = 'node-b1'
const NODE_B2 = 'node-b2'
const A_TEXT = '甲未落库正文'
const B_TEXT = '乙图新正文'

let root: Root | null = null
let host: HTMLDivElement | null = null

const state = () => useLineageStore.getState()

const settle = async (turns = 20): Promise<void> => {
  for (let i = 0; i < turns; i += 1) await Promise.resolve()
}

/** 推进假钟 300ms 让异步写链段落定（idle-flush 是 1500ms，不会到期） */
async function trailing(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300)
  })
}

const note = (id: string): HTMLElement | null => host?.querySelector<HTMLElement>(`.tl-note[data-note-id="${id}"]`) ?? null
const textarea = (id: string): HTMLTextAreaElement | null => note(id)?.querySelector('textarea') ?? null
const noteTextOf = (id: string): string | null => note(id)?.querySelector('.tl-note-text')?.textContent ?? null
const errorText = (): string | null => document.querySelector('[data-testid="lineage-save-error"]')?.textContent ?? null
/** B 会话的待写面：普通队列长度、在途、活动图草稿快照 */
const pendingOfB = (): unknown[] => [entryData(FOLDER_B).queue.length, entryData(FOLDER_B).inflight, noteDraftSnapshot()]

async function press(id: string): Promise<void> {
  await act(async () => {
    note(id)!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }))
  })
}

async function type(id: string, value: string): Promise<void> {
  const ta = textarea(id)!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, value)
    ta.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

/** 门后直调 store.setFolder（非用户入口），等目标图的活动投影就绪（有界微任务轮转） */
async function switchDirectly(folderId: string): Promise<void> {
  await act(async () => {
    installFixtureFolder('default', snap().currentGeneration, folderId, currentFixtureFolder().folderEpoch + 1)
    state().setFolder(folderId)
    for (let i = 0; i < 40 && state().folderId === folderId && state().status !== 'ready'; i += 1) await settle()
  })
  expect(state().folderId).toBe(folderId)
  expect(state().status, `切到 ${folderId} 后图就绪（error=${String(state().error)}）`).toBe('ready')
}

async function removeBNode(id: string): Promise<void> {
  await act(async () => {
    state().removeNode(id)
    await settle()
  })
  expect(dbNode(id) === null, `B 删节点 ${id} 落库`).toBe(true)
}

interface Flavor {
  name: string
  /** A 产生待写 */
  pend(): Promise<void>
  /** A 真实落库失败→未解决态；返回恢复库可写的句柄（queue 形要到 A 离场之后才调） */
  fail(): Promise<() => void>
  /** A 仍是未解决态（会话事实，标量断言） */
  assertStranded(): void
}

const textFlavor: Flavor = {
  name: 'A 的正文写经课题链回滚，失败稿保留',
  async pend() {
    await press(NOTE_A)
    await type(NOTE_A, A_TEXT)
    await trailing()
  },
  async fail() {
    bypassSql('PRAGMA query_only=ON')
    try {
      await act(async () => {
        textarea(NOTE_A)!.blur()
        await settle()
      })
    } finally {
      bypassSql('PRAGMA query_only=OFF')
    }
    return () => undefined
  },
  assertStranded() {
    expect(entryData(FOLDER).forwardWrite?.kind, 'A 的失败写占着原图命令槽').toBe('rollback')
    expect(entryData(FOLDER).lastWriteError).toBe('rolled-back')
  }
}

const queueFlavor: Flavor = {
  name: 'A 普通队列里的写 flush 失败，Q=1 保留',
  async pend() {
    // recovery-replay 写语境是悬浮笔记进普通队列的来源语境（进程内残稿重挂同径：
    // 只排原队列、不入撤销栈）——[Task 4／R23] 名称沿用，不再是磁盘恢复重放
    act(() => {
      runWithNoteWriteSource({ source: 'recovery-replay' }, () => state().updateFloatingNote(NOTE_A, { content: A_TEXT }))
    })
    await trailing()
  },
  async fail() {
    bypassSql('PRAGMA query_only=ON')
    await act(async () => {
      await state().save()
      await settle()
    })
    return () => bypassSql('PRAGMA query_only=OFF')
  },
  assertStranded() {
    expect(entryData(FOLDER).forwardWrite === null, '队列写不走原图命令槽').toBe(true)
    expect(entryData(FOLDER).queue.length, '失败写保留在队首').toBe(1)
    expect(entryData(FOLDER).lastWriteErrorSource).toBe('save')
  }
}

/** A 产生待写→真实落库失败→门拦用户。仅隔离对照继续直调到 B。 */
async function blockDeparture(flavor: Flavor, mode: 'stay' | 'isolate'): Promise<void> {
  await flavor.pend()
  const resumeDb = await flavor.fail()
  try {
    flavor.assertStranded()
    expect(entryData(FOLDER).saveStatus).toBe('error')
    expect(dbNote(NOTE_A)?.content, 'A 的正文没有落库').toBe('甲旧')
    expect(errorText()?.startsWith('保存失败：'), 'A 活动时写失败告警在场').toBe(true)
    // 门：脉络页挂载效应与图选择器共用的守卫拦下用户切图——真实图选择器入口
    // （requestFolderNavigation kind='picker'，reselect 同 nav-graph-picker 原型）
    // 按真实工作事实判定：本地在途先判，洁净桥在装仍拦且零来源查询、零 select。
    // 下面的 setFolder 是测试直调，不是用户可达的入口
    expect(topicSwitchGateVerdict()).toBe('blocked')
    folderWork.mockClear()
    folderContext.mockClear()
    toastStoreSpy.mockClear()
    expect(
      await requestFolderNavigation({ kind: 'picker', targetFolderId: FOLDER_B, reselect: () => state().setFolder(FOLDER_B) }),
      '真实图入口拦截（洁净桥仍拦——本地待写先于来源检查）'
    ).toBe('blocked')
    expect(folderWork, '零 folderWork：本地在途即判不查来源').not.toHaveBeenCalled()
    expect(folderContext, '零 select 提交：拒绝在交换之前').not.toHaveBeenCalled()
    expect(state().folderId, '活动图投影不变').toBe(FOLDER)
    expect(lineageRegistry.activeFolder(), '门拦下切换').toBe(FOLDER)
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED_GRAPH, 'info')
    expect(snap().past).toHaveLength(0)
    expect(snap().future).toHaveLength(0)
    if (mode === 'stay') return
    await switchDirectly(FOLDER_B)
  } finally {
    resumeDb()
  }
  flavor.assertStranded()
  expect(entryData(FOLDER).saveStatus, 'A 的未解决态跨离场保持').toBe('error')
  expect(entryData(FOLDER_B).lastWriteError, 'A 的错误不写进 B 的会话').toBeNull()
  expect(errorText(), 'B 的活动图上没有 A 的错误告警').toBeNull()
}

/** A 自己显式重试保存→正文落库→错误清除 */
async function aResolves(): Promise<void> {
  await act(async () => {
    state().retrySave()
    await settle()
  })
  await act(async () => {
    await vi.waitFor(() => expect(dbNote(NOTE_A)?.content, 'A 自己重试后正文落库').toBe(A_TEXT))
    await settle()
  })
  expect(entryData(FOLDER).saveStatus).toBe('clean')
  expect(entryData(FOLDER).lastWriteError).toBeNull()
  expect(errorText()).toBeNull()
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  vi.clearAllMocks()
  await setupEdgeScope()
  seedNote(NOTE_A, '甲旧')
  seedNote(NOTE_B, '乙旧', 300, 40, FOLDER_B)
  seedFramePaper('paper-b1', FOLDER_B)
  seedFramePaper('paper-b2', FOLDER_B)
  seedFrameNode(NODE_B1, 'paper-b1', '乙图卡一', 0, FOLDER_B)
  seedFrameNode(NODE_B2, 'paper-b2', '乙图卡二', 1, FOLDER_B)
  // graph 读按图取真库现值（fixture 的 graphPayload 是全图并集，这里分图）：B 首次进入走它
  const seededNodes = (folderId: string): string[] => (folderId === FOLDER_B ? [NODE_B1, NODE_B2] : ['n-a', 'n-b'])
  api.lineage.graph.mockImplementation(async (req: { folderId: string }) => ({
    ok: true as const,
    data: {
      nodes: seededNodes(req.folderId).map(dbNode).filter((n) => n !== null),
      edges: [],
      floatingNotes: dbNoteRows().filter((n) => n.folderId === req.folderId),
      lineTypeNames: defaultLineTypeNames(),
      paperMetrics: {},
      pubNos: {},
      tagNames: {}
    }
  }))
  setNoteDraftSnapshot(null)
  // [T6.2 §6] 已核 C 经生产换装唯一通道安装（真实图入口需要 ready ctx）；来源查询
  // 面清零——观察只计门判定段
  folderWork.mockClear()
  folderContext.mockClear()
  toastStoreSpy.mockClear()
  dismissFolderNotice()
  expect(currentFixtureFolder()).toEqual({
    workspaceId: 'default', generation: snap().currentGeneration, folderId: FOLDER, folderEpoch: 0
  })
  useWorkspaceStore.setState({
    items: [{ id: 'default', name: '默认课题', createdAt: '2026-01-01T00:00:00Z', paperCount: 3 }],
    currentId: 'default',
    loading: false,
    error: null
  })
  show()
  useLineageViewStore.setState({ mode: 'edit', tool: 'select' })
  host = document.createElement('div')
  host.className = 'tl-content'
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root?.render(
      <>
        <LineageFloatingNotes contentRef={{ current: host }} />
        <LineageWriteErrorAlert />
      </>
    )
    await settle()
  })
})

afterEach(async () => {
  bypassSql('PRAGMA query_only=OFF')
  dismissFolderNotice()
  await act(async () => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  setNoteDraftSnapshot(null)
  vi.useRealTimers()
  teardownEdgeScope()
})

describe('原夹重试', () => {
  it.each([textFlavor, queueFlavor])('$name：真实切图被拦，A 保留失败稿，原地重试才落库', async (flavor) => {
    const source = currentFixtureFolder()
    await blockDeparture(flavor, 'stay')
    expect(currentFixtureFolder()).toEqual(source)
    flavor.assertStranded()
    expect(noteTextOf(NOTE_A)).toBe(A_TEXT)
    await aResolves()
    expect(snap().past.map(unit => unit.scopeId)).toEqual(flavor === textFlavor ? [[FOLDER]] : [])
    expect(dbNote(NOTE_B)?.content).toBe('乙旧')
    expect(dbNode(NODE_B1)?.id).toBe(NODE_B1)
  })
})

describe('双图隔离：A 未解决时门后切到 B', () => {
  it.each([textFlavor, queueFlavor])('$name：A 的未解决态跨离场保持、B 的编辑照常落库、A 的错误独存', async (flavor) => {
    const submit = vi.spyOn(window.apiHistoryIsolation!, 'submit')
    onTestFinished(() => { submit.mockRestore() })
    const source = currentFixtureFolder()
    await blockDeparture(flavor, 'isolate')
    const aError = entryData(FOLDER).lastWriteError
    // B 删节点：未打桩的课题链照常落库
    await removeBNode(NODE_B1)
    // B 的正文：真实键入→收口提交→落库
    await press(NOTE_B)
    await type(NOTE_B, B_TEXT)
    await trailing()
    await act(async () => {
      textarea(NOTE_B)!.blur()
      await settle()
    })
    await trailing()
    expect(dbNote(NOTE_B)?.content, 'B 的正文落库').toBe(B_TEXT)
    expect(entryData(FOLDER_B).saveStatus, 'B 不带错误').toBe('clean')
    expect(entryData(FOLDER_B).lastWriteError).toBeNull()
    expect(errorText()).toBeNull()
    flavor.assertStranded()
    expect(entryData(FOLDER).lastWriteError, 'B 的成功不清 A 的错误').toBe(aError)
    // 切回 A：错误与未落库正文都还在。B 的成功不能被 A 的迟到重试改写。
    const history = snap()
    expect(history.past.map(unit => unit.scopeId)).toEqual([[FOLDER_B], [FOLDER_B]])
    await switchDirectly(FOLDER)
    expect(errorText()?.startsWith('保存失败：'), '回到 A 错误告警仍在').toBe(true)
    expect(noteTextOf(NOTE_A), 'A 的未落库正文仍显示').toBe(A_TEXT)
    expect(currentFixtureFolder()).toEqual({ ...source, folderEpoch: 2 })
    if (flavor === textFlavor) {
      await act(async () => {
        state().retrySave()
        await settle()
      })
      const attempts = submit.mock.calls.flatMap(([{ request }]) =>
        'unit' in request && request.unit.scopeId[0] === FOLDER ? [request] : [])
      expect(attempts).toHaveLength(2)
      const [first, retry] = attempts
      expect(first).toMatchObject({ source })
      expect(retry).toMatchObject({ source, originInstance: first!.originInstance })
      expect(retry!.requestId).toBeGreaterThan(first!.requestId)
      expect(entryData(FOLDER).forwardWrite?.kind).toBe('conflict')
      expect(entryData(FOLDER).lastWriteError).toBe('source-scope-conflict')
      expect(dbNote(NOTE_A)?.content).toBe('甲旧')
      expect(noteTextOf(NOTE_A)).toBe(A_TEXT)
    } else {
      await aResolves()
    }
    expect(snap()).toEqual(history)
    expect(dbNode(NODE_B1) === null).toBe(true)
    expect(dbNote(NOTE_B)?.content).toBe(B_TEXT)
  })

  it('B 的结构动作单独不构成待写；真实正文草稿在场时结构动作照常落库、草稿保留；B 落定后落库，A 仍搁浅', async () => {
    await blockDeparture(queueFlavor, 'isolate')
    expect(pendingOfB(), 'B 没有待写').toEqual([0, null, null])
    // 结构动作：即时落库，落库后 B 没有未落库写
    await removeBNode(NODE_B1)
    expect(pendingOfB(), '结构动作单独不构成 B 的待写').toEqual([0, null, null])
    // 真实正文草稿：B 有未落库正文
    await press(NOTE_B)
    await type(NOTE_B, B_TEXT)
    await trailing()
    expect(noteDraftSnapshot()?.noteId, 'B 的草稿进了草稿注册族').toBe(NOTE_B)
    expect(noteDraftSnapshot()?.text).toBe(B_TEXT)
    expect(dbNote(NOTE_B)?.content, '草稿尚未落库').toBe('乙旧')
    // 草稿未落时再删一个节点：照常落库，B 的草稿仍在
    await removeBNode(NODE_B2)
    expect(noteDraftSnapshot(), '结构动作不清、不提交 B 的草稿').toEqual({ noteId: NOTE_B, text: B_TEXT })
    expect(dbNote(NOTE_B)?.content, '草稿仍未落库').toBe('乙旧')
    // B 落定
    await act(async () => {
      textarea(NOTE_B)!.blur()
      await settle()
    })
    expect(dbNote(NOTE_B)?.content, 'B 的正文落库').toBe(B_TEXT)
    await trailing()
    expect(pendingOfB(), 'B 落定后无未落库写').toEqual([0, null, null])
    queueFlavor.assertStranded()
    expect(errorText()).toBeNull()
    // 收尾：切回 A，A 自己重试落库
    const history = snap()
    await switchDirectly(FOLDER)
    await aResolves()
    expect(snap()).toEqual(history)
    expect(dbNote(NOTE_B)?.content).toBe(B_TEXT)
  })
})
