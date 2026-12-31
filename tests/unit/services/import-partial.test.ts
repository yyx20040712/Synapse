/**
 * [F-FOLDERFLOW-01] 目录导入时，实际写入的子夹与发起导入的原空夹不同。
 * 对端快照删除原空夹后，ActiveFolderScope 必须在下一篇写入前拒绝继续。
 * 只统计已提交的文献，保留原拒因、刷新通知和图表提取任务，不发送 done。
 * 用两个内存库预制删除卷；在抽取回调外核实卷已应用，避免异常被当作单篇失败。
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, onTestFinished, vi } from 'vitest'
import { IMPORT_PARTIAL, toAppError } from '../../../src/shared/app-error'
import { MAIN_GRAPH_ID } from '../../../src/shared/models/lineage'
import type { SnapshotImportRes } from '../../../src/shared/ipc/schemas'
import { createImportService } from '../../../src/main/services/import_/import.service'
import { createFileStore } from '../../../src/main/services/import_/file-store'
import { DomainError } from '../../../src/main/services/shared/domain-error'
import { createActiveFolderScope } from '../../../src/main/services/history/active-folder-scope'
import { createFolderWriteAccess } from '../../../src/main/services/folder-write-access'
import { exportVol, importVol, makeSnapshotSide, pair } from '../../utils/snapshot-lineage-sides'
import { createTinyPdf, PDF_KNOWN_TEXT } from '../../utils/pdf-factory'

const WS = 'ws-partial'
const GEN = 'gen-partial'
const OWNER_LIVE = '6a7b8c9d-0e1f-4a2b-9c3d-4e5f6a7b8c9d'
const OWNER_PEER = '7b8c9d0e-1f2a-4b3c-8d4e-5f6a7b8c9d0e'
const SOURCE_GONE = '来源夹已不存在，请重新核实当前夹'

const dirs: string[] = []
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true })
})

/** 复核探针：闭包前 limit 次放行，其后抛 given（拒因门负例装配——beginImport
 *  返回逐件复核闭包，与生产 FolderWriteAccess.beginImport 同形） */
function probeBeginImport(limit: number, given: unknown): (target?: string) => () => void {
  let calls = 0
  return () => () => {
    calls += 1
    if (calls > limit) throw given
  }
}

