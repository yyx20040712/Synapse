/**
 * [W12-E2 02c-tail] 画线族桥世界装配单源（lineage-drawline.test 专用——文件行数
 * 守锁拆件：世界面迁出后主件 ≤500）。真库/真协调器/桥桩＋画线几何桩单源。
 * 顺序契约：主件先 import 本件、后 import 被测模块。
 */
import { vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

export const stubApi = makeApiStub({
  lineage: { graph: vi.fn(), upsertNode: vi.fn(), removeNode: vi.fn(), upsertEdge: vi.fn(), removeEdge: vi.fn(), upsertLineTypes: vi.fn() }
})

import type { LineageEdge, LineageNode } from '../../../src/shared/models/lineage'
import { FOLDER } from './w9-edge-scope-fixture'

export function node(id: string): LineageNode {
  return {
    id, paperId: `paper-${id}`, title: `节点${id}`, year: 2022,
    x: null, y: null, month: 9, slot: null, folderId: FOLDER, createdAt: 't', updatedAt: 't'
  }
}

export function edge(id: string, from: string, to: string): LineageEdge {
  return { id, fromNode: from, toNode: to, label: '', dashed: false, color: '#1e3a8a', createdAt: 't', updatedAt: 't' }
}

/** 卡 rect mock（内容坐标域——content rect=(0,0) 基准）：A(100,100) B(100,300)
 *  C(400,100)〔F-VISFB-21 C2 连画面——第三卡槽位〕 */
export function mockGeometry(): void {
  const content = document.querySelector('.tl-content') as HTMLElement | null
  if (content === null) throw new Error('.tl-content 未渲染')
  Object.defineProperty(content, 'getBoundingClientRect', {
    value: () => ({ left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect,
    configurable: true
  })
  const rects: Record<string, { x: number; y: number }> = { A: { x: 100, y: 100 }, B: { x: 100, y: 300 }, C: { x: 400, y: 100 } }
  for (const el of Array.from(content.querySelectorAll('.tl-card[data-node-id]'))) {
    const id = (el as HTMLElement).dataset.nodeId ?? ''
    const base = rects[id] ?? { x: 0, y: 0 }
    Object.defineProperty(el, 'getBoundingClientRect', {
      value: () => ({ left: base.x, top: base.y, right: base.x + 128, bottom: base.y + 72, width: 128, height: 72, x: base.x, y: base.y, toJSON: () => ({}) }) as DOMRect,
      configurable: true
    })
  }
}
