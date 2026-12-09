/**
 * 课题业务面组合安装（W11 片 A——业务能力与测试驱动分离）。
 *
 * topic 完整装配不可缺的业务面（总评 tab 实例桥＝W9①、evicted 单向事件订阅）
 * 由业务装配态驱动在此单点安装（preload 业务桥在场＋已解析 backend 非 off），
 * 不由测试构建开关供给。测试全局命令对象（window.__synapseW2/W3TopicHistory、
 * W5 hooks）继续留在各自测试开关后（退役在 T 片，见 installTopicHistory*
 * IsolationCommands/installW5FinalizeTestHooks）。
 *
 * 安装序：桥先于 evicted 订阅——两端不同档（桥在场而测试开关缺席）时 evicted
 * 安装抛装配失败（不在同一会话试另一写路），已装业务桥保留、订阅面拒用。
 */
import { installNoteTopicBridgeFromAssembly } from '../features/reader/state/note-topic-bridge-assembly'
import { installTopicLifecycleEvictions } from '../shared/history/topic-lifecycle-client'

export function installTopicBusinessSurfaces(): void {
  installNoteTopicBridgeFromAssembly()
  installTopicLifecycleEvictions()
}
