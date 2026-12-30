// @vitest-environment jsdom
/**
 * [F-LGRAPH-01①U3→UI02 第 8 项] lineage-view.store —— 工具态与聚焦集单源。原 P-1/P-3/T1/T2
 * 的三模式条目随「编辑/浏览/聚焦」退役，逐项改按线型工具与聚焦状态观察；页面模式与 setMode 不再存在。
 * 态空间：tool ∈ {select, draw-solid, draw-dashed}（直操缺省 select）×focusSet（专用按钮 toggle
 * 多卡集）×navCollapsed×navWidth（导航窗格 P-17）。
 * 工具与聚焦互不替代：切换线型、回到选择、清空聚焦都不牵动对方；切换工具保集合同引用
 * （[B5 设计稿 §2.2 #7/#8] 原「模式切换保集合」的替代观察点）。T1 再点当前线型图标=no-op 保持；
 * T2 toggle 再点同卡取消。always-active（不经 guardedDescribe）。
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'

const state = () => useLineageViewStore.getState()

beforeEach(() => {
  useLineageViewStore.setState({ focusSet: [], navCollapsed: false, navWidth: 208, tool: 'select', paletteFor: null })
})

describe('F-LGRAPH-01①U3 lineage-view.store —— 工具态与聚焦集（P-1/T1/T2）', () => {
  it('P-1 进页缺省：工具 select、空 focusSet、nav 缺省（208 未收起）；不再有页面模式与 setMode', () => {
    expect(state().tool).toBe('select')
    expect(state().focusSet).toEqual([])
    expect(state().navCollapsed).toBe(false)
    expect(state().navWidth).toBe(208)
    expect(Object.keys(state()).some((k) => k === 'mode' || k === 'setMode'), '三模式态与切换动作已退役').toBe(false)
  })

  it('[UI02 第 8 项] 切换线型与回到选择保聚焦集：集合同引用；再操作聚焦沿用同一集合（不重建第二份）', () => {
    state().toggleFocus('A')
    state().toggleFocus('B')
    expect(state().focusSet).toEqual(['A', 'B'])
    const focus = state().focusSet
    state().toggleLineTool('dashed') // 单出口之一：点线型图标
    expect(state().focusSet).toBe(focus) // 保集合同引用
    expect(state().tool).toBe('draw-dashed')
    state().resetTool() // 回到选择=恢复同一集合（同引用——不重建第二份）
    expect(state().focusSet).toBe(focus)
    state().toggleFocus('C')
    state().toggleLineTool('solid') // 单出口之二：换另一线型
    expect(state().focusSet).toEqual(['A', 'B', 'C']) // 保集合
    expect(state().tool).toBe('draw-solid')
  })

  it('T1 再点当前线型图标=no-op 保持：工具与聚焦集均不变', () => {
    state().toggleLineTool('dashed')
    state().toggleFocus('A')
    const focus = state().focusSet
    state().toggleLineTool('dashed') // 再点当前线型图标（N9：非双击退出）
    expect(state().tool).toBe('draw-dashed')
    expect(state().focusSet).toBe(focus)
  })

  it('T2 focusSet toggle：加入→再点同卡移出（多卡独立）；任何工具态下 toggle 语义相同（线型不改变聚焦，聚焦不改变线型）', () => {
    for (const tool of ['select', 'draw-solid', 'draw-dashed'] as const) {
      useLineageViewStore.setState({ tool, paletteFor: null, focusSet: [] })
      state().toggleFocus('A')
      state().toggleFocus('B')
      expect(state().focusSet, `${tool}：多卡独立标记`).toEqual(['A', 'B'])
      state().toggleFocus('A') // 再点同卡取消
      expect(state().focusSet).toEqual(['B'])
      expect([state().tool, state().paletteFor], `${tool}：聚焦不改线型`).toEqual([tool, null])
    }
  })

  it('clearFocus：图域隔离动作面（清空聚焦钮与 registry.clearFocusOf 消费）——集清空、所选线型不变（空集合法）', () => {
    state().toggleLineTool('solid')
    state().toggleFocus('A')
    state().clearFocus()
    expect(state().focusSet).toEqual([])
    expect(state().tool).toBe('draw-solid')
  })

  it('P-17 navWidth 钳 160–320：越界值回落边界；navCollapsed 翻转（U4 消费面）', () => {
    state().setNavWidth(120)
    expect(state().navWidth).toBe(160)
    state().setNavWidth(400)
    expect(state().navWidth).toBe(320)
    state().setNavWidth(250)
    expect(state().navWidth).toBe(250)
    state().setNavCollapsed(true)
    expect(state().navCollapsed).toBe(true)
  })
})
