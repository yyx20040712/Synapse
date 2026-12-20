/**
 * [T6.3] 导入/快照主端来源复核的通道装配：对话框、读卷等待前 beginImport 固定
 * 已安装原来源；有效回执/读卷后复核才进服务；取消零复核零写；复核失败不落一物。
 * 导出/进度/后台通道不经来源复核。
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { createImportIpc } from '../../../src/main/ipc/import_'
import { createSnapshotIpc } from '../../../src/main/ipc/snapshot'
import { makeIpcDeps } from '../../utils/ipc-deps'

const emptyResult = { imported: [], duplicates: [], failed: [] }

/** 明示端口桩：beginImport 记录捕获目标，闭包记录复核次数，可注入复核失败 */
function scopeStub(fail = false) {
  const recheck = vi.fn(() => {
    if (fail) throw new Error('来源已切换')
  })
  const beginImport = vi.fn(() => recheck)
  return { beginImport, recheck }
}

it('fromDialog：挑件前固定原 C（携落点）→回执后复核→两参委托 importFiles', async () => {
  const { beginImport, recheck } = scopeStub()
  const importFiles = vi.fn(async () => ({ imported: [{ id: 'p' }], duplicates: [], failed: [] }))
  const ipc = createImportIpc(
    makeIpcDeps({
      services: { import_: { importFiles, importFolder: vi.fn() } as never, beginImport },
      dialogs: { pickPdfFiles: async () => ['E:/a.pdf'] }
    })
  )
  await ipc.fromDialog({ targetFolderId: 'f-tgt' })
  expect(beginImport).toHaveBeenCalledWith('f-tgt')
  expect(recheck).toHaveBeenCalledTimes(1)
  expect(importFiles).toHaveBeenCalledWith(['E:/a.pdf'], 'f-tgt')
})

it('fromDialog：取消零复核零导入；复核失败原样上抛且不进 importFiles', async () => {
  const cancelled = scopeStub()
  const importFiles = vi.fn(async () => emptyResult)
  const cancelIpc = createImportIpc(
    makeIpcDeps({
      services: { import_: { importFiles, importFolder: vi.fn() } as never, beginImport: cancelled.beginImport },
      dialogs: { pickPdfFiles: async () => null }
    })
  )
  await expect(cancelIpc.fromDialog({ targetFolderId: 'f-tgt' })).resolves.toEqual(emptyResult)
  expect(cancelled.recheck).not.toHaveBeenCalled()
  expect(importFiles).not.toHaveBeenCalled()

  const { beginImport, recheck } = scopeStub(true)
  const boomIpc = createImportIpc(
    makeIpcDeps({
      services: { import_: { importFiles, importFolder: vi.fn() } as never, beginImport },
      dialogs: { pickPdfFiles: async () => ['E:/a.pdf'] }
    })
  )
  await expect(boomIpc.fromDialog({ targetFolderId: 'f-tgt' })).rejects.toThrow('来源已切换')
  expect(recheck).toHaveBeenCalledTimes(1)
  expect(importFiles).not.toHaveBeenCalled()
})

it('fromFolder：目录回执后复核→两参委托 importFolder；取消零复核', async () => {
  const { beginImport, recheck } = scopeStub()
  const importFolder = vi.fn(async () => emptyResult)
  const ipc = createImportIpc(
    makeIpcDeps({
      services: { import_: { importFiles: vi.fn(), importFolder } as never, beginImport },
      dialogs: { pickFolder: async () => 'E:/论文' }
    })
  )
  await ipc.fromFolder({ targetFolderId: '__main__' })
  expect(beginImport).toHaveBeenCalledWith('__main__')
  expect(recheck).toHaveBeenCalledTimes(1)
  expect(importFolder).toHaveBeenCalledWith('E:/论文', '__main__')

  const cancelled = scopeStub()
  const cancelIpc = createImportIpc(
    makeIpcDeps({
      services: { import_: { importFiles: vi.fn(), importFolder } as never, beginImport: cancelled.beginImport },
      dialogs: { pickFolder: async () => null }
    })
  )
  await expect(cancelIpc.fromFolder({ targetFolderId: '__main__' })).resolves.toEqual(emptyResult)
  expect(cancelled.recheck).not.toHaveBeenCalled()
  expect(importFolder).toHaveBeenCalledTimes(1)
})

