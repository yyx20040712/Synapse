/**
 * [P4b②] 分栏几何夹具（selection-column-geometry.test.tsx 专用；页层装配复用
 * selection-interleaved-fixture 的 makePage，本件只造 PageSlot 与标注行）。
 *
 * 版式与手算口径（612×792 页）：
 * - 左栏 x=40，行顶（项盒）甲 84、乙 112、丙 140，基线 PDF y=700/672/644；
 *   右栏默认 x=320，行顶丁 84、戊 112（基线 700/672）；字高 10，
 *   transform [10,0,0,10,x,基线]，声明 ascent 0.8。
 * - 变体：tight=右栏 x=65（同基线两栏缝 15px 恰等行内断段阈值——整段一次求解
 *   的旧路径会把同基线两栏并成一块）；tallRight=丁移到基线 672、fontH 16（顶
 *   107.2、高 16，戊顺移基线 644）——与乙同基线 672 而字高不同，且丁块顶
 *   （107.2）高于乙块（112）：选中对照为「左右同基线、不同字高、首块在左下」；
 *   zeroRight=丁声明宽 0（该段无有效项盒）；middleWrong=丙位换 X（项/DOM 一致
 *   改文，逐段核文失配面）；wideChars=乙、丁用双字项（部分字按字素比例取半）。
 * - 内容流：interleaved=交错（甲 ␣ 丁 乙 戊 丙，偏移 甲[0,1) ␣[1,2) 丁[2,3)
 *   乙[3,4) 戊[4,5) 丙[5,6)）；ordered=真正按栏原序（甲 乙 丙 丁 戊，偏移
 *   甲[0,1) 乙[1,2) 丙[2,3) 丁[3,4) 戊[4,5)）。空白项项盒在缝内（tight
 *   [55,84,5,10] / 默认 [140,84,10,10]），span 量测盒加宽加高（tight
 *   [50,66]×[80,94]）——按窗口校准会误收进右栏带，按来源偏移隔离不收，
 *   是校准隔离的行为探针。
 * - 内容 span 的量测盒=项盒整体上移 2px（校准域≠矩形派生域，四边断言可区分
 *   「绑定带」与「矩形自身」两条路径）。
 * - 存量矩形取旧粗值（与重锚几何逐位不同），回退断言可区分①与②。
 */
import { annotationSchema, type Annotation, type AnnotationRect } from '@shared/models/annotation'
import type { PageSlot } from './selection-interleaved-fixture'

export const PAGE_W = 612
export const PAGE_H = 792

export interface ColumnPageOptions {
  /** 内容流：interleaved=交错（甲 ␣ 丁 乙 戊 丙）/ ordered=按栏原序（甲 乙 丙 丁 戊） */
  flow?: 'interleaved' | 'ordered'
  /** 右栏 x=65（同基线缝 15px——行内断段阈值恰等，不裂行） */
  tight?: boolean
  /** 丁移基线 672、fontH 16（与乙同基线不同字高；戊顺移基线 644） */
  tallRight?: boolean
  /** 丁声明宽 0（该段无有效项盒） */
  zeroRight?: boolean
  /** 丙位换 X（DOM 与页项一致，标注的段文失配） */
  middleWrong?: boolean
  /** 乙、丁用双字项（部分字按字素比例取半） */
  wideChars?: boolean
}

/** 项盒顶（px）：基线 PDF y 换 CSS y 后上移 0.8×fontH（声明 ascent）。 */
function topOf(baseline: number, fontH: number): number {
  return PAGE_H - baseline - 0.8 * fontH
}

/** 单槽位：item=页项声明几何；box=span 量测盒（项盒上移 stubDy，默认 −2px）。 */
function slot(
  key: string,
  text: string,
  x: number,
  baseline: number,
  opts: { fontH?: number; width?: number; stubDy?: number } = {}
): PageSlot {
  const fontH = opts.fontH ?? 10
  const width = opts.width ?? text.length * fontH
  const top = topOf(baseline, fontH)
  const stubDy = opts.stubDy ?? -2
  return {
    key,
    text,
    box: { left: x, right: x + width, top: top + stubDy, bottom: top + stubDy + fontH },
    item: { str: text, dir: 'ltr', width, height: fontH, transform: [fontH, 0, 0, fontH, x, baseline], fontName: 'g1', hasEOL: false }
  }
}