async function world(opts: {
  /** 第 n 次 extractMeta 调用时灌入预制的对端删夹卷（0=不造卷不删） */
  deleteAtExtractCall: number
  /** 覆盖 beginImport（拒因门负例用探针；缺省=生产 FolderWriteAccess 装配） */
  beginImport?: (target?: string) => () => void
}) {
  const live = makeSnapshotSide(OWNER_LIVE)
  const peer = makeSnapshotSide(OWNER_PEER)
  pair(peer, live)
  pair(live, peer)
  onTestFinished(() => {
    live.db.close()
    peer.db.close()
  })
  const repos = live.repos
  const empty = repos.folders.create('原空夹')
  const scope = createActiveFolderScope({
    currentWorkspaceId: () => WS,
    boundWorkspaceId: () => WS,
    generation: () => GEN,
    isGenerationActive: () => true,
    isAssembled: () => true,
    findFolder: (id) => repos.folders.findById(id),
    folderIdOfPaper: (id) => repos.papers.folderIdOf(id),
    readFolderHistory: () => ({ version: 0, hasHistory: false, hasRecoverableRemount: false, hasInFlight: false })
  })
  const access = createFolderWriteAccess(scope, repos)
  // 首装落主图，再 select 换到原空夹（生产 resolve/select 同型）
  const main = await scope.handle({ kind: 'resolve', workspaceId: WS })
  expect(main.folderId).toBe(MAIN_GRAPH_ID)
  await scope.handle({ kind: 'select', expected: main, targetFolderId: empty.id })
  // 开始导入前：同步镜像 live→peer，对端删原空夹落删事件并造卷（设置页手动快照
  // 同型——collections 删事件属 NO_UPDATED_AT 无条件删）。显式核镜像 applied 非
  // noop、原空夹两侧确在——不把前置核验留进抽取窗（异常会被流水线折叠）
  let peerVolume: Buffer | null = null
  if (opts.deleteAtExtractCall > 0) {
    const mirror = importVol(peer, exportVol(live))
    expect(mirror.outcome).toBe('applied')
    expect(mirror.noop).toBeUndefined()
    expect(repos.folders.findById(empty.id)).not.toBeNull()
    expect(peer.repos.folders.findById(empty.id)).not.toBeNull()
    peer.db.prepare('DELETE FROM collections WHERE id = ?').run(empty.id)
    peerVolume = exportVol(peer)
  }
  // 源目录只有一级子目录；甲乙两件新件 + 甲的重复件（数量=新提交，重复不计）
  const dir = await mkdtemp(join(tmpdir(), 'imp-partial-'))
  dirs.push(dir)
  await mkdir(join(dir, '子'))
  const a = join(dir, '子', 'a.pdf')
  const b = join(dir, '子', 'b.pdf')
  await writeFile(a, createTinyPdf(PDF_KNOWN_TEXT + '甲'))
  await writeFile(join(dir, '子', 'a-again.pdf'), createTinyPdf(PDF_KNOWN_TEXT + '甲'))
  await writeFile(b, createTinyPdf(PDF_KNOWN_TEXT + '乙'))
  const gate = { enter: vi.fn(), exit: vi.fn(), deleteInFlight: () => false }
  const foldersChanged = vi.fn()
  const lineageChanged = vi.fn()
  const onImported = vi.fn()
  const progress: Array<{ phase: string; fileName: string }> = []
  let extracts = 0
  let peerVolRes: SnapshotImportRes | null = null
  const svc = createImportService({
    repos,
    fileStore: createFileStore(join(dir, 'managed')),
    gate,
    extractMeta: async () => {
      extracts += 1
      // 抽取窗内仅灌入已制成的配对卷；其 applied/非 noop/实际删除在抽取外核验
      if (extracts === opts.deleteAtExtractCall && peerVolume !== null) {
        peerVolRes = importVol(live, peerVolume)
      }
      return { title: '', authors: [], year: null, doi: null, arxivId: null }
    },
    beginImport: opts.beginImport ?? access.beginImport,
    sendFoldersChanged: foldersChanged,
    sendLineageChanged: lineageChanged,
    onImported,
    onProgress: (e) => progress.push({ phase: e.phase, fileName: e.fileName })
  })
  const db = live.db
  return {
    svc,
    dir,
    a,
    b,
    emptyId: empty.id,
    gate,
    foldersChanged,
    lineageChanged,
    onImported,
    progress,
    /** 抽取窗内灌卷的回执（0=未灌） */
    volume: (): SnapshotImportRes | null => peerVolRes,
    paperCount: () => (db.prepare('SELECT COUNT(*) AS c FROM papers').get() as { c: number }).c,
    paperRow: () =>
      db.prepare('SELECT id, title, folder_id FROM papers').get() as {
        id: string
        title: string
        folder_id: string
      },
    folderExists: (id: string) => repos.folders.findById(id) !== null,
    subfolderId: () =>
      ((db.prepare('SELECT id FROM collections WHERE name = ?').get('子') as { id: string } | undefined)?.id ?? null)
  }
}

