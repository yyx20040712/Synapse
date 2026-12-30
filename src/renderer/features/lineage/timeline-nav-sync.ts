// b3: P7-H
/**
 * [F-LGRAPH-01①U4] timeline-nav-sync —— 画布侧导航联动（LineageTimeline 挂载）：
 * ①navScrollTarget 消费（时间线索引点击→只在画布内纵向定位月签，真实上沿
 * 对齐滚动面内顶）；
 * ②滚动上报（当前视口所在月→view.store activeFrameKey——导航窗格 accent
 * 指示条数据源；「首个底缘越过视口上段的月框」=当前月；[ln-W3b-3] zoom
 * 步进同触发重算——transform 缩放改 gBCR 但不发 scroll 事件）。
 */
import { useEffect } from 'react'
import type { RefObject } from 'react'
import { useLineageViewStore } from './lineage-view.store'
import { effectiveScale, uiScaleFactor } from './timeline-zoom'

/** 视口上段判定偏移（own px——月标带高度量级，首框顶部不完全出视口即仍当前；
 *  [F-VISFB-31] client 判定域×s_eff 换算——旧直加=u≠1 档偏移缩窄 1/s_eff 倍） */
const ACTIVE_TOP_OFFSET = 60

export function useTimelineNavSync(
  scrollerRef: RefObject<HTMLElement | null>,
  recomputeKey: unknown
): void {
  const navScrollTarget = useLineageViewStore((s) => s.navScrollTarget)
  const setActiveFrameKey = useLineageViewStore((s) => s.setActiveFrameKey)
  // [ln-W3b-3] zoom 订阅：transform 缩放改帧 gBCR 底缘但**不发 scroll 事件**，
  // accent 会滞后到下次滚动——订阅入上报 deps（zoom 变更即重跑对齐）。注意
  // 禁止扩进调用方 layoutKey：该键同喂容量量测与 routeEpoch，扩键=每档缩放
  // 全图重走线（zoom 属渲染侧 transform，不改 own 域布局）
  const zoom = useLineageViewStore((s) => s.zoom)

  // ①定位：索引点击信号→对应月签滚入视口（同 key 重发 nonce 递增也触发）；
  // [回炉 R11] 消费后清空（不驻留——重挂载不重播上次定位）
  useEffect(() => {
    if (navScrollTarget === null) return
    const sc = scrollerRef.current
    if (sc === null) return
    const frame = sc.querySelector(`[data-frame-key="${navScrollTarget.key}"]`)
    if (frame !== null) {
      // UX1[UI02/V08b]：对齐目标=月签真实上沿（.tl-month>.month-tag）——签
      // 骑框线（top:−10px），上半悬在框顶上方，按旧框顶对齐必裁签上缘；签或
      // 内容层缺席即放弃移动（禁止按旧月框顶回退）。INV-34：矩形差已含画布
      // 变换，只折回界面缩放，保留横滚和外层位置。
      const tag = frame.closest('.tl-month')?.querySelector('.month-tag') ?? null
      const content = frame.closest('.tl-content')
      if (tag !== null && content !== null) {
        const u = uiScaleFactor()
        const scTop = sc.getBoundingClientRect().top
        // 滚动面内顶为原点：屏幕差 ÷u、扣上边框折回 own 域，加原 scrollTop
        // =滚动内容系坐标——y=签顶即目标滚动位，y=内容底减视口高即内容上限。
        const coordOf = (y: number): number => sc.scrollTop + (y - scTop) / u - sc.clientTop
        // 双上限取小：变换后内容底（gBCR 含原有留白——非 .tl-zoom-spacer）与
        // 布局可滚范围；变换后内容不足一屏时下界 0 优先（不写负滚动位）。
        const limit = Math.min(
          coordOf(content.getBoundingClientRect().bottom) - sc.clientHeight,
          sc.scrollHeight - sc.clientHeight
        )
        // CSS zoom 下引擎按屏幕像素整 scrollTop：屏幕域向下取整再折回，舍入
        // 只少滚不多滚——签上缘不被裁（对齐后签顶至多低 1 屏幕像素）。
        sc.scrollTop =
          Math.floor(Math.max(0, Math.min(coordOf(tag.getBoundingClientRect().top), limit)) * u) / u
      }
    }
    useLineageViewStore.getState().clearNavScrollTarget()
  }, [navScrollTarget, scrollerRef])

  // ②上报：滚动（+内容变化重挂载+[ln-W3b-3] zoom 步进——无 scroll 事件的
  // gBCR 变更源）时计算当前月。[回炉 R5] 参考系=rect 差分
  //（getBoundingClientRect 相对视口恒成立——offsetTop 前提不成立：.tl-content
  // position:relative 使月框 offsetParent≠scroller，偏移恒差 content 盒顶）
  useEffect(() => {
    const sc = scrollerRef.current
    if (sc === null) return
    const onScroll = (): void => {
      const scTop = sc.getBoundingClientRect().top
      const frames = sc.querySelectorAll<HTMLElement>('[data-frame-key]')
      let active: string | null = null
      for (const f of frames) {
        if (f.getBoundingClientRect().bottom > scTop + ACTIVE_TOP_OFFSET * effectiveScale()) {
          active = f.dataset.frameKey ?? null
          break
        }
      }
      setActiveFrameKey(active)
    }
    sc.addEventListener('scroll', onScroll)
    onScroll() // 挂载/重挂载（含 zoom 变更）即对齐（无滚动也有当前月）
    return () => {
      sc.removeEventListener('scroll', onScroll)
    }
  }, [scrollerRef, recomputeKey, setActiveFrameKey, zoom])
}
