// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import {
  configureReaderHistoryBackend,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import {
  noteHistoryCommandContext,
  recordNoteAuthority,
  recordNoteAuthorityEcho,
  resetNoteAuthorityForTests,
  type NoteEchoSource
} from '../../../src/renderer/features/notes/notes-authority'
import type { Note } from '../../../src/shared/models/note'

const P = 'p-note-history'
const row = (contentMd: string, updatedAt = `${contentMd}-time`): Note => ({
  id: 'n-history',
  paperId: P,
  contentMd,
  createdAt: 'created',
  updatedAt
})

beforeEach(() => {
  resetReaderHistoryBackendForTests()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('ws-note-history')
  resetNoteAuthorityForTests()
})

describe('总评历史端态', () => {
  it.each([
    ['undo 后回显锚定 redo', 'undo'] as const,
    ['redo 后回显锚定 undo', 'redo'] as const
  ])('%s', (_title, source: NoteEchoSource) => {
    recordNoteAuthorityEcho(row('before'), 'ordinary')
    recordNoteAuthorityEcho(row(source === 'undo' ? '' : 'restored'), source)
    expect(noteHistoryCommandContext(P, source === 'undo' ? 'redo' : 'undo')?.expectedRow)
      .toEqual(row(source === 'undo' ? '' : 'restored'))
  })

  it('普通回显锚定 undo，导入重读不改任何历史端态', () => {
    recordNoteAuthorityEcho(row('ordinary echo'), 'ordinary')
    recordNoteAuthority(row('imported'))
    expect(noteHistoryCommandContext(P, 'undo')?.expectedRow).toEqual(row('ordinary echo'))
    expect(noteHistoryCommandContext(P, 'redo')?.expectedRow).toBeNull()
  })
})
