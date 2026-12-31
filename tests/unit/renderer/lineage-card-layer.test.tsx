// @vitest-environment jsdom
/**
 * [F-LGRAPH-01②U4] 卡片三层 128×72 + 详情面板联动 —— 首红测试组（TDD）。
 *
 * 设计真相源=mockup §3.4（二轮批复定案）+design-final §1 P-7/P-6/P-11/P-13/
 * P-16/P-20/A4/A5/A6：
 * - L1（高 18）=星标占位（书页图标线框——P-11 静态禁用）→标签紧随（最多 2+
 *   溢出「+N」）；核 chip 删（退役行 9——core UI 消费面全退役）；#NNN 骑缝号
 *   保留（INV-92）。
 *   [A1a] 标签行数据源=tagNames 伴生 map（文献库标签域——Timeline props
 *   透传，键=paperId；主题节点/无键=零标签行；node.tags 私有域不再上卡）。
 * - L2=文献名最多两行，字号与长单词换行见 UI02 专项 4 的 lineage-ui02-card.spec.ts。
 * - L3（高 16）=期刊缩写（深灰）+IF（强调色）+被引（深灰「被引 N」）
 *   ——三字段全部可选省略语义（数据缺席整字段省略渲染，无「—」占位）。
 * - 星标交互（A4/T2×T3）：任何工具态点击=toggle 星标，不触发卡选中，也不增减聚焦集
 *   （两域互不串扰）。[UI02 第 8 项] 三模式退役：原 browse/focus/edit 分派与「点卡身=聚焦
 *   toggle」退役，卡身只选中，聚焦经专用按钮 lineage-focus-toggle。
 * - 双击卡=跳阅读器（A6——paperId 上抛；主题节点无 paperId=no-op）。
 * always-active 裸 describe（K3 威胁——三屋结构性缺位）。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeApiStub } from '../../utils/api-client-mock'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LineageNode } from '../../../src/shared/models/lineage'
import { LineageTimeline } from '../../../src/renderer/features/lineage/LineageTimeline'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'

// [F-DBCAMP-01 DB-4 / F-STAR-01 A3] 星标 toggle 面（LineageTimeline→
// lineage.store toggleNodeStar→api.papers.setStarred——api-client-mock 先 import）
const {
  papers: { setStarred }
} = makeApiStub({
  papers: { setStarred: vi.fn(async () => ({ ok: true as const, data: { ok: true } })) }
})

// act() 环境声明（lineage-timeline.test 同口径）
;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const css = readFileSync(join(process.cwd(), 'src/renderer/shared/theme-lineage-card.css'), 'utf8') // [②U4] 卡三层族拆件
// [F-UIRES-03 B5①] 卡面两钮族死码删除负锚面（.card-jumps/.c-jump 随迁移退役）
const themeLineageCss = readFileSync(join(process.cwd(), 'src/renderer/shared/theme-lineage.css'), 'utf8')

function node(id: string, patch: Partial<LineageNode> = {}): LineageNode {
  return {
    id,
    paperId: `paper-${id}`,
    title: `节点${id}`,
    year: 2022,
    x: null,
    y: null,
    month: null,
    slot: null,
    folderId: '__main__',
    createdAt: 't',
    updatedAt: 't',
    ...patch
  }
}

let root: Root | null = null
let host: HTMLDivElement | null = null

function mount(element: JSX.Element): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(element)
  })
}

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  useLineageViewStore.setState({ focusSet: [], tool: 'select', paletteFor: null })
})

function cardOf(id: string): HTMLElement {
  const el = host?.querySelector(`.tl-card[data-node-id="${id}"]`)
  if (!(el instanceof HTMLElement)) throw new Error(`小卡未渲染：${id}`)
  return el
}

describe('U4 卡片三层（L1 星标+标签/L2 题名/L3 期刊+IF+被引）', () => {
  it('L1 结构：星标占位（title 提示）+标签≤2+溢出「+N」+骑缝号保留；核 chip 退役（零 .mb）', () => {
    mount(
      <LineageTimeline
        nodes={[
          // [A1a 换源] 卡标签源=tagNames（[A1b] node.tags 私有域已退役——
          // LineageNode 契约无 tags 字段，断言面唯一源=文献库标签 map）
          node('A', { year: 2022, month: 9, title: '甲文献' }),
          node('B', { year: 2022, month: 9, title: '乙文献' }),
          node('T', { paperId: null, year: 2022, month: 9, title: '主题节点' })
        ]}
        edges={[]}
        pubNos={{ 'paper-A': 12, 'paper-B': 7 }}
        tagNames={{
          'paper-A': ['方法', '流域', '调度', '余量'],
          'paper-B': ['单标签']
        }}
      />
    )
    const a = cardOf('A')
    // [F-DBCAMP-01 DB-4 / F-STAR-01 A3] 星标点亮：未标记=title「星标」（书页图标线框缺省形态保持）
    const star = a.querySelector('[data-testid="card-star"]')
    expect(star).not.toBeNull()
    expect(star?.getAttribute('title')).toBe('星标')
    // 标签最多 2+溢出 +N（4 标签→2 渲染+「+2」）——源=文献库标签 map（A1a）
    expect([...a.querySelectorAll('.c-tag')].map((e) => e.textContent)).toEqual(['方法', '流域'])
    expect(a.querySelector('.c-tag-more')?.textContent).toBe('+2')
    // 骑缝号保留（INV-92——L1 右缘）
    expect(a.querySelector('.c-no')?.textContent).toBe('·012')
    // 单标签无溢出
    expect([...cardOf('B').querySelectorAll('.c-tag')].map((e) => e.textContent)).toEqual(['单标签'])
    expect(cardOf('B').querySelector('.c-tag-more')).toBeNull()
    // 核 chip 退役（退役行 9——core UI 消费面全退役；isCore 预计算传卡链拆除）
    expect(a.querySelector('.mb')).toBeNull()
    expect(cardOf('T').querySelector('.mb')).toBeNull()
    // 无标签卡：零 .c-tag 零 .c-tag-more
    expect(cardOf('T').querySelectorAll('.c-tag')).toHaveLength(0)
    expect(cardOf('T').querySelector('.c-tag-more')).toBeNull()
  })

  it('[A1a] 标签行换源：无 tagNames 键（含缺省 props）→零标签行（[A1b] 私有域已随契约退役）', () => {
    // 根因回归锚=用户视检「卡上标签完全不显示」：文献库 map 无键
    // →零渲染（tagNames 伴生 map=唯一卡标签源；原「node.tags 私有域不再上卡」
    // 对照面随 [A1b] LineageNode 契约收窄消亡——语义由「无键=零行」承载）
    mount(
      <LineageTimeline
        nodes={[node('A', { year: 2022, month: 9, title: '甲文献' })]}
        edges={[]}
      />
    )
    expect(cardOf('A').querySelectorAll('.c-tag')).toHaveLength(0)
    expect(cardOf('A').querySelector('.c-tag-more')).toBeNull()
  })

  it('L3 三字段真文本：期刊缩写/IF/被引 N（mono 真文本断言）', () => {
    mount(
      <LineageTimeline
        nodes={[node('A', { year: 2022, month: 9, title: '甲文献' })]}
        edges={[]}
        paperMetrics={{ 'paper-A': { citedByCount: 17, venueTier: 'T2', venue: 'Water Res.', impactFactor: 11.2 } }}
      />
    )
    const a = cardOf('A')
    expect(a.querySelector('.c-venue')?.textContent).toBe('Water Res.')
    expect(a.querySelector('.c-if')?.textContent).toBe('IF 11.2')
    expect(a.querySelector('.c-cited')?.textContent).toBe('被引 17')
  })

  it('L3 可选省略：字段缺席整字段省略渲染（无「—」占位；主题节点 L3 全省略）', () => {
    mount(
      <LineageTimeline
        nodes={[
          node('A', { year: 2022, month: 9, title: '甲文献' }), // metrics 全缺席
          node('B', { year: 2022, month: 9, title: '乙文献' }), // 仅被引
          node('C', { year: 2022, month: 9, title: '丙文献' }), // 仅期刊
          node('T', { paperId: null, year: 2022, month: 9, title: '主题节点' })
        ]}
        edges={[]}
        paperMetrics={{
          'paper-B': { citedByCount: 3, venueTier: null },
          'paper-C': { citedByCount: null, venueTier: null, venue: 'Nat. Water', impactFactor: null }
        }}
      />
    )
    // A：三字段全缺席→L3 三 span 零渲染
    expect(cardOf('A').querySelector('.c-venue')).toBeNull()
    expect(cardOf('A').querySelector('.c-if')).toBeNull()
    expect(cardOf('A').querySelector('.c-cited')).toBeNull()
    // B：仅被引（缺席字段省略——非「—」占位）
    expect(cardOf('B').querySelector('.c-venue')).toBeNull()
    expect(cardOf('B').querySelector('.c-if')).toBeNull()
    expect(cardOf('B').querySelector('.c-cited')?.textContent).toBe('被引 3')
    // C：仅期刊缩写（IF null 省略——0 值 IF 呈「IF 0」非省略）
    expect(cardOf('C').querySelector('.c-venue')?.textContent).toBe('Nat. Water')
    expect(cardOf('C').querySelector('.c-if')).toBeNull()
    expect(cardOf('C').querySelector('.c-cited')).toBeNull()
    // 主题节点：L3 全省略
    const t = cardOf('T')
    expect(t.querySelector('.c-venue')).toBeNull()
    expect(t.querySelector('.c-if')).toBeNull()
    expect(t.querySelector('.c-cited')).toBeNull()
  })

  it('星标交互（A4→F-STAR-01 A3 点亮）：任何工具态点击=toggle 星标（不触发卡选中——transitional 分派退役）', async () => {
    const onNodeClick = vi.fn()
    for (const tool of ['select', 'draw-solid'] as const) {
      useLineageViewStore.setState({ tool, paletteFor: null })
      setStarred.mockClear()
      onNodeClick.mockClear()
      mount(<LineageTimeline nodes={[node('A', { year: 2022, month: 9 })]} edges={[]} onNodeClick={onNodeClick} />)
      const star = cardOf('A').querySelector('[data-testid="card-star"]') as HTMLElement
      await act(async () => {
        star.click()
        await Promise.resolve()
      })
      // [F-DBCAMP-01 DB-4 / F-STAR-01 A3] 不分工具态均 toggle 星标（P-11 退出条件
      // ——edit 态「星标域点击=选中卡」分派随星标语义回归退役；[UI02 第 8 项] 三模式退役后
      // 已选线型同样 toggle 星标）
      expect(setStarred).toHaveBeenCalledWith({ paperId: 'paper-A', starred: true })
      expect(onNodeClick).not.toHaveBeenCalled() // 星标域优先——不触发卡选中
    }
  })

  it('T2×T3 仲裁（A3 点亮后）：点星标区=toggle 星标不触发聚焦；点卡身=只选中，不改聚焦集', async () => {
    const onNodeClick = vi.fn()
    mount(<LineageTimeline nodes={[node('A', { year: 2022, month: 9 })]} edges={[]} onNodeClick={onNodeClick} />)
    const card = cardOf('A')
    const star = card.querySelector('[data-testid="card-star"]') as HTMLElement
    setStarred.mockClear()
    await act(async () => {
      star.click()
      await Promise.resolve()
    })
    expect(useLineageViewStore.getState().focusSet).toEqual([]) // 星标域不触发聚焦（stopPropagation 隔离沿承）
    expect(setStarred).toHaveBeenCalledTimes(1) // 不分工具态，同样 toggle 星标
    act(() => {
      card.querySelector('.c-title')?.dispatchEvent(
        new MouseEvent('click', { bubbles: true })
      )
    })
    expect(useLineageViewStore.getState().focusSet).toEqual([]) // 卡身=只选中（聚焦由专用按钮切换）
    expect(onNodeClick, '卡身单击仍转发选中').toHaveBeenCalledWith('A', expect.anything())
  })

  it('[F-UIRES-03 C3·v1.7] 卡双击退役负锚：dblclick 零动作（链已删——全应用唯一保留双击=详情面板片段条目 B2 终态）', () => {
    const onNodeClick = vi.fn()
    mount(
      <LineageTimeline
        nodes={[
          node('A', { year: 2022, month: 9, title: '甲文献' }),
          node('T', { paperId: null, year: 2022, month: 9, title: '主题节点' })
        ]}
        edges={[]}
        onNodeClick={onNodeClick}
      />
    )
    act(() => {
      cardOf('A').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    })
    // 退役负锚：双击不触发跳转类回调（唯一点击面=单击选中——onNodeClick 由
    // 随后的 click 事件承载，dblclick 自身零专属动作）
    expect(onNodeClick).not.toHaveBeenCalled()
  })

  it('[F-UIRES-03 B5①] 卡面两钮退役负锚：card-jumps 零渲染+CSS 死码零残留（两钮迁 LineageSidePanel 头部操作行——v1.15 第五轮②；hover-only 键盘不可达挂账随迁移消解）', () => {
    mount(
      <LineageTimeline
        nodes={[
          node('A', { year: 2022, month: 9, title: '甲文献' }),
          node('T', { paperId: null, year: 2022, month: 9, title: '主题节点' })
        ]}
        edges={[]}
      />
    )
    // 卡面零钮（文献/主题两形态同负锚——迁移后卡交互面=单击/右键/星标/锚点）
    for (const id of ['A', 'T']) {
      const c = cardOf(id)
      expect(c.querySelector('.card-jumps')).toBeNull()
      expect(c.querySelector('[data-testid="card-goto-library"]')).toBeNull()
      expect(c.querySelector('[data-testid="card-goto-reader"]')).toBeNull()
    }
    // CSS 死码零残留（.card-jumps/.c-jump 族随迁移删除——含注释面）
    expect(themeLineageCss).not.toMatch(/\.card-jumps|\.c-jump\b/)
  })

  it('CSS：L1 高 18/L3 高 16/题名两行截断（line-clamp 2）/星标命中区 14×14', () => {
    expect(css).toMatch(/\.c-l1\s*\{[^}]*height:\s*18px/)
    expect(css).toMatch(/\.c-l3\s*\{[^}]*\bline-height:\s*16px;\s*height:\s*16px;/)
    expect(css).toMatch(/\.c-title\s*\{[^}]*-webkit-line-clamp:\s*2/)
    expect(css).toMatch(/\.c-star\s*\{[^}]*width:\s*14px;[^}]*height:\s*14px/)
  })
})
