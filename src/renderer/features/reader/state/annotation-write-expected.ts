/**
 * reader 普通标注写 expected 构造（F-UNDOHIST-02 第二批；W12-E2 02b 唯一路由）。
 * create 声明缺行；update/delete 使用写前快照作语义端态——总构造完整 expected，
 * 无 undefined 逃逸；新建/确定缺行的合法 null 不等于省略 expected。
 */
import type { Annotation } from '@shared/models/annotation'
import type { ReaderAnnotationExpectation } from '@shared/ipc/reader-write-expectation.schemas'
import { currentReaderHistoryWorkspaceId } from '../../../shared/history/reader-history-backend'

export function annotationWriteExpectation(
  paperId: string,
  annotationId: string,
  row: Annotation | null
): ReaderAnnotationExpectation {
  return {
    workspaceId: currentReaderHistoryWorkspaceId(),
    paperId,
    annotationId,
    row
  }
}
