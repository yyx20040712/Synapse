/**
 * [P5 §3] selection-text-hit / selection-flow-gesture 测试辅助：真实 jsdom
 * Text + 实际坐标边界/字符宽度量测桩（原生 API 缺失才桩——jsdom 无
 * caretRangeFromPoint 与 Range.getBoundingClientRect；层盒直挂、原点可变）。
 * 两类页面：
 * ①gesturePageOf(extractFlowPage 页)——原框引用与块表/跨度共享，每个原框配
 *   真实 Text 节点组成同一次 PageLayoutReading（pageFlowOf 经 node.data 读
 *   原文，与生产 readPageLayout 同形）；
 * ②makeGesturePage(盒规)——仅用于真实页给不出的形态（字符盒纵向偏移的仅横
 *   向命中负例、同块分侧行），detectBlockLayout 同一次分割，跨度按盒序连续。
 * 字符盒模型=盒内均匀字宽：char [i,i+1) 盒=层内 [x+i·charW, x+(i+1)·charW]×
 * [y+charDy, y+h+charDy]。caretRangeFromPoint 桩=含点盒（含边）按 x 解析字符
 * 界（floor+1e-9），无含点盒时贴邻吸附最近盒（Chromium 中缝/行隙槽位同形——
 * 探针 E9）；caretAnswer 可直设（容器/其它层负例）。pointOf 取字界点（offset
 * 0 内缩半字）；charPointOf 取字符中点（解析为该字符前界）；端界无实字命中
 * 语义（行盒外边缘），不提供。层盒视口原点整数 (0,60)——框边点往返精确。
 * 滚动=setLayerOrigin 改层盒视口原点，层内坐标与字符盒随之平移，与真实滚动
 * 同形。桩还原=restoreGestureStubs（afterEach 责任；原型按原值还原，原无则删，
 * 同时移除本件挂的层）。
 */
import { domRect } from '../../utils/geometry'
import type { FlowPage } from '../../utils/pdf-flow-page'
import { detectBlockLayout } from '../../../src/renderer/features/reader/interact/selection-block-layout'
import type { LineBox } from '../../../src/renderer/features/reader/interact/selection-column-layout'
import type { PageLayoutReading } from '../../../src/renderer/features/reader/interact/selection-page-layout'
import type { NodeSpan } from '../../../src/renderer/features/reader/anchors/annotation-anchor'
import { textHitOf, type TextHit } from '../../../src/renderer/features/reader/interact/selection-text-hit'

/** 视口实际点 */
export type ViewportPoint = { readonly clientX: number; readonly clientY: number }

/** 盒环境：原框+真实 Text 节点+字符盒纵向偏移（仅横向命中负例专用） */
interface BoxEnv {
  readonly box: LineBox
  readonly node: Text
  readonly charDy?: number
}

interface EnvState {
  readonly layer: HTMLElement
  readonly origin: { left: number; top: number }
  readonly boxes: BoxEnv[]
  readonly byText: Map<string, LineBox>
  /** 直设 caret 答案（容器/其它层负例）；null=几何解析 */
  caretAnswer: (() => Range | null) | null
}

let current: EnvState | null = null
let restoreFns: readonly (() => void)[] = []

/** 均匀字宽下的字符界（floor+1e-9——字界点浮点往返稳定） */
function charOffsetOf(entry: BoxEnv, lx: number): number {
  const len = entry.node.data.length
  if (len === 0) return 0
  const charW = entry.box.w / len
  return Math.min(len, Math.max(0, Math.floor((lx - entry.box.x) / charW + 1e-9)))
}

function nearestBox(env: EnvState, lx: number, ly: number): BoxEnv {
  let best = env.boxes[0]!
  let bestD = Infinity
  for (const b of env.boxes) {
    const d = (b.box.x + b.box.w / 2 - lx) ** 2 + (b.box.y + b.box.h / 2 - ly) ** 2
    if (d < bestD) {
      bestD = d
      best = b
    }
  }
  return best
}

