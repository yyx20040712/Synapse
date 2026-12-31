// @vitest-environment jsdom
/**
 * [F-UIRES-03 C3·RR1-A] 「去文献库」回库范围与钮文案单测（always-active 裸
 * describe——K3）。锁三面（原三格义务逐格保留；[T6.1-B 迁移] 见各格内注）：
 * ①主图是实际文件夹。只有已核实的 installActiveContext 可以改变范围，
 *   setQuery 不能借筛选改到另一夹。主图、普通夹和主题节点从真实侧板回库的
 *   选中、广播顺序及列表请求由 active-folder-return.test.tsx 验证。
 * ②操作行钮 title 哨兵（[B5①] 迁移面沿承）：原 MAIN_GRAPH_ID 常量判「全库
 *   降级」双文案随未归夹承诺退役——两节点统一「所在夹定位」文案；负锚=不再
 *   出现「未归文件夹/全库视图」承诺。
 * ③非主夹偏移归零：消费面=已核换装（installActiveContext——真实 resolve 回执
 *   沿 offset:0），经 verifyCurrentFolder 实夹观察。
 * 变异红证在档（rr1a-mutation-{page,card}.raw）：Page 分支反转/Card 判错字面
 * 量两变异各红→cp 备份还原 diff 空（原实现时代证据；现实现分支已删，哨兵判
 * 随 title 单文案迁移）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  MAIN, flush, host, mount, ok, setFoldersNow, stubApi, teardownLineageWorld,
  unmount, verifyCurrentFolder
} from './lineage-folder-scope-world'

import type { LineageNode } from '../../../src/shared/models/lineage'
import { MAIN_GRAPH_ID } from '../../../src/shared/models/lineage'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import {
  createWorkspaceStoreInitialState,
  useWorkspaceStore
} from '../../../src/renderer/features/workspaces/workspace.store'
import { LineageSidePanel } from '../../../src/renderer/features/lineage/LineageSidePanel'

const folderNode = (id: string, folderId: string): LineageNode => ({
  id, paperId: `paper-${id}`, title: `节点${id}`, year: 2020, x: null, y: null,
  month: 5, slot: 0, folderId, createdAt: 't', updatedAt: 't'
})

beforeEach(() => {
  vi.clearAllMocks()
  useWorkspaceStore.setState(createWorkspaceStoreInitialState())
})

afterEach(async () => {
  await teardownLineageWorld()
})

describe('F-UIRES-03 C3·RR1-A「去文献库」回库范围与钮文案', () => {
  it('主图：已核主图=真实文件夹范围（非全库）；setQuery 拒绝范围改签；回库后发面经选夹链（active-folder-return 承接）', async () => {
    // 主图回库要实夹：C 经真实 resolve 回执安装（局部桥显式实夹——非默认核成）
    await verifyCurrentFolder(MAIN_GRAPH_ID)
    // 已核 C 派生 query.folderScope=主图精确真实 ID（精确夹过滤恒在，无全库降级）
    expect(useLibraryStore.getState().query.folderScope).toEqual({ kind: 'folder', folderId: MAIN_GRAPH_ID })
    useLibraryStore.getState().setQuery({ folderScope: { kind: 'folder', folderId: 'e2e-folder' } })
    expect(useLibraryStore.getState().query.folderScope).toEqual({ kind: 'folder', folderId: MAIN_GRAPH_ID })
  })

  it('真夹：已核换装落精确夹范围、非主夹偏移归零（回库消费面）', async () => {
    // 偏移归零的消费面（原 setQuery offset:0 链退役）：已核换装沿——实夹 e2e-folder
    // 经真实 resolve 回执 installActiveContext（原子同批：folderScope 换签+offset:0）
    setFoldersNow([
      { id: MAIN, name: '主图', position: 0, paperCount: 0 },
      { id: 'e2e-folder', name: 'E2E 夹', position: 1, paperCount: 0 }
    ])
    await verifyCurrentFolder('e2e-folder')
    expect(useLibraryStore.getState().query.folderScope).toEqual({ kind: 'folder', folderId: 'e2e-folder' })
    expect(useLibraryStore.getState().query.offset).toBe(0)
  })

  it('操作行钮 title 哨兵（MAIN_GRAPH_ID 常量判的双文案随未归夹承诺退役）——两节点统一所在夹定位文案；无全库承诺', async () => {
    // SidePanel 三节取数通道预置（title 面同步渲染——预置防未决拒绝噪声）
    stubApi.ai_sensor.listByPaper.mockResolvedValue(ok([]))
    stubApi.notes.get.mockResolvedValue(ok(null))
    stubApi.reader.listAnnotations.mockResolvedValue(ok([]))
    const btnTitle = (): string => {
      const el = host?.querySelector('[data-testid="card-goto-library"]')
      if (!(el instanceof HTMLElement)) throw new Error('去文献库钮未渲染（操作行）')
      return el.title
    }
    await mount(<LineageSidePanel node={folderNode('A', 'e2e-folder')} onJumpToPaper={() => undefined} />)
    await flush()
    expect(btnTitle(), '真夹节点=所在夹文案').toBe('在文献库打开所在文件夹并定位')
    await unmount()
    await mount(<LineageSidePanel node={folderNode('U', MAIN_GRAPH_ID)} onJumpToPaper={() => undefined} />)
    await flush()
    expect(btnTitle(), '主图节点=所在夹定位（主图=真实文件夹，无全库降级承诺）').toBe('在文献库打开所在文件夹并定位')
    // 负例锚：全库承诺文案退役（在场即红）
    expect(btnTitle()).not.toContain('全库')
    expect(btnTitle()).not.toContain('未归')
  })
})