/** 双栏页槽位（DOM 序=项序，与 makePage 的 registry 默认值一致——对账成立）。 */
export function columnSlots(options: ColumnPageOptions = {}): PageSlot[] {
  const { flow = 'interleaved', tight = false, tallRight = false, zeroRight = false, middleWrong = false, wideChars = false } = options
  const rightX = tight ? 65 : 320
  const rightFontH = tallRight ? 16 : 10
  // tallRight：丁基线 672（与乙同基线）、戊基线 644；默认：丁 700、戊 672
  const rightBase1 = tallRight ? 672 : 700
  const rightBase2 = tallRight ? 644 : 672
  const leftFirst = slot('甲', '甲', 40, 700)
  const leftSecond = slot('乙', wideChars ? '乙乙' : '乙', 40, 672)
  const leftThird = slot('丙', middleWrong ? 'X' : '丙', 40, 644)
  const rightFirst = slot('丁', wideChars ? '丁丁' : '丁', rightX, rightBase1, { fontH: rightFontH, width: zeroRight ? 0 : undefined })
  const rightSecond = slot('戊', '戊', rightX, rightBase2, { fontH: rightFontH })
  if (flow === 'ordered') return [leftFirst, leftSecond, leftThird, rightFirst, rightSecond]
  // 栏间空白项（pdf.js 双栏页在缝内单独插入的形态）；span 量测盒加宽加高——
  // tight 面按窗口会误收进右栏带（右缘 66>窗左 65、中心 y 87∈带 [84,94]），
  // 按来源偏移（[1,2)）不收：校准隔离探针。
  const blankX = tight ? 55 : 140
  const blank: PageSlot = {
    key: 'blank',
    text: ' ',
    box: { left: blankX - 5, right: blankX - 5 + (tight ? 16 : 14), top: 80, bottom: 94 },
    item: { str: ' ', dir: 'ltr', width: tight ? 5 : 10, height: 10, transform: [10, 0, 0, 10, blankX, 700], fontName: 'g1', hasEOL: false }
  }
  return [leftFirst, blank, rightFirst, leftSecond, rightSecond, leftThird]
}

const STAMP = '2026-12-28T00:00:00.000Z'

/** 存量矩形（旧粗值——与重锚几何逐位不同，回退断言可区分①与②）。 */
export const STORED_RECTS: AnnotationRect[] = [
  { page: 0, x: 0.1, y: 0.8, w: 0.2, h: 0.02 },
  { page: 0, x: 0.6, y: 0.1, w: 0.2, h: 0.02 },
  { page: 0, x: 0.3, y: 0.5, w: 0.1, h: 0.02 }
]

/** 交错页版本 2 行：阅读序乙[3,4)、丙[5,6)（左栏两段）→ 丁[2,3)（右栏一段），
 *  组界 2；顶层起止与上下文取阅读首段乙，引文为各段直接拼接。存量矩形=旧粗值。 */
export function crossRow(kind: Annotation['kind'] = 'highlight'): Annotation {
  return annotationSchema.parse({
    id: 'cross-1',
    paperId: 'p-1',
    page: 0,
    kind,
    color: 'yellow',
    comment: '',
    startOffset: 3,
    endOffset: 4,
    quoteText: '乙丙丁',
    prefixText: '甲 丁',
    suffixText: '戊丙',
    rects: STORED_RECTS,
    multiAnchor: {
      version: 2,
      columnBreak: 2,
      parts: [
        { startOffset: 3, endOffset: 4, quoteText: '乙', prefixText: '甲 丁', suffixText: '戊丙' },
        { startOffset: 5, endOffset: 6, quoteText: '丙', prefixText: '乙戊', suffixText: '' },
        { startOffset: 2, endOffset: 3, quoteText: '丁', prefixText: '甲 ', suffixText: '乙戊丙' }
      ]
    },
    createdAt: STAMP,
    updatedAt: STAMP
  })
}
