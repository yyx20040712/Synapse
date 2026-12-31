// @vitest-environment node
/**
 * [T6.4 去重] 同一同步判定内已实读的夹与篇不再查库（工单 F-FOLDERFLOW-01）。
 *
 * 读工作与异夹选夹先核来源夹和可选目标夹/篇，随后工作事实查询的整栈归属核又读
 * 同一图夹或同一篇；队列执行的正逆向、和解与定稿在同一准入内由 requireCurrent
 * 实读来源夹，整栈归属核再读同一图夹。本件以真实协调器、范围服务与仓储的实读
 * 次数锁定去重结果：先行的核实把实读结果记入本次判定的局部实读表，同一同步段
 * 内随后的整栈归属核对同一实体取表。
 *
 * 同时锁定去重不得削弱的部分：来源核始终实读（表内旧记录不代替核实）；每次判定
 * 各建一张表（再次查询、admit 放行后重新实读并识别变化）；异夹与缺失照常拒绝；
 * 结算面另核篇归属。
 */
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { Repos } from '../../../src/main/db/repos'
import { createFolderReadTable } from '../../../src/main/services/history/folder-history-scope'
import type { TopicHistoryRequest, TopicHistoryUnit } from '../../../src/shared/history/topic-contract'
import { createPeerHistory, insertPeerHistory } from '../../utils/settled-history-fixture'
import { makeWorkHarness } from './folder-history-work-harness'
import { makeWriteHarness } from './folder-write-fixtures'

type Harness = ReturnType<typeof makeWorkHarness>

/** 读口实读记录：夹在场与篇归属各读了哪些 id（clear 后从零计） */
function trackReads(h: { repos: Repos }) {
  const folder = vi.spyOn(h.repos.folders, 'findById')
  const paper = vi.spyOn(h.repos.papers, 'folderIdOf')
  const ids = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.map(([id]) => id)
  onTestFinished(() => {
    folder.mockRestore()
    paper.mockRestore()
  })
  return {
    folder: () => ids(folder),
    paper: () => ids(paper),
    clear: () => {
      folder.mockClear()
      paper.mockClear()
    }
  }
}

/** 存量历史：另一会话经真实适配器结算后并入本会话栈（正式版本不开放跨夹写，异夹单元只由夹具构造） */
async function addPeerHistory(h: Harness, folderId: string, unit: TopicHistoryUnit): Promise<void> {
  const peer = createPeerHistory(h.repos, '甲', folderId)
  await peer.forward(unit, 'peer-instance')
  insertPeerHistory(h.coordinator, h.currentGeneration(), peer)
}

function graphUnit(folderId: string): TopicHistoryUnit {
  return {
    unitId: 'graph-1', domain: 'lineage', scopeId: [folderId], command: 'floating-note-add',
    forward: { kind: 'floating-note-add', workspaceId: '甲', folderId, noteId: 'note-1', content: '图', x: 0.1, y: 0.2 },
    inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
  }
}

/** 来源夹甲：一篇文献与本夹图历史；乙夹另有一篇。装好范围后返回。 */
async function setup() {
  const h = makeWorkHarness()
  onTestFinished(() => { h.db.close() })
  h.attach()
  const a = h.makeFolder('甲')
  const b = h.makeFolder('乙')
  h.insertPaper('p-a', a.id)
  h.insertPaper('p-b', b.id)
  const source = await h.select(await h.resolve('甲'), a.id)
  await addPeerHistory(h, a.id, graphUnit(a.id))
  return { h, a, b, source }
}

