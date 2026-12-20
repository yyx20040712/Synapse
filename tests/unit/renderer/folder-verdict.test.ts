import { expect, it } from 'vitest'
import { folderVerdict } from '../../../src/renderer/app/topic-finalize/folder-verdict'

const source = { workspaceId: 'w', generation: 'g', folderId: 'a', folderEpoch: 2 }
const clean = { source, version: 9, hasHistory: false, hasRecoverableRemount: false, hasInFlight: false }
const allowed = { blocked: false, sameFolder: false, pending: false, modified: false }

it('来源未核清或命令冲突优先；同夹可交接原稿，不因存在工作而要求定稿', () => {
  const same = { ...allowed, sameFolder: true, pending: true, modified: true }
  expect(folderVerdict({ ...same, blocked: true })).toBe('blocked')
  expect(folderVerdict(same)).toBe('same')
})

it('未完操作先于工作确认；只有两端都查净才能进入', () => {
  expect(folderVerdict({ ...allowed, pending: true, modified: true })).toBe('settle')
  expect(folderVerdict({ ...allowed, work: { ...clean, hasInFlight: true, hasHistory: true } })).toBe('settle')
  expect(folderVerdict(allowed)).toBe('inspect')
  expect(folderVerdict({ ...allowed, work: clean })).toBe('enter')
})

it('未确认实改、有效历史与可恢复重挂任一项均需确认', () => {
  expect(folderVerdict({ ...allowed, modified: true, work: clean })).toBe('confirm')
  expect(folderVerdict({ ...allowed, work: { ...clean, hasHistory: true } })).toBe('confirm')
  expect(folderVerdict({ ...allowed, work: { ...clean, hasRecoverableRemount: true } })).toBe('confirm')
})
