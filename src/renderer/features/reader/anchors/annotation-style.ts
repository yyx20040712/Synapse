/**
 * 标注呈现公共样式 —— 色板变量与中文标签的单一出处。
 *
 * 消费方：ReaderToolbar 色点 / SelectionLayer 工具条 / AnnotationLayer 色块
 * （第 3 处需求触发抽取，Rule of Three）。取色只允许走 theme.css 的
 * --annotation-* 变量（与 shared/constants 的 ANNOTATION_COLORS 一一对应），
 * 禁止散落硬编码色值。
 */
import type { AnnotationColor, AnnotationKind, AnnotationRect } from '@shared/models/annotation'
import type { BoundRect } from './geometry-types'
import type { CSSProperties } from 'react'

export const COLOR_SWATCH: Record<AnnotationColor, string> = {
  yellow: 'var(--annotation-yellow)',
  green: 'var(--annotation-green)',
  blue: 'var(--annotation-blue)',
  red: 'var(--annotation-red)',
  purple: 'var(--annotation-purple)'
}

export const COLOR_LABEL: Record<AnnotationColor, string> = {
  yellow: '黄',
  green: '绿',
  blue: '蓝',
  red: '红',
  purple: '紫'
}

/** 标注弹层小按钮类名串（[F-LINT-03] reader 域单源——AnnotationEditor/
 *  AnnotationMenu 两处同值本地声明退役；同一视觉元件族：弹层内动作小按钮） */
export const ANNOTATION_BTN_CLASS = 'rounded border px-2 py-0.5 text-xs disabled:opacity-50'

/** F-11 下偏修正：顶/底收边比例（占矩形高）——clientRects 行盒贴的是 CSS
 *  回退字体墨带而非 PDF 真实字形带：量测实锤（scripts/audits/r2-f11-out，
 *  真机 6.38px 行）底缘悬至基线下 ~1.5px（回退 sans 的 descent 带=「标注
 *  下偏」真身）、顶缘高出字形顶 ~1.3px。顶收 10%/底收 12% 后高亮带≈
 *  [字形顶, 基线+descender 尾]；下划线底缘同口径。持久化 rects 数据零改
 *  （纯渲染侧），划选保存/重锚两路径同走本单点。
 *  [F-A4 b②] 定值分数=缺省兜底路径：渲染侧行盒自适应 band（该行簇 span
 *  实测盒+canvas 字体度量推算的字形带——annotation-resolve 注入）在场时
 *  顶贴字形顶缘底贴底缘（用户理想状态「矩形高度与位置匹配文字」）；band
 *  缺省（单段或版本 1 的存量 rects/不可量测环境/jsdom）回退本分数语义。
 *  跨栏存量矩形已经分栏，使用自身上下边，不作二次收边。 */
const TRIM_TOP = 0.1
const TRIM_BOTTOM = 0.12

/** [F-A4] 行盒自适应字形带（归一化域顶/底——annotation-resolve 产出） */
export interface GlyphBand {
  top: number
  bottom: number
}

/** 百分比串（4 位小数舍入——吞浮点尾差，产干净内联样式值） */
function pct(v: number): string {
  return `${Number((v * 100).toFixed(4))}%`
}

/** [F-A5] band → 垂直几何（top/height 百分比——消费点同源映射：
 *  rectStyle 标注块/SelectionPaint 自绘块） */
export function bandVertical(band: { top: number; bottom: number }): { top: string; height: string } {
  return { top: pct(band.top), height: pct(band.bottom - band.top) }
}

/** [B1-U3 单元 5c] 禁压缩比值门：r.w > 3×带水平域宽 → 带水平域不可能是该
 *  rect 本体的文字域（错带压缩形态——A5a 261px rect/3px 带域实测 86×），用
 *  rect 自身 x/w 原样（夹取只允许收窄越界端，不把宽 rect 压进窄带）。依据=
 *  合法比值簇实测 ≤1.5（a2 行盒噪声面 1.33、档1 带端点与 rect 同源=1.0），
 *  阈值区间 (1.5, 86) 取 3，两侧余量 2×/28×（设计稿 §5 单元 5c——⊇ 包含判据
 *  被受锁 selection-paint a2 实测否定，定稿比例判据） */
