// @vitest-environment jsdom
/**
 * [F-UIRES-02 批 B] 小按钮图标化面 —— 锁定合约（always-active，不经
 * guardedDescribe——宪法 K3 条款）。
 *
 * 覆盖（行为锁=sr-only/aria-label/title/svg 存在性断言——票面：仅图标+
 * 悬停汉字 title+aria-label 同源；textContent 经 sr-only span 保受锁精确
 * 匹配断言零改）：
 * - 共享件：Dialog/Toast 关闭 X（title=aria-label 同源+svg）。
 * - Reader 域：ReaderSearchBox 三钮（‹›× title 补齐+同源）/SelectionToolbar
 *   三动作钮（高亮/下划线/备注 svg+title 同源+textContent 保活——受锁
 *   selection-layer:268 与 e2e accessible name 面）/AnnotationEditor 五钮
 *   （撤销/重做/保存/删除/取消——data-testid 保活+title+textContent 恰=原
 *   文本，受锁 annotation-popups-autosave:217 与 annotation-menu:64 面）。
 * - 标签域：TagEditor chip ×与「添加」（aria-label 保活+title 同源）。
 * - 脉络域：EdgeMenu 确定钮（textContent '确定' 保活——受锁
 *   lineage-edge-edit-menu:245 面）/LineageToolbar 保存·选择·撤销·重做（随态
 *   title+aria-label 同源+textContent 保活）/工具栏左右栏开关 LineagePaneToggles
 *   收起展开（title/aria-label 保活——[B5 设计稿 §3.4 wave C 2026-11-25] 原 LineageNavPane
 *   窗格内收起/展开钮迁工具栏动态开关；「删除窗格内重复按钮的存在性前提」断言翻转）。
 *   [A1b F-CONTRACTA-01 2026-10-04] LineageSideTags ＋钮/
 *   chip × 两用例随脉络私有标签域退役删除（标签唯一源=文献库域）。
 * - 课题域：WorkspaceRenameRow 确定/取消（textContent 保活——受锁
 *   workspaces e2e accessible name 面）。
 * - 壳层：TitleBarControls 三键 title 补齐（与 aria-label 同源——R11）。
 * - R14 组词守卫锁（C5）：EdgeMenu 确定钮组词期不提交（workspaces 面 RR2
 *   同款已在批 A workspaces-page-keys:244 锁过；LineageSideTags 面随 A1b 删）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'

const stubApi = makeApiStub({
  tags: { list: vi.fn(), upsert: vi.fn(), attach: vi.fn(), detach: vi.fn() },
  lineage: { graph: vi.fn(), upsertLineTypes: vi.fn() },
  folders: { list: vi.fn() },
  notes: { get: vi.fn(), save: vi.fn() },
  reader: {}
})

import { Dialog } from '../../../src/renderer/shared/ui/Dialog'
import { ToastHost } from '../../../src/renderer/shared/ui/Toast'
import type * as ToastStoreModule from '../../../src/renderer/shared/ui/toast-store'
import { ReaderSearchBox } from '../../../src/renderer/features/reader/view/ReaderSearchBox'
import { SelectionToolbar } from '../../../src/renderer/features/reader/interact/SelectionToolbar'
import { AnnotationEditor } from '../../../src/renderer/features/reader/view/AnnotationEditor'
import type { Annotation } from '../../../src/shared/models/annotation'
import { TagEditor } from '../../../src/renderer/features/tags/TagEditor'
import { useTagsStore } from '../../../src/renderer/features/tags/tags.store'
import { EdgeMenu } from '../../../src/renderer/features/lineage/EdgeMenu'
import { LineageToolbar } from '../../../src/renderer/features/lineage/LineageToolbar'
import { useLineagePaneControls } from '../../../src/renderer/features/lineage/use-lineage-pane-controls'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { LINE_TYPE_COLORS } from '../../../src/shared/models/lineage'
import { WorkspaceRenameRow } from '../../../src/renderer/features/workspaces/WorkspaceRenameRow'
import { TitleBarControls } from '../../../src/renderer/app/TitleBarControls'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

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

/** [B5 §3.4] 页面组合层同构 harness：左右栏控制经 useLineagePaneControls 注入工具栏 */
function ToolbarHarness(): JSX.Element {
  const panes = useLineagePaneControls()
  return <LineageToolbar graphName="主图" panes={panes} />
}

