/**
 * G 投影缺口 renderer 收口：隔离单向清除事件（topic-history/evicted）的订阅
 * 与失效。收到事件后仅「同代且较新」才拉现有权威 snapshot，并按投影单调
 * refresh（迟到/重复/回退事件不覆盖新版本；丢通知不补发，下一次选顶/核账仍
 * 取权威）。未绑定会话不自动 bind（下一次 start 得新栈）；桥缺席零通道
 * （组合根业务装配单件安装本件，api 缺席即拒——W11 片 A 起由业务装配态驱动）。
 * 订退成对。
 */
import {
  topicHistorySnapshotSchema,
  type TopicHistoryEvictedEvent
} from '../../../shared/history/topic-isolation-surface'
import { unwrap } from '../../api/client'
import {
  api,
  peekTopicHistorySession,
  topicBusinessAssemblyActive
} from './topic-history-client'

let unsubscribe: (() => void) | null = null
/** 已处理的最近事件版本（事件序去重；权威版本单调由投影 refresh 二次保证）。 */
let lastHandledVersion = 0

async function refreshOnEvicted(event: TopicHistoryEvictedEvent): Promise<void> {
  const session = peekTopicHistorySession()
  // 未绑定不自动 bind；异代事件忽略（换代后的旧代事件由下一次 start 覆盖）
  if (session === null || event.generation !== session.generation) return
  const current = session.projection.snapshot
  // 迟到/重复事件：版本不比当前已知事件新→跳过；不比权威投影新→投影已新，跳过
  if (event.version <= lastHandledVersion) return
  if (current !== null && event.version <= current.version) {
    lastHandledVersion = event.version
    return
  }
  lastHandledVersion = event.version
  try {
    const snapshot = topicHistorySnapshotSchema.parse(
      await unwrap(api().snapshot({ generation: session.generation }))
    )
    // 拉取期间换代：丢弃（新代绑定经 start 重建，旧代事件不再适用）
    if (snapshot.generation !== session.generation) return
    // 投影 refresh 自身单调（同代且版本不回退才生效）——重复拉取无害
    session.projection.refresh(snapshot)
  } catch {
    // 重读失败不轰炸重试：下一次选顶/核账仍取权威（main 侧权威未失）
  }
}

/** 组合根（topic-business-assembly）安装；幂等。桥缺席/backend off=零通道静默
 * 不装（W11 片 A：业务面由业务装配态驱动，不读测试构建开关——桥在场而同会话
 * 测试开关缺席=两端不同档，api() 装配失败即抛，不在同一会话试另一写路）。 */
export function installTopicLifecycleEvictions(): void {
  if (!topicBusinessAssemblyActive()) return
  if (unsubscribe !== null) return
  const bridge = api()
  if (bridge.onEvicted === undefined) {
    throw new Error('课题历史隔离传输不可用')
  }
  lastHandledVersion = 0
  unsubscribe = bridge.onEvicted((event) => {
    void refreshOnEvicted(event)
  })
}

/** 与 install 成对的退订口（组合根卸载/测试复位）。幂等。 */
export function unbindTopicLifecycleEvictions(): void {
  unsubscribe?.()
  unsubscribe = null
}

/** 测试复位：退订并清事件版本记忆。 */
export function resetTopicLifecycleForTests(): void {
  unbindTopicLifecycleEvictions()
  lastHandledVersion = 0
}
