// @vitest-environment jsdom
/**
 * [F-LGRAPH-01①U3→UI02 第 8 项] 聚焦控件 LineageFocusControls。原顶部三模式分段控件 LineageModeBar
 * （mockup §3.1：笔/手掌/焦点框三键、缺省 browse 态 .on、点键迁移 mode、再点聚焦 no-op）随
 * 「编辑/浏览/聚焦」三模式退役删除；文件名保留，本件锁定同一排的聚焦控件。
 * 退役条目的替代观察点：三键渲染与缺省态=lineage-timeline-page「UI02 图页只有一排直接工具」
 * （无模式入口、缺省选择工具）；再点当前控件 no-op=lineage-view-store（T1）与
 * lineage-c1-viewstore（N9）；工具、选卡与聚焦互不替代=lineage-ui02-selection。
 * [B5 设计稿 §3.1/§2.2 #12/#13/§2.3/§11.2——wave C 2026-11-25 断言翻转] 图名移出模式栏
 * （由父工具栏在规定槽位承载——图名断言迁 lineage-toolbar-session/lineage-timeline-page；
 * 本件锁「聚焦控件不承载图名」）。同文件导出：
 * - LineageFocusCount（testid lineage-focus-count）：当前图聚焦集非空即显示「聚焦 N」，不依赖模式；
 * - LineageFocusClearButton（testid lineage-focus-clear）=唯一用户显式清空当前图的入口：可用=
 *   集非空 ∧ 图 ready；点击只清当前图、所选线型不变、计数消失、钮转禁用；非 ready 禁用。
 * always-active（不经 guardedDescribe）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LineageFocusClearButton, LineageFocusCount } from '../../../src/renderer/features/lineage/LineageFocusControls'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
let host: HTMLDivElement | null = null

/** 清空聚焦与计数子件并挂（二者由父工具栏在规定槽位渲染——本件以同排并挂代位，行为面全在子件） */
function mount(): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(
      <>
        <LineageFocusClearButton />
        <LineageFocusCount />
      </>
    )
  })
}

const clearBtn = (): HTMLButtonElement | null => host?.querySelector('[data-testid="lineage-focus-clear"]') ?? null
const countEl = (): Element | null => host?.querySelector('[data-testid="lineage-focus-count"]') ?? null
const focusCount = (): string | null | undefined => countEl()?.textContent
const toggleFocus = (id: string): void => {
  act(() => {
    useLineageViewStore.getState().toggleFocus(id)
  })
}
const clickLineTool = (kind: 'solid' | 'dashed'): void => {
  act(() => {
    useLineageViewStore.getState().toggleLineTool(kind)
  })
}
const tool = (): string => useLineageViewStore.getState().tool

beforeEach(() => {
  useLineageStore.setState({ status: 'ready' })
  useLineageViewStore.setState({ focusSet: [], navCollapsed: false, navWidth: 208, tool: 'select', paletteFor: null })
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
})

describe('UI02 聚焦控件 —— 计数与图名槽位', () => {
  it('清空聚焦钮在场；空集不渲染计数；聚焦控件不承载图名', () => {
    mount()
    expect(clearBtn()).not.toBeNull()
    expect(countEl(), '空集不渲染计数节点').toBeNull()
    // [B5 §3.1] 图名=父工具栏槽位（单排顺序：…｜清空聚焦｜图名｜…），聚焦控件内零图名节点
    expect(host?.querySelector('[data-testid="lineage-graph-title"]')).toBeNull()
    expect(host?.textContent).not.toContain('主图')
  })

  it('聚焦计数：集非空→「聚焦 N」实时；空集不显示', () => {
    mount()
    expect(countEl()).toBeNull() // 空集不显示
    toggleFocus('A')
    expect(focusCount()).toBe('聚焦 1')
    toggleFocus('B')
    expect(focusCount()).toBe('聚焦 2')
    toggleFocus('A')
    expect(focusCount()).toBe('聚焦 1') // toggle 即变
  })
})

