// @vitest-environment jsdom
/**
 * [F-VISFB-14→B4-A R2 §2.5 #24-#29/§10.2] 关 tab closing 状态机测试
 * （R2 迁移：普通 dirty 成功且 U=1 从零弹窗改指定二选；flush 失败=真实错误+
 * 重试/留下——旧「确认放弃」路径删除（:140-165,298-332 语义翻案））。
 *
 * 锁链：
 * - clean/U0 直通（零弹窗零写）；dirty 先存最新值——成功且 U=0 关闭零弹窗；
 * - 成功且 U=1 → confirm 相二选（冻结文案）：是=关/否=留（栈 U 原样）；
 * - flush 失败 → error 相（冻结文案含真实原因）：重试成功→按 U 分流；留下→
 *   不关闭不弃改；
 * - 重入（#24）：flush 在途第二击=同一在途关闭 promise（身份相同、单次写、
 *   同一终态——审查阻断 4：旧断言「第二击立即 false」锁的是未返回同一 promise
 *   的缺陷行为，按 §2.5 #24 改断）；
 * - TabBar 装配（关闭叉/Delete 经 requestCloseTab；CloseTabDialogHost 呈现）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeAnnotation, makeTab } from '../../utils/factories'
import { requestCloseTab, chooseCloseTabDecision } from '../../../src/renderer/features/reader/state/reader-close-tab'
import { CLOSE_TAB_CONFIRM_TEXT, CloseTabDialogHost, closeTabErrorText } from '../../../src/renderer/features/reader/view/CloseTabDialogHost'
import { TabBar } from '../../../src/renderer/features/reader/view/TabBar'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'
import {
  hasPendingAnnotationDrafts,
  saveAnnotationDraft,
  takeAnnotationDraft
} from '../../../src/renderer/features/reader/interact/annotation-draft-registry'
import type { TabState } from '../../../src/renderer/features/reader/state/reader.store'
// [W12-E2 02b] notes/批注普通写唯一路由=W1 topic 提交——setupTopicWorld 供真实
// coordinator＋七方法桥＋tab 实例；notes 观察点=submitCallsArr/submitCommandsArr
// ＋真实 DB 行，api.notes.save/api.reader.updateAnnotation 作旧正向零调用哨兵。
import {
  setupTopicWorld,
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  db,
  repos,
  type W4IsolationKnobs,
  type W4SubmitGate
} from '../../utils/w4-isolation-fixture'
import { seedPaper } from '../../utils/lineage-history-db'

const mocks = vi.hoisted(() => ({
  notesGet: vi.fn(),
  notesSave: vi.fn(),
  annoUpdate: vi.fn()
}))
makeApiStub({
  notes: { get: mocks.notesGet, save: mocks.notesSave },
  reader: { updateAnnotation: mocks.annoUpdate }
})

let root: Root | null = null
let host: HTMLDivElement | null = null

/** 微任务排空（async 链逐跳） */
async function drain(turns = 30): Promise<void> {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}

/** 世界旋钮（beforeEach 装默认世界；在途格换装门控旋钮世界） */
let world: ReturnType<typeof setupTopicWorld>

/** 首发提交门控旋钮世界（首笔 topic 提交扣住——在途写挂起；release 由夹具注入） */
function setupGateWorld(): W4IsolationKnobs & { submitCallsArr: number[]; submitCommandsArr: string[]; releaseFirst(): void } {
  const submitCallsArr: number[] = []
  const submitCommandsArr: string[] = []
  let gate: W4SubmitGate | null = null
  const knobs = {
    workspaceRef: { current: 'default' },
    submitCalls: () => submitCallsArr,
    submitCommands: () => submitCommandsArr,
    submitGate: (): W4SubmitGate | null => {
      if (submitCallsArr.length !== 1 || gate !== null) return null
      gate = { requestId: submitCallsArr[0] ?? 0, release: () => undefined, armed: false }
      return gate
    },
    failRequestIds: () => new Set<number>(),
    submitCallsArr,
    submitCommandsArr,
    releaseFirst: () => { gate?.release(); gate = null }
  }
  setupW4IsolationFixture(knobs)
  return knobs
}

/**
 * 非门控 dirty 篇（loadedOnce 后 edit）：真实 DB 预置权威行＋get mock 返回同行
 * （expectedRow 核账对真实库）＋tab 实例（writeNoteViaTopic fail-closed；
 * merge 进已 seed 的 tab——instanceId 补齐，其余 patch 保留）。
 */
