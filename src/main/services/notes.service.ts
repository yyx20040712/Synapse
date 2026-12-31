/**
 * [SR-SVC-10] notes.service —— 笔记用例（工单：done / weak）
 *
 * ── 行为层 ──
 * - get：repos.notes.findByPaper（null 合法=尚无笔记）
 * - save：一律条件写（[INV-196 · T6.3 批次 A1] expected 严格必携——IPC 面省略/
 *   无效拒 INVALID_REQUEST，服务面由 requireValidNoteExpectation 显式
 *   CONFLICT/HISTORY_INVALID），经 guardNoteUpsert 事务内核对端态后才
 *   repos.notes.upsert；缺篇=CONFLICT/HISTORY_PAPER_MISSING（旧无条件分支的
 *   NOT_FOUND 随分支退役）
 * - 无独立删除（V02a）：总评只经 save 修改或以空正文清空，记录保留原 ID
 *
 * ── 接口层 ──
 * - export function createNotesService(deps: { repos: Repos }): ApiHandlers['notes']
 *
 * ── 架构层 ──
 * - 薄层；只依赖 repos 桶（禁止 import db/connection，ESLint 强制）
 * - 缺篇拒因 CONFLICT/HISTORY_PAPER_MISSING 由 reader-write-guard 的
 *   requirePaper 发射（本层不再自带 papers.findById 检查）
 *
 * ── 生命周期层 ──
 * - 不做：多篇笔记/双链
 *
 * ── 文化层 ──
 * - 测试：tests/unit/services/notes.service.test.ts（已锁定，repos 桩）
 */
import type { ApiHandlers } from '../../shared/ipc/api-surface'
import type { ReaderConditionalWriteDeps } from './reader-write-guard'
import { guardNoteUpsert, requireValidNoteExpectation } from './reader-write-guard'

export function createNotesService(deps: ReaderConditionalWriteDeps): ApiHandlers['notes'] {
  const { notes } = deps.repos

  return {
    async get(req) {
      return notes.findByPaper(req.paperId)
    },

    async save(req) {
      requireValidNoteExpectation(req.expected)
      return guardNoteUpsert(deps, req.expected, req.paperId, () => notes.upsert(req))
    }
  }
}
