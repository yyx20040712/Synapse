// @vitest-environment node
/**
 * [T6.3-B] 主端写前来源核专用夹具（folder-write-* 测试件专用；既有协调器夹具
 * 的迁移归后续独审，不在此混用）。真实 SQLite+repos+真实 reader 适配器（可插
 * admit 门与事务内 execute 前钩子）+真实 ActiveFolderScope；协调器注入
 * requireCurrent（同一 scope 实例）与 folderHistoryReads（实核必需端口）。
 */
import type { SqliteDb } from '../../../src/main/db/connection'
import { createTestDb } from '../../utils/fixtures'
import { createRepos, type Repos } from '../../../src/main/db/repos'
import {
  annotationSchema,
  type Annotation,
  type AnnotationInput
} from '../../../src/shared/models/annotation'
import { noteSchema, type Note } from '../../../src/shared/models/note'
import type { Folder } from '../../../src/shared/models/folder'
import {
  folderContextSchema,
  type FolderContext
} from '../../../src/shared/history/folder-context'
import type {
  TopicHistoryDomainAdapter,
  TopicHistoryRequest,
  TopicHistoryResponse,
  TopicHistoryUnit
} from '../../../src/shared/history/topic-contract'
import { createReaderTopicAdapter } from '../../../src/main/services/history/reader-topic-adapter'
import { createReaderTextReconcileJudge } from '../../../src/main/services/history/reader-text-reconcile-judge'
import {
  createActiveFolderScope,
  type ActiveFolderScope
} from '../../../src/main/services/history/active-folder-scope'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'

export const WS = '甲'

export interface GatedAdmit {
  /** 按请求 id 挂起领域 admit（未挂起的照常放行） */
  hold(requestId: number): void
  release(requestId: number): void
  /** 最外层事务内、真实业务写前钩子（模拟同事务并发结构变化） */
  beforeExecute?: () => void
}

export interface WriteHarness {
  db: SqliteDb
  repos: Repos
  coordinator: ReturnType<typeof createTopicHistoryCoordinator>
  scope: ActiveFolderScope
  gate: GatedAdmit
  gen(): string
  /** 以当前会话代与给定夹构造来源 C（over 可覆盖任意字段） */
  C(folderId: string, over?: Partial<Omit<FolderContext, 'folderId'>>): FolderContext
  attach(): void
  /**
   * 装范围并记录当次已核 C（builders 缺省 source 取此值；null=核实主图）。
   * 甲乙甲等需要显式 epoch 序列的用例仍直接调 scope.handle。
   */
  install(folderId: string | null): Promise<FolderContext>
  makeFolder(name: string): Folder
  insertPaper(id: string, folderId: string): void
  movePaper(id: string, folderId: string): void
  annotationInput(comment: string): AnnotationInput
  annotationRow(paperId: string, comment: string): Annotation
  noteRow(paperId: string, contentMd: string): Note
  nextId(): number
  /** 最近一次由 builder 构造的完整请求（同号复领/换来源用例复用） */
  last: { request: TopicHistoryRequest | null }
  submit(request: TopicHistoryRequest): Promise<TopicHistoryResponse>
  submitCommentSave(
    paperId: string,
    row: Annotation,
    afterComment: string,
    options?: { originInstance?: string; source?: FolderContext }
  ): Promise<TopicHistoryResponse>
  submitNoteSave(
    paperId: string,
    contentMd: string,
    options?: { originInstance?: string; source?: FolderContext }
  ): Promise<TopicHistoryResponse>
  submitUndo(
    expectedUnitId: string,
    expectedHistoryVersion: number,
    options?: { originInstance?: string; source?: FolderContext }
  ): Promise<TopicHistoryResponse>
  submitReconcileAnnotation(
    paperId: string,
    payload: {
      annotationId: string
      relatedUnitId: string
      source: 'local-undo' | 'local-redo'
      actualEndRow: Annotation
      expectedHistoryVersion: number
      originInstance?: string
      workspaceId?: string
      /** 请求顶层来源 C（与载荷内 source=local-undo/local-redo 方向来源分名） */
      envelopeSource?: FolderContext
      remount?: { anchor: { side: 'past'; predecessorUnitId: string | null }; unit: TopicHistoryUnit }
    }
  ): Promise<TopicHistoryResponse>
}

interface WriteHarnessOptions {
  /** 缺省注入 requireCurrent+folderHistoryReads；false=模拟生产装配缺失 */
  injectPorts?: boolean
}

