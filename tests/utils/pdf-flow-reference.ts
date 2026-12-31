/**
 * P0 / V08i 手工参照。PDF 工厂不读本件。偏移为第二页未清洗的 UTF-16 半开区间，
 * 既不含换行标记也不补排版空格。题名与每个非空页项的起点先按两种流分别标出；
 * 单栏页取按栏版至左栏末尾 [0,198)。公式内两个独立空格保留，栏缝空格不入选。
 */
export const flowItems = [
  // 原文、按栏起点、交错起点
  ['River flow study', 0, 0],
  ['A Spring water enters.', 16, 16], ['L3 end.', 38, 62],
  ['B Banks slope inward.', 45, 92], ['As Fig. 2 shows, flow rises.', 66, 135],
  ['Q = A', 94, 186], ['i', 99, 191], [' ', 100, 192], ['v', 101, 193],
  ['2', 102, 194], [' ', 103, 195], ['(5)', 104, 196],
  ['C1 Rain fills the basin.', 107, 199], ['Water passes the lock.', 131, 242],
  ['C2 Crests move slowly.', 153, 277], ['Runoff reaches the bay.', 175, 321],
  ['D1 Drops feed the pool.', 198, 39], ['Winds drive the waves.', 221, 70],
  ['D2 Water turns north.', 243, 114], ['Rain ends before dawn.', 264, 164],
  ['Fig. 2 Basin level', 286, 224], ['at the weir.', 304, 265],
  ['E Flood gates reopen.', 316, 300], ['Boats reach the coast.', 337, 345]
] as const
export const interleavedGaps = [38, 69, 113, 163, 223, 264, 299, 344] as const

/** 行内偏移可直接供 reader-fragment-journey 的 SpanAt 使用。均取词内字界。 */
export const flowPoints = {
  a: { line: 'A Spring water enters.', offset: 12 },
  b: { line: 'B Banks slope inward.', offset: 10 },
  c1: { line: 'C1 Rain fills the basin.', offset: 10 },
  c2: { line: 'Runoff reaches the bay.', offset: 10 },
  d1: { line: 'D1 Drops feed the pool.', offset: 11 },
  d2: { line: 'D2 Water turns north.', offset: 12 },
  caption: { line: 'Fig. 2 Basin level', offset: 10 },
  e: { line: 'Boats reach the coast.', offset: 9 }
} as const

type Point = keyof typeof flowPoints
type Drag = readonly [Point, Point]
type Parts = readonly (readonly [number, number])[]
interface FlowCase {
  name: string
  forward: Drag
  reverse: Drag
  quote: string
  exclude: readonly string[]
  columns: { left: Parts; right: Parts }
  interleaved: { left: Parts; right: Parts }
}

// 同一对端点正反拖共享阅读序，不交换左右原段。先列实字，再分别列两版原始位置。
const bRest = 'ope inward.As Fig. 2 shows, flow rises.Q = Ai v2 (5)'
const cToEnd = 'C1 Rain fills the basin.Water passes the lock.C2 Crests move slowly.Runoff reaches the bay.'
const cToPoint = 'C1 Rain fills the basin.Water passes the lock.C2 Crests move slowly.Runoff rea'
const dToPoint = 'D1 Drops feed the pool.Winds drive the waves.D2 Water tur'
const dAndE = 'Winds drive the waves.D2 Water turns north.Rain ends before dawn.E Flood gates reopen.Boats rea'
const independent = ['River flow study', 'Fig. 2 Basin level', 'at the weir.']
const beforeD = [...independent, 'D1 Drops', 'D2 Water', 'E Flood', 'ches the bay.']
const beforeE = [...independent, 'ns north.', 'Rain ends', 'E Flood']
const bToLeftEnd = [[102, 113], [135, 163], [186, 223], [242, 264], [277, 299], [321, 344]] as const
const dHead = [[39, 62], [70, 92], [114, 126]] as const

