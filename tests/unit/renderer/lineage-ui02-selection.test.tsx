// @vitest-environment jsdom
/**
 * [UI02 脉络图直接操作·计划第 4 项·选卡面] 卡身选卡、专用聚焦按钮、双击开原文与 Esc 清选择。
 * 需求=docs/design/2026-12-14_folder-workflow-requirements.md §5「UI02 脉络图直接操作」操作
 * 起点表与专项验收第 1 项；计划=docs/superpowers/plans/2026-12-14-folder-workflow.md
 * 「整体界面改造与专项验收」第 4 项。真窗同题=tests/e2e/lineage-ui02-direct.spec.ts 的 UI02-2。
 *
 * [UI02 第 8 项] 进图后直接操作。被测=真实 LineagePage（工具栏＋画布＋侧栏＋Esc 接线＋开篇总线发送），只比较 DOM
 * 与 store 的标量；卡的类名只取相关类布尔，不做整串相等。
 * - 选虚线后卡身单击仍选中并显示详情；详情栏收起或停在 AI 会话时回到详情；选中不改聚焦集
 * - 专用聚焦钮 lineage-focus-toggle（aria-pressed；未选或图非 ready 禁用）对当前图添加/取消，
 *   清空沿用 lineage-focus-clear；聚焦卡挂 .focused，其余卡不暗
 * - 卡身双击与侧板「去阅读器」发出同一 requestOpenPaper(篇 id, 当前图)
 * - Esc 清当前卡选择，不清聚焦标记与线型
 *
 * 分工（本件不重复）：按图聚焦归 lineage-mode-focus-table、lineage-mode-canvas；画布内手势、
 * 星标双击与拖后补发事件不打开归 lineage-ui02-gestures、lineage-ui02-drag；Esc 的输入框、组词、
 * 菜单让路归 lineage-c2-esc 与 lineage-ui02-gestures。always-active 裸 describe。
 */
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  F_X, MAIN, flush, host, mount, ok, resetLineageWorld, stubApi, teardownLineageWorld,
  verifyCurrentFolder
} from './lineage-folder-scope-world'
import { graphOf, node } from './lineage-mode-focus-fixture'
import { scopeDetail } from './paper-row-scope-world'
import { api } from '../../../src/renderer/api/client'
import { bindOpenPaperPublisher } from '../../../src/renderer/shared/open-paper-bus'
import { LineagePage } from '../../../src/renderer/features/lineage/LineagePage'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'

const NODES = [node('N1', F_X), node('N2', F_X)]
/** 开篇请求观察点：[篇 id, 目标夹（未传=null）, 是否不带锚] */
type Open = [paperId: string, folderId: string | null, plain: boolean]
const opens: Open[] = []
let unbindOpen = (): void => undefined
const view = () => useLineageViewStore.getState()

beforeEach(async () => {
  resetLineageWorld()
  localStorage.clear()
  stubApi.lineage.graph.mockImplementation(async (req: { folderId: string }) => {
    if (req.folderId !== F_X) {
      return { ok: false, error: { code: 'NOT_FOUND', message: `夹具未预置的图：${req.folderId}` } }
    }
    return ok(graphOf(NODES))
  })
  vi.mocked(api.library.detail).mockImplementation(async ({ paperId }) => {
    const item = NODES.find((n) => n.paperId === paperId)
    if (!item) throw new Error(`夹具未预置的文献：${paperId}`)
    return ok({ ...scopeDetail(paperId, F_X), title: item.title })
  })
  useLineageViewStore.setState({ tool: 'select', paletteFor: null })
  opens.length = 0
  unbindOpen = bindOpenPaperPublisher({
    requestOpenPaper: (req, targetFolderId) => {
      opens.push([req.paperId, targetFolderId ?? null, req.anchor === undefined])
    }
  })
  // 当前夹经真实 resolve 回执安装为图乙（≠主图），开篇请求的目标夹才有判别力
  await verifyCurrentFolder(F_X)
})

afterEach(async () => {
  unbindOpen()
  await teardownLineageWorld()
  localStorage.clear()
})

