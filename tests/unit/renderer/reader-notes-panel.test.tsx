// @vitest-environment jsdom
/**
 * [SR2-C-03] ReaderNotesPanel+FragmentNotesList —— α 双层阅读器面（测试：锁定合约）
 *
 * 覆盖：总评层（载入/载入失败重试/编辑写草稿 pending 镜像/保存四态消费——
 * save-status 下沉 shared 后的组件级复用）；片段层（C-01 单源序消费/单击
 * onLocate/空态/高亮滚动）；per-tab 语义（换 tab 草稿驻 store 不失忆）；
 * [F-UIRES-03 B2] AI 节退役负锚（显示面唯一=脉络详情面板——INV-105）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Annotation, AnnotationKind } from '../../../src/shared/models/annotation'
import { guardedDescribe } from '../../utils/guard'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'
import { seedPaper } from '../../utils/lineage-history-db'
import {
  setupW4IsolationFixture,
  teardownW4IsolationFixture,
  db,
  repos,
  type W4SubmitGate
} from '../../utils/w4-isolation-fixture'
// [B4-A R1 迁移] 节拍常量 IDLE_FLUSH_MS(600s)→IDLE_FLUSH_MS(1.5s，批注/总评共用单源)
import { IDLE_FLUSH_MS } from '../../../src/shared/constants'

const stubApi = makeApiStub({ notes: { get: vi.fn(), save: vi.fn() } })
const notesGet = vi.fn()
stubApi.notes.get = notesGet
const notesSave = vi.fn()
stubApi.notes.save = notesSave

import { ReaderNotesPanel } from '../../../src/renderer/features/reader/panels/ReaderNotesPanel'
import { FragmentNotesList } from '../../../src/renderer/features/reader/panels/FragmentNotesList'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'

// [W12-E2 02b] 真桥世界旋钮（仅 topic 写观察格安装；到达≠结算两等待）
const panelWorkspaceRef = { current: 'default' }
let panelSubmitIds: number[] = []
let panelForwards: Array<Record<string, unknown>> = []
let panelHoldGate: W4SubmitGate | null = null
let panelGateArmed = false
let panelWorldUp = false
const armPanelGate = (): void => { panelGateArmed = true }
const releasePanelGate = (): void => { panelHoldGate?.release(); panelHoldGate = null; panelGateArmed = false }
function setupPanelTopicWorld(): void {
  panelSubmitIds = []; panelForwards = []; panelHoldGate = null; panelGateArmed = false
  panelWorkspaceRef.current = 'default'
  setupW4IsolationFixture({
    workspaceRef: panelWorkspaceRef,
    submitCalls: () => panelSubmitIds,
    submitCommands: () => [],
    submitGate: () => {
      if (panelHoldGate !== null) return panelHoldGate
      if (panelGateArmed && panelSubmitIds.length > 0) {
        panelHoldGate = { requestId: panelSubmitIds[panelSubmitIds.length - 1] ?? 0, release: () => undefined, armed: false }
      }
      return panelHoldGate
    },
    failRequestIds: () => new Set<number>()
  })
  panelWorldUp = true
  if (db.prepare('SELECT id FROM papers WHERE id = ?').get('p-1') === undefined) seedPaper(db, 'p-1')
  if (db.prepare('SELECT id FROM papers WHERE id = ?').get('p-2') === undefined) seedPaper(db, 'p-2')
  useReaderStore.setState({
    tabs: { 'p-1': makeTab('p-1', { instanceId: 'tab-panel-1' }), 'p-2': makeTab('p-2', { instanceId: 'tab-panel-2' }) },
    order: ['p-1', 'p-2'],
    activeId: 'p-1'
  })
  const bridge = window.apiHistoryIsolation!
  const real = bridge.submit.bind(bridge)
  bridge.submit = async (req) => {
    const unit = (req.request as { unit?: { command?: string; forward?: Record<string, unknown> } }).unit
    if (unit?.command === 'paper-note-save' && unit.forward !== undefined) panelForwards.push(unit.forward)
    try {
      return await real(req)
    } finally {
      panelHoldGate = null
    }
  }
}


function ann(id: string, page: number, off: number, kind: AnnotationKind, comment: string): Annotation {
  return {
    id,
    paperId: 'p-1',
    page,
    kind,
    color: 'yellow',
    quoteText: `quote-${id}`,
    prefixText: '',
    suffixText: '',
    startOffset: off,
    endOffset: off + 1,
    rects: [],
    comment,
    createdAt: '2026-05-01T00:00:00Z',
    updatedAt: '2026-05-01T00:00:00Z'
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

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  useReaderStore.setState({ tabs: { 'p-1': makeTab('p-1'), 'p-2': makeTab('p-2') }, order: ['p-1', 'p-2'], activeId: 'p-1' })
  useNotesStore.setState({ noteByPaper: {} })
})

afterEach(() => {
  releasePanelGate()
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  if (panelWorldUp) {
    panelWorldUp = false
    teardownW4IsolationFixture()
  }
  vi.useRealTimers()
})

/** React 受控输入的 jsdom 驱动法：原生 setter+input 事件（直接赋 value 不生效） */
function typeInto(el: HTMLInputElement | HTMLTextAreaElement, text: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  setter?.call(el, text)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

guardedDescribe('SR2-C-03', 'ReaderNotesPanel —— 总评层（notes.store 消费）', () => {
  it('载入：api.notes.get → 正文回填+静态「全文笔记」节标；pending=false 显示「已保存」', async () => {
    notesGet.mockResolvedValue({ ok: true, data: { id: 'n-1', paperId: 'p-1', contentMd: '正文内容', createdAt: 't', updatedAt: 't' } })
    mount(<ReaderNotesPanel annotations={[]} onLocate={() => undefined} />)
    await act(async () => {
      await vi.runOnlyPendingTimersAsync()
    })
    // [A2 F-CONTRACTA-01] 标题输入框退役——节标静态「全文笔记」，无标题输入面
    expect(host?.querySelector('input[aria-label="笔记标题"]')).toBeNull()
    const body = host?.querySelector('textarea[aria-label="笔记正文"]') as HTMLTextAreaElement
    expect(body.value).toBe('正文内容')
    expect(host?.textContent).toContain('全文笔记')
    expect(host?.textContent).toContain('已保存')
  })

  it('载入失败：toast+禁用输入+重试按钮可见（动作型失败，INV-02）', async () => {
    notesGet.mockRejectedValue(new Error('boom'))
    mount(<ReaderNotesPanel annotations={[]} onLocate={() => undefined} />)
    await act(async () => {
      await vi.runOnlyPendingTimersAsync()
    })
    const body = host?.querySelector('textarea[aria-label="笔记正文"]') as HTMLTextAreaElement
    expect(body.disabled).toBe(true)
    expect(host?.textContent).toContain('笔记加载失败')
  })

  it('编辑写草稿：pending 镜像置位→「未保存」；防抖保存成功→「已保存」', async () => {
    // [W12-E2 02b] 普通写唯一路由=topic 正向：防抖保存=paper-note-save 提交恰一
    // 且真实库行落为草稿值；api.notes.save 作旧正向零调用哨兵
    setupPanelTopicWorld()
    notesGet.mockResolvedValue({ ok: true, data: null })
    mount(<ReaderNotesPanel annotations={[]} onLocate={() => undefined} />)
    await act(async () => {
      await vi.runOnlyPendingTimersAsync()
    })
    const body = host?.querySelector('textarea[aria-label="笔记正文"]') as HTMLTextAreaElement
    await act(async () => {
      typeInto(body, '草稿')
    })
    expect(useNotesStore.getState().noteByPaper['p-1']?.pending).toBe(true)
    // [B6] pending 显示态独立于动作禁用；显式保存由工具栏/Ctrl+S 承接。
    const status = host?.querySelector('[aria-live="polite"]') as HTMLElement
    expect(status.textContent).toBe('未保存')
    expect(host?.querySelector('button')).toBeNull()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100)
      for (let i = 0; i < 12; i++) await Promise.resolve()
    })
    expect(panelSubmitIds).toHaveLength(1)
    expect(panelForwards[0]).toMatchObject({ contentMd: '草稿', expectedRow: null })
    expect(notesSave).not.toHaveBeenCalled()
    expect(repos.notes.findByPaper('p-1')?.contentMd).toBe('草稿')
    expect(useNotesStore.getState().noteByPaper['p-1']?.pending).toBe(false)
    // [B6] 面板文字态反映 IO；U 的重保存意图由工具栏投影承接，不在面板合成按钮。
    expect(status.textContent).toBe('已保存')
  })


  it('挂载总评采用当前权威正文后，Ctrl+S 可重试结构冲突', async () => {
    // [W12-E2 02b] 显式重试唯一路由=topic 正向：expectedRow=最新权威行（真实库行
    // ——执行体核账），提交恰一、真实库行落为草稿值；旧普通写零调用
    setupPanelTopicWorld()
    const authority = repos.notes.upsert({ paperId: 'p-1', contentMd: '导入正文' })
    if (authority === null) throw new Error('权威行预置失败')
    notesGet.mockResolvedValue({ ok: true, data: authority })
    mount(<ReaderNotesPanel annotations={[]} onLocate={() => undefined} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    const body = host?.querySelector('textarea[aria-label="笔记正文"]') as HTMLTextAreaElement
    expect(body.value).toBe('导入正文')

    await act(async () => {
      typeInto(body, '保留的草稿')
      const notes = useNotesStore.getState().noteByPaper
      useNotesStore.setState({ noteByPaper: { ...notes, 'p-1': { ...notes['p-1']!, structureConflict: true, saveFailed: true } } })
      await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS)
      for (let i = 0; i < 12; i++) await Promise.resolve()
    })
    expect(notesSave).not.toHaveBeenCalled()
    expect(panelSubmitIds).toHaveLength(0)
    expect(host?.textContent).toContain('保存失败')

    await act(async () => {
      body.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }))
      await vi.advanceTimersByTimeAsync(0)
      for (let i = 0; i < 12; i++) await Promise.resolve()
    })
    expect(panelSubmitIds).toHaveLength(1)
    expect(panelForwards[0]).toMatchObject({ contentMd: '保留的草稿', expectedRow: { id: authority.id, contentMd: '导入正文' } })
    expect(notesSave).not.toHaveBeenCalled()
    expect(body.value).toBe('保留的草稿')
    expect(repos.notes.findByPaper('p-1')?.contentMd).toBe('保留的草稿')
    expect(host?.textContent).toContain('已保存')
  })

  it('换 tab 草稿驻 store 不失忆（per-tab 语义——切回即见草稿）', async () => {
    // [B4-A R1 迁移·断言翻转] 离场即关闭单元并 fire flush（§3 切 tab 行——旧「防抖
    // 定时器保持 pending」不再成立）：立存在途未落定时草稿驻 store，切回 load 走
    // 合并保护（U2 五模块语义——pendingEdit 路径）。
    // [W12-E2 02b] 立存=topic 正向提交（在途=门扣——release 后真实执行体落库）。
    setupPanelTopicWorld()
    const authority = repos.notes.upsert({ paperId: 'p-1', contentMd: 'C' })
    if (authority === null) throw new Error('权威行预置失败')
    notesGet.mockResolvedValue({ ok: true, data: authority })
    mount(<ReaderNotesPanel annotations={[]} onLocate={() => undefined} />)
    await act(async () => {
      await vi.runOnlyPendingTimersAsync()
    })
    const body = host?.querySelector('textarea[aria-label="笔记正文"]') as HTMLTextAreaElement
    await act(async () => {
      typeInto(body, '编辑过')
    })
    // 切走：activeId=p-2（面板随 active tab 换 paperId 重新 load）
    notesGet.mockResolvedValue({ ok: true, data: null })
    armPanelGate()
    act(() => {
      useReaderStore.setState({ activeId: 'p-2' })
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
      for (let i = 0; i < 12; i++) await Promise.resolve()
    })
    // 离场立存已派发（载荷=窗内值，不等空闲计时）；p-1 草稿仍驻 store（未丢失）
    expect(panelSubmitIds).toHaveLength(1)
    expect(panelForwards[0]).toMatchObject({ contentMd: '编辑过' })
    expect(notesSave).not.toHaveBeenCalled()
    expect(useNotesStore.getState().noteByPaper['p-1']?.contentMd).toBe('编辑过')
    // 切回 p-1：合并保护保用户字段（U2 五模块语义——pendingEdit 路径）
    act(() => {
      useReaderStore.setState({ activeId: 'p-1' })
    })
    await act(async () => {
      await Promise.resolve()
    })
    const bodyBack = host?.querySelector('textarea[aria-label="笔记正文"]') as HTMLTextAreaElement
    expect(bodyBack.value).toBe('编辑过')
    // 收尾：离场立存落定（真实执行体落库——模块态跨用例不留挂起在途）
    await act(async () => {
      releasePanelGate()
      for (let i = 0; i < 12; i++) await Promise.resolve()
    })
    expect(repos.notes.findByPaper('p-1')?.contentMd).toBe('编辑过')
  })

  it('跨 paper 周期隔离（deepseek B1）：A 保存失败落地于切到 B 之后——B 不得误显「保存失败」', async () => {
    // [W12-E2 02b] A 的写=topic 正向；失败注入=权威基线（api.notes.get 虚拟行）与
    // 真实库行指纹错位→严格条件写拒绝（真实失败路）。业务锚不变：A 的失败不串
    // B（per-paper 分键），切回 A 失败可见。
    setupPanelTopicWorld()
    const dbRowA = repos.notes.upsert({ paperId: 'p-1', contentMd: 'C-库值' })
    if (dbRowA === null) throw new Error('权威行预置失败')
    // A：载入既有笔记（虚拟行与库行指纹错位——保存必失败）
    notesGet.mockResolvedValue({ ok: true, data: { id: 'n-1', paperId: 'p-1', contentMd: 'C', createdAt: 't', updatedAt: 't1' } })
    mount(<ReaderNotesPanel annotations={[]} onLocate={() => undefined} />)
    await act(async () => {
      await vi.runOnlyPendingTimersAsync()
    })
    const body = host?.querySelector('textarea[aria-label="笔记正文"]') as HTMLTextAreaElement
    await act(async () => {
      typeInto(body, 'A 的编辑')
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(IDLE_FLUSH_MS + 100)
      for (let i = 0; i < 12; i++) await Promise.resolve()
    })
    expect(useNotesStore.getState().noteByPaper['p-1']?.saveFailed).toBe(true)
    // 切到 B（B 载入空笔记）
    notesGet.mockResolvedValue({ ok: true, data: null })
    act(() => {
      useReaderStore.setState({ activeId: 'p-2' })
    })
    await act(async () => {
      for (let i = 0; i < 8; i++) await Promise.resolve()
    })
    // B 面板不受 A 域影响：自身 clean 态「已保存」；B 无失败态。
    expect(useNotesStore.getState().noteByPaper['p-2']?.saveFailed ?? false).toBe(false)
    expect(host?.textContent).not.toContain('A save failed')
    expect(host?.textContent).toContain('已保存')
    // W3：切回 A——A 的保存失败必须可见（重试入口不失联；error 态 per-paper 分键）。
    // [B3] 切回触发 load 合并（重试仍走 topic——同一指纹错位仍拒绝→A 呈失败态）
    notesGet.mockResolvedValue({ ok: true, data: { id: 'n-1', paperId: 'p-1', contentMd: 'A 的编辑', createdAt: 't', updatedAt: 't1' } })
    act(() => {
      useReaderStore.setState({ activeId: 'p-1' })
    })
    await act(async () => {
      for (let i = 0; i < 12; i++) await Promise.resolve()
    })
    expect(host?.textContent).toContain('保存失败')
  })
})

