// @vitest-environment jsdom
/**
 * [回炉 W-B1·R-remap/R-B1b / 设计稿 §2.4「有在途必须为 saving」、§2.6 #34、§2.5 #10]
 * ghost remap 落库后的存活会话和解时点，与显式保存的 #10 记失败（会话终态 ①–④ 见
 * lineage-session-remap.test.ts）。
 * [Task 4／R23] 磁盘恢复副本读写退役：本件原有两格以恢复 owner 的 release 回执、
 * owner 转移与「多图未受保护」chip、恢复条呈现为主体，随功能退役。首格剥离
 * owner／release／chip／恢复条后余下的独立断言保留为下述首格：终态迁移后存活会话
 * 仅有和解读在途，读放行后位清、笔记可见。文件名沿用（可追溯的历史测试名）。
 * 读的回执时点由用例经主图 keyed 读闸显式指定。夹具=lineage-remap-test-fixture
 * （先工厂后被测模块）。always-active 裸 describe（K3）。
 */
import {
  CONFLICT_MESSAGE, DOOM, MAIN, cleanupRemapFixture, conflict, ghostStubs, mainSessions, node, noteIds, registry,
  resetRemapFixture, settle, state, stubApi
} from './lineage-remap-test-fixture'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getConflictState, resolveGhostFolderDecision } from '../../../src/renderer/features/lineage/conflictResolution'
import { defaultLineTypeNames, type FloatingNote } from '@shared/models/lineage'
import type { LineageGraphRes } from '../../../src/shared/ipc/schemas'

beforeEach(async () => {
  await resetRemapFixture()
})

afterEach(() => {
  cleanupRemapFixture()
})

describe('存活会话仅有和解读在途的时点；显式保存的 #10 记失败', () => {
  type Read = { ok: true; data: LineageGraphRes }
  /** 主图 keyed 读由用例扣住（返回放行句柄——回执时点显式指定）：死夹 upsert→CONFLICT·
   *  GHOST_FOLDER；主图 upsert→落库，主图权威读挂起到用例放行。 */
  async function gatedMainRead(): Promise<{ mainReads: Array<(v: Read) => void>; savedNote: () => FloatingNote | null }> {
    let saved: FloatingNote | null = null
    const mainReads: Array<(v: Read) => void> = []
    stubApi.lineage.upsertFloatingNote.mockImplementation(async (req: { folderId: string; id?: string }) => {
      if (req.folderId === DOOM) return conflict()
      saved = { id: req.id ?? 'n1', folderId: MAIN, x: 0, y: 0, content: '甲', createdAt: 't', updatedAt: 't' }
      return { ok: true as const, data: saved }
    })
    stubApi.lineage.graph.mockImplementation((req: { folderId: string }) =>
      req.folderId === MAIN
        ? new Promise((r) => mainReads.push(r))
        : Promise.resolve({ ok: true as const, data: { nodes: [node('A', req.folderId)], edges: [], lineTypeNames: defaultLineTypeNames(), floatingNotes: [] } })
    )
    state().setFolder(DOOM)
    await settle()
    state().addFloatingNote(0, 0, '甲')
    return { mainReads, savedNote: () => saved }
  }
  /** 触发 remap 并等到终态迁移完成（被矫正会话离场）；flush=X 的 save（挂起到存活会话和解落定） */
  async function remapNow(): Promise<{ flush: Promise<void> }> {
    const flush = state().save()
    await settle()
    expect(getConflictState().pending).toEqual({ folderId: DOOM })
    resolveGhostFolderDecision('remap-main-graph')
    await settle(30)
    expect(registry.entry(DOOM)).toBeUndefined() // 终态迁移已完成
    return { flush }
  }
  const mainGraph = (saved: FloatingNote | null): Read =>
    ({ ok: true, data: { nodes: [node('A')], edges: [], lineTypeNames: defaultLineTypeNames(), paperMetrics: {}, pubNos: {}, tagNames: {}, floatingNotes: saved ? [saved] : [] } })

  it('终态迁移后存活会话仅有和解读在途：主图读被扣期间 F=reconcile、Q=0；读放行后位清、笔记可见', async () => {
    const { mainReads, savedNote } = await gatedMainRead()
    const { flush } = await remapNow()
    const main = registry.entry(MAIN)!
    expect(state().folderId).toBe(MAIN) // 终态迁移把活动会话切到存活会话
    expect(main.data.inflight?.kind).toBe('reconcile') // 存活会话仅有和解读在途
    expect(main.data.queue).toHaveLength(0)
    expect(mainReads.length).toBeGreaterThan(0) // 前置：主图和解读已发出、回执未到
    await settle(30)
    expect(main.data.inflight?.kind).toBe('reconcile') // 判别时点：读未放行，存活会话仍仅有和解读在途（不自动落定）
    for (const read of mainReads) read(mainGraph(savedNote()))
    await flush
    expect(state().needsReload).toBe(false)
    expect(noteIds()).toEqual([savedNote()!.id])
  })

  it('显式保存路径：#10 本次 finalize 记失败于存活会话（failed 可重试、U 保留），二次显式保存才定稿', async () => {
    const { savedNote } = ghostStubs()
    state().setFolder(DOOM)
    await settle()
    state().addFloatingNote(0, 0, '甲')
    const first = state().saveActiveFolder()
    await settle()
    expect(getConflictState().pending).toEqual({ folderId: DOOM })
    resolveGhostFolderDecision('remap-main-graph')
    expect(await first).toBe(false) // 本次不定稿
    expect(state().folderId).toBe(MAIN)
    expect(mainSessions()).toHaveLength(1)
    expect(state().saveStatus).toBe('error') // 保存钮 failed 可点
    expect(state().lastWriteError).toBe(CONFLICT_MESSAGE)
    expect(state().inflight).toBeNull()
    expect(state().unfinalized).toBe(true) // U/历史不因本次显式保存清
    expect(state().needsReload).toBe(false) // 和解已完成
    expect(await state().saveActiveFolder()).toBe(true) // 和解完成后二次显式保存才定稿
    expect(state().saveStatus).toBe('clean')
    expect(state().lastWriteError).toBeNull()
    expect(state().unfinalized).toBe(false)
    expect(noteIds()).toEqual([savedNote()!.id])
  })
})