export const flowCases: readonly FlowCase[] = [
  {
    name: 'S1', forward: ['a', 'c2'], reverse: ['c2', 'a'],
    quote: 'er enters.L3 end.B Banks slope inward.As Fig. 2 shows, flow rises.Q = Ai v2 (5)' + cToPoint,
    exclude: [...beforeD, 'A Spring wat'],
    columns: { left: [[28, 185]], right: [] },
    interleaved: { left: [[28, 38], [62, 69], [92, 113], [135, 163], [186, 223], [242, 264], [277, 299], [321, 331]], right: [] }
  },
  {
    name: 'S2', forward: ['c1', 'd2'], reverse: ['d2', 'c1'],
    quote: 'lls the basin.Water passes the lock.C2 Crests move slowly.Runoff reaches the bay.' + dToPoint,
    exclude: [...beforeE, 'C1 Rain fi', '(5)', 'Q = A', 'B Banks'],
    columns: { left: [[117, 198]], right: [[198, 255]] },
    interleaved: { left: [[209, 223], [242, 264], [277, 299], [321, 344]], right: dHead }
  },
  // S3 退到空缝仍为入栏结果；B 起拖回 C2、D2 起拖回 D1 分别取下面两项，回到起点为空。
  {
    name: 'S3', forward: ['b', 'd2'], reverse: ['d2', 'b'],
    quote: bRest + cToEnd + dToPoint, exclude: [...beforeE, 'B Banks sl', 'L3 end.'],
    columns: { left: [[55, 198]], right: [[198, 255]] },
    interleaved: { left: bToLeftEnd, right: dHead }
  },
  {
    name: 'S3-back-left', forward: ['b', 'c2'], reverse: ['c2', 'b'],
    quote: bRest + cToPoint, exclude: [...beforeD, 'B Banks sl', 'L3 end.'],
    columns: { left: [[55, 185]], right: [] },
    interleaved: { left: [[102, 113], [135, 163], [186, 223], [242, 264], [277, 299], [321, 331]], right: [] }
  },
  {
    name: 'S3-back-right', forward: ['d1', 'd2'], reverse: ['d2', 'd1'],
    quote: 'ed the pool.Winds drive the waves.D2 Water tur', exclude: [...beforeE, 'D1 Drops fe', 'C2 Crests', '(5)'],
    columns: { left: [], right: [[209, 255]] },
    interleaved: { left: [], right: [[50, 62], [70, 92], [114, 126]] }
  },
  // S5 只有 D、E 之间的独立说明可跳过；D→caption 不能以图注为正文端点。
  {
    name: 'S5-D-E', forward: ['d1', 'e'], reverse: ['e', 'd1'],
    quote: 'ed the pool.' + dAndE, exclude: [...independent, 'D1 Drops fe', 'C2 Crests', '(5)', 'ch the coast.'],
    columns: { left: [], right: [[209, 286], [316, 346]] },
    interleaved: { left: [], right: [[50, 62], [70, 92], [114, 135], [164, 186], [300, 321], [345, 354]] }
  },
  {
    name: 'S5-B-E', forward: ['b', 'e'], reverse: ['e', 'b'],
    quote: bRest + cToEnd + 'D1 Drops feed the pool.' + dAndE, exclude: [...independent, 'B Banks sl', 'L3 end.', 'ch the coast.'],
    columns: { left: [[55, 198]], right: [[198, 286], [316, 346]] },
    interleaved: { left: bToLeftEnd, right: [[39, 62], [70, 92], [114, 135], [164, 186], [300, 321], [345, 354]] }
  }
]

/** D7 手标剪贴板。段内行距 14，段距 24；换栏处 bay. → D1 没有另起段的依据。
 *  独立公式内不拆上下标，独立图注不进正文。S3 只复制最终折返的本栏。 */
export const flowClipboard: Readonly<Record<string, string>> = {
  S2: 'lls the basin. Water passes the lock.\nC2 Crests move slowly. Runoff reaches the bay. D1 Drops feed the pool. Winds drive the waves.\nD2 Water tur',
  'S3-back-left': 'ope inward. As Fig. 2 shows, flow rises.\nQ = Ai v2 (5)\nC1 Rain fills the basin. Water passes the lock.\nC2 Crests move slowly. Runoff rea',
  'S3-back-right': 'ed the pool. Winds drive the waves.\nD2 Water tur',
  'S5-B-E': 'ope inward. As Fig. 2 shows, flow rises.\nQ = Ai v2 (5)\nC1 Rain fills the basin. Water passes the lock.\n' +
    'C2 Crests move slowly. Runoff reaches the bay. D1 Drops feed the pool. Winds drive the waves.\n' +
    'D2 Water turns north. Rain ends before dawn.\nE Flood gates reopen. Boats rea'
}

/** S6 计划 §1：只验证可用的端点证据，不能用这些程序化位置授权实际换栏。 */
export const equalOffsetCases = [
  { leftEnd: 0, rightEnd: 2, raw: [4, 4], native: '', parts: [[4, 6], [2, 4]], quote: '左乙右甲' },
  { leftEnd: 2, rightEnd: 0, raw: [6, 2], native: '右甲左乙', parts: [], quote: '' }
] as const