// ── DOM 标量读取与事件派发（失败信息只含标量） ──
const q = (sel: string): Element | null => host?.querySelector(sel) ?? null
const req = (sel: string): Element => {
  const el = q(sel)
  if (el === null) throw new Error(`元素未渲染：${sel}`)
  return el
}
const cardOf = (id: string): HTMLElement => req(`.tl-card[data-node-id="${id}"]`) as HTMLElement
/** 卡身=题名行（既不是星标域，也不在任何连接锚点上） */
const bodyOf = (id: string): HTMLElement => req(`.tl-card[data-node-id="${id}"] .c-title`) as HTMLElement
const has = (id: string, cls: string): boolean => cardOf(id).classList.contains(cls)
/** 卡上是否出现变暗类名（任一含 dim 的类） */
const dimmed = (id: string): boolean => Array.from(cardOf(id).classList).some((c) => c.includes('dim'))
const present = (testid: string): boolean => q(`[data-testid="${testid}"]`) !== null
const attrOf = (testid: string, name: string): string | null =>
  q(`[data-testid="${testid}"]`)?.getAttribute(name) ?? null
const disabledOf = (testid: string): boolean | null =>
  (q(`[data-testid="${testid}"]`) as HTMLButtonElement | null)?.disabled ?? null
const pressedOf = (testid: string): string | null => attrOf(testid, 'aria-pressed')
const inspTitle = (): string | null => q('.insp-title')?.textContent ?? null
const sideMetaShown = (): boolean => q('[data-testid="lineage-side-meta"]') !== null
const tabButtons = (): HTMLButtonElement[] =>
  Array.from(host?.querySelectorAll<HTMLButtonElement>('[data-testid="lineage-sidebar"] [role="tab"]') ?? [])
const selectedTab = (): string | null =>
  tabButtons().find((t) => t.getAttribute('aria-selected') === 'true')?.textContent?.trim() ?? null

const fire = (target: EventTarget, type: string, init: MouseEventInit = {}): void => {
  act(() => {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init }))
  })
}
const clickBtn = (testid: string): void => {
  const el = q(`[data-testid="${testid}"]`) as HTMLButtonElement | null
  expect(el !== null, `按钮在场：${testid}`).toBe(true)
  act(() => { el?.click() })
}
/** 卡身单击：pointerdown 沿卡身冒泡、pointerup 到达卡身，随后是浏览器补发的 click */
const clickBody = async (id: string): Promise<void> => {
  fire(bodyOf(id), 'pointerdown', { clientX: 60, clientY: 40 })
  fire(bodyOf(id), 'pointerup', { clientX: 60, clientY: 40 })
  fire(bodyOf(id), 'click', { detail: 1 })
  await flush()
}
/** 卡身双击：单击之后再次按下松开，detail=2 的 click，最后是 dblclick */
const dblClickBody = async (id: string): Promise<void> => {
  await clickBody(id)
  fire(bodyOf(id), 'pointerdown', { clientX: 60, clientY: 40 })
  fire(bodyOf(id), 'pointerup', { clientX: 60, clientY: 40 })
  fire(bodyOf(id), 'click', { detail: 2 })
  fire(bodyOf(id), 'dblclick', { detail: 2 })
}
const clickTab = async (label: string): Promise<void> => {
  const tab = tabButtons().find((t) => t.textContent?.trim() === label)
  expect(tab !== undefined, `页签在场：${label}`).toBe(true)
  act(() => { tab?.click() })
  await flush()
}
const esc = (): void => {
  act(() => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  })
}
/** 挂载真实图页；按已核夹取数后卡片在场（夹具失效在此报前提，不与产品红混同） */
const openGraph = async (): Promise<void> => {
  await mount(<LineagePage />)
  await flush()
  await flush()
  expect(present('lineage-toolbar') && cardOf('N1') !== null, '前提：图页与图乙卡片已渲染').toBe(true)
}
/** 另一张图（主图）预置一条聚焦，用作「只写当前图」的对照 */
const seedOtherGraphFocus = (): void => {
  lineageRegistry.update(lineageRegistry.ensure(MAIN).key, { nodes: [node('M1', MAIN)], status: 'ready', focusSet: ['M1'] })
}

