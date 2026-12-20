/**
 * use-folder-paper-writes —— 文件夹写投影的 React 订阅装配（Task 8 / A，R21；
 * 工单 F-FOLDERFLOW-01）。投影规则与纯计算驻 folder-paper-writes。
 *
 * ── 行为层 ──
 * - useFolderPaperWrites(folderId)：当前夹原篇 IO 的五档状态与问题清单。内容不变
 *   时返回上一次结果的引用（消费方不因无关重渲染而更新）。上一次结果随 hook
 *   实例存亡——卸载即释放，不在模块级常驻夹名与错误文字。
 * - 订阅面：reader store 的 tab 集合变化、总评草稿态变化（reader-close-tab 白名单
 *   面）、该篇命令态变化（显式保存/操作层历史/关闭流程在途）与稿 IO 变化
 *   （interact/draft-io-state：控制器保存态、挂载/卸载、重试身份与待核实原件）。
 *   快照每次渲染按原模块真值重算，通知不携带状态、不创建第二个状态源。
 * - 上层（工具栏/路径与错误处理按钮）由组合根消费本 hook；本件不含界面。
 *
 * ── 接口层 ──
 * - export function useFolderPaperWrites(folderId: string): FolderPaperWrites
 *
 * ── 架构层 ──
 * reader/state 域件；不 import 组件，不直连 notes.store。
 */
import { useCallback, useRef, useSyncExternalStore } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { subscribeDraftIo } from '../interact/draft-io-state'
import { readFolderPaperWrites, type FolderPaperWriteIssue, type FolderPaperWrites } from './folder-paper-writes'
import { subscribeReaderCommandState } from './reader-command-state'
import { subscribeTabNotes } from './reader-close-tab'
import { useReaderStore } from './reader.store'

function sameIssue(a: FolderPaperWriteIssue, b: FolderPaperWriteIssue | undefined): boolean {
  return b !== undefined && a.paperId === b.paperId && a.title === b.title && a.message === b.message && a.state === b.state
}

function sameWrites(a: FolderPaperWrites, b: FolderPaperWrites): boolean {
  return a.state === b.state && a.issues.length === b.issues.length &&
    a.issues.every((issue, index) => sameIssue(issue, b.issues[index]))
}

export function useFolderPaperWrites(folderId: string): FolderPaperWrites {
  const paperIds = useReaderStore(
    useShallow((s) => s.order.filter((id) => s.tabs[id]?.folderId === folderId))
  )
  // 上一次的投影结果（只存档位、篇、标题与原因文字，不存正文）
  const last = useRef<{ folderId: string; writes: FolderPaperWrites } | null>(null)
  const subscribe = useCallback((listener: () => void) => {
    const unsubscribe = [
      useReaderStore.subscribe((state, prev) => {
        if (state.tabs !== prev.tabs || state.order !== prev.order) listener()
      }),
      subscribeTabNotes(listener),
      ...paperIds.flatMap((id) => [subscribeReaderCommandState(id, listener), subscribeDraftIo(id, listener)])
    ]
    return () => {
      for (const off of unsubscribe) off()
    }
  }, [paperIds])
  // 每次按原模块真值重算；内容与上次相同即复用上次结果的引用
  const getSnapshot = useCallback(() => {
    const next = readFolderPaperWrites(folderId)
    const prev = last.current
    if (prev !== null && prev.folderId === folderId && sameWrites(prev.writes, next)) return prev.writes
    last.current = { folderId, writes: next }
    return next
  }, [folderId])
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