describe('[B5 §2.2 #12/#13/§2.3] LineageFocusClearButton —— 唯一用户显式清空当前图的入口', () => {
  it('受控锚：testid=lineage-focus-clear，可访问名「清空聚焦」', () => {
    mount()
    expect(clearBtn()).not.toBeNull()
    expect(clearBtn()!.textContent).toBe('清空聚焦')
  })

  it('可用性：空集禁用；图 ready 且有标记时可用，与线型无关；切换线型与同图重挂保集合（钮仍可用）', () => {
    mount()
    expect(clearBtn()!.disabled, '空集：禁用').toBe(true)
    toggleFocus('A')
    expect(useLineageViewStore.getState().focusSet).toEqual(['A'])
    expect(clearBtn()!.disabled, '集合非空：可用').toBe(false)
    act(() => { clearBtn()!.click() })
    expect(useLineageViewStore.getState().focusSet).toEqual([])
    expect(clearBtn()!.disabled, '清空后：禁用').toBe(true)
    toggleFocus('A')
    toggleFocus('B')
    expect(clearBtn()!.disabled, '集非空 ∧ ready：可用').toBe(false)
    // 线型不改变可用性（原「切到 browse 再回 focus」的模式往返退役）：三种工具态下集保留、钮仍可用
    for (const kind of ['solid', 'dashed'] as const) {
      clickLineTool(kind)
      expect(useLineageViewStore.getState().focusSet, `${kind}：保集合`).toEqual(['A', 'B'])
      expect(clearBtn()!.disabled, `${kind}：仍可用`).toBe(false)
    }
    act(() => { useLineageViewStore.getState().resetTool() })
    expect(clearBtn()!.disabled, '回到选择：仍可用').toBe(false)
    // 同图重挂只收色板：集保留→钮仍可用
    act(() => { useLineageViewStore.getState().resetForMount() })
    expect(useLineageViewStore.getState().focusSet).toEqual(['A', 'B'])
    expect(clearBtn()!.disabled, '同图重挂后仍可用').toBe(false)
  })

  it('点击=只清当前图的聚焦集、所选线型不变、计数消失、钮转禁用；再次聚焦后恢复可用', () => {
    mount()
    clickLineTool('dashed')
    toggleFocus('A')
    toggleFocus('B')
    expect(focusCount()).toBe('聚焦 2')
    act(() => { clearBtn()!.click() })
    expect(useLineageViewStore.getState().focusSet).toEqual([])
    expect(tool(), '点击后线型不变（空聚焦合法，清空不是线型切换钮）').toBe('draw-dashed')
    expect(countEl(), '计数节点消失').toBeNull()
    expect(clearBtn()!.disabled).toBe(true)
    toggleFocus('C') // 再聚焦其他卡可用
    expect(useLineageViewStore.getState().focusSet).toEqual(['C'])
    expect(focusCount()).toBe('聚焦 1')
    expect(clearBtn()!.disabled).toBe(false)
  })

  it('[B5 §2.2 #23/§2.3] 图非 ready：集合非空时清空聚焦钮禁用（线型与集合保留），计数保留', () => {
    mount()
    clickLineTool('solid')
    toggleFocus('A')
    expect(clearBtn()!.disabled).toBe(false)
    act(() => {
      useLineageStore.setState({ status: 'loading' })
    })
    expect(clearBtn()!.disabled, 'graph loading：禁用').toBe(true)
    expect([tool(), useLineageViewStore.getState().focusSet], '图状态切换不清内存会话').toEqual(['draw-solid', ['A']])
    expect(focusCount(), '非空恒显示计数').toBe('聚焦 1')
    act(() => {
      useLineageStore.setState({ status: 'error' })
    })
    expect(clearBtn()!.disabled, 'graph error：禁用').toBe(true)
    act(() => {
      useLineageStore.setState({ status: 'ready' })
    })
    expect(clearBtn()!.disabled, 'ready：恢复可用').toBe(false)
  })
})
