import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  configureReaderHistoryBackend,
  resetReaderHistoryBackendForTests,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import {
  clearAllTextHistory,
  readerTextHistoryRegistry,
  readerTextHistoryScope,
  type SharedTextUnitChanges
} from '../../../src/renderer/features/reader/state/reader-text-history'
import { pushSharedTextCommit } from '../../../src/renderer/features/reader/state/reader-text-shared-history'
import { runSharedTextHistory } from '../../../src/renderer/features/reader/state/reader-text-run'
import { presentHistoryRow } from '../../../src/renderer/shared/history/history-write-echo-ledger'
import { textHistoryEchoLedger } from '../../../src/renderer/shared/history/text-history-echo'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'

const TARGET = { paperId: 'p-run-settle', kind: 'annotation-comment', annotationId: 'anno-run' } as const

async function turns(count = 20): Promise<void> {
  for (let index = 0; index < count; index += 1) await Promise.resolve()
}

beforeEach(() => {
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('ws-run-settle')
  resetTabLanes()
  clearAllTextHistory()
})

afterEach(() => {
  resetReaderHistoryBackendForTests()
  resetTabLanes()
  clearAllTextHistory()
})

describe('shared text run settlement pending ledger', () => {
  it('批注反向写上下文携带选中 unit 绑定的 operationUnitId', async () => {
    pushSharedTextCommit(TARGET, 'A', 'B')
    const scope = readerTextHistoryScope(TARGET)
    const unit = readerTextHistoryRegistry.lookup<SharedTextUnitChanges>(scope)!.orderedUnits()[0]!
    textHistoryEchoLedger.setRow(scope, unit.unitId, 'after', presentHistoryRow({ id: 'row-b' }))
    let reverseContext: unknown
    const outcome = await runSharedTextHistory({
      target: TARGET,
      direction: 'undo',
      generationAtStart: 0,
      isGenerationCurrent: () => true,
      preflush: () => Promise.resolve(true),
      reverseWrite: (_value, context) => {
        reverseContext = context
        return Promise.resolve({ ok: true, row: { id: 'row-a' } })
      },
      barePrefill: () => Promise.resolve(false),
      valueAtStart: 'B',
      pendingAtStart: null,
      pendingCommits: () => []
    })
    expect(outcome.status).toBe('applied')
    expect(reverseContext).toMatchObject({ operationUnitId: unit.changes.operationUnitId })
  })

  it('无命令起步待写快照时缺当前端态零补写', async () => {
    pushSharedTextCommit(TARGET, 'A', 'B')
    let barePrefills = 0
    let reverseWrites = 0
    const outcome = await runSharedTextHistory({
      target: TARGET,
      direction: 'undo',
      generationAtStart: 0,
      isGenerationCurrent: () => true,
      preflush: () => Promise.resolve(true),
      reverseWrite: () => {
        reverseWrites += 1
        return Promise.resolve({ ok: true, row: { id: 'row-a' } })
      },
      barePrefill: () => {
        barePrefills += 1
        return Promise.resolve({ ok: true, row: { id: 'row-b' } })
      },
      valueAtStart: 'B',
      pendingCommits: () => [],
      pendingAtStart: null
    })
    expect(outcome.status).toBe('blocked')
    expect(outcome).toMatchObject({ reason: 'gate', message: '补裸预写缺少起步快照' })
    expect(barePrefills).toBe(0)
    expect(reverseWrites).toBe(0)
  })

  it('补裸预写透传命令起步确证端态', async () => {
    pushSharedTextCommit(TARGET, 'A', 'B')
    const scope = readerTextHistoryScope(TARGET)
    const startRow = { id: 'row-start', comment: 'A' }
    let bareExpected: unknown
    let reverseExpected: unknown
    const outcome = await runSharedTextHistory({
      target: TARGET,
      direction: 'undo',
      generationAtStart: 0,
      isGenerationCurrent: () => true,
      preflush: () => Promise.resolve(true),
      reverseWrite: (_value, context) => {
        reverseExpected = context?.expectedRow
        return Promise.resolve({ ok: true, row: { id: 'row-a' } })
      },
      barePrefill: (_value, context) => {
        bareExpected = context?.expectedRow
        return Promise.resolve({ ok: true, row: { id: 'row-b' }, echoUnits: [] })
      },
      commandContext: {
        direction: 'undo',
        authorityEpochAtStart: 0,
        workspaceId: scope.workspaceId,
        expectedRow: startRow,
        contentGeneration: 1
      },
      valueAtStart: 'B',
      pendingAtStart: 'B',
      pendingCommits: () => []
    })
    expect(outcome.status).toBe('applied')
    expect(bareExpected).toBe(startRow)
    expect(reverseExpected).toMatchObject({ id: 'row-b' })
  })

  it('execute 期间后到的 pending 不授权补裸预写', async () => {
    pushSharedTextCommit(TARGET, 'A', 'B')
    const late: Array<{ before: string; after: string }> = []
    let barePrefills = 0
    const outcome = await runSharedTextHistory({
      target: TARGET,
      direction: 'undo',
      generationAtStart: 0,
      isGenerationCurrent: () => true,
      preflush: async () => {
        for (let index = 0; index < 5; index += 1) await Promise.resolve()
        late.push({ before: 'C', after: 'B' })
        return true
      },
      reverseWrite: () => Promise.resolve({ ok: true, row: { id: 'row-a' } }),
      barePrefill: () => {
        barePrefills += 1
        return Promise.resolve({ ok: true, row: { id: 'row-b' } })
      },
      valueAtStart: 'B',
      pendingAtStart: null,
      pendingCommits: () => late
    })
    expect(outcome.status).toBe('blocked')
    expect(outcome).toMatchObject({ message: '补裸预写缺少起步快照' })
    expect(barePrefills).toBe(0)
  })

  it('三单元合并回显后直接检查 pending 台账初始三态', async () => {
    pushSharedTextCommit(TARGET, 'A', 'B')
    const scope = readerTextHistoryScope(TARGET)
    const unit = readerTextHistoryRegistry.lookup<SharedTextUnitChanges>(scope)!.orderedUnits()[0]!
    const physicalA = { id: 'row-a', contentMd: 'A' }
    textHistoryEchoLedger.setRow(scope, unit.unitId, 'after', presentHistoryRow(physicalA))
    const physicalEmpty = { id: 'row-empty', contentMd: '' }
    const pending: Array<{ before: string; after: string }> = []
    let release!: (value: unknown) => void
    const reverse = new Promise((resolve) => { release = resolve })
    const command = runSharedTextHistory({
      target: TARGET,
      direction: 'undo',
      generationAtStart: 0,
      isGenerationCurrent: () => true,
      preflush: () => Promise.resolve(true),
      reverseWrite: () => reverse as Promise<boolean>,
      barePrefill: () => Promise.resolve(false),
      valueAtStart: 'B',
      pendingAtStart: null,
      pendingCommits: () => pending
    })
    await turns()
    pending.push({ before: 'B', after: 'C' }, { before: 'C', after: 'D' })
    release({ ok: true, row: physicalEmpty })
    const outcome = await command
    expect(outcome.status).toBe('applied')
    const ordered = readerTextHistoryRegistry.lookup<SharedTextUnitChanges>(scope)!.orderedUnits()
    const pendingIds = ordered.slice(0, 2).map((item) => item.unitId)
    expect(pendingIds).toEqual([`${unit.unitId}:pending:0`, `${unit.unitId}:pending:1`])
    expect(textHistoryEchoLedger.get(scope, pendingIds[0]!)).toEqual({
      beforeRow: { kind: 'present', row: physicalEmpty },
      afterRow: { kind: 'pending' }
    })
    expect(textHistoryEchoLedger.get(scope, pendingIds[1]!)).toEqual({
      beforeRow: { kind: 'pending' },
      afterRow: { kind: 'pending' }
    })
  })
})
