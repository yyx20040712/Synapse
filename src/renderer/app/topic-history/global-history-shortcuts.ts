/**
 * [W8/S1] 隔离档全局课题历史键面（计划「S1 键盘路由——最后装配，不提前接半条
 * 历史」）。App 级注册唯一 keymap id `topic-history-global`，独占 Ctrl+Z／
 * Ctrl+Shift+Z／Ctrl+Y 三键（R12 全业务视图口径：所有业务视图非编辑区都只问
 * 一次课题顶）。唯一键面拥有者=「同一键单次事件只派发一条路径」的装配前提：
 * 隔离档下 ReaderShortcuts 不注册三条 B8 键、use-lineage-history-shortcuts 的
 * z/y 在任何 preventDefault 之前返回——三处同进同退，互斥不依赖监听注册次序
 * （两拥有者集合按档互斥，不做 Map 插入序或 stopPropagation 抢事件）。常规档
 * （隔离构建∧preload 桥∧backend≠off 任一不成立）本件零注册，B8 两域键面原样；
 * 显式 off 与缺桥同常规。undo/redo 特有守卫（组词期 isComposing／已被其他监听
 * 消费的事件）在 preventDefault 之前短路：三条 binding 不声明 preventDefault，
 * 由 handler 先守卫再消费（keymap 既有 Ctrl+K 等语义零改动）。editable 避让由
 * keymap 统一判断（isEditableTarget——输入框内原生文本撤销/重做不受影响）。
 * 隔离档即使空顶/错图/拒绝也不回落 B8（runGlobalHistory 内零写拒绝，见该件
 * 头注）；无已发布课题不发逆向，公共键不静默创建新课题。
 */
import { useEffect } from 'react'
import { registerKeymap, unregisterKeymap, type KeyBinding } from '../../shared/keymap'
import { topicHistoryIsolationActive } from '../../shared/history/topic-history-client'
import { runGlobalHistory, type GlobalHistoryContext } from './global-history-command'
import { runReaderReverseFromTop, reconcileUnresolvedReaderDispatches } from '../../features/reader/state/topic-reader-reverse'
import { useReaderStore } from '../../features/reader/state/reader.store'
import { lineageGlobalHistoryPort } from '../../features/lineage/lineage-global-history-port'

/** 本件在 keymap 的注册 id（唯一来源——App 级单实例，注册/注销成对 INV-14）。 */
const KEYMAP_ID = 'topic-history-global'

/** 生产端口（S3 回执未决项兑现）：reader=useReaderStore tabs 投影＋共享执行体
 *  （与 W2 受控对象同 owner 同键）＋F1 原号核账口；图=lineage 生产端口件（返工
 *  r1 自 lineage.store 迁出）。闭包在每次按键经 getState 读现时值——命令体首次
 *  await 前的冻结口径不变。 */
type ReaderTabs = ReturnType<typeof useReaderStore.getState>['tabs']
const context: GlobalHistoryContext = {
  reader: {
    captureTabsRef: () => useReaderStore.getState().tabs,
    instanceIn: (tabs: ReaderTabs, paperId: string) => tabs[paperId]?.instanceId,
    currentInstance: (paperId: string) => useReaderStore.getState().tabs[paperId]?.instanceId,
    runFromTop: (top) => runReaderReverseFromTop(top),
    reconcileUnresolved: (direction) => reconcileUnresolvedReaderDispatches(direction)
  },
  lineage: lineageGlobalHistoryPort
}

/** handler 守卫后消费：组词期／已被其他监听消费的事件不接管不拦截——在任何
 *  preventDefault 之前短路（计划 S1「路由与边界」undo/redo 特有守卫）。 */
function runTopicDirection(direction: 'undo' | 'redo', ev: KeyboardEvent): void {
  if (ev.isComposing || ev.defaultPrevented) return
  ev.preventDefault()
  void runGlobalHistory(direction, context)
}

/** 隔离档挂载期一次判档（档位会话内恒定：构建标志＋preload 桥＋启动 query 的
 *  backend）；常规档零注册零监听。 */
export function useGlobalHistoryShortcuts(): void {
  useEffect(() => {
    if (!topicHistoryIsolationActive()) return
    const bindings: readonly KeyBinding[] = [
      { key: 'z', ctrl: true, handler: (ev) => runTopicDirection('undo', ev) },
      { key: 'z', ctrl: true, shift: true, handler: (ev) => runTopicDirection('redo', ev) },
      { key: 'y', ctrl: true, handler: (ev) => runTopicDirection('redo', ev) }
    ]
    registerKeymap(KEYMAP_ID, bindings)
    return () => unregisterKeymap(KEYMAP_ID)
  }, [])
}
