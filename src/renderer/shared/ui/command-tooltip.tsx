/**
 * command-tooltip —— 顶部命令钮与标签灰点的可见提示（R20：鼠标悬浮或键盘聚焦
 * 给出名称和有效快捷键；V08：提示须真实渲染，不以 title、辅助文本或坐标代替）。
 *
 * ── 行为层 ──
 * - 全局单例：同一时刻文档中只有一个 role=tooltip。后触发的取代先触发的
 *   （鼠标停在撤销上再用键盘聚焦重做，只剩重做）。收起只作用于「由这次触发
 *   显示的」提示：鼠标离开撤销不收起重做的聚焦提示。鼠标仍停在钮上时失焦，
 *   提示回到悬停提示；焦点仍在钮上时鼠标离开，提示回到聚焦提示。
 * - 触发用原生 pointerenter／pointerleave／focusin／focusout 监听，经 ref 直接挂
 *   到元素。不用 React 的 onMouseEnter／onMouseOver：React 对 disabled 的 button
 *   不派发这组合成事件，禁用钮的悬停提示会丢；原生监听不受此限。
 * - 提示元素 portal 到 document.body、fixed 定位并钳制在视口内：工具栏的横滚
 *   容器（.lg-toolbar-scroll／.rdr-toolbar-scroll／.rdr-tabbar）不裁剪它，窄视口
 *   文字不被截断。滚动或改变窗口尺寸时跟随触发元素重新落点；触发元素离开
 *   视口后隐藏。
 * - 提示由触发它的组件渲染：该组件卸载，提示随之消失。提示文字不进入按钮
 *   textContent，不改变按钮的 title、aria-label 与 sr-only。
 *
 * ── 接口层 ──
 * - export function useCommandTip(): CommandTip
 *   bind(lines) 返回 { ref, attach }：ref 挂到元素即监听停驻与聚焦；attach(el)
 *   给 ref 之外取得的元素挂同一组监听并返回解绑函数。lines 为空数组时不显示。
 *   node：当前提示属于本实例负责的元素时为 portal，否则为 null，在调用处渲染。
 *
 * ── 架构层 ──
 * renderer/shared/ui 通用件：零 store、零业务判断，消费面在 shared、features 与
 * app 三层；皮肤＝command-tooltip.css。
 */
import { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import type { RefCallback } from 'react'
import './command-tooltip.css'

type Trigger = 'hover' | 'focus'

interface TipState {
  anchor: HTMLElement
  /** 触发后按钮仍可能在原焦点切换名称，提示跟随本次渲染的绑定。 */
  lines: { readonly current: readonly string[] }
  trigger: Trigger
}

export interface CommandTipBindings {
  /** 挂到触发元素：即监听指针停驻与聚焦。同一组绑定只挂一个元素。 */
  ref: RefCallback<HTMLElement>
  /**
   * 给 ref 之外取得的元素挂同一组监听（如灰点所在的标签体）；返回解绑函数。
   * hover=false 时只监听聚焦：标签体聚焦显示灰点提示，停驻标签体不算停驻灰点。
   */
  attach(el: HTMLElement | null, hover?: boolean): () => void
}

export interface CommandTip {
  /** 一个实例对应一组提示文字；返回的绑定对象引用稳定。 */
  bind(lines: readonly string[]): CommandTipBindings
  /** 当前提示属于本实例负责的元素时为 portal，否则为 null；在调用处直接渲染。 */
  node: JSX.Element | null
}

let active: TipState | null = null
/** 仍被指针停驻的元素：失焦时若仍在其中，提示回到悬停提示。 */
const hovered = new WeakSet<HTMLElement>()
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of [...listeners]) listener()
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const readActive = (): TipState | null => active

function show(anchor: HTMLElement, lines: TipState['lines'], trigger: Trigger): void {
  if (lines.current.length === 0) return
  active = { anchor, lines, trigger }
  emit()
}

/** 只收起「由该元素的这一次触发显示的」提示；另一种触发仍成立时回到那一种。 */
function hide(anchor: HTMLElement, trigger: Trigger): void {
  if (active === null || active.anchor !== anchor || active.trigger !== trigger) return
  const back = trigger === 'focus' ? hovered.has(anchor) : anchor.contains(document.activeElement)
  active = back ? { anchor, lines: active.lines, trigger: trigger === 'focus' ? 'hover' : 'focus' } : null
  emit()
}

/** 提示距触发元素的间距与距视口边缘的最小留白（px）。 */
const TIP_GAP = 6
const TIP_MARGIN = 8

