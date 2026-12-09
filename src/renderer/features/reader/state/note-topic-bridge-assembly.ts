/**
 * W9① 总评 tab 实例桥的业务装配（W11 片 A：与 W2 测试驱动安装函数分离）。
 *
 * reader→notes 单向组合端口（总评 W1 正向信封 originInstance 的 tab 实例来源，
 * strict 必填）是 topic 完整装配不可缺的**业务面**——由业务装配态驱动安装
 * （preload 业务桥在场＋已解析 backend 非 off），不读测试构建开关；消费面
 * （writeNoteViaTopic/beginNoteTopicIntent）仍由 noteTopicWriteActive 能力门
 * 把关，未装配=零行为 fail-closed。组合根一次安装（notes 域不反向 import
 * reader.store）；重复安装以最后一次为准。
 */
import {
  installNoteTopicBridge,
  resetNoteTopicPortsForTests
} from '../../../shared/history/note-topic-ports'
import { topicBusinessAssemblyActive } from '../../../shared/history/topic-history-client'
import { useReaderStore } from './reader.store'

export function installNoteTopicBridgeFromAssembly(): void {
  if (!topicBusinessAssemblyActive()) return
  installNoteTopicBridge({
    tabInstanceIdOf: (paperId) => useReaderStore.getState().tabs[paperId]?.instanceId
  })
}

/** 测试复位锚（生产代码不调用）：转发端口复位件（清桥＋收口等候＋回显口）。 */
export function resetNoteTopicBridgeForTests(): void {
  resetNoteTopicPortsForTests()
}
