/**
 * [W5a-3] 课题定稿结果呈现面（主控裁决 1 第三案）：独立只读快照 store——
 * LineageToolbar 壳内结果行（兄弟组件）经 useSyncExternalStore 订阅；零写
 * lineage store 三字段、零 retrySave 复用。既有 per-surface 错误与 toast 保留。
 */
import { useSyncExternalStore } from 'react'
import type { FolderContext } from '@shared/history/folder-context'

/** 仅协调器产生的本轮失败可重试；错误文字本身不授予定稿资格。 */
interface FinalizeRetry {
  source: FolderContext
  version: number
}

export type TopicFinalizeView =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'success'; message: string }
  | { kind: 'failed'; message: string; retry?: FinalizeRetry }
  | { kind: 'partial'; message: string; retry?: FinalizeRetry }
  | { kind: 'changed'; message: string }
  | { kind: 'cancelled'; message: string }
  | { kind: 'unknown'; message: string }

let view: TopicFinalizeView = { kind: 'idle' }
const listeners = new Set<() => void>()

function setView(next: TopicFinalizeView): void {
  view = next
  for (const listener of listeners) listener()
}

export function getTopicFinalizeView(): TopicFinalizeView {
  return view
}

export function setTopicFinalizeView(next: TopicFinalizeView): void {
  setView(next)
}

/** 测试隔离锚（生产代码不调用）。 */
export function resetTopicFinalizeViewForTests(): void {
  setView({ kind: 'idle' })
}

const subscribe = (cb: () => void): (() => void) => {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

/** React 订阅面（结果行组件消费——纯展示，无动作）。 */
export function useTopicFinalizeView(): TopicFinalizeView {
  return useSyncExternalStore(subscribe, getTopicFinalizeView)
}