/** 同源断言单点：title 属性在场且与 aria-label 同值（票面明文同源条款） */
function expectSameLabel(btn: HTMLButtonElement): string {
  const title = btn.getAttribute('title')
  expect(title, 'title 属性在场（悬停汉字提示）').not.toBeNull()
  expect(btn.getAttribute('aria-label'), 'aria-label 与 title 同源').toBe(title)
  return title ?? ''
}

function expectSvg(btn: HTMLElement, label: string): void {
  const svg = btn.querySelector('svg')
  expect(svg, `${label} 应含 svg 图标子元素`).not.toBeNull()
  expect(svg?.getAttribute('aria-hidden'), `${label} svg 应 aria-hidden`).toBe('true')
}

/** 精确 textContent 找按钮（受锁断言同口径——sr-only span 保活验证面） */
function findBtnByText(text: string): HTMLButtonElement {
  const b = [...host!.querySelectorAll('button')].find((x) => x.textContent === text)
  expect(b, `按钮 ${text} 应在场（textContent 精确匹配）`).toBeDefined()
  return b as HTMLButtonElement
}

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
})

describe('F-UIRES-02 批 B 共享件——关闭 X 图标化', () => {
  it('Dialog 头关闭钮：svg+title/aria-label 同源「关闭对话框」', () => {
    mount(<Dialog open title="测试对话框" onClose={() => undefined}>内容</Dialog>)
    const btn = host!.querySelector<HTMLButtonElement>('[aria-label="关闭对话框"]')!
    expect(btn, '关闭钮在场').not.toBeNull()
    expectSameLabel(btn)
    expectSvg(btn, 'Dialog 关闭钮')
  })

  it('Toast 卡关闭钮：svg+title/aria-label 同源「关闭通知」', async () => {
    // showToast 在 api-client-mock 中被 spy 替换（队列不真蓄）——importActual
    // 取真 store 实例入队（mock 展开型共享真模块闭包：ToastHost 订阅同队列）
    const realStore = await vi.importActual<typeof ToastStoreModule>(
      '../../../src/renderer/shared/ui/toast-store'
    )
    act(() => {
      realStore.showToast('批 B 测试通知', 'info')
    })
    mount(<ToastHost />)
    const btn = host!.querySelector<HTMLButtonElement>('[aria-label="关闭通知"]')!
    expect(btn, '关闭钮在场').not.toBeNull()
    expectSameLabel(btn)
    expectSvg(btn, 'Toast 关闭钮')
  })
})

