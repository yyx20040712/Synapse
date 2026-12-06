/**
 * 测试基建：reader 撤销组合测试真实链 world 件（[F-UNDOTEST-01 回炉 B1]；
 * world 件先例=计划 §4:80）。createTestDb+seedPaper+createRepos+createReaderService
 * 生产 service 直连——API 桩只做运输层：记录写序、扣回执；成功/失败由真实
 * service 决定（expected 条件写由 reader-write-guard 全行指纹裁决，不由桩伪造）。
 * 实库终值经 repos.annotations.findById 回读断言。DOM/时钟微助手同源（RoT：
 * 三件共用的 textarea 输入/Ctrl+Z/blur/idle 冲刷，一律 act 内派发）。
 */
import { act } from 'react'
import { vi } from 'vitest'
import { createReaderService } from '../../src/main/services/reader.service'
import { createRepos, type Repos } from '../../src/main/db/repos'
import { createTestDb } from './fixtures'
import { seedPaper } from './lineage-history-db'
import type { SqliteDb } from '../../src/main/db/connection'
import type { Annotation, AnnotationInput } from '../../src/shared/models/annotation'
import type { updateAnnotationReqSchema } from '../../src/shared/ipc/schemas'
import type { z } from 'zod'

/** 生产 updateAnnotation 请求形状（ApiHandlers reader 面同源） */
export type ReaderUpdateRequest = z.infer<typeof updateAnnotationReqSchema>
/** 运输层回执形状（renderer api client 解析面：{ok,data}/{ok:false,error}） */
export type ReaderUpdateEnvelope =
  | { ok: true; data: Annotation }
  | { ok: false; error: { code: string; reason?: string; message: string } }

/** 运输层单笔调用（派发序）：所写 comment 与 expected.row.comment（缺席=null） */
export interface UndoWorldCall {
  comment: string
  expectedComment: string | null
}

export interface ReaderUndoWorld {
  db: SqliteDb
  repos: Repos
  /** 运输层调用序（含在途/失败笔——「只有 B 请求、没有 A」观察此列） */
  calls: UndoWorldCall[]
  /** 实库写序（service 真实提交成功后记录——写序断言此列） */
  committed: string[]
  /** 扣回执笔数上限：calls 下标 < holdFrom 的笔在 service 提交后扣住（0=不扣） */
  holdFrom: number
  /** 放行第 index 笔已提交的回执 */
  release(index: number): void
  /** 真实 service 的 updateAnnotation 运输包装（挂 makeApiStub 的 reader 面） */
  updateAnnotation(req: ReaderUpdateRequest): Promise<ReaderUpdateEnvelope>
  /** 预置标注行（repo 生成 id/时间戳；返回实库现行供 store/弹层与操作项 spread） */
  seedAnnotation(input: AnnotationInput): Annotation
  /** 实库现行（缺席抛错——回读断言单源） */
  rowOf(id: string): Annotation
  rowComment(id: string): string
  close(): void
}

export function createReaderUndoWorld(paperId: string, workspaceId: string): ReaderUndoWorld {
  const db = createTestDb()
  const repos = createRepos(db)
  seedPaper(db, paperId)
  const service = createReaderService({ repos, currentWorkspaceId: () => workspaceId })
  const calls: UndoWorldCall[] = []
  const committed: string[] = []
  const gates: Array<() => void> = []
  let holdFrom = 0
  return {
    db,
    repos,
    calls,
    committed,
    get holdFrom(): number {
      return holdFrom
    },
    set holdFrom(value: number) {
      holdFrom = value
    },
    release(index) {
      gates[index]?.()
    },
    async updateAnnotation(req) {
      calls.push({ comment: req.annotation.comment, expectedComment: req.expected?.row?.comment ?? null })
      const index = calls.length - 1
      try {
        const data = await service.updateAnnotation(req)
        committed.push(req.annotation.comment)
        // 参照 reader-history-snapshot 形：service 已提交、回执扣住（在途回执观察窗）
        if (holdFrom > 0 && index < holdFrom) {
          await new Promise<void>((resolve) => {
            gates.push(resolve)
          })
        }
        return { ok: true as const, data }
      } catch (error) {
        const failure = error as { code?: string; reason?: string; message?: string }
        return {
          ok: false as const,
          error: { code: failure.code ?? 'DB_ERROR', reason: failure.reason, message: failure.message ?? '写失败' }
        }
      }
    },
    seedAnnotation(input) {
      const inserted = repos.annotations.insert(paperId, input)
      const row = repos.annotations.findById(inserted.id)
      if (row === null) throw new Error(`实库预置行回读失败：${inserted.id}`)
      return row
    },
    rowOf(id) {
      const row = repos.annotations.findById(id)
      if (row === null) throw new Error(`实库无此行：${id}`)
      return row
    },
    rowComment(id) {
      return this.rowOf(id).comment
    },
    close() {
      db.close()
    }
  }
}

/** 取批注 textarea（缺席抛错——不静默） */
export function queryTextarea(host: HTMLDivElement): HTMLTextAreaElement {
  const ta = host.querySelector('textarea')
  if (ta === null) throw new Error('未找到批注 textarea')
  return ta
}

/** textarea 输入（native setter + input 事件；act 内派发） */
export function typeComment(host: HTMLDivElement, text: string): void {
  const el = queryTextarea(host)
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
  act(() => {
    setter?.call(el, text)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

/** textarea Ctrl+Z / Ctrl+Shift+Z（AnnotationEditorTextarea→matchTextLayerKey 识别路径） */
export function textUndoKey(host: HTMLDivElement, shift: boolean): void {
  act(() => {
    queryTextarea(host).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey: shift, bubbles: true })
    )
  })
}

/** textarea blur（React onBlur→控制器 blur→写端收口＋onSessionEnd 结束合并会话） */
export function blurComment(host: HTMLDivElement): void {
  act(() => {
    queryTextarea(host).dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
  })
}

/** 空闲窗推进（单元提交＋写链落库；act 内） */
export async function advanceIdle(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

/** 微任务/零时钟冲刷（回执结算与排队派发收进 act——消 act 外更新） */
export async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0)
  })
}
