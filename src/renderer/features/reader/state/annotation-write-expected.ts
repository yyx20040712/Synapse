/**
 * reader 普通标注写 expected 构造（F-UNDOHIST-02 第二批）。
 * create 声明缺行；update/delete 使用写前快照作语义端态。off 返回 undefined。
 */
import type { Annotation } from '@shared/models/annotation'
import type { ReaderAnnotationExpectation } from '@shared/ipc/reader-write-expectation.schemas'
import { currentReaderHistoryBackend, currentReaderHistoryWorkspaceId } from '../../../shared/history/reader-history-backend'

export function annotationWriteExpectation(
  paperId: string,
  annotationId: string,
  row: Annotation | null
): ReaderAnnotationExpectation | undefined {
  if (currentReaderHistoryBackend() === 'off') return undefined
  return {
    workspaceId: currentReaderHistoryWorkspaceId(),
    paperId,
    annotationId,
    row
  }
}