interface Placement {
  left: number
  top: number
}

/** 按触发元素的当前位置求提示落点并钳制在视口内；触发元素已不在视口内时不显示。 */
function placeAt(el: HTMLElement, anchor: HTMLElement): Placement | null {
  const box = anchor.getBoundingClientRect()
  if (box.bottom < 0 || box.top > window.innerHeight || box.right < 0 || box.left > window.innerWidth) return null
  const width = el.offsetWidth
  const height = el.offsetHeight
  const left = Math.round(Math.max(TIP_MARGIN, Math.min(box.left + (box.width - width) / 2, window.innerWidth - width - TIP_MARGIN)))
  const below = Math.round(box.bottom + TIP_GAP)
  const top = below + height > window.innerHeight - TIP_MARGIN ? Math.round(box.top - TIP_GAP - height) : below
  return { left, top: Math.max(TIP_MARGIN, top) }
}

function samePlacement(a: Placement | null, b: Placement | null): boolean {
  return a === b || (a !== null && b !== null && a.left === b.left && a.top === b.top)
}

function CommandTipLayer({ tip }: { tip: TipState }): JSX.Element {
  const ref = useRef<HTMLDivElement | null>(null)
  const [placed, setPlaced] = useState<Placement | null>(null)
  const lines = tip.lines.current
  // 首帧以 visibility:hidden 落在文档中，按实测尺寸钳制后在绘制前显形——不闪现在原点。
  useLayoutEffect(() => {
    const el = ref.current
    if (el === null || !tip.anchor.isConnected) return
    const place = (): void => {
      const next = placeAt(el, tip.anchor)
      // 触发元素没动（例如页面其他区域自行滚动）就保持原状态，不重渲染。
      setPlaced((prev) => (samePlacement(prev, next) ? prev : next))
    }
    place()
    // 滚动（含工具栏横滚）或改变窗口尺寸：跟随触发元素重新落点，不收起。聚焦横滚
    // 容器里的按钮会让容器自己滚动，收起会吞掉刚显示的提示。
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [tip, lines])
  return createPortal(
    <div
      ref={ref}
      role="tooltip"
      className="syn-cmd-tip"
      style={{ left: placed?.left, top: placed?.top, visibility: placed === null ? 'hidden' : undefined }}
    >
      {lines.map((line) => (
        <span key={line} className="syn-cmd-tip-line">{line}</span>
      ))}
    </div>,
    document.body
  )
}

export function useCommandTip(): CommandTip {
  const owned = useRef(new Set<HTMLElement>()).current
  const lines = useRef<readonly string[]>([])
  const unbind = useRef<(() => void) | null>(null)
  const tip = useSyncExternalStore(subscribe, readActive)

  const listen = useCallback((el: HTMLElement, hover: boolean): (() => void) => {
    owned.add(el)
    const enter = (): void => {
      hovered.add(el)
      show(el, lines, 'hover')
    }
    const leave = (): void => {
      hovered.delete(el)
      hide(el, 'hover')
    }
    const focusin = (ev: FocusEvent): void => {
      if (ev.target === el) show(el, lines, 'focus')
    }
    const focusout = (ev: FocusEvent): void => {
      if (ev.target === el) hide(el, 'focus')
    }
    if (hover) {
      el.addEventListener('pointerenter', enter)
      el.addEventListener('pointerleave', leave)
    }
    el.addEventListener('focusin', focusin)
    el.addEventListener('focusout', focusout)
    return () => {
      if (hover) {
        el.removeEventListener('pointerenter', enter)
        el.removeEventListener('pointerleave', leave)
      }
      el.removeEventListener('focusin', focusin)
      el.removeEventListener('focusout', focusout)
      owned.delete(el)
      hovered.delete(el)
      hide(el, 'hover')
      hide(el, 'focus')
    }
  }, [owned])

  const ref = useCallback<RefCallback<HTMLElement>>((el) => {
    unbind.current?.()
    unbind.current = null
    if (el !== null) unbind.current = listen(el, true)
  }, [listen])

  const attach = useCallback((el: HTMLElement | null, hover = true): (() => void) => (el === null ? () => undefined : listen(el, hover)), [listen])

  const bindings = useMemo(() => ({ ref, attach }), [ref, attach])
  const node = tip !== null && owned.has(tip.anchor) ? <CommandTipLayer tip={tip} /> : null

  return {
    bind: (next) => {
      lines.current = next
      return bindings
    },
    node
  }
}
