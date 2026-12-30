/** P5③：把本次实字手势接到原生选区。这里只确定活动成员和端点；写入预算、
 *  回声及会话终止仍由 selection-drag-controller 管，选文交给统一的范围入口。 */
import { boxOf } from '../anchors/anchor-blank-snap'
import type { SelectionScope } from './selection-effective-range'
import type { FlowMember } from './selection-flow'
import { startFlowGesture } from './selection-flow-gesture'
import type { FlowRangeEndpoint } from './selection-flow-range'
import type { SelectionPageContext } from './selection-page-context'
import type { PageLayoutReading } from './selection-page-layout'
import { projectCaretTo, type SlotItem } from './selection-slot-projection'
import { textHitOf } from './selection-text-hit'

type Pointer = Pick<MouseEvent, 'clientX' | 'clientY'>

/** 行隙只在已进入的成员内细化槽位。过滤掉容器槽位在栏缝、短行外、首末行
 *  之外的最近边界回退：这些位置不能把上一有效端点改成整行。 */
function inMemberGap(layer: HTMLElement, items: SlotItem[], sel: Selection, point: Pointer): FlowRangeEndpoint | null {
  const boundary = sel.focusNode === layer ? null : sel.focusNode
  if (boundary?.nodeType === Node.TEXT_NODE && (sel.focusOffset !== 0 || sel.getRangeAt(0).startContainer !== boundary)) return null
  const origin = boxOf(layer)
  if (!origin) return null
  const x = point.clientX - origin.left, y = point.clientY - origin.top
  if (!items.some(({ box }) => box.y + box.h < y) || !items.some(({ box }) => box.y > y)
    || items.some(({ box }) => box.y <= y && y <= box.y + box.h)) return null
  const projected = projectCaretTo(items, x, y, undefined, { boundary, clientX: point.clientX, layerTop: origin.top })
  const item = projected && items.find(it => it.text === projected.node)
  if (!item || x <= item.box.x || x >= item.box.x + item.box.w) return null
  return { box: item.box, offset: projected.offset }
}

export function startFlowDrag(
  page: SelectionPageContext, reading: PageLayoutReading, down: MouseEvent, block: number,
  intent: SelectionScope['intent']
) {
  const start = textHitOf(reading, page.layer, down, block)
  if (!start) return null
  const gesture = startFlowGesture(reading, start)
  let active = gesture.snapshot()
  let sampled: Pointer | null = null
  let gap: FlowRangeEndpoint | null = null
  let projectedMember: FlowMember | null = null
  let items: SlotItem[] = []

  // 同一次移动可能先有 selectionchange，也可能先出帧。只消费一次实际坐标，
  // 未命中时仍可根据稍后到达的原生槽位做活动段内校正。
  function project(sel: Selection, pointer: Pointer) {
    let returned = false
    if (pointer !== sampled) {
      sampled = pointer
      const hit = textHitOf(reading, page.layer, pointer)
      if (hit && hit.member.section === active.section) {
        const wasFlow = active.useFlowRange
        gesture.onMoveHit(hit)
        active = gesture.snapshot()
        gap = null
        returned = wasFlow && !active.useFlowRange
      }
    }
    if (!active.useFlowRange) {
      intent.clear()
      if (!returned) return null
    } else {
      if (projectedMember !== active.activeMember) {
        projectedMember = active.activeMember
        const boxes = new Set(projectedMember.boxes)
        items = reading.items.filter(it => boxes.has(it.box))
      }
      gap = inMemberGap(page.layer, items, sel, pointer) ?? gap
    }
    const anchor = active.startEndpoint
    const focus = gap ?? active.activeEndpoint
    const focusNode = reading.offsets.get(focus.box)?.node
    // 原生两端允许与逻辑字界不同。只校正越界和槽位；即使原生折叠也不据此
    // 抹掉本次实字已证明的两个端点。回起始段时恢复原块的真实焦点。
    return {
      anchorNode: reading.offsets.get(anchor.box)?.node,
      anchorOffset: anchor.offset,
      focusNode,
      focusOffset: returned || sel.focusNode !== focusNode ? focus.offset : sel.focusOffset,
      bind(): void {
        if (active.useFlowRange) intent.bind(sel, page, reading, anchor, focus)
      }
    }
  }

  return { project, usingFlow: () => active.useFlowRange }
}
