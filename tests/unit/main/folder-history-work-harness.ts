import type { FolderContext } from '../../../src/shared/history/folder-context'
import type { Annotation, AnnotationInput } from '../../../src/shared/models/annotation'
import type { TopicHistoryResponse, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'
import { createRepos, type Repos } from '../../../src/main/db/repos'
import { createActiveFolderScope } from '../../../src/main/services/history/active-folder-scope'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createLineageTopicAdapter } from '../../../src/main/services/history/lineage-topic-adapter'
import { createReaderTextReconcileJudge } from '../../../src/main/services/history/reader-text-reconcile-judge'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import { createTestDb } from '../../utils/fixtures'

export function makeWorkHarness() {
  const db = createTestDb()
  const repos: Repos = createRepos(db)
  // 本夹具不切课题（切题面归 active-folder-scope.test.ts 直装夹具）——课题恒为甲
  const currentWs = '甲'
  let historyFaulted = false
  const coordinator = createTopicHistoryCoordinator({
    domainAdapters: new Map([
      ['reader', createReaderTopicAdapter({ repos, currentWorkspaceId: () => currentWs })],
      ['lineage', createLineageTopicAdapter({ repos, currentWorkspaceId: () => currentWs })]
    ]),
    withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn),
    reconcileJudge: createReaderTextReconcileJudge(),
    // [T6.4 去重] 与组合根同型：本次判定的局部实读表经两个端口透传
    requireCurrent: (source, table): void => scope.requireCurrent(source, table),
    folderHistoryReads: {
      folderIdOfPaper: (paperId) => repos.papers.folderIdOf(paperId),
      findFolder: (folderId) => repos.folders.findById(folderId),
      findAnnotation: (annotationId) => repos.annotations.findById(annotationId),
      findNoteByPaper: (paperId) => repos.notes.findByPaper(paperId)
    },
    isHistoryFaulted: () => historyFaulted
  })
  let boundWs: string | null = null
  let generation: string | null = null
  const scope = createActiveFolderScope({
    currentWorkspaceId: () => currentWs,
    boundWorkspaceId: () => boundWs,
    generation: () => generation,
    isGenerationActive: (g) => coordinator.getSnapshot(g).status === 'active',
    isAssembled: () => true,
    findFolder: (folderId) => repos.folders.findById(folderId),
    folderIdOfPaper: (paperId) => repos.papers.folderIdOf(paperId),
    readFolderHistory: (source, table) => coordinator.readFolderHistory(source, table)
  })
  let requestSeq = 0
  return {
    db,
    repos,
    scope,
    coordinator,
    faultHistory(value = true): void {
      historyFaulted = value
    },
    currentGeneration(): string {
      if (generation === null) throw new Error('历史会话未绑定')
      return generation
    },
    attach(): void {
      boundWs = currentWs
      generation = coordinator.newSession(currentWs).sessionGeneration
    },
    makeFolder(name: string) {
      return repos.folders.create(name)
    },
    insertPaper(id: string, folderId: string): void {
      const now = new Date().toISOString()
      repos.papers.insert({
        id, file_ref: `${id}.pdf`, sha256: `sha-${id}`, title: id, authors_json: '[]', year: 2024,
        venue: '', doi: null, arxiv_id: null, abstract: '', source: 'local', enrich_status: 'pending',
        added_at: now, updated_at: now, last_read_page: 0
      })
      repos.papers.setFolderId(id, folderId)
    },
    annotationInput(comment: string): AnnotationInput {
      return {
        page: 0, kind: 'highlight', color: 'yellow', quoteText: 'T6.2 D1 判定', prefixText: '',
        suffixText: '', startOffset: 0, endOffset: 1,
        rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }],
        comment
      }
    },
    /** 真实 comment 保存历史写（originInstance 供 expire-scope 按原实例摘资格） */
    submitCommentSave(
      source: FolderContext, originInstance: string, paperId: string, row: Annotation, afterComment: string
    ): Promise<TopicHistoryResponse> {
      requestSeq += 1
      return coordinator.submit(this.currentGeneration(), {
        requestId: requestSeq,
        source, originInstance,
        unit: {
          unitId: `save-${requestSeq}`,
          domain: 'reader',
          scopeId: [paperId],
          command: 'annotation-comment-save',
          forward: {
            kind: 'annotation-comment-save',
            workspaceId: currentWs,
            paperId,
            annotationId: row.id,
            before: row,
            after: { ...row, comment: afterComment }
          },
          inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
        }
      })
    },
    submitReconcile(
      source: FolderContext,
      originInstance: string,
      paperId: string,
      input: {
        annotationId: string
        relatedUnitId: string
        source: 'local-undo' | 'local-redo'
        actualEndRow: Annotation
        expectedHistoryVersion: number
        remount?: { anchor: { side: 'past'; predecessorUnitId: string | null }; unit: TopicHistoryUnit }
      }
    ): Promise<TopicHistoryResponse> {
      requestSeq += 1
      return coordinator.submit(this.currentGeneration(), {
        requestId: requestSeq,
        source, originInstance,
        reconcile: {
          kind: 'text-local-reconcile',
          workspaceId: currentWs,
          paperId,
          annotationId: input.annotationId,
          relatedUnitId: input.relatedUnitId,
          source: input.source,
          actualEndRow: input.actualEndRow,
          expectedHistoryVersion: input.expectedHistoryVersion,
          ...(input.remount === undefined ? {} : { remount: input.remount })
        }
      })
    },
    resolve(ws: string) {
      return scope.handle({ kind: 'resolve', workspaceId: ws })
    },
    select(expected: FolderContext, targetFolderId: string, paperId?: string) {
      return scope.handle({
        kind: 'select',
        expected,
        targetFolderId,
        ...(paperId === undefined ? {} : { paperId })
      })
    },
    readWork(expected: FolderContext, target?: { targetFolderId: string; paperId?: string }) {
      return scope.readWork({ expected, ...(target === undefined ? {} : { target }) })
    }
  }
}
