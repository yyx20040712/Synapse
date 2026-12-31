/**
 * [T6.3] 导入服务的来源复核落点（服务级——通道装配另见 tests/unit/ipc/import-scope.test.ts）：
 * - 入口即用 deps.beginImport 固定已安装原来源与合法根落点（拖拽与对话框同一服务）；
 * - importFolder 在扫描等待后、建子夹集合前复核；importOne 在逐文件抽取等待后、
 *   写事务前复核；
 * - 复核失败整批中止：不折进 failed；已入库批次保留并照播双事件；gate 必释。
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { createImportService } from '../../../src/main/services/import_/import.service'
import { createFileStore } from '../../../src/main/services/import_/file-store'
import { createRepos } from '../../../src/main/db/repos'
import { createTestDb } from '../../utils/fixtures'
import { createTinyPdf, PDF_KNOWN_TEXT } from '../../utils/pdf-factory'

const dirs: string[] = []
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true })
})

class ScopeGone extends Error {}

interface ScopeProbe {
  begins: Array<string | undefined>
  counts: { rechecks: number }
  beginImport: (target?: string) => () => void
}

/** 明示来源复核桩：捕获记录目标，第 limit 次之后的复核抛 ScopeGone */
function scopeProbe(limit: number): ScopeProbe {
  const begins: Array<string | undefined> = []
  const counts = { rechecks: 0 }
  const beginImport = (target?: string) => {
    begins.push(target)
    return () => {
      counts.rechecks += 1
      if (counts.rechecks > limit) throw new ScopeGone('来源已切换')
    }
  }
  return { begins, counts, beginImport }
}

async function world(limit: number) {
  const db = createTestDb()
  const repos = createRepos(db)
  const target = repos.folders.create('目标夹')
  const dir = await mkdtemp(join(tmpdir(), 'imp-scope-'))
  dirs.push(dir)
  const a = join(dir, 'a.pdf')
  const b = join(dir, 'b.pdf')
  await writeFile(a, createTinyPdf())
  await writeFile(b, createTinyPdf(PDF_KNOWN_TEXT + '乙'))
  const gate = { enter: vi.fn(), exit: vi.fn(), deleteInFlight: () => false }
  const foldersChanged = vi.fn()
  const lineageChanged = vi.fn()
  const onImported = vi.fn()
  const progress: string[] = []
  const probe = scopeProbe(limit)
  const svc = createImportService({
    repos,
    fileStore: createFileStore(join(dir, 'managed')),
    gate,
    extractMeta: async () => ({ title: '', authors: [], year: null, doi: null, arxivId: null }),
    beginImport: probe.beginImport,
    sendFoldersChanged: foldersChanged,
    sendLineageChanged: lineageChanged,
    onImported,
    onProgress: (e) => progress.push(e.phase)
  })
  const paperCount = () => (db.prepare('SELECT COUNT(*) AS c FROM papers').get() as { c: number }).c
  return { svc, gate, foldersChanged, lineageChanged, onImported, progress, probe, paperCount, repos, a, b, target }
}

describe('导入服务的来源复核落点', () => {
  it('逐文件抽取后、写事务前复核：第二件复核失败整批中止，已入库批次保留并照播', async () => {
    const w = await world(1)
    await expect(w.svc.importFiles([w.a, w.b], w.target.id)).rejects.toBeInstanceOf(ScopeGone)
    // 首件已落库（批次保留），次件零写；错误不折进 failed
    expect(w.paperCount()).toBe(1)
    expect(w.repos.folders.findById(w.target.id)).not.toBeNull()
    // 已入库批次照播（行已在库——侧栏/图/图提取副作用一致），图提取建单含首件
    expect(w.foldersChanged).toHaveBeenCalledTimes(1)
    expect(w.lineageChanged).toHaveBeenCalledTimes(1)
    expect(w.onImported).toHaveBeenCalledTimes(1)
    expect(w.onImported.mock.calls[0]?.[0]).toHaveLength(1)
    // 进度无 done；gate 必释
    expect(w.progress).not.toContain('done')
    expect(w.gate.enter).toHaveBeenCalledTimes(1)
    expect(w.gate.exit).toHaveBeenCalledTimes(1)
    // 复核时点：入口捕获 + 逐文件各一次（第二件在写事务前被拦）
    expect(w.probe.counts.rechecks).toBe(2)
    expect(w.probe.begins).toEqual([w.target.id])
  })

  it('importFolder 扫描等待后、建子夹集合前复核：失败零集合零文献', async () => {
    const w = await world(0)
    const root = await mkdtemp(join(tmpdir(), 'imp-scope-dir-'))
    dirs.push(root)
    await mkdir(join(root, '子'), { recursive: true })
    await writeFile(join(root, '子', 'c.pdf'), createTinyPdf(PDF_KNOWN_TEXT + '丙'))
    await expect(w.svc.importFolder(root, w.target.id)).rejects.toBeInstanceOf(ScopeGone)
    // 建集合前已拦：零文献、零复核后续、gate 必释、零广播
    expect(w.paperCount()).toBe(0)
    expect(w.probe.counts.rechecks).toBe(1)
    expect(w.gate.exit).toHaveBeenCalledTimes(1)
    expect(w.foldersChanged).not.toHaveBeenCalled()
  })

  it('成功路径：入口捕获目标，逐文件复核后正常入库，done 进度到达', async () => {
    const w = await world(2)
    const result = await w.svc.importFiles([w.a, w.b], w.target.id)
    expect(result.imported).toHaveLength(2)
    expect(w.paperCount()).toBe(2)
    expect(w.progress.at(-1)).toBe('done')
    expect(w.probe.counts.rechecks).toBe(2)
    expect(w.probe.begins).toEqual([w.target.id])
    expect(w.gate.exit).toHaveBeenCalledTimes(1)
  })
})
