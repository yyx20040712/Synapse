// @vitest-environment jsdom
/**
 * 多段标注的重开对账（专项 RW2「核对区间内部」的多段定位）。
 *
 * 锁点：行带 multiAnchor 时，重开逐段核对原始偏移、引文和上下文，几何只取各段。
 * - 项几何主链（resolveAnnotationRectsItem）：各段原位通过时只有甲、乙、丙三块，
 *   不含段间的 X、Y，也不落到同页碰巧连续的「甲乙丙」；任一段失配则整条缺席
 *   （接线层回退存量矩形），不以拼接引文重定位；没有 multiAnchor 的单段行照旧。
 * - DOM 回退（resolveAnnotationRectsLayered 的 S0 与 S4）：不得用拼接文本重锚，
 *   产物缺席或只落各段。
 * 期望值由夹具坐标手算，见 annotation-parts-fixture.ts 头注。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PageItemEntry } from '../../../src/renderer/features/reader/anchors/page-items.store'
import { resolveAnnotationRectsItem } from '../../../src/renderer/features/reader/anchors/annotation-resolve'
import { resolveAnnotationRectsLayered } from '../../../src/renderer/features/reader/anchors/annotation-resolve-layered'
import { stubElementRects } from '../../utils/geometry'
import {
  COINCIDENCE_KEY, MISMATCH_PAGES, PART_KEYS, WITH_TAIL,
  entryOf, multiRow, rectKey, singleRowOnTail, spanBoxMap, textLayerOf
} from './annotation-parts-fixture'

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('多段标注重开：项几何主链逐段对账', () => {
  it('各段原位通过：只画甲、乙、丙三段，不含段间 X、Y，也不落到同页连续的「甲乙丙」；单段行照旧按连续引文定位', () => {
    const out = resolveAnnotationRectsItem(entryOf(WITH_TAIL), [multiRow(), singleRowOnTail()], 0)
    expect(Object.keys(out)).toEqual(['m1', 's1'])
    expect(out.m1?.rects.map(rectKey)).toEqual(PART_KEYS)
    expect(out.s1?.rects.map(rectKey)).toEqual([COINCIDENCE_KEY])
  })

  it.each(MISMATCH_PAGES)('某段失配（%s）：整条缺席，不以拼接引文落到同页连续的「甲乙丙」', (_label, text) => {
    expect(resolveAnnotationRectsItem(entryOf(text), [multiRow()], 0)).toEqual({})
  })
})

describe('多段标注重开：DOM 回退不用拼接文本重锚', () => {
  it.each([
    { label: '页项缺席', entry: null as PageItemEntry | null },
    { label: '项与 DOM 文本对账失败', entry: entryOf(`额外前缀${WITH_TAIL}`) }
  ])('$label：产物缺席或只落各段，不落到同页连续的「甲乙丙」', ({ entry }) => {
    const layer = textLayerOf(WITH_TAIL)
    document.body.appendChild(layer)
    stubElementRects(spanBoxMap(WITH_TAIL, layer))
    // S4 分支对账失败会 warn；S0 分支无 warn。两条都只看产物。
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const out = resolveAnnotationRectsLayered({ textLayer: layer, annotations: [multiRow()], page: 0, entry })
    const keys = (out.m1?.rects ?? []).map(rectKey)
    expect(keys).not.toContain(COINCIDENCE_KEY)
    for (const key of keys) expect(PART_KEYS).toContain(key)
  })
})
