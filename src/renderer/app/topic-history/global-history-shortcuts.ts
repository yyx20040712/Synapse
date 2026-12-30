/**
 * [W8/S1→W12-E2 02d 唯一键面] App 级注册唯一 keymap id `topic-history-global`，
 * 独占 Ctrl+Z／Ctrl+Shift+Z／Ctrl+Y 三键（R12 全业务视图口径：所有业务视图非
 * 编辑区都只问一次课题顶）。唯一键面拥有者=「同一键单次事件只派发一条路径」：
 * ReaderShortcuts 与 use-lineage-history-shortcuts 对三键零注册（02d 删 B8 本
 * 域分派），互斥不依赖监听注册次序（不做 Map 插入序或 stopPropagation 抢事
 * 件）。undo/redo 特有守卫（组词期 isComposing／已被其他监听消费的事件）在
 * preventDefault 之前短路：三条 binding 不声明 preventDefault，由 handler 先
 * 守卫再消费（keymap 既有 Ctrl+K 等语义零改动）。editable 避让由 keymap 统一
 * 判断（isEditableTarget——输入框内原生文本撤销/重做不受影响）。即使空顶/错
 * 图/拒绝/缺传输也不回落 B8（runGlobalHistory 内零写拒绝，见该件头注）；无已
 * 发布课题不发逆向，公共键不静默创建新课题。
 */
import { useEffect } from 'react'
import { registerKeymap, unregisterKeymap, type KeyBinding } from '../../shared/keymap'
import { folderCommandsBlocked } from '../folder-command-state'
import { runGlobalHistorySurface } from './global-history-surface'
import { workspaceNavigationPending } from '../folder-navigation'

/** 本件在 keymap 的注册 id（唯一来源——App 级单实例，注册/注销成对 INV-14）。 */
const KEYMAP_ID = 'topic-history-global'

/** handler 守卫后消费：组词期／已被其他监听消费的事件不接管不拦截——在任何
 *  preventDefault 之前短路（计划 S1「路由与边界」undo/redo 特有守卫）。
 *  [W11 片 U] context 构造迁驻组合根单件（global-history-surface）——键面与两
 *  工具栏共用同一命令上下文与同一入场槽（runGlobalHistorySurface=原
 *  runGlobalHistory(direction, context) 逐位等价包装）；键面行为零变化。 */
function runTopicDirection(direction: 'undo' | 'redo', ev: KeyboardEvent): void {
  if (ev.isComposing || ev.defaultPrevented) return
  ev.preventDefault()
  if (!workspaceNavigationPending() && !folderCommandsBlocked()) void runGlobalHistorySurface(direction)
}

/** 挂载期一次注册（W12-E2 02d：档位判据删除——App 唯一注册三键，无档位分界）。 */
export function useGlobalHistoryShortcuts(): void {
  useEffect(() => {
    const bindings: readonly KeyBinding[] = [
      { key: 'z', ctrl: true, handler: (ev) => runTopicDirection('undo', ev) },
      { key: 'z', ctrl: true, shift: true, handler: (ev) => runTopicDirection('redo', ev) },
      { key: 'y', ctrl: true, handler: (ev) => runTopicDirection('redo', ev) }
    ]
    registerKeymap(KEYMAP_ID, bindings)
    return () => unregisterKeymap(KEYMAP_ID)
  }, [])
}
