/** 单个在场编辑器的实时身份只属于图域。定稿凭证不保存编辑器状态。 */
import type { LineageGraphIdentity } from './lineage-session-model'
import { useLineageStore } from './lineage.store'

export interface NoteEditIdentity extends LineageGraphIdentity {
  noteId: string
  discardBlank: boolean
  inputRevision: number
}

export function noteEditIdentity(noteId: string, discardBlank = false): NoteEditIdentity {
  const { folderId, sessionGeneration, invalidationEpoch } = useLineageStore.getState()
  return { folderId, sessionGeneration, invalidationEpoch, noteId, discardBlank, inputRevision: 0 }
}

interface Editor {
  edit(): NoteEditIdentity | null
  finish(): boolean
}

let mounted: Editor | null = null

export function registerNoteEditor(editor: Editor): () => void {
  mounted = editor
  return () => { if (mounted === editor) mounted = null }
}

function sameGraph(edit: NoteEditIdentity, graph: LineageGraphIdentity): boolean {
  return edit.folderId === graph.folderId && edit.sessionGeneration === graph.sessionGeneration &&
    edit.invalidationEpoch === graph.invalidationEpoch
}

/** 只由原图本轮定稿成功的同步结算调用。后续修改不再使既有行变回临时空白。 */
export function confirmNoteCreation(graph: LineageGraphIdentity): void {
  const edit = mounted?.edit()
  if (edit && sameGraph(edit, graph)) edit.discardBlank = false
}

/** 等待核夹时用户可能已回到原图继续编辑，不能用先前的离开请求收走新输入。 */
export function prepareLineageDeparture(folderId: string): () => boolean {
  const edit = mounted?.edit()
  const revision = edit?.inputRevision
  return () => {
    // 用户继续输入后也可能已经失焦。以原会话收到的输入为准，不以焦点或挂载状态代替。
    if (edit?.inputRevision !== revision) return false
    const editor = mounted
    const current = editor?.edit()
    if (!editor || !current) return true
    if (current !== edit || current.folderId !== folderId) return false
    const state = useLineageStore.getState()
    return sameGraph(current, state) && editor.finish() && useLineageStore.getState().editRevision === state.editRevision
  }
}
