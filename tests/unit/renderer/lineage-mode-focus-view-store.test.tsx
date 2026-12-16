// @vitest-environment jsdom
/**
 * [W12-E3 批01b 中性拆件] lineage-mode-focus-view-store —— 自
 * lineage-mode-focus-table.test.tsx 逐字迁驻的单 store 面（#1/#27、#5–#8、#14；
 * 标题映射不丢、断言零改动）：宿主件 500 行上限内承接 #3 门族增量（D1=A），
 * 本件承载 view.store 纯单面三 describe。always-active 裸 describe（K3）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useLineageViewStore, type LineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'

/** 目标 API 的最小类型说明（宿主件同型——本面只经这一层访问 resetForMount） */
type ViewStoreTarget = LineageViewStore & {
  /** §2.2 #26、§5.2：课题切换复位——清全部集合并归 browse（不复用 resetForMount） */
  resetForMount(): void
}
const view = () => useLineageViewStore.getState() as ViewStoreTarget

beforeEach(() => {
  useLineageViewStore.setState({
    mode: 'browse', focusSet: [], navCollapsed: false, navWidth: 208, navScrollTarget: null, activeFrameKey: null,
    tool: 'select', paletteFor: null, zoom: 1
  })
})

afterEach(() => {
  localStorage.clear()
})

describe('#1/#27 冷启动与不持久化', () => {
  it('#27 运行期驻留≠持久化：mode/focus 的任何迁移都不写 localStorage', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    try {
      view().setMode('focus')
      view().toggleFocus('A1')
      view().setMode('edit')
      view().resetForMount()
      view().clearFocus()
    } finally {
      setItem.mockRestore()
    }
    const keys = setItem.mock.calls.map((c) => String(c[0]))
    expect(keys.filter((k) => /focus|mode/i.test(k))).toEqual([])
  })
})

describe('#5–#8 view.store 迁移（单 store 面）', () => {
  it('#5 resetForMount 只收 tool/paletteFor：mode 与 focusSet 保原值原引用（含既有死 id 也不剪），nav/zoom/线色不覆写', () => {
    const focus = ['A1', 'A-dead']
    useLineageViewStore.setState({ mode: 'edit', focusSet: focus, tool: 'draw-solid', paletteFor: 'solid', zoom: 1.4, navWidth: 300 })
    view().resetForMount()
    expect(view().mode, '挂载不覆写 mode').toBe('edit')
    expect(view().focusSet, '原值原引用（本 action 不剪枝）').toBe(focus)
    expect(view().tool).toBe('select')
    expect(view().paletteFor).toBeNull()
    expect([view().zoom, view().navWidth]).toEqual([1.4, 300])
  })

  it.each(['edit', 'browse', 'focus'] as const)('#6 mode=%s：setMode 同值=完全 no-op（focusSet 与工具态均不变）', (mode) => {
    useLineageViewStore.setState({ mode, focusSet: ['A1'], tool: 'draw-solid', paletteFor: 'solid' })
    const focus = view().focusSet
    view().setMode(mode)
    expect(view().mode).toBe(mode)
    expect(view().focusSet).toBe(focus)
    expect([view().tool, view().paletteFor]).toEqual(['draw-solid', 'solid'])
  })

  it.each([
    ['edit', 'browse'], ['edit', 'focus'], ['browse', 'edit'], ['browse', 'focus'], ['focus', 'edit'], ['focus', 'browse']
  ] as const)('#7 %s→%s：不同模式切换保集合同引用，工具态归 select/null', (from, to) => {
    useLineageViewStore.setState({ mode: from, focusSet: ['A1', 'A2'], tool: 'draw-dashed', paletteFor: 'dashed' })
    const focus = view().focusSet
    view().setMode(to)
    expect(view().mode).toBe(to)
    expect(view().focusSet, `${from}→${to} 不清集合（同引用）`).toBe(focus)
    expect([view().tool, view().paletteFor]).toEqual(['select', null])
  })

  it.each(['browse', 'edit'] as const)('#8 focus→%s→focus：集合原样保留，再进 focus 恢复同一集合（不重建第二份）', (via) => {
    useLineageViewStore.setState({ mode: 'focus', focusSet: ['A1', 'A2'] })
    const focus = view().focusSet
    view().setMode(via)
    expect(view().focusSet).toBe(focus)
    view().setMode('focus')
    expect(view().focusSet, '再进 focus=同一引用').toBe(focus)
  })
})

describe('#14 Esc 分层退出', () => {
  it('palette 开＋draw armed：Esc 先关板再退画线；mode/focusSet 不变（Esc 不是清空聚焦入口）', () => {
    useLineageViewStore.setState({ mode: 'focus', focusSet: ['A1'], tool: 'draw-solid', paletteFor: 'solid' })
    const focus = view().focusSet
    view().escapeStep()
    expect([view().paletteFor, view().tool]).toEqual([null, 'draw-solid'])
    view().escapeStep()
    expect([view().paletteFor, view().tool]).toEqual([null, 'select'])
    expect([view().mode, view().focusSet]).toEqual(['focus', focus])
  })
})

describe('#1/#27 冷启动与不持久化（动态 import 面末位）', () => {
  it('#1 冷启动（localStorage 预置伪 mode/focus 键）：新模块实例缺省 browse/空集/select/null', async () => {
    localStorage.setItem('synapse:lineage:mode', 'focus')
    localStorage.setItem('synapse:lineage:focusSet', JSON.stringify(['A1']))
    vi.resetModules() // 本件末例：其后不再有动态 import（已静态导入的 store 单例不受影响）
    try {
      const fresh = await import('../../../src/renderer/features/lineage/lineage-view.store')
      expect(fresh.useLineageViewStore.getState()).toMatchObject({ mode: 'browse', focusSet: [], tool: 'select', paletteFor: null })
    } finally {
      localStorage.clear()
    }
  })
})