describe('UI02 直接操作：工具、选中和聚焦互不替代', () => {
  it('首次进图即可直接切换线型，连续选卡不改标记，当前图计数随专用按钮更新', async () => {
    useLineageViewStore.setState(useLineageViewStore.getInitialState())
    await openGraph()
    const count = (): string | null => q('[data-testid="lineage-focus-count"]')?.textContent ?? null
    expect(disabledOf('lineage-tool-dashed')).toBe(false)
    expect([disabledOf('lineage-focus-toggle'), disabledOf('lineage-focus-clear'), count()]).toEqual([true, true, null])
    clickBtn('lineage-tool-dashed')
    await clickBody('N1')
    expect([inspTitle(), count()]).toEqual(['节点N1', null])
    clickBtn('lineage-focus-toggle')
    expect(count()).toBe('聚焦 1')
    await clickBody('N2')
    expect([has('N1', 'focused'), has('N2', 'focused'), count()]).toEqual([true, false, '聚焦 1'])
    clickBtn('lineage-focus-toggle')
    clickBtn('lineage-tool-solid')
    clickBtn('lineage-tool-solid')
    expect([count(), view().tool, view().focusSet]).toEqual(['聚焦 2', 'draw-solid', ['N1', 'N2']])
    clickBtn('lineage-focus-clear')
    expect([count(), disabledOf('lineage-focus-clear'), has('N2', 'sel'), view().tool]).toEqual([null, true, true, 'draw-solid'])
  })

  it('点击画布空白仍保留所标卡、描边和计数；聚焦操作和历史定位不写磁盘', async () => {
    useLineageViewStore.setState(useLineageViewStore.getInitialState())
    await openGraph()
    await clickBody('N1')
    const write = vi.spyOn(Storage.prototype, 'setItem')
    try {
      clickBtn('lineage-focus-toggle')
      const blank = req('.tl-content')
      fire(blank, 'pointerdown')
      fire(blank, 'pointerup')
      fire(blank, 'click')
      expect(view().focusSet).toEqual(['N1'])
      expect(has('N1', 'focused')).toBe(true)
      expect(req('[data-testid="lineage-focus-count"]').textContent).toBe('聚焦 1')
      act(() => { view().addHistoryFocus('N2'); view().resetForMount() })
      expect(view().focusSet).toEqual(['N1', 'N2'])
      clickBtn('lineage-focus-clear')
      expect(view().focusSet).toEqual([])
      expect(write.mock.calls.map(([key]) => key)).toEqual([])
    } finally {
      write.mockRestore()
    }
  })

  it.each(['loading', 'error'] as const)('%s 只收色板，不清线型、聚焦和计数；恢复就绪后可以继续', async (status) => {
    useLineageViewStore.setState(useLineageViewStore.getInitialState())
    await openGraph()
    await clickBody('N1')
    clickBtn('lineage-focus-toggle')
    clickBtn('lineage-tool-dashed')
    act(() => view().togglePalette('dashed'))
    expect(view().paletteFor).toBe('dashed')
    const focus = view().focusSet
    expect(focus).toEqual(['N1'])
    act(() => { useLineageStore.setState({ status, error: status === 'error' ? '图读失败' : null }) })
    expect(view().focusSet).toBe(focus)
    expect([view().paletteFor, view().tool]).toEqual([null, 'draw-dashed'])
    expect(req('[data-testid="lineage-focus-count"]').textContent).toBe('聚焦 1')
    const buttons = ['lineage-tool-dashed', 'lineage-focus-toggle', 'lineage-focus-clear']
    expect(buttons.map(disabledOf)).toEqual([true, true, true])
    act(() => { useLineageStore.setState({ status: 'ready', error: null }) })
    expect(buttons.map(disabledOf)).toEqual([false, false, false])
    expect([has('N1', 'focused'), pressedOf('lineage-tool-dashed')]).toEqual([true, 'true'])
  })

  it('课题切换成功清标记与临时工具，新课题图就绪即可重选；在途窗口不开放线型', async () => {
    await openGraph()
    act(() => {
      useLineageViewStore.setState({ focusSet: ['N1'], tool: 'draw-dashed', paletteFor: 'dashed' })
    })
    act(() => { view().resetForWorkspace() })
    expect([view().tool, view().paletteFor, view().focusSet]).toEqual(['select', null, []])
    clickBtn('lineage-tool-solid')
    expect(view().tool).toBe('draw-solid')
    act(() => { useLineageStore.setState({ flushing: true }) })
    expect(['select', 'solid', 'dashed'].map((k) => disabledOf(`lineage-tool-${k}`))).toEqual([true, true, true])
    clickBtn('lineage-tool-dashed')
    expect(view().tool).toBe('draw-solid')
    act(() => { useLineageStore.setState({ flushing: false }) })
    clickBtn('lineage-tool-dashed')
    expect(view().tool).toBe('draw-dashed')
  })
})

