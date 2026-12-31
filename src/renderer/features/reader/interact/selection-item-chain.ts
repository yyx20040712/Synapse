/**
 * [F-A6-b2] selection-item-chain —— 项几何链读取域件（自 selection-evaluate 净迁出：
 * [RW2] 同栏交错流的分段落定增量使宿主超出 500 行预算，按拆件先例迁出；
 * itemChainFor 的代码与注释逐字随迁，行为零变，回退诊断的 console.warn 仍以本件为单源）。
 *
 * ── 行为层 ──
 * - itemChainFor：整段或分段选文的项几何产物（pdf-item-geometry.itemSelectionGeometry；
 *   parts 在场时产物带各段有效项盒数 partBoxCounts）。
 * - partsItem [RW2]：分段选文的可用项几何——链缺席或几何异常（G2 降级门）按缺席
 *   处理。分段只有项几何能逐段落位，不走 DOM 回退（首尾包围区间含对栏）。
 * - columnPartsItem [P4b②]：分组分栏选文的可用项几何——selection-column-geometry
 *   编排两组各调用一次项核心（逐段核 partBoxCounts、两组均健康才整体可用；任一
 *   组缺可靠材料按缺席，同 partsItem 判据）。同一次页层量测随来源偏移保留，供
 *   逐组隔离校准；重开侧（annotation-resolve-layered）共用同一编排件。
 * - [P3] domText 可选参：统一求解（selection-result）已持页内全文时传入，
 *   对账只做一次（每代页项每次求解恰好一次核对，计数面=selection-result.test）。
 *
 * ── 接口层 ──
 * - export function itemChainFor(page, paperId, start, end, parts?, domText?)
 * - export function partsItem(page, paperId, range, parts, domText?)
 * - export function columnPartsItem(page, paperId, parts, columnBreak, domText?)
 *
 * ── 架构层 ──
 * - 依赖单向：本件→pdf-item-geometry/annotation-anchor/annotation-band-calibrate/
 *   selection-column-geometry/selection-page-context/reader.store；消费方=
 *   selection-result（统一求解）；零环
 */
import { fullTextOf, pixelBoxOf } from '../anchors/annotation-anchor'
import { measureSelectionIn, spanBoxesOf } from '../anchors/annotation-band-calibrate'
import {
  clampScale,
  itemSelectionGeometry,
  reconcileItemsWithDom,
  type ItemSelectionGeometry,
  type ItemViewport,
  type MeasureSelection
} from '../anchors/pdf-item-geometry'
import { columnGeometryOf, type ColumnGeometry } from '../anchors/selection-column-geometry'
import type { PdfTextItem, PdfTextStyle, PixelBox, TextInterval } from '../anchors/geometry-types'
import type { SelectionPageContext } from './selection-page-context'
import { useReaderStore } from '../state/reader.store'

/** [P4b②] 项几何链公共输入（entry 在场+对账通过+viewport 现构——两条链共用；
 *  缺失时发既有告警并按缺席处理，告警文案与触发条件零变）。公共输入计算（zoom
 *  现读/pixelBoxOf/measureSelectionIn）保持在既有「计算异常」保护域内——与原
 *  itemChainFor 的 try 覆盖面一致，异常发同一原告警并按缺席处理。 */
interface ChainInputs {
  items: PdfTextItem[]
  styles: Record<string, PdfTextStyle>
  viewport: ItemViewport
  base: PixelBox
  measure: MeasureSelection
}

function chainInputs(page: SelectionPageContext, paperId: string, domText?: string): ChainInputs | null {
  const { entry, layer: textLayer } = page
  if (entry === undefined) {
    console.warn('[SelectionLayer] 项几何链回退：页项数据缺失（page-items 注册表无该页条目）')
    return null
  }
  if (!reconcileItemsWithDom(entry.text.items, domText ?? fullTextOf(textLayer))) {
    console.warn('[SelectionLayer] 项几何链回退：偏移对账失败（items 拼接≠DOM 全文）')
    return null
  }
  try {
    const zoom = useReaderStore.getState().tabs[paperId]?.zoom ?? 1
    return {
      items: entry.text.items,
      styles: entry.text.styles,
      viewport: { scale: clampScale(zoom), rotate: entry.geometry.rotate, view: entry.geometry.view },
      base: pixelBoxOf(textLayer),
      measure: measureSelectionIn(textLayer)
    }
  } catch (e) {
    console.warn('[SelectionLayer] 项几何链回退：计算异常', e)
    return null
  }
}

/** [F-A6-b2] 项几何链（R-迁移主链）：页项注册表按选区所在页动态取（evaluate
 *  时刻 getState 直读——zoom 现读/viewport 现构，项几何不随 zoom 缓存）。
 *  回退触发面（收敛后三因）：页项缺失/偏移对账失败/计算异常——null=回退
 *  DOM 量测链；回退不静默（console.warn——真实装配中 textLayer 在场蕴含
 *  注册表条目在场[同源]，warn 只在异常态出现） */
export function itemChainFor(
  page: SelectionPageContext,
  paperId: string,
  start: number,
  end: number,
  parts?: TextInterval[],
  domText?: string
): ItemSelectionGeometry | null {
  const input = chainInputs(page, paperId, domText)
  if (input === null) {
    return null
  }
  try {
    return itemSelectionGeometry({ ...input, start, end, parts })
  } catch (e) {
    console.warn('[SelectionLayer] 项几何链回退：计算异常', e)
    return null
  }
}

/** [RW2] 分段选文的可用项几何：按各段取盒；项几何链缺席或几何异常（G2 降级门）
 *  按缺席处理——分段只有项几何能逐段落位，不走 DOM 回退（首尾包围区间含对栏） */
export function partsItem(
  page: SelectionPageContext,
  paperId: string,
  range: TextInterval,
  parts: TextInterval[],
  domText?: string
): ItemSelectionGeometry | null {
  const item = itemChainFor(page, paperId, range.start, range.end, parts, domText)
  return item === null || item.health.unhealthy ? null : item
}

/** [P4b②] 分组分栏选文的可用项几何：两组各一次项核心，逐段有有效项盒且两组
 *  健康才整体可用；任一组缺可靠材料（链缺席/对账失败/计算异常/组界非法）按
 *  缺席处理——求解侧 unreliable 不保存，重开侧回退①存量矩形。不建第二套几何：
 *  编排与绑定单源=selection-column-geometry（校准用同一次页层量测，来源偏移
 *  随量测保留）。 */
export function columnPartsItem(
  page: SelectionPageContext,
  paperId: string,
  parts: TextInterval[],
  columnBreak: number,
  domText?: string
): ColumnGeometry | null {
  const input = chainInputs(page, paperId, domText)
  if (input === null) {
    return null
  }
  try {
    return columnGeometryOf({ ...input, parts, columnBreak, spans: spanBoxesOf(page.layer) })
  } catch (e) {
    console.warn('[SelectionLayer] 项几何链回退：计算异常', e)
    return null
  }
}
