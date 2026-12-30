// @vitest-environment jsdom
/**
 * 多段标注在阅读器里的重开绘制（AnnotationLayer 三层编排的多段分支）。
 *
 * 锁点：各段原位核对通过时只画甲、乙、丙三段（项几何，域标记 item）；任一段失配时
 * 不重锚，回退存量矩形且无域标记；页项缺席走 DOM 回退时不用拼接文本重锚。三种情形
 * 都不得落到同页碰巧连续的「甲乙丙」（右栏第四行）。期望几何由夹具坐标手算。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Annotation } from '../../../src/shared/models/annotation'
import { makeApiStub } from '../../utils/api-client-mock'
import { stubElementRects } from '../../utils/geometry'
import { AnnotationLayer } from '../../../src/renderer/features/reader/view/AnnotationLayer'
import { usePageItemsStore } from '../../../src/renderer/features/reader/anchors/page-items.store'
import {
  MISMATCH_PAGES, PART_LEFT_PCT, PART_TOPS, STORED_LEFT_PCT, WITH_TAIL,
  blockBox, entryOf, multiRow, onTail, pageRootOf, spanBoxMap
} from './annotation-parts-fixture'

makeApiStub({ reader: {} })

let root: Root | null = null
let host: HTMLDivElement | null = null

beforeEach(() => {
  ;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  usePageItemsStore.getState().clear()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

async function mountLayer(ann: Annotation, pageRoot: HTMLElement): Promise<HTMLElement[]> {
  await act(async () => {
    root!.render(<AnnotationLayer annotations={[ann]} page={0} pageRoot={pageRoot} onChanged={() => undefined} />)
  })
  return Array.from(host!.querySelectorAll<HTMLElement>('[data-testid="annotation-rect"]'))
}

describe('多段标注重开绘制（AnnotationLayer）', () => {
  it('各段原位核对通过：项几何主链只画甲、乙、丙三段，不画段间 X、Y，也不落到同页连续的「甲乙丙」', async () => {
    usePageItemsStore.getState().setEntry(entryOf(WITH_TAIL))
    const pageRoot = pageRootOf(WITH_TAIL)
    document.body.appendChild(pageRoot)
    const blocks = await mountLayer(multiRow(), pageRoot)
    expect(blocks.length).toBe(3)
    blocks.forEach((block, i) => {
      expect(block.getAttribute('data-source')).toBe('item')
      const box = blockBox(block)
      expect(box.left).toBeCloseTo(PART_LEFT_PCT, 2)
      expect(box.top).toBeCloseTo((PART_TOPS[i]! / 792) * 100, 2)
      expect(box.width).toBeCloseTo((10 / 612) * 100, 2)
      expect(box.height).toBeCloseTo((10 / 792) * 100, 2)
    })
  })

  it.each(MISMATCH_PAGES)('某段失配（%s）：不重锚，回退存量矩形且无域标记，不落到同页连续的「甲乙丙」', async (_label, text) => {
    usePageItemsStore.getState().setEntry(entryOf(text))
    const pageRoot = pageRootOf(text)
    document.body.appendChild(pageRoot)
    const blocks = await mountLayer(multiRow(), pageRoot)
    expect(blocks.length).toBe(3)
    for (const block of blocks) {
      expect(block.getAttribute('data-source')).toBeNull()
      expect(blockBox(block).left).toBeCloseTo(STORED_LEFT_PCT, 2)
    }
  })

  it('页项缺席时的 DOM 回退：不用拼接文本重锚，不落到同页连续的「甲乙丙」', async () => {
    const pageRoot = pageRootOf(WITH_TAIL)
    document.body.appendChild(pageRoot)
    stubElementRects(spanBoxMap(WITH_TAIL, pageRoot.querySelector<HTMLElement>('.textLayer')!))
    const blocks = await mountLayer(multiRow(), pageRoot)
    const boxes = blocks.map(blockBox)
    // 逐段走 DOM 与「多段不重锚、回退存量」都允许：仍是三块，位置只能是各段或存量矩形
    expect(blocks.length).toBe(3)
    expect(boxes.filter(onTail)).toHaveLength(0)
    for (const { left } of boxes) {
      expect(left === STORED_LEFT_PCT || Math.abs(left - PART_LEFT_PCT) < 0.05, `色块 left=${left}%`).toBe(true)
    }
  })
})