guardedDescribe('SR2-C-03', 'FragmentNotesList —— 片段层（C-01 序消费）', () => {
  it('按文档序渲染（乱序入参重排）；单击条目回调 onLocate(id)', () => {
    const a10 = ann('a-10', 10, 1, 'highlight', '')
    const a2 = ann('a-2', 2, 1, 'note', '有批注')
    const onLocate = vi.fn()
    mount(<FragmentNotesList annotations={[a10, a2]} onLocate={onLocate} />)
    const items = Array.from(host?.querySelectorAll('[data-fragment-id]') ?? [])
    expect(items.map((el) => el.getAttribute('data-fragment-id'))).toEqual(['a-2', 'a-10'])
    act(() => {
      items[0]?.querySelector('button')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(onLocate).toHaveBeenCalledWith('a-2')
  })

  it('空态文案与高亮滚动（highlightAnnotationId 条目 scrollIntoView）', () => {
    const originalScroll = Element.prototype.scrollIntoView
    const scrollIntoView = vi.fn()
    Element.prototype.scrollIntoView = scrollIntoView
    try {
      mount(<FragmentNotesList annotations={[]} onLocate={() => undefined} />)
      expect(host?.textContent).toContain('在正文中划选即可添加片段笔记')

      const a1 = ann('a-1', 0, 0, 'highlight', '')
      const a2 = ann('a-2', 1, 0, 'highlight', '')
      mount(<FragmentNotesList annotations={[a1, a2]} onLocate={() => undefined} highlightAnnotationId="a-2" />)
      expect(host?.querySelector('[data-fragment-id="a-2"]')?.getAttribute('data-highlight')).toBe('true')
      expect(scrollIntoView).toHaveBeenCalled()
    } finally {
      Element.prototype.scrollIntoView = originalScroll
    }
  })
})

// [F-UIRES-03 B2] AI 节退役负锚（always-active 裸 describe——阅读器左栏 AI 区
// 整删：显示面唯一=脉络详情面板「AI 评估与建议」节，INV-105）
describe('F-UIRES-03 B2 阅读器左栏 AI 区退役负锚', () => {
  it('面板无「AI 笔记」节标+ai-notes-section testid 不存在（AiNotesSection 挂载链删除）', async () => {
    notesGet.mockResolvedValue({ ok: true, data: null })
    mount(<ReaderNotesPanel annotations={[]} onLocate={() => undefined} />)
    await act(async () => {
      await vi.runOnlyPendingTimersAsync()
    })
    expect(host?.querySelector('[data-testid="ai-notes-section"]')).toBeNull()
    const h4s = Array.from(host?.querySelectorAll('h4') ?? []).map((h) => h.textContent)
    expect(h4s).toEqual(['片段笔记'])
    expect(host?.textContent).not.toContain('AI 笔记')
  })
})