const BAND_CLAMP_SQUEEZE_RATIO = 3

/** [F-A5 a 面] 自绘块水平界=行簇 span 实际端点：rect 越出簇 [x0,x1] → 左右
 *  夹入（票面 §0a「水平左右越出文字区」根治）；端点缺省/退化 → 原样透传；
 *  [B1-U3 单元 5c] r.w > 3×带宽 → rect 原样（禁压缩——比值 ≤3 既有夹取语义
 *  零变，部分越界一端收窄保持） */
export function clampedHorizontal(
  r: AnnotationRect,
  band?: { x0?: number; x1?: number }
): { left: string; width: string } {
  if (band?.x0 === undefined || band.x1 === undefined || band.x1 <= band.x0) {
    return { left: `${r.x * 100}%`, width: `${r.w * 100}%` }
  }
  if (r.w > BAND_CLAMP_SQUEEZE_RATIO * (band.x1 - band.x0)) {
    return { left: `${r.x * 100}%`, width: `${r.w * 100}%` }
  }
  const left = Math.max(r.x, band.x0)
  const right = Math.min(r.x + r.w, band.x1)
  if (right <= left) {
    return { left: `${r.x * 100}%`, width: `${r.w * 100}%` }
  }
  return { left: `${left * 100}%`, width: `${(right - left) * 100}%` }
}

/** kind+color+归一化矩形 → 色块样式（自 AnnotationLayer 迁入——组件行数
 *  防线；[F-A5/ADR-0019 R4] 色块位于 canvas 之上，经 --annotation-blend
 *  合成（两主题均 multiply），文字经混合保持可读；
 *  下划线为收边后底缘 2px 实条）。
 *  band 在场=行盒自适应（F-A4 b②：highlight 顶=band.top/高=band.bottom−
 *  band.top——F-A5 起经 bandVertical 单源；underline 实条贴 band.bottom
 *  上方 2px）；'rect' 使用矩形上下边，缺省仍走 F-11 分数路径。 */
export function rectStyle(
  kind: AnnotationKind,
  color: AnnotationColor,
  r: AnnotationRect,
  vertical?: GlyphBand | 'rect'
): CSSProperties {
  const bounds = vertical === 'rect' ? { top: r.y, bottom: r.y + r.h } : vertical
  const base: CSSProperties = {
    left: `${r.x * 100}%`,
    width: `${r.w * 100}%`,
    background: COLOR_SWATCH[color],
    pointerEvents: 'auto',
    cursor: 'pointer'
  }
  if (kind === 'underline') {
    return {
      ...base,
      top: bounds !== undefined ? `calc(${pct(bounds.bottom)} - 2px)` : `calc(${(r.y + r.h * (1 - TRIM_BOTTOM)) * 100}% - 2px)`,
      height: '2px',
      opacity: 1
    }
  }
  if (bounds !== undefined) {
    return {
      ...base,
      ...bandVertical(bounds),
      opacity: 1
    }
  }
  return {
    ...base,
    top: `${(r.y + r.h * TRIM_TOP) * 100}%`,
    height: `${r.h * (1 - TRIM_TOP - TRIM_BOTTOM) * 100}%`,
    opacity: 1
  }
}

/** [P4b②] 绑定矩形 → 色块样式（重开标注与自绘灰块同基准）：垂直=band
 *  （matchBand 产物——top/bottom 已换校准域），横向=clampedHorizontal（行簇
 *  端点夹取，与 SelectionPaint 同一夹取语义）；band 缺省（无可靠带）=矩形自身
 *  四边。绑定在求解/重锚时逐组算好（selection-column-geometry），本函数只做
 *  渲染映射，不二次匹配。 */
export function boundRectStyle(
  kind: AnnotationKind,
  color: AnnotationColor,
  bound: BoundRect
): CSSProperties {
  const { rect: r, band } = bound
  const style = rectStyle(kind, color, r, band === undefined ? 'rect' : { top: band.top, bottom: band.bottom })
  return band === undefined ? style : { ...style, ...clampedHorizontal(r, band) }
}