async function seedDirtyNote(paperId: string, content: string): Promise<void> {
  seedPaper(db, paperId)
  const seeded = repos.notes.upsert({ paperId, contentMd: '基线' })
  mocks.notesGet.mockResolvedValueOnce({ ok: true as const, data: seeded })
  const tabs = useReaderStore.getState().tabs
  useReaderStore.setState({
    tabs: {
      ...tabs,
      [paperId]: { ...(tabs[paperId] ?? makeTab(paperId)), instanceId: `tab-${paperId}` }
    }
  })
  await useNotesStore.getState().load(paperId)
  useNotesStore.getState().edit(paperId, { contentMd: content })
}

/** 失败注入：真实 DB 权威行正文漂移（严格条件写核账拒绝；updatedAt 不参与指纹
 *  ——同 id 行恢复正文即可让重试提交） */
function driftNoteRow(paperId: string): void {
  repos.notes.upsert({ paperId, contentMd: '漂移' })
}

/** 漂移行恢复（id/createdAt 保持——sameNote 不比 updatedAt） */
function restoreNoteRow(paperId: string, contentMd = '基线'): void {
  repos.notes.upsert({ paperId, contentMd })
}

function mountTabBar(tabs: Record<string, TabState>, order: string[], activeId: string): void {
  useReaderStore.setState({ tabs, order, activeId })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(<TabBar />)
  })
}

function closeButtons(): HTMLButtonElement[] {
  return [...(host?.querySelectorAll<HTMLButtonElement>('[aria-label^="关闭"]') ?? [])]
}

function dialogText(): string {
  return document.querySelector('[role="dialog"]')?.textContent ?? ''
}

beforeEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  world = setupTopicWorld()
  mocks.notesGet.mockReset()
  mocks.notesSave.mockReset()
  mocks.annoUpdate.mockReset()
  // notes 编辑态清扫（弃改 API 退役——测试隔离锚）
  useNotesStore.getState().resetEditStateForTests()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  host?.remove()
  root = null
  host = null
  teardownW4IsolationFixture()
})

