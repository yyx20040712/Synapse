/**
 * 课题业务面组合安装（W11 片 A——业务能力与测试驱动分离；W12-E2 02a：完整
 * 验桥驱动）。
 *
 * topic 完整装配不可缺的业务面（总评 tab 实例桥＝W9①、evicted 单向事件订阅）
 * 由组合根在此单点安装：先完整验桥（七方法存在且为函数——缺桥/任一缺口抛装配
 * 失败，不在同一会话试另一写路），再按总评→订阅顺序一次安装；不读测试构建
 * 开关与档位。测试全局命令对象与业务面分离：[W11-T] W2 测试驱动（reader 受控
 * 逆向 Window 对象）与 W5 定稿测试钩子均已随消费者清零退役；[W12-E1②] W3
 * 测试全局端口连同安装器已物理退役（窗口自有属性零命中）。
 *
 * 安装序：完整验桥→总评桥→evicted 订阅——验桥先行保证订阅面不再因缺口抛
 * 「装一半」；安装抛错时上层（main.tsx 组合根）中止启动（render 不执行）。
 */
import { installNoteTopicBridgeFromAssembly } from '../features/reader/state/note-topic-bridge-assembly'
import { installTopicLifecycleEvictions } from '../shared/history/topic-lifecycle-client'
import { requireTopicHistoryBridge } from '../shared/history/topic-history-transport'

export function installTopicBusinessSurfaces(): void {
  requireTopicHistoryBridge()
  installNoteTopicBridgeFromAssembly()
  installTopicLifecycleEvictions()
}
