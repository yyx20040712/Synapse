import type { ButtonHTMLAttributes } from 'react'
import { commandLabel } from './command-label'
import { useCommandTip } from './command-tooltip'
import './pane-toggle-button.css'

/** 开关与受控面板同侧；按钮仍在原工具轨道的 Tab 顺序内。 */
export function PaneToggleButton({ side, label, ...button }: ButtonHTMLAttributes<HTMLButtonElement> & {
  side: 'left' | 'right'
  label: string
}): JSX.Element {
  const tip = useCommandTip()
  return (
    <span className={`toolbar-edge toolbar-edge-${side}`}>
      <button type="button" {...button} {...commandLabel(label)} ref={tip.bind([label]).ref} />
      {tip.node}
    </span>
  )
}