describe('读工作与异夹选夹：同一判定内来源夹、目标夹与篇只实读一次', () => {
  it('readWork：同夹目标不重读来源夹，目标篇与栈内篇同一行只查 1 次；异夹目标来源与目标各 1 次；再次查询重新实读并拒绝移夹', async () => {
    const { h, a, b, source } = await setup()
    const row = h.repos.annotations.insert('p-a', h.annotationInput('原文'))
    expect((await h.submitCommentSave(source, 'tab-a', 'p-a', row, '修改')).status).toBe('committed')
    const reads = trackReads(h)
    // 同夹目标带篇：来源夹与目标夹是同一行，目标篇与栈内篇是同一行
    await expect(h.readWork(source, { targetFolderId: a.id, paperId: 'p-a' })).resolves.toMatchObject({ hasHistory: true })
    expect(reads.folder()).toEqual([a.id])
    expect(reads.paper()).toEqual(['p-a'])
    // 异夹目标带篇：来源与目标各 1 次；目标篇 1 次，栈内本夹篇 1 次
    reads.clear()
    await h.readWork(source, { targetFolderId: b.id, paperId: 'p-b' })
    expect(reads.folder()).toEqual([a.id, b.id])
    expect(reads.paper()).toEqual(['p-b', 'p-a'])
    // 无目标：来源夹 1 次（整栈核取表）
    reads.clear()
    await h.readWork(source)
    expect(reads.folder()).toEqual([a.id])
    expect(reads.paper()).toEqual(['p-a'])
    // 每次查询各建一张表：两次查询之间篇已移夹，重新实读并拒绝，不沿用上次的归属
    h.repos.papers.setFolderId('p-a', b.id)
    reads.clear()
    await expect(h.readWork(source)).rejects.toMatchObject({ code: 'CONFLICT', message: '历史单元混入其他文件夹的篇' })
    expect(reads.paper()).toEqual(['p-a'])
  })

  it('来源仍有图历史：来源夹 1 次、目标夹 1 次，拒绝且不切夹；目标夹在两次选择之间被删后照常实读并拒绝', async () => {
    const { h, a, source } = await setup()
    const target = h.makeFolder('丙')
    const reads = trackReads(h)
    await expect(h.select(source, target.id))
      .rejects.toMatchObject({ code: 'CONFLICT', message: '来源文件夹仍有未完成工作，请先定稿或取消' })
    expect(reads.folder()).toEqual([a.id, target.id])
    await expect(h.resolve('甲')).resolves.toEqual(source)
    // 每次选择各建一张表：目标夹已删，第二次选择照常实读并拒绝
    h.repos.folders.remove(target.id)
    reads.clear()
    await expect(h.select(source, target.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(reads.folder()).toEqual([a.id, target.id])
    await expect(h.resolve('甲')).resolves.toEqual(source)
  })

  it('带篇定位：目标篇归属实读 1 次，栈内异夹篇按同一实读结果拒绝', async () => {
    const { h, a, b, source } = await setup()
    const rowB = h.repos.annotations.insert('p-b', h.annotationInput('乙'))
    await addPeerHistory(h, b.id, {
      unitId: 'peer-save', domain: 'reader', scopeId: ['p-b'], command: 'annotation-comment-save',
      forward: {
        kind: 'annotation-comment-save', workspaceId: '甲', paperId: 'p-b', annotationId: rowB.id,
        before: rowB, after: { ...rowB, comment: '乙改' }
      },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    })
    const reads = trackReads(h)
    await expect(h.select(source, b.id, 'p-b'))
      .rejects.toMatchObject({ code: 'CONFLICT', message: '历史单元混入其他文件夹的篇' })
    expect(reads.folder()).toEqual([a.id, b.id])
    expect(reads.paper()).toEqual(['p-b'])
    await expect(h.resolve('甲')).resolves.toEqual(source)
  })
})

describe('正逆向实际准入、和解门与定稿队列执行：同一准入内来源夹只实读一次', () => {
  it('正向与逆向：入口 1 次，任务起步/admit 放行后/事务准入各 1 次（整栈核取表）；篇归属每次准入 1 次，结算面另核', async () => {
    const { h, a, source } = await setup()
    const row = h.repos.annotations.insert('p-a', h.annotationInput('原文'))
    const reads = trackReads(h)
    const saved = await h.submitCommentSave(source, 'tab-a', 'p-a', row, '修改')
    expect(saved.status).toBe('committed')
    expect(reads.folder()).toEqual([a.id, a.id, a.id, a.id])
    expect(reads.paper()).toEqual(['p-a', 'p-a', 'p-a', 'p-a'])
    reads.clear()
    const undone = await h.coordinator.submit(h.currentGeneration(), {
      requestId: 2, direction: 'undo', expectedUnitId: saved.settledUnit!.unitId,
      expectedHistoryVersion: saved.committedVersion!, originInstance: 'tab-a', source
    })
    expect(undone.status).toBe('committed')
    expect(reads.folder()).toEqual([a.id, a.id, a.id, a.id])
    expect(reads.paper()).toEqual(['p-a', 'p-a', 'p-a', 'p-a'])
  })

  it('和解门与定稿：入口与队列执行各实读 1 次来源夹', async () => {
    const { h, a, source } = await setup()
    const row = h.repos.annotations.insert('p-a', h.annotationInput('原文'))
    const saved = await h.submitCommentSave(source, 'tab-a', 'p-a', row, '修改')
    const reads = trackReads(h)
    const removed = await h.submitReconcile(source, 'tab-a', 'p-a', {
      annotationId: row.id, relatedUnitId: saved.settledUnit!.unitId, source: 'local-undo',
      actualEndRow: h.repos.annotations.update({ ...row, comment: '原文' })!, expectedHistoryVersion: 1
    })
    expect(removed.reconcile?.outcome).toBe('removed')
    expect(reads.folder()).toEqual([a.id, a.id])
    reads.clear()
    const requestId = 3
    expect(h.coordinator.acknowledgeThrough(h.currentGeneration(), requestId - 1)).toBe(true)
    const version = h.coordinator.getSnapshot(h.currentGeneration()).version
    const finalized = await h.coordinator.submit(h.currentGeneration(), {
      requestId, source, finalize: { kind: 'finalize-folder', expectedHistoryVersion: version }
    })
    expect(finalized).toMatchObject({ status: 'committed', committedVersion: version + 1 })
    expect(reads.folder()).toEqual([a.id, a.id])
    expect(h.coordinator.getSnapshot(h.currentGeneration())).toMatchObject({ past: [], future: [] })
  })
})

describe('局部实读表不跨判定沿用，也不代替来源核实', () => {
  it('admit 挂起期间移夹：放行后的准入重新实读并拒绝，零业务写', async () => {
    const h = makeWriteHarness()
    onTestFinished(() => { h.db.close() })
    const a = h.makeFolder('甲')
    const b = h.makeFolder('乙')
    h.insertPaper('p-a', a.id)
    h.attach()
    await h.install(a.id)
    const row = h.annotationRow('p-a', '原文')
    const reads = trackReads(h)
    const pending = h.submitCommentSave('p-a', row, '修改')
    const requestId = (h.last.request as TopicHistoryRequest).requestId
    h.gate.hold(requestId)
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    // 入口与任务起步准入已过：来源夹各实读 1 次，声明单元篇归属 1 次；任务挂在 admit
    expect(reads.folder()).toEqual([a.id, a.id])
    expect(reads.paper()).toEqual(['p-a'])
    h.movePaper('p-a', b.id)
    reads.clear()
    h.gate.release(requestId)
    await expect(pending).resolves.toMatchObject({ status: 'rejected', reason: 'source-scope-conflict' })
    // admit 放行后的准入是新的判定：来源夹与移夹后的篇归属重新实读，不沿用任务起步的表
    expect(reads.folder()).toEqual([a.id])
    expect(reads.paper()).toEqual(['p-a'])
    expect(h.repos.annotations.findById(row.id)?.comment).toBe('原文')
    expect(h.coordinator.getSnapshot(h.gen())).toMatchObject({ version: 0, past: [], future: [] })
  })

  it('来源核始终实读：表内旧记录不代替来源夹核实，结果以本次实读为准', async () => {
    const h = makeWorkHarness()
    onTestFinished(() => { h.db.close() })
    h.attach()
    const empty = h.makeFolder('空夹')
    const source = await h.select(await h.resolve('甲'), empty.id)
    const table = createFolderReadTable()
    h.scope.requireCurrent(source, table)
    expect(table.folder.get(empty.id)?.id).toBe(empty.id)
    // 来源夹此后缺席：同一张表记着在场，来源核仍实读并拒绝，表内结果更新为缺席
    h.repos.folders.remove(empty.id)
    expect(() => h.scope.requireCurrent(source, table)).toThrow(expect.objectContaining({ code: 'NOT_FOUND' }))
    expect(table.folder.get(empty.id)).toBeNull()
    await expect(h.readWork(source)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})
