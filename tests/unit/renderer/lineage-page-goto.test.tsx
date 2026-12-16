// @vitest-environment jsdom
/**
 * [F-UIRES-03 C3·RR1-A] 「去文献库」编排分支单测（always-active 裸 describe
 * ——K3）。锁三面（原三格义务逐格保留；[T6.1-B 迁移] 见各格内注）：
 * ①分支计划（gotoLibraryPlan——LineagePage 消费单源）：主图=真实文件夹
 *   （MAIN_GRAPH_ID 常量），folderScope 恒为精确夹过滤 {kind:'folder',
 *   folderId}——「未归夹→undefined 全库视图降级」旧哨兵分支随隐式全库回退
 *   退役删除（负例锚保留：plan/查询出现 undefined 全库承诺即红）；paperId
 *   透传（string=带篇定位；null=主题节点）。原「plan→setQuery 直写范围→
 *   selectPaper→requestOpenLibrary 手发事件」消费链随 setQuery 剥除
 *   folderScope 退役：范围改签唯一通道=已核 select 的 installActiveContext
 *   （本格改锁 setQuery 拒绝范围改签的负例）；真实按钮→OPEN_LIBRARY_EVENT
 *   监听核 query/选中/后发一次的等强对照=active-folder-return.test.tsx
 *   （主图与真夹两向在案——本件不重演副作用）。
 * ②操作行钮 title 哨兵（[B5①] 迁移面沿承）：原 MAIN_GRAPH_ID 常量判「全库
 *   降级」双文案随未归夹承诺退役——两节点统一「所在夹定位」文案；负锚=不再
 *   出现「未归文件夹/全库视图」承诺。
 * ③非主夹偏移归零：消费面=已核换装（installActiveContext——真实 resolve
 *   回执沿 offset:0），经 verifyCurrentFolder 实夹观察。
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
import { gotoLibraryPlan } from '../../../src/renderer/features/lineage/goto-library-plan'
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

describe('F-UIRES-03 C3·RR1-A「去文献库」编排分支（gotoLibraryPlan 单源）', () => {
  it('主图分支：主图=真实文件夹（plan 精确 MAIN_GRAPH_ID，全库降级哨兵退役）；setQuery 拒绝范围改签；后发面经选夹链（active-folder-return 承接）', async () => {
    // 主图回库要实夹：C 经真实 resolve 回执安装（局部桥显式实夹——非默认核成）
    await verifyCurrentFolder(MAIN_GRAPH_ID)
    // 前提锁：已核 C 派生 query.folderScope=主图精确真实 ID（精确夹过滤恒在）
    expect(useLibraryStore.getState().query.folderScope).toEqual({ kind: 'folder', folderId: MAIN_GRAPH_ID })
    const plan = gotoLibraryPlan('paper-U', MAIN_GRAPH_ID)
    // 负例锚（原 __main__ 哨兵分支退役）：folderScope 不得再出现 undefined 全库降级
    expect(plan.folderScope).toEqual({ kind: 'folder', folderId: MAIN_GRAPH_ID })
    expect(plan.folderScope).not.toBeUndefined()
    expect(plan.paperId).toBe('paper-U')
    // 原消费链手发面退役：setQuery 剥除 folderScope 补丁——范围改签唯一通道=
    // 已核 select 的 installActiveContext（借道绕过即红）
    useLibraryStore.getState().setQuery({ folderScope: plan.folderScope })
    expect(useLibraryStore.getState().query.folderScope).toEqual({ kind: 'folder', folderId: MAIN_GRAPH_ID })
    // 真实按钮→监听 OPEN_LIBRARY_EVENT 核 query/选中/后发一次=active-folder-return
    // .test.tsx（[MAIN,'p-m'] 与真夹两向在案——不重演副作用）
  })

  it('真夹分支：plan 精确夹 ID；非主夹偏移归零=已核换装消费面；主题节点 paperId=null 透传（Page 侧不置选中）', async () => {
    const plan = gotoLibraryPlan('paper-A', 'e2e-folder')
    expect(plan.folderScope).toEqual({ kind: 'folder', folderId: 'e2e-folder' })
    // 偏移归零的消费面（原 setQuery offset:0 链退役）：已核换装沿——实夹 e2e-folder
    // 经真实 resolve 回执 installActiveContext（原子同批：folderScope 换签+offset:0）
    setFoldersNow([
      { id: MAIN, name: '主图', position: 0, paperCount: 0 },
      { id: 'e2e-folder', name: 'E2E 夹', position: 1, paperCount: 0 }
    ])
    await verifyCurrentFolder('e2e-folder')
    expect(useLibraryStore.getState().query.folderScope).toEqual({ kind: 'folder', folderId: 'e2e-folder' })
    expect(useLibraryStore.getState().query.offset).toBe(0)
    // 主题节点：paperId null 透传（消费侧 if 分支语义载体——带篇才置选中）
    expect(gotoLibraryPlan(null, 'e2e-folder').paperId).toBeNull()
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