describe('UI02 选卡面：选卡出详情、专用聚焦、双击开原文、Esc 清选择', () => {
  it('无需模式段，默认选择且线型可用；专用聚焦钮在场、未选禁用', async () => {
    await openGraph()
    expect(['lineage-mode-edit', 'lineage-mode-browse', 'lineage-mode-focus'].map(present)).toEqual([false, false, false])
    expect([pressedOf('lineage-tool-select'), disabledOf('lineage-tool-dashed')]).toEqual(['true', false])
    expect(present('lineage-focus-toggle'), '专用聚焦钮在场').toBe(true)
    expect(
      [disabledOf('lineage-focus-toggle'), pressedOf('lineage-focus-toggle')],
      '未选=禁用、未按下'
    ).toEqual([true, 'false'])
  })

  it('选虚线后卡身单击仍选中并显示详情；选中不改聚焦集，也不清线型', async () => {
    await openGraph()
    clickBtn('lineage-tool-dashed')
    expect(view().tool, '前提：虚线已选').toBe('draw-dashed')
    await clickBody('N1')
    expect([has('N1', 'sel'), inspTitle()], '虚线态下卡身单击=选中并显示详情').toEqual([true, '节点N1'])
    expect([view().tool, view().focusSet.length], '选中不清线型、不改聚焦').toEqual(['draw-dashed', 0])
    clickBtn('lineage-focus-toggle')
    expect(
      [pressedOf('lineage-focus-toggle'), has('N1', 'focused')],
      '前提：N1 已经专用钮聚焦'
    ).toEqual(['true', true])
    await clickBody('N2')
    expect([has('N2', 'sel'), has('N1', 'sel'), inspTitle()], '选中转到 N2').toEqual([true, false, '节点N2'])
    expect([has('N1', 'focused'), has('N2', 'focused')], '聚焦标记留在 N1，不随选中转移').toEqual([true, false])
    expect(view().focusSet, '选中不切换聚焦').toEqual(['N1'])
    expect(
      [pressedOf('lineage-focus-toggle'), view().tool],
      '专用钮随所选卡；线型保持'
    ).toEqual(['false', 'draw-dashed'])
  })

  it('详情栏收起或停在 AI 会话时，卡身单击回到详情（同一张卡再点同样回详情）', async () => {
    await openGraph()
    clickBtn('lineage-sidebar-collapse')
    expect(present('lineage-sidebar'), '前提：详情栏收起=零 DOM').toBe(false)
    await clickBody('N1')
    expect(present('lineage-sidebar'), '选卡后详情栏展开').toBe(true)
    expect([selectedTab(), inspTitle()], '回到详情并显示所选卡').toEqual(['详情', '节点N1'])
    await clickTab('AI 会话')
    expect(selectedTab(), '前提：停在 AI 会话').toBe('AI 会话')
    await clickBody('N2')
    expect([selectedTab(), inspTitle()], '另一卡单击=回详情').toEqual(['详情', '节点N2'])
    await clickTab('AI 会话')
    await clickBody('N2')
    expect(selectedTab(), '同一张卡再点=回详情').toBe('详情')
  })

  it('专用聚焦钮：对当前图添加/取消，聚焦卡挂 .focused、其余卡不暗；图非 ready 时禁用', async () => {
    await openGraph()
    seedOtherGraphFocus()
    await clickBody('N1')
    expect(
      [disabledOf('lineage-focus-toggle'), pressedOf('lineage-focus-toggle')],
      '已选未聚焦=可用、未按下'
    ).toEqual([false, 'false'])
    clickBtn('lineage-focus-toggle')
    expect([view().focusSet, pressedOf('lineage-focus-toggle')], '添加到当前图').toEqual([['N1'], 'true'])
    expect(
      [has('N1', 'focused'), has('N2', 'focused'), dimmed('N1'), dimmed('N2')],
      '聚焦卡挂 .focused；其余卡不变暗'
    ).toEqual([true, false, false, false])
    clickBtn('lineage-focus-toggle')
    expect(
      [view().focusSet, pressedOf('lineage-focus-toggle'), has('N1', 'focused')],
      '再点=取消'
    ).toEqual([[], 'false', false])
    expect(lineageRegistry.focusSetOf(MAIN), '只写当前图').toEqual(['M1'])
    clickBtn('lineage-focus-toggle')
    for (const status of ['loading', 'error'] as const) {
      act(() => { useLineageStore.setState({ status, error: status === 'error' ? '图读失败' : null }) })
      expect(
        [disabledOf('lineage-focus-toggle'), pressedOf('lineage-focus-toggle')],
        `已选且已聚焦，但 ${status}=禁用`
      ).toEqual([true, 'true'])
    }
    act(() => { useLineageStore.setState({ status: 'ready', error: null }) })
    await flush()
    expect(disabledOf('lineage-focus-toggle'), '恢复 ready=可用').toBe(false)
  })

  it('清空沿用 lineage-focus-clear：清当前图的全部聚焦，其他图和所选工具不动', async () => {
    await openGraph()
    seedOtherGraphFocus()
    await clickBody('N1')
    clickBtn('lineage-focus-toggle')
    await clickBody('N2')
    clickBtn('lineage-focus-toggle')
    expect([view().focusSet, view().tool], '前提：当前图两张聚焦').toEqual([['N1', 'N2'], 'select'])
    expect(disabledOf('lineage-focus-clear'), '集合非空且 ready=清空可用').toBe(false)
    clickBtn('lineage-focus-clear')
    expect([view().focusSet, view().tool], '清空聚焦，保留当前工具').toEqual([[], 'select'])
    expect(
      [has('N1', 'focused'), has('N2', 'focused'), has('N2', 'sel')],
      '聚焦标记随之撤下，选中不变'
    ).toEqual([false, false, true])
    expect(
      [disabledOf('lineage-focus-clear'), pressedOf('lineage-focus-toggle')],
      '清空后两钮复位'
    ).toEqual([true, 'false'])
    expect(lineageRegistry.focusSetOf(MAIN), '只清当前图').toEqual(['M1'])
  })

  it('选虚线后卡身双击打开原文恰一次，与侧板「去阅读器」是同一请求', async () => {
    await openGraph()
    clickBtn('lineage-tool-dashed')
    await dblClickBody('N1')
    expect(opens, '双击卡身=开篇打开，目标夹=当前图').toEqual([['paper-N1', F_X, true]])
    clickBtn('card-goto-reader')
    expect(opens, '侧板钮发出同一请求').toEqual([['paper-N1', F_X, true], ['paper-N1', F_X, true]])
  })

  it('Esc 清当前卡选择：不清聚焦标记、不清线型；清选后专用聚焦钮禁用', async () => {
    await openGraph()
    clickBtn('lineage-tool-dashed')
    await clickBody('N1')
    clickBtn('lineage-focus-toggle')
    expect(
      [has('N1', 'sel'), has('N1', 'focused'), view().focusSet, view().tool],
      '前提：N1 已选已聚焦、虚线已选'
    ).toEqual([true, true, ['N1'], 'draw-dashed'])
    esc()
    expect(
      [has('N1', 'sel'), has('N1', 'focused'), sideMetaShown()],
      'Esc 清当前卡选择，详情回到未选'
    ).toEqual([false, true, false])
    expect([view().focusSet, view().tool, view().paletteFor], '不清聚焦与线型').toEqual([['N1'], 'draw-dashed', null])
    expect(disabledOf('lineage-focus-toggle'), '清选后专用聚焦钮禁用').toBe(true)
  })
})
