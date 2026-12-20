// b3: P7-H
/**
 * [W5b→W11 片 F→W12-E2 02d] lineage-finalize-ui —— 当前文件夹定稿结果行（LineageToolbar
 * 壳内只读行；有工作区上沿时，成功回执由上沿显示）。
 *
 * ── 行为层 ──
 * - LineageFinalizeResultLine：独立只读「当前文件夹定稿结果」行（主控裁决 1 第三案
 *   ——纯展示，零 lineage store 三字段写、零 retrySave 复用；既有 per-surface
 *   错误与 toast 保留）。与 LineageWriteErrorAlert 同在 .lg-toolbar-shell 中，
 *   均为横滚容器的兄弟节点，不占工具控件轨道。
 * - 定稿命令入口（原 LineageFinalizeButton 薄钮，W11 片 F 退役删除）：原图主按钮
 *   槽位挂 FolderFinalizeButton（title/sr-only「定稿当前文件夹」＋清双侧说明）。
 *   与图页/悬浮笔记框 Ctrl+S 同经 requestFolderFinalize 进入 runTopicGlobalFinalize；
 *   可用性与文案见 WorkspaceCommands。
 * - 渲染判据=真实结果：idle/busy 不渲染（busy 由主钮态承载；终态文案见
 *   result-store）。W12-E2 02d：档位门删除——无档位返回 null 分支。
 *
 * ── 架构层 ──
 * - lineage 域内件：只消费 app/topic-finalize 的只读 view store；不 import
 *   reader 私有实现。
 */
import { createContext, useContext } from 'react'
import { useTopicFinalizeView } from '../../app/topic-finalize/result-store'

/** 独立图页没有公共栏，仍在本页展示成功回执。 */
export const LineageSuccessInWorkspace = createContext(false)

/** 独立只读结果行：idle/busy 不渲染（busy 由主钮态承载；终态文案见 result-store）。 */
export function LineageFinalizeResultLine(): JSX.Element | null {
  const inWorkspace = useContext(LineageSuccessInWorkspace)
  const view = useTopicFinalizeView()
  if (view.kind === 'idle' || view.kind === 'busy' || (inWorkspace && view.kind === 'success')) return null
  return (
    <div className="lg-finalize-result" role="status" data-testid="lineage-finalize-result">
      <span>{view.message}</span>
    </div>
  )
}
