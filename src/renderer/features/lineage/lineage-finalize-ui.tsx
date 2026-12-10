// b3: P7-H
/**
 * [W5b→W11 片 F] lineage-finalize-ui —— 隔离档课题定稿结果行（LineageToolbar
 * 壳内只读行；常规构建运行时判定不渲染、无 W5 文案）。
 *
 * ── 行为层 ──
 * - LineageFinalizeResultLine：独立只读「课题定稿结果」行（主控裁决 1 第三案
 *   ——纯展示，零 lineage store 三字段写、零 retrySave 复用；既有 per-surface
 *   错误与 toast 保留）。与 LineageWriteErrorAlert 同为 .lg-toolbar-shell 的
 *   兄弟节点（不占工具控件轨道）。
 * - 定稿命令入口（原 LineageFinalizeButton 薄钮，W11 片 F 退役删除）：隔离档
 *   由图主保存钮承载（LineageSaveButton finalize 模式——title/sr-only「定稿课
 *   题」＋清双侧说明），与图页/悬浮笔记框 Ctrl+S 同一 runTopicGlobalFinalize
 *   单飞；可用性/文案合约随迁主钮（见 LineageSaveButton 头注）。
 * - 隔离门：topicHistoryIsolationActive()（构建位+桥+backend 非 off）——常规
 *   reader/off 结果行返回 null（DOM 不出现 W5 文案——负向断言面）。
 *
 * ── 架构层 ──
 * - lineage 域内件：只消费 app/topic-finalize 的只读 view store；不 import
 *   reader 私有实现。
 */
import { useTopicFinalizeView } from '../../app/topic-finalize/result-store'
import { topicHistoryIsolationActive } from '../../shared/history/topic-history-client'

/** 独立只读结果行：idle/busy 不渲染（busy 由主钮态承载；终态文案见 result-store）。 */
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
