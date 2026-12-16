// @vitest-environment jsdom
/**
 * [F-LGRAPH-01②U2/A12] 线型行内改名写点两格（自 lineage-toolbar-session 拆件——
 * 该件 511 行锁scripts/test-len-locks.json 只许降；写点格迁桥世界需要桥装配，
 * 非桥格留在原件）。
 * [W12-E2 02c-tail batch6] 世界迁移：saveLineTypeNames=用户语境→课题链
 * （isolatedLineTypeNames 唯一路由，无桥=拒绝零写）——迁 w9-edge-scope-fixture
 * 桥世界。观察点换轨（语义不变）：dirty+undoStack→snap().past 计数＋提交回执后
 * clean；B8 upsertLineTypes 桩→dbNamesMeta 实读（落库=六行整批）＋forwardSubmits
 * 载荷（forward=六行 names）。色行名 before=手势时会话冻结（六行投影自 show）。
 * always-active 裸 describe（K3）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FOLDER,
  dbNamesMeta,
  forwardSubmits,
  setupEdgeScope,
  show,
  snap,
  teardownEdgeScope
} from './w9-edge-scope-fixture'
import { makeApiStub } from '../../utils/api-client-mock'

const stubApi = makeApiStub({
  lineage: { graph: vi.fn(), upsertLineTypes: vi.fn() }
})

import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { LineageToolbar } from '../../../src/renderer/features/lineage/LineageToolbar'
import type { LineagePaneControls } from '../../../src/renderer/features/lineage/use-lineage-pane-controls'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

/** [B5 §3.1] 工具栏注入面=页面组合层的左右栏控制（本件不测开关行为） */
const PANES: LineagePaneControls = {
  navCollapsed: false,
  toggleNav: () => undefined,
  sidebar: {
    width: 252,
    collapsed: false,
    onResizeStart: () => undefined,
    onResizeKey: () => undefined,
    collapse: () => undefined,
    expand: () => undefined
  }
}

let root: Root | null = null
let host: HTMLDivElement | null = null

function mountToolbar(): void {
  useLineageViewStore.setState({ mode: 'edit' })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(<LineageToolbar graphName="主图" panes={PANES} />)
  })
}

const q = (sel: string): Element | null => host?.querySelector(sel) ?? null
const req = (sel: string): Element => {
  const el = q(sel)
  if (el === null) throw new Error(`元素未渲染：${sel}`)
  return el
}
const click = (el: Element): void => {
  act(() => {
    ;(el as HTMLElement).click()
  })
}
/** 课题链航段结算排水（提交派发→协调器落库→回执应用——微任务级联） */
const settle = async (turns = 24): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < turns; i++) await Promise.resolve()
  })
}
/** 进线型列表行内改名编辑态（展开→点首行名称），返回输入框 */
function openNameInput(): HTMLInputElement {
  click(req('[data-testid="lineage-tool-solid-expand"]'))
  click(req('[data-testid="lineage-linetype-list"] [data-testid="lineage-linetype-name"]'))
  const input = q('[data-testid="lineage-linetype-name-input"]') as HTMLInputElement | null
  if (input === null) throw new Error('行内改名输入框未渲染')
  return input
}
const typeValue = (input: HTMLInputElement, value: string): void => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

beforeEach(async () => {
  vi.clearAllMocks()
  await setupEdgeScope()
  show() // 六行色行名默认投影（手势冻结 before=会话现值）
})

afterEach(() => {
  act(() => { root?.unmount() })
  root = null
  host?.remove()
  host = null
  useLineageViewStore.setState({ mode: 'browse', tool: 'select', paletteFor: null })
  teardownEdgeScope()
})

describe('F-LGRAPH-01②U2 线型行内改名写点（课题链正向——桥世界）', () => {
  it('行内改名=一编辑单元：提交→恰一课题链单元（落库=六行整批+回执后投影更新+clean）', async () => {
    mountToolbar()
    const input = openNameInput()
    const before = snap().past.length
    act(() => {
      typeValue(input, '主供水线')
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    })
    await settle()
    expect(forwardSubmits()).toHaveLength(1) // 不自动落库面退役为：恰一次整批提交
    expect(forwardSubmits()[0]).toMatchObject({ command: 'line-type-names' })
    expect(useLineageStore.getState().lineTypeNames[0]).toBe('主供水线') // 回执后投影更新
    expect(dbNamesMeta(FOLDER)?.[0]).toBe('主供水线') // 落库=六行整批（meta 实读）
    expect(snap().past.length).toBe(before + 1) // 一编辑单元（课题链账面）
    expect(useLineageStore.getState().saveStatus).toBe('clean') // 提交结算后回 clean
    expect(stubApi.lineage.upsertLineTypes).not.toHaveBeenCalled() // B8 落库口零调用（课题链唯一路由）
  })

  it('[回炉 R12] 组词中 blur→拒提交；compositionend 后到=定案文本补提交（取 DOM 值非滞后 state）', async () => {
    mountToolbar()
    const input = openNameInput()
    act(() => {
      input.focus() // 焦点态建模（组词发生在聚焦输入中）
      typeValue(input, '组词中文本')
      input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    })
    act(() => {
      input.blur() // 序 B：blur 先行（activeElement 离开 input）
    })
    expect(useLineageStore.getState().lineTypeNames[0]).toBe('待命名') // 组词中 blur=拒（零写）
    expect(forwardSubmits()).toHaveLength(0)
    // DOM 直改定案文本（state 滞后——R2 d1-W1 同型）后 compositionend 到达
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, '定案名')
    })
    act(() => {
      input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    })
    await settle()
    expect(useLineageStore.getState().lineTypeNames[0]).toBe('定案名') // 补提交取 DOM 值
    expect(dbNamesMeta(FOLDER)?.[0]).toBe('定案名') // 落库实读
    expect(forwardSubmits()).toHaveLength(1) // 恰一次补提交（课题链账面）
    expect(snap().past.length).toBe(1)
  })
})
