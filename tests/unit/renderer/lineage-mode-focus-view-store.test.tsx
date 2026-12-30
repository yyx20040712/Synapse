// @vitest-environment jsdom
/**
 * [W12-E3 批01b 中性拆件] lineage-mode-focus-view-store —— 自
 * lineage-mode-focus-table.test.tsx 逐字迁驻的单 store 面（#1/#27、#5–#8、#14；
 * 标题映射不丢、断言零改动）：宿主件 500 行上限内承接 #3 门族增量（D1=A），
 * 本件承载 view.store 纯单面三 describe。always-active 裸 describe（K3）。
 * [UI02 第 8 项] 三模式退役后，#6–#8 的纯模式动作逐项改按线型工具与同图重挂观察：
 * 色板已收时同图重挂=完全 no-op（#6）；切换工具保集合同引用、色板收起（#7）；
 * 经同图重挂或工具往返后仍是同一集合（#8）。#27 的持久化负例在 mockRestore 之前核对
 * （@vitest/spy 2.1.9 的 mockRestore 先 mockClear，还原后再读 calls 恒为空，负例失真）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useLineageViewStore, type LineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'

/** 目标 API 的最小类型说明（宿主件同型——本面只经这一层访问 resetForMount） */
type ViewStoreTarget = LineageViewStore & {
  /** §2.2 #26、§5.2：课题切换成功后复位——清全部集合并复位工具（不复用 resetForMount） */
  resetForWorkspace(): void
}
const view = () => useLineageViewStore.getState() as ViewStoreTarget

beforeEach(() => {
  useLineageViewStore.setState({
    focusSet: [], navCollapsed: false, navWidth: 208, navScrollTarget: null, activeFrameKey: null,
    tool: 'select', paletteFor: null, zoom: 1
  })
})

afterEach(() => {
  localStorage.clear()
})

describe('#1/#27 冷启动与不持久化', () => {
  it('#27 运行期驻留≠持久化：聚焦与工具的任何迁移都不写 localStorage', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    try {
      view().toggleLineTool('solid')
      view().toggleFocus('A1')
      view().toggleLineTool('dashed')
      view().resetTool()
      view().resetForMount()
      view().clearFocus()
      // [UI02 第 8 项] 先核对再还原：mockRestore 会清空 mock.calls，放到 finally 之后读恒为空
      expect(setItem.mock.calls.map((c) => String(c[0])), '聚焦与工具迁移零持久化写').toEqual([])
    } finally {
      setItem.mockRestore()
    }
  })
})