export function makeWriteHarness(options: WriteHarnessOptions = {}): WriteHarness {
  const db = createTestDb()
  const repos: Repos = createRepos(db)
  const currentWs = WS
  let requestSeq = 0
  const heldGates = new Map<number, { open: () => void; promise: Promise<void> }>()
  const gate: GatedAdmit = {
    hold(requestId) {
      let resolveGate!: () => void
      const promise = new Promise<void>((resolve) => {
        resolveGate = resolve
      })
      heldGates.set(requestId, { open: resolveGate, promise })
    },
    release(requestId) {
      heldGates.get(requestId)?.open()
      heldGates.delete(requestId)
    }
  }
  const realReader = createReaderTopicAdapter({ repos, currentWorkspaceId: () => currentWs })
  const readerAdapter: TopicHistoryDomainAdapter = {
    admit: async (request) => {
      await heldGates.get(request.requestId)?.promise
    },
    execute: (input) => {
      gate.beforeExecute?.()
      return realReader.execute(input)
    }
  }

  let coordinatorRef: WriteHarness['coordinator'] | null = null
  let generation: string | null = null
  let boundWs: string | null = null
  let scopeRef: ActiveFolderScope | null = null
  let currentSource: FolderContext | null = null

  const coordinator = createTopicHistoryCoordinator({
    domainAdapters: new Map([['reader', readerAdapter]]),
    withTransaction: <T>(fn: () => T): T => repos.withTransaction(fn),
    reconcileJudge: createReaderTextReconcileJudge(),
    ...(options.injectPorts === false
      ? {}
      : {
          // [T6.4 去重] 与组合根同型：本次判定的局部实读表透传到同一 scope 实例
          requireCurrent: (source, table) => {
            if (scopeRef === null) throw new Error('scope 未装配')
            scopeRef.requireCurrent(source, table)
          },
          folderHistoryReads: {
            folderIdOfPaper: (paperId) => repos.papers.folderIdOf(paperId),
            findFolder: (folderId) => repos.folders.findById(folderId),
            findAnnotation: (annotationId) => repos.annotations.findById(annotationId),
            findNoteByPaper: (paperId) => repos.notes.findByPaper(paperId)
          }
        })
  })
  coordinatorRef = coordinator
  const scope: ActiveFolderScope = createActiveFolderScope({
    currentWorkspaceId: () => currentWs,
    boundWorkspaceId: () => boundWs,
    generation: () => generation,
    isGenerationActive: (g) => coordinatorRef?.getSnapshot(g).status === 'active',
    isAssembled: () => true,
    findFolder: (folderId) => repos.folders.findById(folderId),
    folderIdOfPaper: (paperId) => repos.papers.folderIdOf(paperId),
    readFolderHistory: (source, table) => {
      if (coordinatorRef === null) throw new Error('协调器未装配')
      return coordinatorRef.readFolderHistory(source, table)
    }
  })
  scopeRef = scope

  const harness: WriteHarness = {
    db,
    repos,
    coordinator,
    scope,
    gate,
    gen() {
      if (generation === null) throw new Error('历史会话未绑定')
      return generation
    },
    C(folderId, over = {}) {
      return folderContextSchema.parse({
        workspaceId: currentWs,
        generation: harness.gen(),
        folderId,
        folderEpoch: 0,
        ...over
      })
    },
    attach() {
      boundWs = currentWs
      generation = coordinator.newSession(currentWs).sessionGeneration
    },
    async install(folderId) {
      const resolved = await scope.handle({ kind: 'resolve', workspaceId: currentWs })
      if (folderId === null) {
        currentSource = resolved
        return resolved
      }
      const selected = await scope.handle({
        kind: 'select', expected: resolved, targetFolderId: folderId
      })
      currentSource = selected
      return selected
    },
    makeFolder(name) {
      return repos.folders.create(name)
    },
    insertPaper(id, folderId) {
      const now = new Date().toISOString()
      repos.papers.insert({
        id, file_ref: `${id}.pdf`, sha256: `sha-${id}`, title: id, authors_json: '[]', year: 2024,
        venue: '', doi: null, arxiv_id: null, abstract: '', source: 'local', enrich_status: 'pending',
        added_at: now, updated_at: now, last_read_page: 0
      })
      repos.papers.setFolderId(id, folderId)
    },
    movePaper(id, folderId) {
      repos.papers.setFolderId(id, folderId)
    },
    annotationInput(comment) {
      return {
        page: 0, kind: 'highlight', color: 'yellow', quoteText: 'T6.3 B 来源核', prefixText: '',
        suffixText: '', startOffset: 0, endOffset: 1,
        rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }],
        comment
      }
    },
    annotationRow(paperId, comment) {
      const row = repos.annotations.insert(paperId, harness.annotationInput(comment))
      return annotationSchema.parse(row)
    },
    noteRow(paperId, contentMd) {
      return noteSchema.parse({
        id: `note-${paperId}`, paperId, contentMd,
        createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z'
      })
    },
    nextId() {
      requestSeq += 1
      return requestSeq
    },
    last: { request: null },
    submit(request) {
      return coordinator.submit(harness.gen(), request)
    },
    submitCommentSave(paperId, row, afterComment, opts = {}) {
      const source = 'source' in opts && opts.source === undefined
        ? undefined
        : opts.source ?? currentSource ?? harness.C(paperActualFolder(paperId))
      const request = {
        requestId: harness.nextId(),
        // 运行时缺省成员不落键（undefined 幽灵键会污染 canonical 等值）
        ...('originInstance' in opts && opts.originInstance === undefined
          ? {}
          : { originInstance: opts.originInstance ?? 'tab-1' }),
        ...(source === undefined ? {} : { source }),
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
      } as TopicHistoryRequest
      harness.last.request = request
      return coordinator.submit(harness.gen(), request)
    },
    submitNoteSave(paperId, contentMd, opts = {}) {
      const source = 'source' in opts && opts.source === undefined
        ? undefined
        : opts.source ?? currentSource ?? harness.C(paperActualFolder(paperId))
      const request = {
        requestId: harness.nextId(),
        ...('originInstance' in opts && opts.originInstance === undefined
          ? {}
          : { originInstance: opts.originInstance ?? 'tab-1' }),
        ...(source === undefined ? {} : { source }),
        unit: {
          unitId: `note-${requestSeq}`,
          domain: 'reader',
          scopeId: [paperId],
          command: 'paper-note-save',
          forward: {
            kind: 'paper-note-save',
            workspaceId: currentWs,
            paperId,
            contentMd,
            expectedRow: null
          },
          inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
        }
      } as TopicHistoryRequest
      harness.last.request = request
      return coordinator.submit(harness.gen(), request)
    },
    submitUndo(expectedUnitId, expectedHistoryVersion, opts = {}) {
      // 运行时缺 source（缺来源拒绝路径的夹具构造）；TS 必填以断言收口
      const undoSource = 'source' in opts && opts.source === undefined
        ? undefined
        : opts.source ?? currentSource
      const request = {
        requestId: harness.nextId(),
        direction: 'undo',
        expectedUnitId,
        expectedHistoryVersion,
        ...('originInstance' in opts && opts.originInstance === undefined
          ? {}
          : { originInstance: opts.originInstance ?? 'tab-1' }),
        ...(undoSource === undefined ? {} : { source: undoSource })
      } as TopicHistoryRequest
      harness.last.request = request
      return coordinator.submit(harness.gen(), request)
    },
    submitReconcileAnnotation(paperId, payload) {
      // 运行时可缺 originInstance/envelopeSource（缺来源拒绝路径）；TS 必填以断言收口
      const envelopeSource = 'envelopeSource' in payload && payload.envelopeSource === undefined
        ? undefined
        : payload.envelopeSource ?? currentSource
      const request = {
        requestId: harness.nextId(),
        // 缺省键=缺原实例（入口拒绝路径）；显式传值或缺省 'tab-1'
        ...('originInstance' in payload && payload.originInstance === undefined
          ? {}
          : { originInstance: payload.originInstance ?? 'tab-1' }),
        ...(envelopeSource === undefined ? {} : { source: envelopeSource }),
        reconcile: {
          kind: 'text-local-reconcile',
          workspaceId: payload.workspaceId ?? currentWs,
          paperId,
          annotationId: payload.annotationId,
          relatedUnitId: payload.relatedUnitId,
          source: payload.source,
          actualEndRow: payload.actualEndRow,
          expectedHistoryVersion: payload.expectedHistoryVersion,
          ...(payload.remount === undefined ? {} : { remount: payload.remount })
        }
      } as TopicHistoryRequest
      harness.last.request = request
      return coordinator.submit(harness.gen(), request)
    }
  }

  function paperActualFolder(paperId: string): string {
    const folderId = repos.papers.folderIdOf(paperId)
    if (folderId === null) throw new Error(`夹具篇缺失：${paperId}`)
    return folderId
  }

  return harness
}
