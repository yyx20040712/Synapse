/** [W9⑥] 笔记接纳投影、文字稿归属和创建复焦。入链、前驱裁决与重试共用
 * lineage-topic-forward。接纳同步推进一次修订，回执 / 原号核账不能再次推进。
 * residual 用草稿捕获的原图身份，不以离场后的活动图认领或重新建行。 */
import type { WriteAction } from '@shared/models/lineage-edit'
import type { FloatingNote } from '@shared/models/lineage'
import { publishNoteCreateFact } from './note-create-write-receipt'
import { currentNoteWriteSource, noteDraftIdentity, type NoteDraftIdentity } from './lineage-note-draft-identity'
import { noteDraftSnapshot, releaseFailedNoteDraft, retainFailedNoteDraft } from './lineage-note-draft'
import { freezeTopicNoteIntent, type TopicNoteGesture } from './lineage-topic-note-intent'
import type { LineageTopicIsolationDeps } from './lineage-topic-isolation-lane'
import type { ForwardCommand } from './lineage-topic-forward'

/** [F-NOTEFOCUS-01] 与普通队列链实例分开计数，避免无关 chain-settled 冒领。 */
let noteChainSeq = 10_000_000

function creationReceipt(action: WriteAction, savedId: string) {
  let chainId = 0
  return {
    dispatch() {
      chainId = ++noteChainSeq
      publishNoteCreateFact({ type: 'drain-start', action, chainId })
    },
    success() {
      publishNoteCreateFact({ type: 'success', action, chainId, savedId })
    },
    failure(rejected: boolean) {
      publishNoteCreateFact({ type: rejected ? 'conflict-discard' : 'failure', action, chainId })
    },
    settled() {
      publishNoteCreateFact({ type: 'chain-settled', action: null, chainId, settled: 'clean' })
    }
  }
}

export function noteCommand(deps: LineageTopicIsolationDeps, gesture: TopicNoteGesture): ForwardCommand {
  const s = deps.get()
  const intent = freezeTopicNoteIntent(gesture, s)
  const { payload, folderId, generation, workspaceId } = intent
  const { noteId } = payload
  const residual = currentNoteWriteSource()?.source === 'residual'
  const text = gesture.command === 'edit' && gesture.editsText === true
  const captured = currentNoteWriteSource()?.draftIdentity ?? noteDraftIdentity()
  const matches = captured !== null && captured.workspaceId === workspaceId && captured.folderId === folderId &&
    captured.sessionGeneration === generation && captured.noteId === noteId && captured.epoch === intent.epochAtFreeze
  const id: NoteDraftIdentity = matches ? captured : {
    workspaceId, folderId, sessionGeneration: generation, epoch: intent.epochAtFreeze ?? s.invalidationEpoch,
    noteId, revision: s.editRevision, source: residual ? 'residual' : 'user'
  }
  // 同步接纳时保留真实快照引用；后续输入即使改回同字，也不是这次交接的稿件。
  const submitted = text && matches ? noteDraftSnapshot() : null
  const snap = !text ? null : submitted?.noteId === noteId && submitted.text === gesture.content
    ? submitted : { noteId, text: gesture.content }
  const create: WriteAction | null = gesture.command === 'add'
    ? { kind: 'upsert-floating-note', input: { id: noteId, folderId, x: gesture.x, y: gesture.y, content: gesture.content }, isNew: true }
    : null
  // 创建事件的重复识别不依赖调用点新生成的 UUID；核账始终使用第一次的原件。
  const key = JSON.stringify([workspaceId, folderId, generation, payload.kind === 'floating-note-add' ? { ...payload, noteId: null } : payload])
  return {
    key, intent, noteId, background: residual,
    action: create !== null ? 'create' : text ? 'text' : 'structure',
    receipt: create === null ? undefined : creationReceipt(create, noteId),
    residual,
    draft: snap === null ? undefined : {
      retain: () => retainFailedNoteDraft(snap, id),
      release: (discard, confirmed) => releaseFailedNoteDraft(snap, id, discard, confirmed)
    },
    accept() {
      const now = new Date().toISOString()
      const row: FloatingNote | null = gesture.command === 'remove' ? null : {
        id: noteId, folderId, x: gesture.x, y: gesture.y, content: gesture.content,
        createdAt: gesture.command === 'add' ? now : gesture.row.createdAt, updatedAt: now
      }
      deps.write((st) => ({
        floatingNotes: row === null ? st.floatingNotes.filter(n => n.id !== noteId)
          : gesture.command === 'add' ? [...st.floatingNotes, row]
            : st.floatingNotes.map(n => n.id === noteId ? row : n),
        unfinalized: true, editRevision: st.editRevision + 1
      }))
      if (gesture.command === 'add' && create !== null) gesture.onAccept?.(noteId, create)
    }
  }
}
