// @vitest-environment jsdom
/**
 * [F-UIRES-03 B3] ReaderNotesPanel 保存状态文字 + 卸载面 flush —— 组件级契约
 * （always-active，不经 guardedDescribe——INV-106 强制面）。
 *
 * 覆盖：四态文字（clean 静默/dirty「未保存」/saving「保存中」/error
 * 「保存失败」）；B6 后面板不渲染保存钮，定稿统一走工具栏保存/Ctrl+S；
 * 卸载三族之关面板族（pending∧error 卸载→立即重试一次）与
 * 切文献族（saving∧pending 在途→flush 等在途完成后立即落盘）。切走切回/
 * 退出两族=notes-store-b3.test.ts（store 级）。
 */
import { expectNoteSettled } from './save-feedback-assert'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import type { TabState } from '../../../src/renderer/features/reader/state/reader.store'
// [B4-A R1 迁移] 节拍常量 IDLE_FLUSH_MS(600s)→IDLE_FLUSH_MS(1.5s，批注/总评共用单源)
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'
import type { W4SubmitGate } from '../../utils/w4-isolation-fixture'


const stubApi = makeApiStub({ notes: { get: vi.fn(), save: vi.fn() } })
const notesGet = vi.fn()
stubApi.notes.get = notesGet
const notesSave = vi.fn()
stubApi.notes.save = notesSave

// [W12-E2 02b] 真桥世界旋钮（普通写唯一路由=paper-note-save topic 提交；到达
// 计数由夹具 knobs 承担，本层只记载荷与门扣；失败注入=权威基线与库行指纹错位）
const b3WorkspaceRef = { current: 'default' }
const b3SubmitIds: number[] = []
const b3Forwards: Array<Record<string, unknown>> = []
let b3HoldGate: W4SubmitGate | null = null
let b3GateArmed = false
const b3ArmGate = (): void => { b3GateArmed = true }
const b3ReleaseGate = (): void => { b3HoldGate?.release(); b3HoldGate = null; b3GateArmed = false }

/** 动态装载：vi.resetModules 隔离 notes.store 模块级编辑元数据（flush 语义依赖
 *  pendingEdit/timer 干净起点——静态导入跨用例残留）。夹具动态 import（同一新
 *  模块态）；db 每用例新建（teardown 关闭）。 */
async function loadPanel() {
  vi.resetModules()
  const fixture = await import('../../utils/w4-isolation-fixture')
  const factories = await import('../../utils/factories')
  ;(await import('../../../src/renderer/shared/history/reader-history-backend')).configureReaderHistoryBackend('reader')
  ;(await import('../../../src/renderer/shared/history/reader-history-backend')).setReaderHistoryWorkspaceId('default')
  b3SubmitIds.length = 0; b3Forwards.length = 0; b3HoldGate = null; b3GateArmed = false
  b3WorkspaceRef.current = 'default'
  // 夹具传递再求值 api-client-mock（resetModules 后新 stubState）——对本模块态
  // 重注册 notes 桩（同一 mock 引用），fresh notes.store 才能拿到 notes.get/save
  const { makeApiStub } = await import('../../utils/api-client-mock')
  makeApiStub({ notes: { get: notesGet, save: notesSave } })
  fixture.setupW4IsolationFixture({
    workspaceRef: b3WorkspaceRef,
    submitCalls: () => b3SubmitIds,
    submitCommands: () => [],
    submitGate: () => {
      if (b3HoldGate !== null) return b3HoldGate
      if (b3GateArmed && b3SubmitIds.length > 0) {
        b3HoldGate = { requestId: b3SubmitIds[b3SubmitIds.length - 1] ?? 0, release: () => undefined, armed: false }
      }
      return b3HoldGate
    },
    failRequestIds: () => new Set<number>()
  })
  const { seedPaper } = await import('../../utils/lineage-history-db')
  if (fixture.db.prepare('SELECT id FROM papers WHERE id = ?').get('p-1') === undefined) seedPaper(fixture.db, 'p-1')
  if (fixture.db.prepare('SELECT id FROM papers WHERE id = ?').get('p-2') === undefined) seedPaper(fixture.db, 'p-2')
  const { useReaderStore } = await import('../../../src/renderer/features/reader/state/reader.store')
  const tabs: Record<string, TabState> = {
    'p-1': factories.makeTab('p-1', { instanceId: 'tab-b3-1' }),
    'p-2': factories.makeTab('p-2', { instanceId: 'tab-b3-2' })
  }
  useReaderStore.setState({ tabs, order: ['p-1', 'p-2'], activeId: 'p-1' })
  const [panelMod, notesMod, readerMod] = await Promise.all([
    import('../../../src/renderer/features/reader/panels/ReaderNotesPanel'),
    import('../../../src/renderer/features/notes/notes.store'),
    import('../../../src/renderer/features/reader/state/reader.store')
  ])
  // 桥 submit 观测包装：载荷入 b3Forwards（到达计数由夹具 knobs 承担）
  const bridge = window.apiHistoryIsolation!
  const real = bridge.submit.bind(bridge)
  bridge.submit = async (req) => {
    const unit = (req.request as { unit?: { command?: string; forward?: Record<string, unknown> } }).unit
    if (unit?.command === 'paper-note-save' && unit.forward !== undefined) b3Forwards.push(unit.forward)
    try {
      return await real(req)
    } finally {
      b3HoldGate = null
    }
  }
  return {
    Panel: panelMod.ReaderNotesPanel,
    useNotesStore: notesMod.useNotesStore,
    useReaderStore: readerMod.useReaderStore,
    fixture
  }
}

