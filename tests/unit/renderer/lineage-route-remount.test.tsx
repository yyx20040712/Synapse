// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LineageEdge, LineageNode } from '../../../src/shared/models/lineage'
import { EdgeOverlay } from '../../../src/renderer/features/lineage/EdgeOverlay'
import { getOcc, publish } from '../../../src/renderer/features/lineage/anchor-occupancy'
import { buildSnapshot } from '../../../src/renderer/features/lineage/edge-overlay-geom'
import { lineageRegistry as registry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import type * as Routing from '../../../src/renderer/features/lineage/lineage-routing'
import { routeAll as cold } from '../../../src/renderer/features/lineage/routing/chain'
import { showToast } from '../../../src/renderer/shared/ui/toast-store'

// 只记实际进入计算的次数；另从 chain 直接冷算，不经过组件的复用入口。
const calls = vi.hoisted(() => ({ carried: [] as number[], single: 0 }))
vi.mock('../../../src/renderer/features/lineage/lineage-routing', async (load) => {
  const actual = await load<typeof Routing>()
  return {
    ...actual,
    routeAll(...args: Parameters<typeof actual.routeAll>) {
      calls.carried.push(args[3]?.length ?? 0)
      return actual.routeAll(...args)
    },
    routeEdge(...args: Parameters<typeof actual.routeEdge>) {
      calls.single++
      return actual.routeEdge(...args)
    }
  }
})
vi.mock('../../../src/renderer/shared/ui/toast-store', () => ({ showToast: vi.fn() }))

const auto: LineageEdge = {
  id: 'auto', fromNode: 'T', toNode: 'A', label: '', color: '#1e3a8a', dashed: false, createdAt: 't', updatedAt: 't'
}
const manual: LineageEdge = { ...auto, id: 'manual', fromNode: 'A', toNode: 'T', via: [{ x: 76, y: 120 }] }
const active = () => registry.entry(registry.activeFolder())!
function patch(data: Parameters<typeof registry.writeEntry>[1]): void {
  act(() => registry.writeEntry(active(), data))
}

function seed(edges: LineageEdge[] = [auto], ids = ['T', 'A']): void {
  const nodes: LineageNode[] = ids.map((id) => ({
    id, paperId: id, title: id, folderId: registry.activeFolder(), year: 2026, month: 5,
    x: null, y: null, slot: null, createdAt: 't', updatedAt: 't'
  }))
  patch({ nodes, edges, status: 'ready', needsReload: false })
}

let host: HTMLDivElement
let root: Root
let key: number
let scale: number
let offset: number
let width: number
let wall: boolean
let suspended: boolean
const rafs = new Map<number, FrameRequestCallback>()
const find = (selector: string): Element | null => host.querySelector(selector)
const path = (id = 'auto'): string | null => find(`.tl-edge[data-edge-id="${id}"]`)?.getAttribute('d') ?? null
const anchors = (): string | null => find('[data-edge-id="auto"][data-anchors]')?.getAttribute('data-anchors') ?? null

function flush(): void {
  const frames = [...rafs.values()]
  rafs.clear()
  act(() => { for (const frame of frames) frame(0) })
}

// F2（lineage-rerun）：T、A 两卡同列。只替代 jsdom 缺失的实际矩形，按真实 DOM 采快照。
function render(remount = true): void {
  if (remount) key++
  const { nodes, edges } = active().data
  act(() => root.render(
    <div className="tl-content">
      <div className="month-frame" data-frame-key="k" style={{ width, padding: 0, border: '0px solid' }}>
        {nodes.map((n) => <div className="tl-card" key={n.id} data-node-id={n.id} />)}
      </div>
      <EdgeOverlay key={key} nodes={nodes} edges={edges} shiftedIds={new Set()} groups={[]}
        uiScale={scale} routeEpoch={key} isSuspended={() => suspended} />
    </div>
  ))
  if (remount) expect(path()).toBeNull()
  flush()
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  let id = 0
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { rafs.set(++id, cb); return id })
  vi.stubGlobal('cancelAnimationFrame', (n: number) => { rafs.delete(n) })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.dataset.nodeId === 'wall') return new DOMRect(wall ? 12 : 240, 90, 128, 72)
    if (this.dataset.nodeId) return new DOMRect(12 + offset, this.dataset.nodeId === 'T' ? 18 : 162, 128, 72)
    if (this.className === 'month-frame') return new DOMRect(-1.6, 0, width + 3.2, 250)
    return new DOMRect(0, 0, width, 300)
  })
  registry.resetWorkspace('w')
  seed()
  calls.carried = []
  calls.single = key = offset = 0
  scale = 1
  width = 450
  wall = suspended = false
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  rafs.clear()
  publish([])
  vi.clearAllMocks()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function checkCold(): void {
  const snap = buildSnapshot(host.firstElementChild as HTMLElement)
  const inputs = active().data.edges.map((e) => ({
    edgeId: e.id, sourceId: e.fromNode, targetId: e.toNode, via: e.via, fromAnchor: e.fromAnchor, toAnchor: e.toAnchor
  }))
  for (const p of cold(inputs, snap)) {
    expect(path(p.edgeId)).toBe(p.d)
    expect(find(`.tl-edge-hit[data-edge-id="${p.edgeId}"]`)?.getAttribute('d')).toBe(p.d)
    expect(find(`.tl-edge[data-edge-id="${p.edgeId}"]`)?.getAttribute('data-anchors')).toBe(p.anchorMarks)
  }
}

