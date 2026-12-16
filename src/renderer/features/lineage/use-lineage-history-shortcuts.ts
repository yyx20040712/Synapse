/**
 * [B4 L1 / 设计稿 §10.3/§11.2] use-lineage-history-shortcuts —— 脉络页 Ctrl+S
 * 快捷键（**edit/browse/focus 三模式统一生效**——主控终裁 5，与 mode 门分离）。
 *
 * ── 行为层（W12-E2 02d：唯一语义）──
 * - Ctrl+S 在悬浮笔记编辑框内也接管（框内外同命令）：课题定稿单飞
 *   （runTopicGlobalFinalize——与图主保存钮同一状态机）；悬浮笔记草稿由定稿
 *   协调器参与者统一收口（先冻结捕获、后等终态，不漏草稿不重复提交），
 *   零旧 fireCommit/saveActiveFolder 旁路。阻止浏览器默认「另存为」。
 * - Ctrl+Z/Y/Shift+Z 本域监听已删除（W12-E2 02d——B8 图域撤销/重做退役）：
 *   三键唯一拥有者=App keymap `topic-history-global`（global-history-shortcuts，
 *   editable 避让与组词期守卫在彼处统一承载）；本监听对 z/y 零注册零拦截
 *   （无第二拥有者）。组词期（isComposing）与 Alt/Meta 组合不接管本件 Ctrl+S
 *   （AltGr=Ctrl+Alt 组合键不入本面）。
 *
 * ── 接口层 ──
 * - export function useLineageHistoryShortcuts(): void（页面挂载期成对注册/清理）
 */
import { useEffect } from 'react'
import { runTopicGlobalFinalize } from '../../app/topic-finalize/finalize-coordinator'
import { folderCommandsBlocked } from '../../app/folder-command-state'

export function useLineageHistoryShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return
      if (e.key.toLowerCase() !== 's') return
      e.preventDefault()
      if (!folderCommandsBlocked()) void runTopicGlobalFinalize()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
}