describe('F-UIRES-02 批 B Reader 域', () => {
  it('ReaderSearchBox 三钮：svg+title 补齐并与 aria-label 同源', () => {
    mount(
      <ReaderSearchBox
        state="done" query="q" lastSubmitted="q" matchCount={2} activeIndex={0} focusSeq={1}
        onQueryChange={() => undefined} onSubmit={() => undefined} onPrev={() => undefined} onNext={() => undefined} onClose={() => undefined}
      />
    )
    for (const label of ['上一个', '下一个', '关闭搜索']) {
      const btn = host!.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
      expect(btn, `${label} 按钮在场`).not.toBeNull()
      expectSameLabel(btn)
      expectSvg(btn, label)
    }
  })

  it('SelectionToolbar 三动作钮：svg+title 同源动作名+textContent 保活', () => {
    const ref = { current: null } as unknown as { current: HTMLDivElement | null }
    mount(
      <SelectionToolbar containerRef={ref} x={0} y={0} busy={false} color="yellow"
        onColor={() => undefined} onSave={() => undefined} />
    )
    for (const label of ['高亮', '下划线', '备注']) {
      const btn = findBtnByText(label)
      expect(btn.getAttribute('title'), `${label} title 与动作名同源`).toBe(label)
      expectSvg(btn, label)
    }
  })

  it('AnnotationEditor 五钮：svg+title 同源+textContent 恰=原文本+data-testid 保活', () => {
    const annotation: Annotation = {
      id: 'a-1', paperId: 'p-1', page: 0, kind: 'note', color: 'yellow',
      quoteText: '引文', prefixText: '', suffixText: '', startOffset: 0, endOffset: 2,
      rects: [{ page: 0, x: 0.1, y: 0.1, w: 0.2, h: 0.02 }], comment: '', createdAt: 't', updatedAt: 't'
    }
    mount(
      <AnnotationEditor annotation={annotation} rect={{ page: 0, x: 0.1, y: 0.1, w: 0.2, h: 0.02 }}
        busy={false} onCancel={() => undefined} onDelete={() => undefined}
        onAutosave={() => Promise.resolve(true)} onAutosaveRaw={() => Promise.resolve(true)} />
    )
    for (const testid of ['annotation-editor-undo', 'annotation-editor-redo']) {
      const btn = host!.querySelector<HTMLButtonElement>(`[data-testid="${testid}"]`)!
      expect(btn, `${testid} 保活`).not.toBeNull()
      expectSvg(btn, testid)
      expectSameLabel(btn)
    }
    expect(host!.querySelector('[data-testid="annotation-editor-undo"]')!.textContent).toBe('撤销')
    expect(host!.querySelector('[data-testid="annotation-editor-redo"]')!.textContent).toBe('重做')
    // [F-ANNOSAVE-01] 局部保存钮已删除；从 dirty 态锁定实际动作集：
    // 删除/取消的 sr-only 文本仍承载可见 a11y 名。
    const ta = host!.querySelector('textarea') as HTMLTextAreaElement
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
    act(() => {
      setter?.call(ta, '脏')
      ta.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(host!.querySelector('[data-testid="annotation-editor-save"]')).toBeNull()
    for (const label of ['删除', '取消']) {
      const btn = findBtnByText(label)
      expectSameLabel(btn)
      expectSvg(btn, label)
    }
  })

  // [F-UIRES-03 B2] AiNoteGroupList 段头 chevron 用例随阅读器左栏 AI 区整删
  // 退役删除（段头折叠钮唯一消费面——INV-105 显示面唯一=脉络详情面板）。
})

describe('F-UIRES-02 批 B 标签域——TagEditor', () => {
  beforeEach(() => {
    useTagsStore.setState({ tagsByFolder: {}, loading: false, errorByFolder: {} })
    stubApi.tags.list.mockResolvedValue({ ok: true, data: [] })
  })

  it('chip 移除钮：svg+title/aria-label 同源「移除标签 名」+「添加」钮图标化', async () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)
    await act(async () => {
      root?.render(<TagEditor paperId="p-1" folderId="__main__" tags={[{ id: 't-1', name: '水锤' }]} onChanged={() => undefined} />)
    })
    const chipBtn = host!.querySelector<HTMLButtonElement>('[aria-label="移除标签 水锤"]')!
    expect(chipBtn, 'chip 移除钮在场').not.toBeNull()
    expectSameLabel(chipBtn)
    expectSvg(chipBtn, 'chip 移除钮')
    const addBtn = host!.querySelector<HTMLButtonElement>('[aria-label="添加标签"]')!
    expect(addBtn, '添加钮在场').not.toBeNull()
    expectSameLabel(addBtn)
    expectSvg(addBtn, '添加钮')
  })
})

