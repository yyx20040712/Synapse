/** [R14] 等值空稿没有待写快照，输入后删回空串也不推进图修订。
 *  只在本页标识一次开框及其最后一次输入，不把编辑器或回调存入定稿凭证。 */
import type { FolderContext } from '@shared/history/folder-context'
import type { TopicFinalizeCredential } from '../../app/topic-finalize/finalize-coordinator'
import type { LineageGraphIdentity } from './lineage-session-model'
import { useLineageStore } from './lineage.store'

export interface NoteEditIdentity extends LineageGraphIdentity {
  noteId: string
  created: boolean
  stamp: symbol
}

export function noteEditIdentity(noteId: string, created: boolean): NoteEditIdentity {
  const { folderId, sessionGeneration, invalidationEpoch } = useLineageStore.getState()
  return { folderId, sessionGeneration, invalidationEpoch, noteId, created, stamp: Symbol() }
}

interface Editor {
  edit(): NoteEditIdentity | null
  draft(): string
  finish(keepEmpty: boolean): boolean
}

let mounted: Editor | null = null

export function registerNoteEditor(editor: Editor): () => void {
  mounted = editor
  return () => { if (mounted === editor) mounted = null }
}

export function currentNoteEdit(): symbol | undefined {
  return mounted?.edit()?.stamp
}

function sameGraph(edit: NoteEditIdentity, graph: LineageGraphIdentity): boolean {
  return edit.folderId === graph.folderId && edit.sessionGeneration === graph.sessionGeneration &&
    edit.invalidationEpoch === graph.invalidationEpoch
}

/** 只记录创建确认开框的空实体，重开同一条笔记不是原编辑会话。 */
export function captureEmptyNote(graph: LineageGraphIdentity): symbol | undefined {
  const edit = mounted?.edit()
  if (!edit?.created || !sameGraph(edit, graph) || mounted?.draft() !== '') return undefined
  const state = useLineageStore.getState()
  return sameGraph(edit, state) && state.floatingNotes.some((n) => n.id === edit.noteId && n.content === '')
    ? edit.stamp : undefined
}

/** 只在来源已查净、即将交换时调用。普通收口若接纳了写，本次净值随即失效。 */
export function finishNoteBeforeSwitch(
  source: FolderContext,
  before: symbol | undefined,
  credential: TopicFinalizeCredential | null
): boolean {
  const editor = mounted
  const edit = editor?.edit()
  if (before !== edit?.stamp) return false
  if (!editor || !edit) return true
  const state = useLineageStore.getState()
  if (edit.folderId !== source.folderId || !sameGraph(edit, state)) return false
  const sealed = credential?.workspaceId === source.workspaceId && credential.sessionGeneration === source.generation
    ? credential.capture.lineageEntries.find((entry) => entry.folderId === source.folderId) : undefined
  const keepEmpty = sealed?.sessionGeneration === state.sessionGeneration && sealed.editRevision === state.editRevision &&
    sealed.emptyNoteEdit === edit.stamp && captureEmptyNote(state) === edit.stamp
  return editor.finish(keepEmpty) && useLineageStore.getState().editRevision === state.editRevision
}