it('fromPaths：拖拽无对话框等待，直接两参委托（来源固定在服务入口）', async () => {
  const { beginImport } = scopeStub()
  const importFiles = vi.fn(async () => emptyResult)
  const ipc = createImportIpc(
    makeIpcDeps({ services: { import_: { importFiles, importFolder: vi.fn() } as never, beginImport } })
  )
  await ipc.fromPaths({ paths: ['E:/拖拽.pdf'], targetFolderId: 'f-drop' })
  expect(beginImport).not.toHaveBeenCalled()
  expect(importFiles).toHaveBeenCalledWith(['E:/拖拽.pdf'], 'f-drop')
})

it('importFromFile：选卷前固定原 C（无落点）→读卷后复核→importFromBuffer 收同字节', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'synapse-imp-scope-'))
  const target = join(dir, 'peer.synsnap')
  await writeFile(target, Buffer.from('u-scope-bytes'))
  const { beginImport, recheck } = scopeStub()
  const importFromBuffer = vi.fn(async () => ({ outcome: 'applied' }))
  const ipc = createSnapshotIpc(
    makeIpcDeps({
      services: { snapshotImport: { importFromBuffer } as never, beginImport },
      dialogs: { openFile: async () => target }
    })
  )
  await ipc.importFromFile({})
  expect(beginImport).toHaveBeenCalledWith()
  expect(recheck).toHaveBeenCalledTimes(1)
  expect(importFromBuffer).toHaveBeenCalledWith(Buffer.from('u-scope-bytes'))
  await rm(dir, { recursive: true, force: true })
})

it('importFromFile：取消/读失败零复核零导入；复核失败不进 importFromBuffer；导出面不经来源复核', async () => {
  const importer = { importFromBuffer: vi.fn(async () => ({ outcome: 'applied' })) }
  const mk = (stub: ReturnType<typeof scopeStub>, openFile: () => Promise<string | null>) =>
    createSnapshotIpc(
      makeIpcDeps({
        services: { snapshotImport: importer as never, beginImport: stub.beginImport },
        dialogs: { openFile }
      })
    )

  const cancelled = scopeStub()
  await expect(mk(cancelled, async () => null).importFromFile({})).rejects.toMatchObject({ code: 'CANCELLED' })
  expect(cancelled.recheck).not.toHaveBeenCalled()

  const unreadable = scopeStub()
  await expect(
    mk(unreadable, async () => '/synapse-imp-scope-missing/x.synsnap').importFromFile({})
  ).rejects.toMatchObject({ code: 'INVALID_REQUEST' })
  expect(unreadable.recheck).not.toHaveBeenCalled()

  const { beginImport, recheck } = scopeStub(true)
  await expect(
    mk({ beginImport, recheck }, async () => '/synapse-imp-scope-missing/x.synsnap').importFromFile({})
  ).rejects.toMatchObject({ code: 'INVALID_REQUEST' })

  const failScope = scopeStub(true)
  const realFile = await mkdtemp(join(tmpdir(), 'synapse-imp-scope-'))
  const target = join(realFile, 'peer.synsnap')
  await writeFile(target, Buffer.from('bytes'))
  await expect(mk(failScope, async () => target).importFromFile({})).rejects.toThrow('来源已切换')
  expect(importer.importFromBuffer).not.toHaveBeenCalled()

  // 导出面零变化：不调 beginImport、不拦取消（exportToFile 原编排保持）
  const exportScope = scopeStub()
  const snapshot = { exportToBuffer: vi.fn(async () => ({ bytes: Buffer.from('b'), snapshotSeq: 1, tableCounts: {} })), commitExport: vi.fn() }
  const exportIpc = createSnapshotIpc(
    makeIpcDeps({
      services: { snapshot: snapshot as never, beginImport: exportScope.beginImport },
      dialogs: { saveFile: async () => null }
    })
  )
  await expect(exportIpc.exportToFile({})).rejects.toMatchObject({ code: 'CANCELLED' })
  expect(exportScope.beginImport).not.toHaveBeenCalled()
  await rm(realFile, { recursive: true, force: true })
})