describe('F-UIRES-02 批 B 脉络域', () => {
  it('EdgeMenu 确定钮：svg+title「确定」+textContent 保活', () => {
    mount(
      <EdgeMenu
        target={{ kind: 'edge', edgeId: 'e1', label: '主线', x: 10, y: 10 }}
        dashed={false} color={LINE_TYPE_COLORS[0]}
        onRename={() => undefined} onLineStyle={() => undefined} onReset={() => undefined}
        onDelete={() => undefined} onDeleteVertex={() => undefined} onClose={() => undefined}
      />
    )
    act(() => {
      ;([...document.querySelectorAll('[data-testid="edge-menu"] [role="menuitem"]')].find(
        (b) => b.textContent === '命名'
      ) as HTMLElement).click()
    })
    const confirm = findBtnByText('确定')
    expect(confirm.getAttribute('title')).toBe('确定')
    expectSvg(confirm, 'EdgeMenu 确定钮')
  })

  // [A1b F-CONTRACTA-01] LineageSideTags ＋钮/chip × 用例随脉络私有标签域退役删除。

  it('[02d] LineageToolbar：主保存钮 svg+title/aria-label 同源（恒=定稿当前文件夹＋sr-only 态语）＋清双侧说明；撤销/重做补 aria-label', () => {
    useLineageStore.setState({
      nodes: [], edges: [], lineTypeNames: ['', '', '', '', '', ''],
      status: 'ready', error: null, saveStatus: 'dirty', lastWriteError: null,
      queue: [], flushing: false, undoStack: [], redoStack: [], folderId: '__main__'
    })
    useLineageViewStore.setState({
      mode: 'edit', focusSet: [], navCollapsed: false, navWidth: 208,
      tool: 'select',
    currentLineColor: { solid: LINE_TYPE_COLORS[0], dashed: LINE_TYPE_COLORS[0] },
    paletteFor: null
    })
    mount(<ToolbarHarness />)
    const save = host!.querySelector<HTMLButtonElement>('[data-testid="lineage-save-btn"]')!
    // [02d] 主钮=定稿模式：title/aria 恒「定稿当前文件夹」，sr-only 态语同值（覆盖语替换四态文本——W5b 契约）
    expect(save.textContent).toBe('定稿当前文件夹')
    expectSvg(save, '主保存钮')
    expectSameLabel(save)
    expect(save.title, '[02d] 恒=定稿当前文件夹（busy/quit 判可用）').toBe('定稿当前文件夹')
    const descId = save.getAttribute('aria-describedby')
    expect(descId, '清双侧说明可发现').not.toBeNull()
    expect(document.getElementById(descId!)?.textContent).toContain('清空当前文件夹的撤销和重做')
    const hand = host!.querySelector<HTMLButtonElement>('[data-testid="lineage-tool-select"]')!
    expect(hand.textContent).toBe('选择')
    expectSvg(hand, '小手选择钮')
    for (const id of ['lineage-undo', 'lineage-redo']) {
      const btn = host!.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!
      expect(btn, `${id} 在场`).not.toBeNull()
      expectSvg(btn, id)
      expectSameLabel(btn)
    }
  })

  it('工具栏左右栏开关 LineagePaneToggles（[B5 §3.4 断言翻转] 原 LineageNavPane 收起/展开钮迁工具栏）：svg+title/aria-label 保活；原窗格内按钮零在场', () => {
    stubApiEvents({ onFoldersChanged: () => () => undefined })
    stubApi.folders.list.mockResolvedValue({ ok: true, data: [] })
    useLineageStore.setState({
      nodes: [], edges: [], lineTypeNames: [], status: 'ready', error: null,
      saveStatus: 'clean', lastWriteError: null, queue: [], flushing: false,
      undoStack: [], redoStack: [], folderId: '__main__'
    })
    useLineageViewStore.setState({
      mode: 'browse', focusSet: [], navCollapsed: false, navWidth: 208,
      tool: 'select',
    currentLineColor: { solid: LINE_TYPE_COLORS[0], dashed: LINE_TYPE_COLORS[0] },
    paletteFor: null
    })
    mount(<ToolbarHarness />)
    // 左栏：收起→展开（动态开关）
    const collapse = host!.querySelector<HTMLButtonElement>('[data-testid="lineage-nav-collapse"]')!
    expect(collapse, '收起钮在场').not.toBeNull()
    expectSvg(collapse, '收起钮')
    expectSameLabel(collapse)
    expect(collapse.textContent).toBe('收起导航窗格')
    act(() => {
      collapse.click()
    })
    expect(useLineageViewStore.getState().navCollapsed, '点击=左栏收起').toBe(true)
    const expand = host!.querySelector<HTMLButtonElement>('[data-testid="lineage-nav-expand"]')!
    expect(expand, '展开钮在场').not.toBeNull()
    expectSvg(expand, '展开钮')
    expectSameLabel(expand)
    expect(expand.textContent).toBe('展开导航窗格')
    // 右栏：收起→展开
    const sideCollapse = host!.querySelector<HTMLButtonElement>('[data-testid="lineage-sidebar-collapse"]')!
    expectSvg(sideCollapse, '右详情收起钮')
    expectSameLabel(sideCollapse)
    expect(sideCollapse.textContent).toBe('收起详情面板')
    act(() => {
      sideCollapse.click()
    })
    const sideExpand = host!.querySelector<HTMLButtonElement>('[data-testid="lineage-sidebar-expand"]')!
    expectSvg(sideExpand, '右详情展开钮')
    expectSameLabel(sideExpand)
    expect(sideExpand.textContent).toBe('展开详情面板')
    expect(host!.querySelector('[data-testid="lineage-sidebar-collapse"]'), '收起态收起钮退场').toBeNull()
    // 原窗格内重复按钮退役：语义类零在场（nav-collapse-btn/nav-expand-btn/side-collapse-btn）
    expect(host!.querySelector('.nav-collapse-btn, .nav-expand-btn, .side-collapse-btn')).toBeNull()
  })

  it('[Task 8] LineageToolbar：定稿钮与撤销、重做钮的图标 svg 均 aria-hidden；指针停驻时文档出现真实 role=tooltip，且不在工具栏子树内', () => {
    useLineageStore.setState({
      nodes: [], edges: [], lineTypeNames: ['', '', '', '', '', ''],
      status: 'ready', error: null, saveStatus: 'dirty', lastWriteError: null,
      queue: [], flushing: false, undoStack: [], redoStack: [], folderId: '__main__'
    })
    useLineageViewStore.setState({
      mode: 'edit', focusSet: [], navCollapsed: false, navWidth: 208,
      tool: 'select',
    currentLineColor: { solid: LINE_TYPE_COLORS[0], dashed: LINE_TYPE_COLORS[0] },
    paletteFor: null
    })
    mount(<ToolbarHarness />)
    expectSvg(host!.querySelector<HTMLButtonElement>('[data-testid="lineage-save-btn"]')!, '定稿钮')
    expectSvg(host!.querySelector<HTMLButtonElement>('[data-testid="lineage-undo"]')!, '撤销钮')
    expectSvg(host!.querySelector<HTMLButtonElement>('[data-testid="lineage-redo"]')!, '重做钮')
    const expected = [['lineage-save-btn', '定稿当前文件夹'], ['lineage-undo', 'Ctrl+Z'], ['lineage-redo', 'Ctrl+Shift+Z']] as const
    for (const [testId, text] of expected) {
      const btn = host!.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)!
      act(() => { btn.dispatchEvent(new Event('pointerenter')) })
      const tips = document.querySelectorAll<HTMLElement>('[role="tooltip"]')
      expect(tips.length, `${testId} 恰一个提示`).toBe(1)
      expect(tips[0]?.textContent).toContain(text)
      expect(host!.contains(tips[0]!), `${testId} 提示在工具栏子树之外`).toBe(false)
      act(() => { btn.dispatchEvent(new Event('pointerleave')) })
      expect(document.querySelectorAll('[role="tooltip"]').length, `${testId} 离开后提示消失`).toBe(0)
    }
  })
})