describe('导入中止的 IMPORT_PARTIAL 拒因', () => {
  it('首篇落子夹后原空夹被合法删除：次件写前复核中止，IMPORT_PARTIAL 交回且首件保留', async () => {
    const w = await world({ deleteAtExtractCall: 2 })
    const e = await w.svc.importFolder(w.dir, w.emptyId).catch((err: unknown) => err)
    expect(e).toBeInstanceOf(Error)
    const app = toAppError(e)
    // 原码 + IMPORT_PARTIAL 拒因 + 原拒文全量（含已导入数与核实/重试提示）；
    // 重复件不计——三件计划仍只 1 篇新提交
    expect(app.code).toBe('NOT_FOUND')
    expect(app.reason).toBe(IMPORT_PARTIAL)
    expect(app.message).toBe(`导入已中止，已导入 1 篇。${SOURCE_GONE}`)
    // 配对卷面（抽取外核验）：灌卷 applied 非 noop 且实际删除原空夹
    const vol = w.volume()
    expect(vol?.outcome).toBe('applied')
    expect(vol?.noop).toBeUndefined()
    expect(vol?.stats?.deleted ?? 0).toBeGreaterThanOrEqual(1)
    expect(w.folderExists(w.emptyId)).toBe(false)
    // 首件保留（首件=首条 copying 进度揭示的真实文件名——readdir 序不可恃）且落子夹
    expect(w.paperCount()).toBe(1)
    const row = w.paperRow()
    const firstCopying = w.progress.find((p) => p.phase === 'copying')
    expect(firstCopying).toBeDefined()
    expect(row.title).toBe((firstCopying?.fileName ?? '').replace(/\.pdf$/i, ''))
    expect(row.folder_id).toBe(w.subfolderId())
    // 一次双播 + 按 ID 提取建单一次（首件 id）
    expect(w.foldersChanged).toHaveBeenCalledTimes(1)
    expect(w.lineageChanged).toHaveBeenCalledTimes(1)
    expect(w.onImported).toHaveBeenCalledTimes(1)
    expect(w.onImported.mock.calls[0]?.[0]).toEqual([row.id])
    // 中止无 done；gate 必释（解忙）
    expect(w.progress.map((p) => p.phase)).not.toContain('done')
    expect(w.gate.enter).toHaveBeenCalledTimes(1)
    expect(w.gate.exit).toHaveBeenCalledTimes(1)
  })

  it('零新增时中止原样交回：原码原拒文，无 IMPORT_PARTIAL 键且零双播零建单', async () => {
    const w = await world({ deleteAtExtractCall: 1 })
    const e = await w.svc.importFolder(w.dir, w.emptyId).catch((err: unknown) => err)
    const app = toAppError(e)
    expect(app.code).toBe('NOT_FOUND')
    expect(app.message).toBe(SOURCE_GONE)
    expect('reason' in app).toBe(false)
    // 卷面：删除确已发生（applied 非 noop）——零新增语义不受其影响
    const vol = w.volume()
    expect(vol?.outcome).toBe('applied')
    expect(vol?.noop).toBeUndefined()
    expect(vol?.stats?.deleted ?? 0).toBeGreaterThanOrEqual(1)
    expect(w.folderExists(w.emptyId)).toBe(false)
    expect(w.paperCount()).toBe(0)
    expect(w.foldersChanged).not.toHaveBeenCalled()
    expect(w.onImported).not.toHaveBeenCalled()
    expect(w.progress.map((p) => p.phase)).not.toContain('done')
    expect(w.gate.exit).toHaveBeenCalledTimes(1)
  })

  it('带原拒因的域错误中止不改编：reason 原样透传，不折 IMPORT_PARTIAL', async () => {
    const w = await world({
      deleteAtExtractCall: 0,
      beginImport: probeBeginImport(1, new DomainError('CONFLICT', '悬浮笔记目标文件夹已删', 'GHOST_FOLDER'))
    })
    const e = await w.svc.importFiles([w.a, w.b], w.emptyId).catch((err: unknown) => err)
    const app = toAppError(e)
    expect(app.code).toBe('CONFLICT')
    expect(app.reason).toBe('GHOST_FOLDER')
    expect(app.message).toBe('悬浮笔记目标文件夹已删')
  })

  it('非域异常中止不改编：原样上抛不当来源错误', async () => {
    const w = await world({
      deleteAtExtractCall: 0,
      beginImport: probeBeginImport(1, new Error('boom'))
    })
    const e = await w.svc.importFiles([w.a, w.b], w.emptyId).catch((err: unknown) => err)
    expect(e).toBeInstanceOf(Error)
    expect((e as Error).message).toBe('boom')
  })
})
