/**
 * W9① 总评 tab 实例桥的业务装配（W11 片 A：与 W2 测试驱动安装函数分离；
 * W12-E2 02a：完整验桥驱动——静默跳过退役）。
 *
 * reader→notes 单向组合端口（总评 W1 正向信封 originInstance 的 tab 实例来源，
 * strict 必填）是 topic 完整装配不可缺的**业务面**——由组合根完整验桥后安装
 * （七方法存在且为函数，缺桥/缺口抛装配失败），不读测试构建开关与档位
 * （W12-E2 02b 裁决⑤：noteTopicWriteActive 选档器删除——普通/预写一律经
 * writeNoteViaTopic）。tab 实例读取口=store 活读 lambda（每次消费现取，不缓存
 * 过期 tab）；组合根一次安装（notes 域不反向 import reader.store）；重复安装
 * 以最后一次为准。
 *
 * [L3b-r3] 同处装配 notes→reader 的总评卸载残留结算口：notes 写宿主确认某篇
 * 最新修订落库时回调，reader 侧按草稿注册表「写成功等值清」出表。条目键
 * note:<篇> 不带实例；面板重挂即一次性消费条目，故结算时在表的条目是最近一次
 * 卸载留下的草稿，出表只比对正文、不按实例寻址。
 */
import {
  installNoteTopicBridge,
  installNoteResidualSettlePort,
  resetNoteTopicPortsForTests
} from '../../../shared/history/note-topic-ports'
import { requireTopicHistoryBridge } from '../../../shared/history/topic-history-transport'
import { annotationDraftSaved } from '../interact/annotation-draft-registry'
import { useReaderStore } from './reader.store'
import { textTargetId } from './reader-text-legacy-stack'

export function installNoteTopicBridgeFromAssembly(): void {
  requireTopicHistoryBridge()
  installNoteTopicBridge({
    tabInstanceIdOf: (paperId) => useReaderStore.getState().tabs[paperId]?.instanceId
  })
  // 结算条件（最新修订已确认落库）由调用方判定；此处只做等值出表，异值草稿保留
  installNoteResidualSettlePort((paperId, content) => {
    annotationDraftSaved(textTargetId({ paperId, kind: 'paper-note' }), content)
  })
}

/** 测试复位锚（生产代码不调用）：转发端口复位件（清桥＋收口等候＋回显口＋残留结算口）。 */
export function resetNoteTopicBridgeForTests(): void {
  resetNoteTopicPortsForTests()
}
