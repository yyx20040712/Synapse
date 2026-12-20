/**
 * [W10-F] 侧板片段重读测试夹具（扣交付读桩＋真实 service 新增口单源）。
 * DB/协调器桥桩单源=w4-isolation-fixture（live binding——repos/coordinator 随
 * setup 换绑后本件读面自动跟随）；本件只补：listAnnotations 扣交付读桩、B8 反向
 * 删传输桩、api 桩装配、真实 reader service 落库＋生产 addAnnotation 回显口、
 * 协调器业务记录取样（W10 规划 §6「共用脚手架拆件」口）。
 */
import { act } from 'react'
import { vi } from 'vitest'
import { repos, coordinator, generation } from './w4-isolation-fixture'
import { makeApiStub } from './api-client-mock'
import { createReaderService } from '../../src/main/services/reader.service'
import { useReaderStore } from '../../src/renderer/features/reader/state/reader.store'
import type { Annotation } from '../../src/shared/models/annotation'

export interface ReadHold { fail: boolean; release(): void }
const holdPlan: ReadHold[] = []

/** 每次消费一项（FIFO）——hold 期挂起，release 后以「调用时刻实读行」应答
 *  （fail=true 改抛传输失败）；无计划项零挂起。 */
export const listAnnotations = vi.fn(async (req: { paperId: string }) => {
  const data = repos.annotations.listByPaper(req.paperId)
  const plan = holdPlan.shift()
  if (plan !== undefined) {
    await new Promise<void>((resolve) => { plan.release = resolve })
    if (plan.fail) throw new Error('旧读传输失败')
  }
  return { ok: true as const, data }
})

/** B8 反向删的 IPC 传输桩（数据源=真实迁移 SQLite） */
export const deleteViaRepos = vi.fn(async (req: { annotationId: string }) => {
  repos.annotations.delete(req.annotationId)
  return { ok: true as const, data: { ok: true as const } }
})

export function setHoldPlan(holds: ReadonlyArray<ReadHold>): void {
  holdPlan.length = 0
  holdPlan.push(...holds)
}

/** 装配片段节读桩：组件走 mock 的 api 门面；readAuthorityRow（W9② no_change
 *  权威行通道）直读 window.api——同桩对齐。 */
export function installFragmentReadApi(): void {
  makeApiStub({ reader: { listAnnotations, deleteAnnotation: deleteViaRepos } })
  ;(window as unknown as Record<string, unknown>).api = { reader: { listAnnotations } }
}
export function uninstallFragmentReadApi(): void {
  delete (window as unknown as Record<string, unknown>).api
}

let readerService: ReturnType<typeof createReaderService>

/** 每测试重置：读桩计数清零＋按当前真实库重建 service（增量取样基准归零）。 */
export function resetFragmentProjectionFixture(): void {
  holdPlan.length = 0
  listAnnotations.mockClear()
  deleteViaRepos.mockClear()
  readerService = createReaderService({ repos, currentWorkspaceId: () => 'default' })
}

interface CreatePatch { page?: number; quoteText?: string; comment?: string; startOffset?: number; endOffset?: number }

/** 新增：实际 reader service 条件落库（expected 声明该条件身份缺行——T6.3 A2
 *  后服务面无条件写分支已退役）＋生产 store 回显口 addAnnotation（w10 探针同
 *  口径——不冒称点过真实菜单）。 */
export async function createViaReaderService(paperId: string, patch: CreatePatch = {}): Promise<Annotation> {
  let row!: Annotation
  await act(async () => {
    row = await readerService.saveAnnotation({
      paperId,
      annotation: {
        page: 0, kind: 'highlight', color: 'yellow', quoteText: '新增引文', prefixText: '前', suffixText: '后',
        startOffset: 0, endOffset: 3, rects: [{ page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.02 }], comment: '新评论', ...patch
      },
      expected: { workspaceId: 'default', paperId, annotationId: 'w10-proj-new', row: null }
    })
    useReaderStore.getState().addAnnotation(paperId, row)
  })
  return row
}

export const listCalls = (): number => listAnnotations.mock.calls.length
export const paperReads = (pid: string): number =>
  listAnnotations.mock.calls.filter(([req]) => (req as { paperId: string }).paperId === pid).length
export const pastCommands = (): number => coordinator.getSnapshot(generation).past.length
export const historyVersion = (): number => coordinator.getSnapshot(generation).version
/** reader 档写结果 {ok,row}；off 档 boolean（测试恒 reader 档——取 ok 字段） */
export const writeOk = (r: boolean | { ok: boolean }): boolean => (typeof r === 'boolean' ? r : r.ok)