function installStubs(): void {
  if (restoreFns.length > 0) return
  // caretRangeFromPoint 宿主用 Omit 视图：属性可缺省（delete 合法），descriptor
  // 按原值还原（geometry.ts defineRangeClientRects 同式——原无实现=删属性）
  const doc = document as Omit<Document, 'caretRangeFromPoint'> & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null
  }
  const caretDesc = Object.getOwnPropertyDescriptor(document, 'caretRangeFromPoint')
  const origRect = Range.prototype.getBoundingClientRect as ((this: Range) => DOMRect) | undefined
  doc.caretRangeFromPoint = (vx: number, vy: number): Range | null => {
    const env = current
    if (env === null) return null
    if (env.caretAnswer !== null) return env.caretAnswer()
    const lx = vx - env.origin.left
    const ly = vy - env.origin.top
    const entry = env.boxes.find((b) => lx >= b.box.x && lx <= b.box.x + b.box.w
      && ly >= b.box.y && ly <= b.box.y + b.box.h) ?? nearestBox(env, lx, ly)
    const offset = charOffsetOf(entry, lx)
    const range = document.createRange()
    range.setStart(entry.node, offset)
    range.setEnd(entry.node, offset)
    return range
  }
  Range.prototype.getBoundingClientRect = function (this: Range): DOMRect {
    const env = current
    const entry = env?.boxes.find((b) => b.node === this.startContainer)
    const len = entry === undefined ? 0 : entry.node.data.length
    if (env === null || entry === undefined || this.startContainer.nodeType !== Node.TEXT_NODE
      || this.endOffset <= this.startOffset || len === 0) {
      return domRect(0, 0, 0, 0)
    }
    const charW = entry.box.w / len
    const from = Math.min(Math.max(this.startOffset, 0), len)
    const to = Math.min(Math.max(this.endOffset, 0), len)
    return domRect(
      entry.box.x + from * charW + env.origin.left,
      entry.box.y + (entry.charDy ?? 0) + env.origin.top,
      (to - from) * charW,
      entry.box.h
    )
  }
  restoreFns = [
    () => {
      if (caretDesc === undefined) delete doc.caretRangeFromPoint
      else Object.defineProperty(document, 'caretRangeFromPoint', caretDesc)
    },
    () => {
      if (origRect === undefined) delete (Range.prototype as { getBoundingClientRect?: unknown }).getBoundingClientRect
      else Range.prototype.getBoundingClientRect = origRect
    }
  ]
}

/** 桩与 DOM 还原（afterEach 责任） */
export function restoreGestureStubs(): void {
  for (const restore of restoreFns) restore()
  restoreFns = []
  current = null
}

interface BoxSpec {
  readonly text: string
  readonly box: LineBox
  readonly span?: readonly [number, number]
  readonly charDy?: number
}

function buildEnv(specs: readonly BoxSpec[], pageRaw: string): GesturePage {
  installStubs()
  const layer = document.createElement('div')
  layer.className = 'textLayer'
  document.body.appendChild(layer)
  const origin = { left: 0, top: 60 }
  layer.getBoundingClientRect = () => domRect(origin.left, origin.top, 306, 396)
  const boxes: BoxEnv[] = []
  const byText = new Map<string, LineBox>()
  const offsets = new Map<LineBox, NodeSpan>()
  let raw = ''
  for (const spec of specs) {
    const node = document.createTextNode(spec.text)
    const spanEl = document.createElement('span')
    spanEl.appendChild(node)
    layer.appendChild(spanEl)
    boxes.push({ box: spec.box, node, ...(spec.charDy === undefined ? {} : { charDy: spec.charDy }) })
    if (!byText.has(spec.text)) byText.set(spec.text, spec.box)
    const span = spec.span ?? [raw.length, raw.length + spec.text.length]
    raw += spec.text
    offsets.set(spec.box, { node, start: span[0]!, end: span[1]! })
  }
  const env: EnvState = { layer, origin, boxes, byText, caretAnswer: null }
  const layout = detectBlockLayout(specs.map((s) => s.box))
  const member = new Map<LineBox, number>()
  for (const block of layout.blocks) {
    for (const box of block.boxes) member.set(box, block.id)
  }
  const reading: PageLayoutReading = {
    items: boxes.map((b) => ({ box: b.box, text: b.node })),
    layout,
    member,
    offsets
  }
  current = env
  const layerForCleanup = layer
  restoreFns = [...restoreFns, () => layerForCleanup.remove()]
  const boxOf = (text: string): LineBox => {
    const box = byText.get(text)
    if (box === undefined) throw new Error(`缺少盒：${text}`)
    return box
  }
  const entryOf = (text: string): BoxEnv => {
    const box = boxOf(text)
    const entry = boxes.find((b) => b.box === box)
    if (entry === undefined) throw new Error(`缺少盒环境：${text}`)
    return entry
  }
  return {
    reading,
    layer,
    raw: pageRaw,
    pointOf(text, offset) {
      const entry = entryOf(text)
      const len = entry.node.data.length
      if (offset < 0 || offset > len) throw new Error(`偏移越界：${text}@${offset}`)
      const charW = len === 0 ? 0 : entry.box.w / len
      const inset = Math.min(Math.max(offset, 0.5), len - 0.5)
      return {
        clientX: entry.box.x + inset * charW + env.origin.left,
        clientY: entry.box.y + entry.box.h / 2 + env.origin.top
      }
    },
    charPointOf(text, char) {
      const entry = entryOf(text)
      const len = entry.node.data.length
      if (char < 0 || char >= len) throw new Error(`字符越界：${text}#${char}`)
      const charW = entry.box.w / len
      return {
        clientX: entry.box.x + (char + 0.5) * charW + env.origin.left,
        clientY: entry.box.y + entry.box.h / 2 + env.origin.top
      }
    },
    edgePointOf(text, edge) {
      const box = boxOf(text)
      const midX = box.x + box.w / 2
      const midY = box.y + box.h / 2
      const px = edge === 'left' ? box.x : edge === 'right' ? box.x + box.w : midX
      const py = edge === 'top' ? box.y : edge === 'bottom' ? box.y + box.h : midY
      return { clientX: px + env.origin.left, clientY: py + env.origin.top }
    },
    viewportAt: (px, py) => ({ clientX: px + env.origin.left, clientY: py + env.origin.top }),
    hitAt: (point, authorizedBlockId) => textHitOf(reading, layer, point, authorizedBlockId),
    setCaretAnswer: (answer) => {
      env.caretAnswer = answer
    },
    setLayerOrigin: (left, top) => {
      origin.left = left
      origin.top = top
    },
    boxOf,
    blockIdOf: (text) => member.get(boxOf(text))!
  }
}