describe('#5–#8 view.store 迁移（单 store 面）', () => {
  it('#5 resetForMount 仅收色板：工具与 focusSet 保原值原引用（含既有死 id 也不剪），nav/zoom/线色不覆写', () => {
    const focus = ['A1', 'A-dead']
    useLineageViewStore.setState({ focusSet: focus, tool: 'draw-solid', paletteFor: 'solid', zoom: 1.4, navWidth: 300 })
    view().resetForMount()
    expect(view().focusSet, '原值原引用（本 action 不剪枝）').toBe(focus)
    expect(view().tool).toBe('draw-solid')
    expect(view().paletteFor).toBeNull()
    expect([view().zoom, view().navWidth]).toEqual([1.4, 300])
  })

  it.each(['select', 'draw-solid', 'draw-dashed'] as const)('#6 工具=%s：色板已收时同图重挂（resetForMount）=完全 no-op（focusSet 与工具态均不变、同引用）', (tool) => {
    useLineageViewStore.setState({ tool, focusSet: ['A1'], paletteFor: null })
    const focus = view().focusSet
    view().resetForMount()
    expect(view().tool).toBe(tool)
    expect(view().focusSet).toBe(focus)
    expect(view().paletteFor).toBeNull()
  })

  /** 切换到目标工具态的公开动作：回到选择=resetTool（切图同款）；进入线型=点该线型图标 */
  const switchTool = (to: 'select' | 'draw-solid' | 'draw-dashed'): void => {
    if (to === 'select') view().resetTool()
    else view().toggleLineTool(to === 'draw-solid' ? 'solid' : 'dashed')
  }

  it.each([
    ['select', 'draw-solid'], ['select', 'draw-dashed'],
    ['draw-solid', 'select'], ['draw-solid', 'draw-dashed'],
    ['draw-dashed', 'select'], ['draw-dashed', 'draw-solid']
  ] as const)('#7 工具 %s→%s：切换工具保集合同引用，色板收起，工具态=目标', (from, to) => {
    useLineageViewStore.setState({ tool: from, focusSet: ['A1', 'A2'], paletteFor: 'dashed' })
    const focus = view().focusSet
    switchTool(to)
    expect(view().tool).toBe(to)
    expect(view().focusSet, `${from}→${to} 不清集合（同引用）`).toBe(focus)
    expect(view().paletteFor).toBeNull()
  })

  it.each(['同图重挂', '工具往返'] as const)('#8 聚焦集经%s 后原样保留（同引用），继续聚焦沿用同一集合（不重建第二份）', (via) => {
    useLineageViewStore.setState({ tool: 'draw-dashed', focusSet: ['A1', 'A2'] })
    const focus = view().focusSet
    if (via === '同图重挂') view().resetForMount()
    else {
      view().resetTool()
      view().toggleLineTool('dashed')
    }
    expect(view().focusSet).toBe(focus)
    view().toggleFocus('A3')
    expect(view().focusSet, '继续聚焦沿用同一集合').toEqual(['A1', 'A2', 'A3'])
    expect(useLineageViewStore.getState().tool, '聚焦不改线型').toBe('draw-dashed')
  })
})

describe('#14 Esc 分层退出', () => {
  it('palette 开＋draw armed：Esc 关板后仍保留线型；focusSet 不变（Esc 不是清空聚焦入口）', () => {
    useLineageViewStore.setState({ focusSet: ['A1'], tool: 'draw-solid', paletteFor: 'solid' })
    const focus = view().focusSet
    view().escapeStep()
    expect([view().paletteFor, view().tool]).toEqual([null, 'draw-solid'])
    view().escapeStep()
    expect([view().paletteFor, view().tool]).toEqual([null, 'draw-solid'])
    expect(view().focusSet).toBe(focus)
  })
})

describe('#1/#27 冷启动与不持久化（动态 import 面末位）', () => {
  it('UI02 冷启动不读取伪造的旧模式和聚焦成员，第一张卡可直接标记', async () => {
    localStorage.setItem('synapse:lineage:mode', 'browse')
    localStorage.setItem('synapse:lineage:focusSet', JSON.stringify(['A1']))
    vi.resetModules()
    const { useLineageViewStore: fresh } = await import('../../../src/renderer/features/lineage/lineage-view.store')
    const { focusSet, tool, paletteFor } = fresh.getState()
    expect([focusSet, tool, paletteFor]).toEqual([[], 'select', null])
    fresh.getState().toggleFocus('A2')
    expect(fresh.getState().focusSet).toEqual(['A2'])
  })

  it('#1 冷启动（localStorage 预置伪 mode/focus 键）：新模块实例缺省空集/select/null，不读取伪模式', async () => {
    localStorage.setItem('synapse:lineage:mode', 'focus')
    localStorage.setItem('synapse:lineage:focusSet', JSON.stringify(['A1']))
    vi.resetModules() // 本件末例：其后不再有动态 import（已静态导入的 store 单例不受影响）
    try {
      const fresh = await import('../../../src/renderer/features/lineage/lineage-view.store')
      const initial = fresh.useLineageViewStore.getState()
      expect(initial).toMatchObject({ focusSet: [], tool: 'select', paletteFor: null })
      expect('mode' in initial, '页面模式已退役：伪 mode 键无处可读').toBe(false)
    } finally {
      localStorage.clear()
    }
  })
})
