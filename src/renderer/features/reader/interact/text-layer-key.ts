/**
 * [B4-A R1 §10.3][SA1 E2] text-layer-key —— 批注编辑框与总评正文共用的文本
 * 层快捷键判定单源（总评不导入批注视图件）。只做键判定，不消费事件、不改
 * 焦点或草稿。
 */

type TextLayerCommand = 'undo' | 'redo' | 'save'

/** 文本层快捷键判定：ctrl+z=undo、ctrl+shift+z/ctrl+y=redo、ctrl+s=save（metaKey=macOS Cmd 对位） */
export function matchTextLayerKey(e: KeyboardEvent): TextLayerCommand | null {
  if (!e.ctrlKey && !e.metaKey) return null
  if (e.key === 'z' || e.key === 'Z') return e.shiftKey ? 'redo' : 'undo'
  if (e.key === 'y' || e.key === 'Y') return 'redo'
  if (e.key === 's' || e.key === 'S') return 'save'
  return null
}