/** 手势测试页：同一次读取+层+桩入口 */
export interface GesturePage {
  readonly reading: PageLayoutReading
  readonly layer: HTMLElement
  /** 页内原文（合成页=盒序连续拼接；真实页=未清洗页项序） */
  readonly raw: string
  /** 层内字界 → 视口实际点（offset 0 内缩半字；端界无命中语义不提供） */
  pointOf(text: string, offset: number): ViewportPoint
  /** 字符中点 → 视口点（caret 解析为该字符前界——命中 offset=char） */
  charPointOf(text: string, char: number): ViewportPoint
  /** 框边点 → 视口点（贴边负例专用） */
  edgePointOf(text: string, edge: 'left' | 'right' | 'top' | 'bottom'): ViewportPoint
  /** 层内点 → 视口点（行隙/中缝等非字界点） */
  viewportAt(px: number, py: number): ViewportPoint
  /** 按下/移动实字命中（按下传已授权块 id；移动不传） */
  hitAt(point: ViewportPoint, authorizedBlockId?: number): TextHit | null
  /** 直设 caretRangeFromPoint 答案（容器/其它层负例）；null=恢复几何解析 */
  setCaretAnswer(answer: (() => Range | null) | null): void
  /** 滚动：改层盒视口原点（层内坐标不变） */
  setLayerOrigin(left: number, top: number): void
  /** 断言用原框/块 id（按原文首查） */
  boxOf(text: string): LineBox
  blockIdOf(text: string): number
}

/** 真实 PDF 页项 → 手势测试页（原框引用与块表/跨度共享） */
export function gesturePageOf(page: FlowPage): GesturePage {
  return buildEnv(page.layout.blocks.flatMap((block) => block.boxes).map((box) => {
    const span = page.spanOf(box)
    return { text: page.textOf(box), box, span: [span.start, span.end] as const }
  }), page.raw)
}

/** 合成盒规 → 手势测试页（仅真实页给不出的形态；跨度按盒序连续编号） */
export interface GestureBoxSpec {
  readonly text: string
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
  /** 字符盒纵向偏移（层内；仅横向命中负例专用） */
  readonly charDy?: number
}

export function makeGesturePage(specs: readonly GestureBoxSpec[]): GesturePage {
  let raw = ''
  const built = buildEnv(specs.map((s) => {
    raw += s.text
    return {
      text: s.text,
      box: { x: s.x, y: s.y, w: s.w, h: s.h, ...(s.text.trim() === '' ? { blank: true as const } : {}) },
      ...(s.charDy === undefined ? {} : { charDy: s.charDy })
    }
  }), raw)
  return built
}
