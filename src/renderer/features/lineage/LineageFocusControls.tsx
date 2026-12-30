// b3: P7-H
/** [UI02、B5 §2.2 #12/#13] 聚焦计数与清空只读当前图的集合，不另存状态。 */
import { useLineageStore } from './lineage.store'
import { useLineageViewStore } from './lineage-view.store'

export function LineageFocusCount(): JSX.Element | null {
  const count = useLineageViewStore((s) => s.focusSet.length)
  if (count === 0) return null
  return <span className="lg-focus-count" data-testid="lineage-focus-count">{`聚焦 ${count}`}</span>
}

/** 图就绪且集合非空才可清空；所选卡、线型和其他图的标记不变。 */
export function LineageFocusClearButton(): JSX.Element {
  const focusCount = useLineageViewStore((s) => s.focusSet.length)
  const clearFocus = useLineageViewStore((s) => s.clearFocus)
  const graphReady = useLineageStore((s) => s.status === 'ready')
  return (
    <button
      type="button"
      className="lg-btn ghost lg-focus-clear"
      data-testid="lineage-focus-clear"
      disabled={!graphReady || focusCount === 0}
      title="清空当前图的聚焦"
      onClick={clearFocus}
    >
      清空聚焦
    </button>
  )
}