describe('F-UIRES-02 批 B 课题域+壳层', () => {
  it('WorkspaceRenameRow 确定/取消：svg+title 同源+textContent 保活', () => {
    mount(<WorkspaceRenameRow draft="课题甲" onDraftChange={() => undefined} onSubmit={() => undefined} onCancel={() => undefined} />)
    for (const label of ['确定', '取消']) {
      const btn = findBtnByText(label)
      expect(btn.getAttribute('title')).toBe(label)
      expectSvg(btn, label)
    }
  })

  it('TitleBarControls 三键：title 补齐并与 aria-label 同源（R11）', () => {
    ;(globalThis as unknown as { window: Window }).window.api = {
      system: { windowControl: vi.fn().mockResolvedValue({ ok: true, data: { maximized: false } }) }
    } as unknown as typeof window.api
    ;(globalThis as unknown as { window: Window }).window.apiEvents = {
      onWindowState: vi.fn(() => () => undefined)
    } as unknown as typeof window.apiEvents
    mount(<TitleBarControls />)
    for (const label of ['最小化', '最大化', '关闭']) {
      const btn = host!.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
      expect(btn, `${label} 键在场`).not.toBeNull()
      expectSameLabel(btn)
    }
  })
})

describe('F-UIRES-02 批 B R14 组词守卫锁（C5——对删守卫变异红证方向）', () => {
  // [A1b F-CONTRACTA-01] LineageSideTags 组词期点＋钮用例随脉络私有标签域退役删除。

  it('EdgeMenu 组词期点确定钮：不提交不关菜单（onRename/onClose 零调用）', () => {
    const onRename = vi.fn()
    const onClose = vi.fn()
    mount(
      <EdgeMenu
        target={{ kind: 'edge', edgeId: 'e1', label: '主线', x: 10, y: 10 }}
        dashed={false} color={LINE_TYPE_COLORS[0]}
        onRename={onRename} onLineStyle={() => undefined} onReset={() => undefined}
        onDelete={() => undefined} onDeleteVertex={() => undefined} onClose={onClose}
      />
    )
    act(() => {
      ;([...document.querySelectorAll('[data-testid="edge-menu"] [role="menuitem"]')].find(
        (b) => b.textContent === '命名'
      ) as HTMLElement).click()
    })
    const input = document.querySelector<HTMLInputElement>('[data-testid="edge-rename-input"]')!
    act(() => {
      input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    })
    const confirm = ([...document.querySelectorAll<HTMLButtonElement>('[data-testid="edge-menu"] button')].find(
      (b) => b.textContent === '确定'
    ))!
    expect(confirm, '确定钮在场').toBeDefined()
    act(() => {
      confirm.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(onRename, '组词期确定不提交').not.toHaveBeenCalled()
    expect(onClose, '组词期确定不关菜单').not.toHaveBeenCalled()
  })
})
