/**
 * [W10-F] reader 批注数组→片段失效口的只读投影订阅（安装单点=reader.store 尾部
 * installReaderFragmentProjection(useReaderStore.subscribe)；实现另件驻此）。
 *
 * ── 行为层 ──
 * - 每次状态变化，仅对「有监听者」的篇（hasPaperFragmentListeners）比较前后
 *   tab.annotations：引用不同且内容不同→发布按篇失效。写点全覆盖的单一比较面：
 *   普通 add/update/remove 回显、保存/删除回显、B8/W8 反向直接替换数组都落在
 *   同一 store 数组上——不能只给三个普通方法加通知就宣称全覆盖（W10 计划 F 行）。
 * - tab 移除（回显无处落）与新建首载（纯读变化）不发布：两者都不代表库内批注
 *   变化；「已提交但无 tab 可回显」的库真变化由写出口回显吸收核对补发
 *   （annotation-comment-isolation applyCommentEcho / annotation-delete-isolation
 *   同号结算口），侧板仍读库对齐——不向新 tab 塞行。
 * - 内容比较=Annotation 全字段（含 updatedAt）：W9② no_change 同值实读行
 *   （updatedAt 不变）零发布；锚/引文/评论/页号任何显示面字段变化都发布。
 *
 * ── 架构层 ──
 * - 只读订阅：零业务记录（零 submit/push/逆写/定稿）；不 import reader.store
 *   （宿主注入 subscribe，与 reader-store-history 薄壳同口径）；向读组件交键
 *   不交数组（LineageSideFragments 自行 listAnnotations 重读）。
 */
import type { Annotation } from '@shared/models/annotation'
import {
  hasPaperFragmentListeners,
  publishPaperFragmentInvalidation
} from '../../../shared/paper-fragment-invalidation'

/** 投影消费的 store 切片（宿主 store 的子集——薄壳解耦，不依赖 TabState 全形） */
interface FragmentTabsSlice {
  tabs: Record<string, { annotations?: Annotation[] } | undefined>
}

let installed = false

function rectEqual(a: Annotation['rects'][number], b: Annotation['rects'][number]): boolean {
  return a.page === b.page && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h
}

function annotationEqual(a: Annotation, b: Annotation): boolean {
  return a.id === b.id && a.paperId === b.paperId && a.page === b.page && a.kind === b.kind &&
    a.color === b.color && a.quoteText === b.quoteText && a.prefixText === b.prefixText &&
    a.suffixText === b.suffixText && a.startOffset === b.startOffset && a.endOffset === b.endOffset &&
    a.comment === b.comment && a.createdAt === b.createdAt && a.updatedAt === b.updatedAt &&
    a.rects.length === b.rects.length && a.rects.every((r, i) => rectEqual(r, b.rects[i]!))
}

function annotationsEqual(prev: readonly Annotation[], next: readonly Annotation[]): boolean {
  return prev.length === next.length && prev.every((a, i) => annotationEqual(a, next[i]!))
}

/** 安装只读投影订阅（幂等——store 装载单次调用；重复安装零副作用）。 */
export function installReaderFragmentProjection(subscribe: (
  listener: (state: FragmentTabsSlice, prevState: FragmentTabsSlice) => void
) => void): void {
  if (installed) return
  installed = true
  subscribe((state, prevState) => {
    for (const paperId of Object.keys(state.tabs)) {
      if (!hasPaperFragmentListeners(paperId)) continue
      const prev = prevState.tabs[paperId]?.annotations
      const next = state.tabs[paperId]?.annotations
      if (prev === undefined || next === undefined || prev === next) continue
      if (!annotationsEqual(prev, next)) publishPaperFragmentInvalidation(paperId)
    }
  })
}
