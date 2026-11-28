import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('reader history 生产生命周期接线', () => {
  it('workspace 当前课题与 open/close 注入共享 scope', () => {
    const workspace = readFileSync('src/renderer/features/workspaces/workspace.store.ts', 'utf-8')
    expect(workspace).toContain('setReaderHistoryWorkspaceId')
    const load = readFileSync('src/renderer/features/reader/state/reader-store-load.ts', 'utf-8')
    expect(load).toContain('openReaderOpHistory')
    const store = readFileSync('src/renderer/features/reader/state/reader.store.ts', 'utf-8')
    expect(store).toContain('clearAllReaderOpHistory')
  })
})
