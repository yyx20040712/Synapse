/**
 * [W11 片 F/E 遗留接线] 定稿封口边界的两域关联清理组合点。comment 与总评
 * （paper-note）各自的关联域件按同一封口边界判旧（committedVersion <
 * sealedVersion 整条移除、边界后新提交保留、generation 不匹配不清）；本件把
 * 两个清理收拢为一次调用，供 finalize-coordinator 成功封口路径即时接线
 * （原 W5 只清 comment——总评侧零调用为 E 片遗留，本片补齐）。
 */
import { clearCommentAssociationsBeforeBoundary } from '../../features/reader/interact/annotation-comment-isolation'
import { clearNoteAssociationsBeforeBoundary } from '../../features/notes/notes-topic-reconcile'

export interface FinalizeSealBoundary {
  generation: string
  sealedVersion: number
}

/** 按封口边界清两域旧关联（同代才清；调用点=settleCommittedFinalize 成功封口段）。 */
export function clearTopicAssociationsBeforeBoundary(boundary: FinalizeSealBoundary): void {
  clearCommentAssociationsBeforeBoundary(boundary)
  clearNoteAssociationsBeforeBoundary(boundary)
}
