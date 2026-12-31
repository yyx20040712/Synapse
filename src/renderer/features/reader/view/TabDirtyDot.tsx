/**
 * TabDirtyDot —— 阅读器标签的灰点与它的可见提示（自 TabBar 拆出；灰点注释随迁）。
 *
 * ── 行为层 ──
 * - [B4-A R2 §10.1→R21] 灰点=tab.unfinalized（U 轴单源——「未征得主动确认」非
 *   「未落库」；idle-flush 落库后灰点仍在，显式保存清）。title/aria-label 共用同一
 *   R21 提示常量，值不变。
 * - [Task 8 / R20] 指针停驻灰点，或键盘聚焦它所在的标签，显示同一句提示：真实
 *   role=tooltip，经 command-tooltip 渲染在标签条之外（.rdr-tabbar 是横滚容器，
 *   不裁剪）。灰点自身不可聚焦、不进 roving 焦点环；聚焦到标签内的关闭叉不显示；
 *   停驻标签体不算停驻灰点。灰点随保存清除时提示随之消失。
 *
 * ── 接口层 ──
 * - export const TAB_UNFINALIZED_HINT
 * - export function TabDirtyDot(): JSX.Element
 *
 * ── 架构层 ──
 * reader 域组件；提示宿主=shared/ui/command-tooltip，本件不持提示状态。
 */
import { useCallback, useEffect, useRef } from 'react'
import { useCommandTip } from '../../../shared/ui/command-tooltip'

/** [R21] 灰点提示单源（title 与 aria-label 共用；只表示尚未主动确认，不表示未落库） */
export const TAB_UNFINALIZED_HINT = '本篇有新修改，尚未主动确认。'
const DOT_LINES = [TAB_UNFINALIZED_HINT]

export function TabDirtyDot(): JSX.Element {
  const tip = useCommandTip()
  const dot = tip.bind(DOT_LINES)
  const self = useRef<HTMLSpanElement | null>(null)
  // 合并 ref 须稳定：每次渲染换新回调会先解绑再重绑，解绑即收起正在显示的提示。
  const setDot = useCallback((el: HTMLSpanElement | null) => {
    self.current = el
    dot.ref(el)
  }, [dot])
  // 键盘聚焦的落点在标签体（role=tab）：挂载后向上找到它，只挂聚焦监听。
  useEffect(() => dot.attach(self.current?.closest<HTMLElement>('[role="tab"]') ?? null, false), [dot])
  return (
    <>
      <span
        ref={setDot}
        title={TAB_UNFINALIZED_HINT}
        aria-label={TAB_UNFINALIZED_HINT}
        data-testid="tab-dirty-dot"
        // [T3-P4] 6px 圆灰点（.rdr-dirty-dot）
        className="rdr-dirty-dot"
      />
      {tip.node}
    </>
  )
}
