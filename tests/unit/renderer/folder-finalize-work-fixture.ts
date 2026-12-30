/**
 * [RW4 / D8 / V08h] 定稿「有工作」正控的单源测试夹具。
 *
 * 按原会话发布 savedOutsideHistory:true——「内存残稿经普通队列实写后没有课题
 * 历史」的图修改事实（真实写点=lineage-session-lane 的 onEcho；folderVerdict 与
 * folder-finalize-state 均以它为图修改单点）。不换代、不加队列、不模拟产品许可：
 * 夹具只写 saveStatus:'dirty' 字样不进注册表数据面，不构成工作。
 * 消费用例须自行证明前提生效（主钮可用或夹状态「未定稿」）后再观察命令行为。
 */
import { act } from 'react'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'

export function publishGraphWork(folderId: string): void {
  act(() => {
    lineageRegistry.ensure(folderId)
    lineageRegistry.update(folderId, { savedOutsideHistory: true })
  })
}
