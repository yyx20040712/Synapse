import { vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'
import { makeFolderBridge } from './folder-scope-fixture'
import { makeFolderWorkBridge } from './local-entry-fixture'

/** [T6.1 局部夹具] 已核装配 C 单源：folderContext 桥与 folderWork 事实桥同源
 *  （T6.2 真门据此严格实核来源工作——C 与实际装配冲突会在门内失败不静默放行） */
export const HOST_C = { workspaceId: 'w1', generation: 'host-gen', folderId: '__main__', folderEpoch: 0 }

export const stubApi = makeApiStub({
  lineage: { graph: vi.fn() },
  library: { list: vi.fn() },
  settings: { get: vi.fn(), set: vi.fn() },
  system: { setQuitDirty: vi.fn(), windowControl: vi.fn() },
  workspaces: {
    list: vi.fn(),
    switch: vi.fn(),
    // [T6.1 局部夹具] 具名 folderContext 桥桩（makeFolderBridge 单点）：ready
    // 只能由组合根真实核实链到达（首屏核前不预伪造）
    folderContext: vi.fn(makeFolderBridge(HOST_C)),
    // [T6.2 §6] folderWork 事实桥（local-entry-fixture 单点；缺省=严格洁净——
    // 真门查净才放行，自然洁净正例走实门）
    folderWork: vi.fn(makeFolderWorkBridge(HOST_C))
  },
  // [F-FOLDER-02·A/B→F-UIRES-01 批 A] FolderNav（文献库页）+图切换器（脉络页）文件夹域面
  folders: { list: vi.fn() },
  papers: { moveFolder: vi.fn() }
})