let root: Root | null = null
let host: HTMLDivElement | null = null

function mount(node: JSX.Element): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(node)
  })
}

/** 微任务多轮冲刷（flush 链=await 在途→回调→再派发，跨 4~6 个 tick） */
async function flushMicro(turns = 8): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve()
  }
}

/** React 受控输入的 jsdom 驱动法：原生 setter+input 事件 */
function typeInto(el: HTMLInputElement | HTMLTextAreaElement, text: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  setter?.call(el, text)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

/** 面板保存状态文字（B6 后面板只保留 IO/U 文字态，不再渲染保存钮） */
function savedText(): string {
  const span = host?.querySelector('[aria-live="polite"]')
  return span?.textContent ?? ''
}

describe('F-UIRES-03 B3 ReaderNotesPanel 保存状态文字+卸载面', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
  })

  afterEach(async () => {
    await act(async () => {
      b3ReleaseGate() // 释放悬置门扣（旧在途承诺落定——inflight 不跨用例泄漏）
      for (let i = 0; i < 12; i++) await Promise.resolve()
    })
    act(() => {
      root?.unmount()
    })
    root = null
    host?.remove()
    host = null
    const fixture = await import('../../utils/w4-isolation-fixture')
    if (typeof window.apiHistoryIsolation !== 'undefined') fixture.teardownW4IsolationFixture()
    vi.useRealTimers()
  })

  it('四态文字全格：clean 静默→dirty 未保存→saving 保存中→error 保存失败', async () => {
    const { Panel, useNotesStore, fixture } = await loadPanel()
    notesGet.mockResolvedValue({ ok: true, data: null })
    // error 注入=端态漂移（权威基线缺行 vs 库行在场→严格条件写拒绝）
    fixture.repos.notes.upsert({ paperId: 'p-1', contentMd: '漂移' })
    mount(<Panel annotations={[]} onLocate={() => undefined} />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })

    // clean：保留播报区，不播报成功。
    expectNoteSettled(host!)
    const status = host?.querySelector('[aria-live="polite"]')
    expect(status?.getAttribute('aria-live')).toBe('polite')
    expect(host?.querySelector('button')).toBeNull()

    // dirty：面板文字态为「未保存」，定稿入口在工具栏。
    const body = host?.querySelector('textarea[aria-label="笔记正文"]') as HTMLTextAreaElement
    await act(async () => {
      typeInto(body, '草稿')
    })
    expect(savedText()).toBe('未保存')

    // saving：面板文字态为「保存中」（提交到达＝门扣在途）。
    b3ArmGate()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100)
      for (let i = 0; i < 12; i++) await Promise.resolve()
    })
    expect(b3SubmitIds).toHaveLength(1)
    expect(notesSave).not.toHaveBeenCalled()
    expect(savedText()).toBe('保存中')

    // error：面板文字态为「保存失败」（释放门扣——漂移行核指纹拒绝）。
    await act(async () => {
      b3ReleaseGate()
      await flushMicro()
    })
    expect(useNotesStore.getState().noteByPaper['p-1']?.saveFailed).toBe(true)
    expect(savedText()).toBe('保存失败')
  })

  it('idle 定时落盘：dirty 态到 1.5s 即派发且 timer 清零', async () => {
    const { Panel, useNotesStore, fixture } = await loadPanel()
    notesGet.mockResolvedValue({ ok: true, data: null })
    mount(<Panel annotations={[]} onLocate={() => undefined} />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    const body = host?.querySelector('textarea[aria-label="笔记正文"]') as HTMLTextAreaElement
    await act(async () => {
      typeInto(body, '草稿')
    })
    expect(vi.getTimerCount()).toBe(1) // idle 定时器在排

    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
      for (let i = 0; i < 12; i++) await Promise.resolve()
    })
    expect(b3SubmitIds).toHaveLength(1) // 立即落盘（未推进定时器）
    expect(b3Forwards[0]).toMatchObject({ paperId: 'p-1', contentMd: '草稿', expectedRow: null })
    expect(notesSave).not.toHaveBeenCalled()
    expect(fixture.repos.notes.findByPaper('p-1')?.contentMd).toBe('草稿')
    // [B6] 面板无点击清防抖动作；idle 落库后文本控制器计时器也已归零。
    expect(vi.getTimerCount()).toBe(0)
    expect(useNotesStore.getState().noteByPaper['p-1']?.pending).toBe(false)
    expectNoteSettled(host!)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100)
    })
    expect(b3SubmitIds).toHaveLength(1)
  })

  it('error idle 落库失败：面板失败态可见且不自动重试', async () => {
    const { Panel, useNotesStore, fixture } = await loadPanel()
    notesGet.mockResolvedValue({ ok: true, data: null })
    // 失败注入=权威基线缺行 vs 库行在场→严格条件写拒绝（真实失败路）
    const drifted = fixture.repos.notes.upsert({ paperId: 'p-1', contentMd: '库中已有' })
    if (drifted === null) throw new Error('漂移行预置失败')
    mount(<Panel annotations={[]} onLocate={() => undefined} />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    const body = host?.querySelector('textarea[aria-label="笔记正文"]') as HTMLTextAreaElement
    await act(async () => {
      typeInto(body, '草稿')
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100)
      for (let i = 0; i < 12; i++) await Promise.resolve()
    })
    expect(savedText()).toBe('保存失败')
    expect([...new Set(b3SubmitIds)]).toHaveLength(1) // 一次派发=一请求号（含核账重发）
    expect(notesSave).not.toHaveBeenCalled()
    expect(useNotesStore.getState().noteByPaper['p-1']?.saveFailed).toBe(true)
    expect(useNotesStore.getState().noteByPaper['p-1']?.pending).toBe(true)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
      for (let i = 0; i < 12; i++) await Promise.resolve()
    })
    expect([...new Set(b3SubmitIds)]).toHaveLength(1)
    expect(savedText()).toBe('保存失败')
  })

  it('序列族·关面板：pending∧error 卸载→卸载前以 pending 合并态立即重试落盘一次', async () => {
    const { Panel, useNotesStore, fixture } = await loadPanel()
    notesGet.mockResolvedValue({ ok: true, data: null })
    // 首写失败=端态漂移；重试成功=端态复位（漂移行删除——expected 缺行 vs 库缺行）
    const drifted = fixture.repos.notes.upsert({ paperId: 'p-1', contentMd: '库中已有' })
    if (drifted === null) throw new Error('漂移行预置失败')
    mount(<Panel annotations={[]} onLocate={() => undefined} />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    const body = host?.querySelector('textarea[aria-label="笔记正文"]') as HTMLTextAreaElement
    await act(async () => {
      typeInto(body, '草稿')
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100) // error（无 timer、无在途）
      for (let i = 0; i < 12; i++) await Promise.resolve()
    })
    expect(useNotesStore.getState().noteByPaper['p-1']?.saveFailed).toBe(true)
    expect([...new Set(b3SubmitIds)]).toHaveLength(1)
    expect(notesSave).not.toHaveBeenCalled()

    // 端态复位：漂移行经测试库直删（参数绑定；repo 无独立删除——V02a），重试可成功
    expect(fixture.db.prepare('DELETE FROM notes WHERE id = ?').run(drifted.id).changes).toBe(1)
    act(() => {
      root?.unmount() // 关面板/组件卸载
    })
    root = null
    await act(async () => {
      await flushMicro()
    })
    // 卸载前立即重试一次（载荷=pending 合并态）
    expect([...new Set(b3SubmitIds)]).toHaveLength(2)
    expect(b3Forwards[1]).toMatchObject({ paperId: 'p-1', contentMd: '草稿' })
    expect(fixture.repos.notes.findByPaper('p-1')?.contentMd).toBe('草稿')
    expect(useNotesStore.getState().noteByPaper['p-1']?.pending).toBe(false) // 重试成功
  })

  it('序列族·切文献：saving∧pending 在途→paperId 变化触发 flush（在途完成后立即落盘）', async () => {
    const { Panel, useNotesStore, useReaderStore, fixture } = await loadPanel()
    notesGet.mockResolvedValue({ ok: true, data: null })
    mount(<Panel annotations={[]} onLocate={() => undefined} />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    const body = host?.querySelector('textarea[aria-label="笔记正文"]') as HTMLTextAreaElement
    await act(async () => {
      typeInto(body, '第一次')
    })
    // p-1 在途=门扣
    b3ArmGate()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100)
      for (let i = 0; i < 12; i++) await Promise.resolve()
    })
    await act(async () => {
      typeInto(body, '第二次') // saving∧pending（缓冲）
    })

    act(() => {
      useReaderStore.setState({ activeId: 'p-2' }) // 切文献（组件在、paperId 变）
    })
    await act(async () => {
      await flushMicro(3)
    })
    expect([...new Set(b3SubmitIds)]).toHaveLength(1) // 在途未完成不抢发
    expect(notesSave).not.toHaveBeenCalled()

    await act(async () => {
      b3ReleaseGate() // 在途完成（真实执行体落库）
      await flushMicro()
    })
    // 在途完成后立即（不等新防抖）以 pending 合并态落盘
    expect([...new Set(b3SubmitIds)]).toHaveLength(2)
    expect(b3Forwards[1]).toMatchObject({ paperId: 'p-1', contentMd: '第二次' })
    expect(fixture.repos.notes.findByPaper('p-1')?.contentMd).toBe('第二次')
    expect(useNotesStore.getState().noteByPaper['p-1']?.pending).toBe(false)
  })
})
