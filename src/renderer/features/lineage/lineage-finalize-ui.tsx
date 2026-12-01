// b3: P7-H
/**
 * [W5b] lineage-finalize-ui —— 隔离档课题定稿的两个薄入口件（LineageToolbar
 * 保存槽兄弟位与壳内结果行；常规构建运行时判定不渲染、无 W5 文案）。
 *
 * ── 行为层 ──
 * - LineageFinalizeButton：图标钮（用户裁决 2026-12-01——定稿入口只留图形，
 *   汉字进悬浮说明；「定稿课题」以 sr-only 文本＋title/aria 承载）。独立薄
 *   按钮（主控裁决 1——不借用 LineageSaveButton 四态、不写 store）。title/aria
 *   同源携带 accessible 说明「定稿成功后清空本课题的全局撤销和重做」。
 *   可用性=隔离会话可执行且非本课
 *   题 flight/明确冻结（quit closing gate）；**不依赖当前图 ready/Q/U/tab、不以
 *   两侧都空为禁用条件**（计划 W5b 表——数据已自动写入、仅他篇有修改、仅
 *   future 有记录或只剩已移出栈的 W4 锚都能定稿）。busy=在途 flight 禁用。
 * - LineageFinalizeResultLine：独立只读「课题定稿结果」行（主控裁决 1 第三案
 *   ——纯展示，零 lineage store 三字段写、零 retrySave 复用；既有 per-surface
 *   错误与 toast 保留）。与 LineageWriteErrorAlert 同为 .lg-toolbar-shell 的
 *   兄弟节点（不占工具控件轨道）。
 * - 隔离门：topicHistoryIsolationActive()（构建位+桥+backend 非 off）——常规
 *   reader/off 两件均返回 null（DOM 不出现 W5 文案——负向断言面）。
 *
 * ── 架构层 ──
 * - lineage 域内件：只消费 app/topic-finalize 的单飞入口与只读 view store；
 *   不 import reader 私有实现。
 */
import { quitWriteBlocked } from '../../app/quit-closing-gate'
import { runTopicGlobalFinalize } from '../../app/topic-finalize/finalize-coordinator'
import { useTopicFinalizeView } from '../../app/topic-finalize/result-store'
import { topicHistoryIsolationActive } from '../../shared/history/topic-history-client'
import { ICON_CHECK } from '../../shared/icons'
import { keepNativeButtonSpace } from '../../shared/ui/native-button-keys'

/** 定稿钮恒定名称（title 与 aria-label 同源单值；清双侧说明=accessible
 *  description 经 aria-describedby——说明含「撤销」子串，不进 title 避免与
 *  既有撤销钮 title 选择器子串碰撞）。 */
const FINALIZE_LABEL = '定稿课题'
const FINALIZE_DESC = '定稿成功后清空本课题的全局撤销和重做'
const FINALIZE_DESC_ID = 'lineage-finalize-desc'

export function LineageFinalizeButton(): JSX.Element | null {
  if (!topicHistoryIsolationActive()) return null
  const busy = useTopicFinalizeView().kind === 'busy'
  const frozen = quitWriteBlocked()
  return (
    <>
      <button
        type="button"
        className="lg-btn finalize"
        data-testid="lineage-finalize-btn"
        disabled={busy || frozen}
        title={FINALIZE_LABEL}
        aria-label={FINALIZE_LABEL}
        aria-describedby={FINALIZE_DESC_ID}
        onKeyDown={keepNativeButtonSpace}
        onClick={() => {
          void runTopicGlobalFinalize()
        }}
      >
        {busy ? <span className="spinner" aria-label="定稿中" /> : ICON_CHECK}
        <span className="sr-only">定稿课题</span>
      </button>
      <span id={FINALIZE_DESC_ID} className="sr-only">{FINALIZE_DESC}</span>
    </>
  )
}

/** 独立只读结果行：idle/busy 不渲染（busy 由按钮态承载；终态文案见 result-store）。 */
export function LineageFinalizeResultLine(): JSX.Element | null {
  if (!topicHistoryIsolationActive()) return null
  const view = useTopicFinalizeView()
  if (view.kind === 'idle' || view.kind === 'busy') return null
  return (
    <div className="lg-finalize-result" role="status" data-testid="lineage-finalize-result">
      <span>{view.message}</span>
    </div>
  )
}