describe('close-tab-flush —— 关 tab closing 状态机（B4-A R2 §2.5 #24-#29）', () => {
  it('clean/U0 直通：true+零弹窗零写（#25）', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    useReaderStore.setState({
      tabs: { 'pc-1': makeTab('pc-1') },
      order: ['pc-1'],
      activeId: 'pc-1'
    })
    await expect(requestCloseTab('pc-1')).resolves.toBe(true)
    expect(confirmSpy).not.toHaveBeenCalled()
    expect(mocks.notesSave).not.toHaveBeenCalled()
    expect(useReaderStore.getState().tabs['pc-1']?.closing?.phase ?? 'none').toBe('none')
  })

  it('普通 dirty 落库成功且 U=0：关闭且零弹窗（旧「必弹窗」路径翻案沿承）', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    useReaderStore.setState({
      tabs: { 'pc-2': makeTab('pc-2', { fileName: '论文乙.pdf' }) },
      order: ['pc-2'],
      activeId: 'pc-2'
    })
    await seedDirtyNote('pc-2', '最新草稿')
    await expect(requestCloseTab('pc-2')).resolves.toBe(true)
    // [W12-E2 02b] 观察点迁移：普通写=恰一 paper-note-save topic 提交＋真实 DB 行
    expect(world.submitCallsArr).toHaveLength(1)
    expect(world.submitCommandsArr).toContain('paper-note-save')
    expect(mocks.notesSave).not.toHaveBeenCalled()
    expect(repos.notes.findByPaper('pc-2')?.contentMd).toBe('最新草稿')
    expect(confirmSpy).not.toHaveBeenCalled()
    expect(useNotesStore.getState().noteByPaper['pc-2']?.pending).toBe(false)
  })

  it('#26/#27/#28 成功且 U=1：confirm 相冻结二选——是=放行；否=留下（U/栈原样）', async () => {
    useReaderStore.setState({
      tabs: { 'pc-u': makeTab('pc-u') },
      order: ['pc-u'],
      activeId: 'pc-u'
    })
    await seedDirtyNote('pc-u', '草稿')
    useReaderStore.getState().markTabUnfinalized('pc-u')
    const closing = requestCloseTab('pc-u')
    await drain()
    // confirm 相就位（挂起等待决策）；TabBar 宿主渲染冻结文案
    expect(useReaderStore.getState().tabs['pc-u']?.closing?.phase).toBe('confirm')
    mountDialogHostProbe()
    // 冻结文案逐字锚（字面量——不引常量防同义反复；主控冻结 §10.2）
    expect(dialogText()).toContain('修改已自动保存。关闭后，将无法撤销或重做本次打开期间对该文献批注和笔记的修改。')
    expect(dialogText()).toContain(CLOSE_TAB_CONFIRM_TEXT)
    // 否：留下（#28）——U/栈原样、tab 不移除语义由调用方承接（返回 false）
    chooseCloseTabDecision('pc-u', false)
    await expect(closing).resolves.toBe(false)
    expect(useReaderStore.getState().tabs['pc-u']?.unfinalized).toBe(true)
    expect(useReaderStore.getState().tabs['pc-u']?.closing?.phase ?? 'none').toBe('none')
    // 是：放行（#27——清史接缝归调用方 closeTab）
    const closing2 = requestCloseTab('pc-u')
    await drain()
    expect(useReaderStore.getState().tabs['pc-u']?.closing?.phase).toBe('confirm')
    chooseCloseTabDecision('pc-u', true)
    await expect(closing2).resolves.toBe(true)
    expect(world.submitCallsArr).toHaveLength(1)
    expect(mocks.notesSave).not.toHaveBeenCalled()
    expect(repos.notes.findByPaper('pc-u')?.contentMd).toBe('草稿')
  })

  it('#29 flush 失败：error 相真实错误+重试/留下——留下=不关闭不弃改（弃改路径删除）', async () => {
    useReaderStore.setState({
      tabs: { 'pc-3': makeTab('pc-3', { fileName: '论文丙.pdf' }) },
      order: ['pc-3'],
      activeId: 'pc-3'
    })
    await seedDirtyNote('pc-3', '会失败')
    // 失败注入=真实 DB 权威行正文漂移（严格条件写核账拒绝——写已派发非零写）
    driftNoteRow('pc-3')
    const closing = requestCloseTab('pc-3')
    await drain()
    expect(useReaderStore.getState().tabs['pc-3']?.closing?.phase).toBe('error')
    expect(useReaderStore.getState().tabs['pc-3']?.closing?.error).toBe('笔记保存失败')
    mountDialogHostProbe()
    expect(dialogText()).toContain('有修改未能落库：笔记保存失败。请重试保存后再关闭。')
    expect(dialogText()).toContain(closeTabErrorText('笔记保存失败'))
    expect(world.submitCallsArr).toHaveLength(1)
    expect(mocks.notesSave).not.toHaveBeenCalled()
    // 留下：草稿保留、不关闭
    chooseCloseTabDecision('pc-3', false)
    await expect(closing).resolves.toBe(false)
    const draft = useNotesStore.getState().noteByPaper['pc-3']
    expect(draft?.saveFailed).toBe(true)
    expect(draft?.contentMd).toBe('会失败')
    expect(useReaderStore.getState().tabs['pc-3']).toBeDefined()
  })

  it('#29 重试：失败→重试成功→按 U 分流（U=0 关闭）', async () => {
    useReaderStore.setState({
      tabs: { 'pc-4': makeTab('pc-4') },
      order: ['pc-4'],
      activeId: 'pc-4'
    })
    await seedDirtyNote('pc-4', '先败后成')
    driftNoteRow('pc-4')
    const closing = requestCloseTab('pc-4')
    await drain()
    expect(useReaderStore.getState().tabs['pc-4']?.closing?.phase).toBe('error')
    // 重试前恢复权威行正文（id/createdAt 保持——sameNote 不比 updatedAt）
    restoreNoteRow('pc-4')
    chooseCloseTabDecision('pc-4', 'retry')
    await drain()
    // 重试成功且 U=0 → 直接关闭
    await expect(closing).resolves.toBe(true)
    expect(world.submitCallsArr).toHaveLength(2)
    expect(mocks.notesSave).not.toHaveBeenCalled()
    expect(useNotesStore.getState().noteByPaper['pc-4']?.pending).toBe(false)
    expect(repos.notes.findByPaper('pc-4')?.contentMd).toBe('先败后成')
  })

  it('annotations 面残留（TabState.dirty，无自动存路径）：error 相承接（旧 confirm 放弃路径删除）', async () => {
    useReaderStore.setState({
      tabs: { 'pc-5': makeTab('pc-5') },
      order: ['pc-5'],
      activeId: 'pc-5'
    })
    useReaderStore.getState().markTabDirty('pc-5')
    const closing = requestCloseTab('pc-5')
    await drain()
    expect(useReaderStore.getState().tabs['pc-5']?.closing?.phase).toBe('error')
    expect(useReaderStore.getState().tabs['pc-5']?.closing?.error).toBe('标注写失败')
    chooseCloseTabDecision('pc-5', false)
    await expect(closing).resolves.toBe(false)
    expect(mocks.notesSave).not.toHaveBeenCalled()
  })

  it('首载门控 dirty：零写派发→error 相（留下=保持不弃改）', async () => {
    useReaderStore.setState({
      tabs: { 'pc-6': makeTab('pc-6') },
      order: ['pc-6'],
      activeId: 'pc-6'
    })
    useNotesStore.getState().edit('pc-6', { contentMd: '门控草稿' })
    const closing = requestCloseTab('pc-6')
    await drain()
    expect(useReaderStore.getState().tabs['pc-6']?.closing?.phase).toBe('error')
    expect(mocks.notesSave).not.toHaveBeenCalled()
    chooseCloseTabDecision('pc-6', false)
    await expect(closing).resolves.toBe(false)
    expect(useNotesStore.getState().noteByPaper['pc-6']?.contentMd).toBe('门控草稿')
  })

  it('重入（#24）：flush 在途时第二击返回同一关闭 promise——身份相同、单次写入、同一终态', async () => {
    const gate = setupGateWorld()
    useReaderStore.setState({
      tabs: { 'pc-7': makeTab('pc-7') },
      order: ['pc-7'],
      activeId: 'pc-7'
    })
    await seedDirtyNote('pc-7', '慢写')
    const first = requestCloseTab('pc-7')
    await drain()
    const second = requestCloseTab('pc-7')
    // 同一在途关闭 promise（对象身份——§2.5 #24「重入只返回同一关闭 promise，不二次写」）
    expect(second).toBe(first)
    expect(gate.submitCallsArr).toHaveLength(1)
    // 同一终态：两个引用随同一次关闭流程兑现；收口写恰一次
    gate.releaseFirst()
    await expect(first).resolves.toBe(true)
    expect(await second).toBe(true)
    expect(gate.submitCallsArr).toHaveLength(1)
    expect(repos.notes.findByPaper('pc-7')?.contentMd).toBe('慢写')
    expect(mocks.notesSave).not.toHaveBeenCalled()
  })

  it('TabBar 装配：U=1 关闭叉→confirm Dialog 点「是」→tab 移除', async () => {
    mountTabBar(
      { 'pc-8': makeTab('pc-8', { fileName: '论文八.pdf' }), 'pc-9': makeTab('pc-9') },
      ['pc-8', 'pc-9'],
      'pc-8'
    )
    useReaderStore.getState().markTabUnfinalized('pc-8')
    await act(async () => {
      closeButtons()[0]?.click()
      await drain()
    })
    // 二选 Dialog 呈现（TabBar 内 CloseTabDialogHost；冻结文案逐字锚）
    expect(dialogText()).toContain('修改已自动保存。关闭后，将无法撤销或重做本次打开期间对该文献批注和笔记的修改。')
    const yes = host?.querySelector<HTMLButtonElement>('[data-testid="close-tab-confirm-yes"]')
    expect(yes).not.toBeNull()
    await act(async () => {
      yes?.click()
      await drain()
    })
    expect(useReaderStore.getState().tabs['pc-8']).toBeUndefined()
    expect(useReaderStore.getState().order).toEqual(['pc-9'])
  })

  it('TabBar 装配：flush 失败→error Dialog 点「留在当前 tab」→不移除', async () => {
    mountTabBar(
      { 'pc-10': makeTab('pc-10'), 'pc-11': makeTab('pc-11') },
      ['pc-10', 'pc-11'],
      'pc-10'
    )
    await seedDirtyNote('pc-10', '连点')
    driftNoteRow('pc-10')
    await act(async () => {
      closeButtons()[0]?.click()
      await drain()
    })
    expect(dialogText()).toContain('有修改未能落库：笔记保存失败。请重试保存后再关闭。')
    expect(world.submitCallsArr).toHaveLength(1)
    await act(async () => {
      // error Dialog 次钮=留在当前 tab（actions 区第一个 button 为否/留下位）
      const stay = [...(host?.querySelectorAll<HTMLButtonElement>('[role="dialog"] button') ?? [])].find(
        (b) => b.textContent === '留在当前 tab'
      )
      stay?.click()
      await drain()
    })
    expect(useReaderStore.getState().tabs['pc-10']).toBeDefined()
  })

  it('TabBar 连点：flush 在途时第二次点击忽略（单写单关）', async () => {
    const gate = setupGateWorld()
    mountTabBar(
      { 'pc-12': makeTab('pc-12'), 'pc-13': makeTab('pc-13') },
      ['pc-12', 'pc-13'],
      'pc-12'
    )
    await seedDirtyNote('pc-12', '连点')
    await act(async () => {
      closeButtons()[0]?.click()
      await drain(5)
      closeButtons()[0]?.click()
      await drain(5)
    })
    expect(gate.submitCallsArr).toHaveLength(1)
    await act(async () => {
      gate.releaseFirst()
      await drain()
    })
    expect(useReaderStore.getState().tabs['pc-12']).toBeUndefined()
    expect(gate.submitCallsArr).toHaveLength(1)
    expect(repos.notes.findByPaper('pc-12')?.contentMd).toBe('连点')
  })

  it('[回炉 B-1] 切 tab flush-first：dirty notes 防抖在排态×switchTabFlushFirst→立即写最新值+切回不丢', async () => {
    const { switchTabFlushFirst } = await import('../../../src/renderer/features/reader/state/tab-dirty')
    useReaderStore.setState({
      tabs: { 'ps-1': makeTab('ps-1'), 'ps-2': makeTab('ps-2') },
      order: ['ps-1', 'ps-2'],
      activeId: 'ps-1'
    })
    await seedDirtyNote('ps-1', '切走前最新值')
    // 防抖在排（1.5s 真实 timer——本用例内永不触发；立存不得依赖 timer 通道）
    useNotesStore.getState().saveSoon('ps-1')
    switchTabFlushFirst('ps-2')
    expect(useReaderStore.getState().activeId).toBe('ps-2')
    await drain()
    expect(world.submitCallsArr).toHaveLength(1)
    expect(world.submitCommandsArr).toContain('paper-note-save')
    expect(mocks.notesSave).not.toHaveBeenCalled()
    expect(repos.notes.findByPaper('ps-1')?.contentMd).toBe('切走前最新值')
    const draft = useNotesStore.getState().noteByPaper['ps-1']
    expect(draft?.contentMd).toBe('切走前最新值')
    expect(draft?.pending).toBe(false)
  })

  it('[回炉 W-3 迁移] error 相留下=零弃改：注册表残留保留（重挂载恢复面不丢）', async () => {
    const anno = makeAnnotation('批注残留')
    useReaderStore.setState({
      tabs: { 'pw-3': makeTab('pw-3', { annotations: [anno] }) },
      order: ['pw-3'],
      activeId: 'pw-3'
    })
    saveAnnotationDraft(anno.id, '残留草稿', true)
    expect(hasPendingAnnotationDrafts()).toBe(true)
    useReaderStore.getState().markTabDirty('pw-3')
    const closing = requestCloseTab('pw-3')
    await drain()
    expect(useReaderStore.getState().tabs['pw-3']?.closing?.phase).toBe('error')
    chooseCloseTabDecision('pw-3', false)
    await expect(closing).resolves.toBe(false)
    // 留下=不弃改：注册表条目保留（take 消费后回填——恢复面在场）
    expect(hasPendingAnnotationDrafts()).toBe(true)
    expect(takeAnnotationDraft(anno.id)?.comment).toBe('残留草稿')
  })

  it('[回炉 W-4] flushNow rejection→error 相承接（不未处理 rejection）', async () => {
    useReaderStore.setState({
      tabs: { 'pw-4': makeTab('pw-4') },
      order: ['pw-4'],
      activeId: 'pw-4'
    })
    await seedDirtyNote('pw-4', '同步抛稿')
    // [W12-E2 02b] 失败注入=真实 DB 权威行正文漂移（严格条件写拒绝；旧 notes.save
    // 同步抛注入面随写路退役——失败承接面同格）
    driftNoteRow('pw-4')
    const closing = requestCloseTab('pw-4')
    await drain()
    expect(useReaderStore.getState().tabs['pw-4']?.closing?.phase).toBe('error')
    expect(world.submitCallsArr).toHaveLength(1)
    chooseCloseTabDecision('pw-4', false)
    await expect(closing).resolves.toBe(false)
    expect(mocks.notesSave).not.toHaveBeenCalled()
  })
})

/** confirm/error 相 Dialog 直挂（不经 TabBar——决策注入面用例共用） */
function mountDialogHostProbe(): void {
  const probeHost = document.createElement('div')
  document.body.appendChild(probeHost)
  const probeRoot = createRoot(probeHost)
  act(() => {
    probeRoot.render(<CloseTabDialogHost />)
  })
  probeRoots.push(probeRoot)
  probeHosts.push(probeHost)
}

const probeRoots: Array<Root> = []
const probeHosts: Array<HTMLElement> = []

afterEach(() => {
  for (const r of probeRoots.splice(0)) {
    act(() => {
      r.unmount()
    })
  }
  for (const h of probeHosts.splice(0)) {
    h.remove()
  }
})
