/**
 * [B4 L1 / 设计稿 §10.3/§11.2] use-lineage-history-shortcuts —— 脉络页保存/撤销/重做
 * 快捷键：Ctrl+Z（undo）/Ctrl+Y·Ctrl+Shift+Z（redo）/Ctrl+S（显式保存）在
 * **edit/browse/focus 三模式统一生效**（主控终裁 5——与 mode 门分离：编辑工具是否
 * 可用仍由 mode 控制，二者不共用一个 mode 门）。
 * [ln-W3b-2] Ctrl+Shift+Z=redo（Windows/Linux 惯例——阅读器 AnnotationEditor
 * 同语义先例；Ctrl+Shift+Y 同归 redo=无害超集）
 *
 * ── 行为层（editable 分层）──
 * - 输入焦点内（INPUT/TEXTAREA/contentEditable）的 Ctrl+Z/Y/Shift+Z 不拦截——
 *   脉络 textarea/输入框保留原生文本撤销；悬浮笔记的全局图历史只在焦点离开
 *   文本框后执行。
 * - Ctrl+S 在悬浮笔记编辑中也接管：先 commit 草稿（fireLineageNoteCommit——入
 *   暂存队列）再 finalize 当前 folder（saveActiveFolder）；并阻止浏览器默认
 *   「另存为」。
 * - 命令可用性判据在 store 入口与按钮（#12 no-op/冻结/busy）——快捷键不另立口径。
 * - [W8/S1] 隔离档（课题历史键面启用）z/y 唯一拥有者=App keymap
 *   topic-history-global：本监听在任何 preventDefault 之前返回，不回落 B8 域
 *   历史（B8 操作层由工具栏按钮直达）；Ctrl+S 两档分流与框内定稿原样。三处
 *   （本件/reader/App）同进同退。
 * - 组词期（isComposing）与 Alt/Meta 组合不接管（AltGr=Ctrl+Alt 组合键不入本面）。
 *
 * ── 接口层 ──
 * - export function useLineageHistoryShortcuts(): void（页面挂载期成对注册/清理）
 * - export function isEditableTarget(target): boolean
 */
import { useEffect } from 'react'
import { fireLineageNoteCommit } from './lineage-note-draft'
import { topicHistoryIsolationActive } from '../../shared/history/topic-history-client'
import { runTopicGlobalFinalize } from '../../app/topic-finalize/finalize-coordinator'
import { useLineageStore } from './lineage.store'

export function isEditableTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
}

export function useLineageHistoryShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return
      const key = e.key.toLowerCase()
      if (key !== 'z' && key !== 'y' && key !== 's') return
      if (key === 's') {
        e.preventDefault()
        // [W5b 裁决 4/13→W11 片 F] 隔离档图页 Ctrl+S（含悬浮笔记框内）=图主保
        // 存钮同命令（主保存取代旁路——同一 runTopicGlobalFinalize 单飞）；
        // 不再预先 fireCommit——悬浮笔记草稿由定稿协调器参与者统一收口
        //（先冻结捕获、后等终态，不漏草稿不重复提交）。常规构建原语义不变。
        if (topicHistoryIsolationActive()) {
          void runTopicGlobalFinalize()
          return
        }
        fireLineageNoteCommit()
        void useLineageStore.getState().saveActiveFolder()
        return
      }
      // [W8/S1] 隔离档 z/y 让位 App 唯一 keymap topic-history-global——在任何
      // preventDefault 之前返回（下方 editable 判定与消费整段不达）。
      if (topicHistoryIsolationActive()) return
      if (isEditableTarget(e.target)) return // 输入焦点内=原生文本撤销（mockup §2.2 撤销域=图态）
      e.preventDefault()
      const store = useLineageStore.getState()
      if (key === 'y' || e.shiftKey) void store.redo()
      else void store.undo()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
}