describe('UX2 同图重挂：重测当前布局后才可复用完整计算', () => {
  it('复用仍首发线形、命中和占锚；手势挂起时不提前发布，改色不重算', () => {
    render()
    publish([])
    suspended = true
    render()
    expect(path()).toBeNull()
    expect(getOcc('A') === undefined).toBe(true)
    suspended = false
    patch({ edges: [{ ...auto, color: '#220000' }] })
    render(false)
    checkCold()
    expect(getOcc('T')?.has('b1')).toBe(true)
    expect(getOcc('A')?.has('t1')).toBe(true)
    render(false)
    expect(calls.carried).toEqual([0])
  })

  it('受阻线只恢复锚和本次挂载的提示；重复触发不重报，恢复后再受阻可提示', () => {
    seed([auto], ['T', 'A', 'wall'])
    wall = true
    render()
    publish([])
    render()
    render(false)
    expect(path()).toBeNull()
    expect(find('.tl-edge-hit') === null).toBe(true)
    expect(anchors()).toBe('T:b1,A:t1')
    expect(getOcc('T')?.has('b1')).toBe(true)
    expect(showToast).toHaveBeenCalledTimes(2)
    wall = false
    render(false)
    checkCold()
    wall = true
    render(false)
    expect(showToast).toHaveBeenCalledTimes(3)
    expect(calls.carried).toEqual([0, 0, 0])
  })

  it.each(['亚像素', '侧栏', '界面缩放', '锚', '折点', '顺序', '空图'])('%s 变化不沿用旧线，按新几何发布', (kind) => {
    seed([auto, manual])
    render()
    if (kind === '亚像素') offset = 0.05
    if (kind === '侧栏') width += 200
    if (kind === '界面缩放') scale = 1.25
    if (kind === '锚') seed([{ ...auto, fromAnchor: { side: 'bottom', slot: 0 } }, manual])
    if (kind === '折点') seed([auto, { ...manual, via: [{ x: 80, y: 120 }] }])
    if (kind === '顺序') seed([manual, auto])
    if (kind === '空图') patch({ nodes: [], edges: [] })
    render()
    expect(calls.carried).toEqual([0, 0])
    render()
    if (kind === '空图') {
      expect(path()).toBeNull()
      expect(getOcc('A') === undefined).toBe(true)
    } else checkCold()
    expect(calls.carried).toEqual([0, 0])
  })

  it.each(['同名异夹', '切库', '会话重建', '重读', '失效', '待和解', '读取失败'])('%s：几何完全相同也不跨身份命中', (kind) => {
    render()
    render()
    expect(calls.carried).toEqual([0])
    if (kind === '同名异夹') {
      act(() => { registry.activate('other') })
      seed()
    }
    if (kind === '切库') {
      act(() => registry.resetWorkspace('other'))
      seed()
    }
    if (kind === '会话重建') {
      act(() => {
        registry.remove(registry.activeFolder())
        registry.ensure(registry.activeFolder())
      })
      seed()
    }
    if (kind === '重读') patch({ loadSeq: 1 })
    if (kind === '失效') patch({ invalidationEpoch: 1 })
    if (kind === '待和解') patch({ needsReload: true })
    if (kind === '读取失败') patch({ status: 'error' })
    render()
    checkCold()
    expect(calls.carried).toEqual([0, 0])
  })

  it.each(['改折点', '新增边'])('%s 预载的手调线改变自动锚；重复布局通知不把增量结果当作独立冷算', (kind) => {
    seed(kind === '改折点' ? [{ ...auto, via: [{ x: 76, y: 120 }] }, manual] : [manual])
    render()
    patch({ edges: [auto, manual] })
    render(false)
    render(false)
    expect(anchors()).toBe('T:b2,A:t2')
    expect(calls.single).toBe(kind === '改折点' ? 1 : 0)
    const previous = kind === '改折点' ? [0] : [0, 1]
    expect(calls.carried).toEqual(previous)
    render()
    expect(anchors()).toBe('T:b1,A:t1')
    checkCold()
    render()
    checkCold()
    expect(calls.carried).toEqual([...previous, 0])
  })
})
