// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests, setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import { TextController } from '../../../src/renderer/features/reader/state/reader-text-controller'
import {
  clearAllTextHistory,
  readerTextHistoryRegistry,
  readerTextHistoryScope,
  type SharedTextUnitChanges
} from '../../../src/renderer/features/reader/state/reader-text-history'
import { textHistoryEchoLedger } from '../../../src/renderer/shared/history/text-history-echo'

const TARGET = { paperId: 'p-shared-text', kind: 'paper-note' } as const

async function turns(n = 20): Promise<void> {
  for (let i = 0; i < n; i++) await Promise.resolve()
}

type TextRawEcho = { ok: boolean; row: unknown | null }

function deferred(): { promise: Promise<boolean | TextRawEcho>; resolve(value: boolean | TextRawEcho): void } {
  let resolve!: (value: boolean | TextRawEcho) => void
  const promise = new Promise<boolean | TextRawEcho>((r) => { resolve = r })
  return { promise, resolve }
}

function makeController() {
  let historyCalls = 0
  let commandContext = {
    direction: 'undo' as const,
    authorityEpochAtStart: 0,
    workspaceId: 'ws-text',
    expectedRow: null,
    contentGeneration: 1
  }
  const ctl = new TextController(TARGET, '', {
    persist: (value, context) => {
      if (context?.historyScope !== undefined && context.unitIds !== undefined) {
        textHistoryEchoLedger.echoUnits(
          context.historyScope,
          context.unitIds,
          { id: 'row-pre' },
          value
        )
      }
      return Promise.resolve(true)
    },
    persistRaw: () => Promise.resolve({ ok: true, row: { id: 'row-pre' } }),
    captureHistoryContext: () => commandContext,
    historyWriteRaw: (value, context) => {
      historyCalls += 1
      receivedContext = context
      return value === '' ? blocked.promise : Promise.resolve({ ok: true, row: { id: `row-${value}` } })
    },
    onChange: () => undefined
  })
  ctl.attach()
  return { ctl, historyCalls: () => historyCalls, setContext: (next: typeof commandContext) => { commandContext = next } }
}

let ctl: TextController | null = null
let blocked = deferred()
let receivedContext: unknown = undefined

beforeEach(() => {
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('ws-text')
  resetTabLanes()
  clearAllTextHistory()
  blocked = deferred()
  receivedContext = undefined
})

afterEach(async () => {
  blocked.resolve(true)
  if (ctl !== null) {
    await ctl.undo().catch(() => false)
    ctl.dispose()
  }
  ctl = null
  resetReaderHistoryBackendForTests()
  resetTabLanes()
  clearAllTextHistory()
})

describe('reader 文本层共享 history', () => {
  it('正常提交和 undo 只使用 shared registry 栈', async () => {
    const world = makeController()
    ctl = world.ctl
    ctl.edit('a')
    await ctl.flush()
    const scope = readerTextHistoryScope(TARGET)
    const stack = readerTextHistoryRegistry.lookup<SharedTextUnitChanges>(scope)
    expect(stack?.depth('undo')).toBe(1)
    expect(stack?.peek('undo')?.changes.value).toBe('')

    blocked.resolve({ ok: true, row: { id: 'row-undo' } })
    expect(await ctl.undo()).toBe(true)
    expect(ctl.view()).toMatchObject({ comment: '', saveState: 'saved' })
    expect(world.historyCalls()).toBe(1)
    expect(stack?.depth('undo')).toBe(0)
    expect(stack?.depth('redo')).toBe(1)
    expect(await ctl.redo()).toBe(true)
    expect(ctl.view()).toMatchObject({ comment: 'a', saveState: 'saved' })
    expect(stack?.depth('undo')).toBe(1)
    expect(stack?.depth('redo')).toBe(0)
  })

  it('反向写携带 undo 命令起步捕获的上下文', async () => {
    const world = makeController()
    ctl = world.ctl
    ctl.edit('a')
    await ctl.flush()
    const undoing = ctl.undo()
    await turns()
    expect(world.historyCalls()).toBe(1)
    world.setContext({
      direction: 'undo' as const,
      authorityEpochAtStart: 0,
      workspaceId: 'ws-text',
      expectedRow: null,
      contentGeneration: 2
    })
    blocked.resolve({ ok: true, row: { id: 'row-undo' } })
    expect(await undoing).toBe(true)
    expect(receivedContext).toEqual({
      direction: 'undo',
      authorityEpochAtStart: 0,
      workspaceId: 'ws-text',
      expectedRow: { id: 'row-pre' },
      contentGeneration: 1,
      historyScope: expect.any(Object),
      selectedUnitId: expect.any(String),
      unitIds: expect.any(Array)
    })
  })

  it('结构代际推进使在途命令失效：反向写不结算、栈与显示值不动', async () => {
    const world = makeController()
    ctl = world.ctl
    ctl.edit('a')
    await ctl.flush()
    const scope = readerTextHistoryScope(TARGET)
    const stack = readerTextHistoryRegistry.lookup<SharedTextUnitChanges>(scope)
    const undoing = ctl.undo()
    await turns()
    expect(world.historyCalls()).toBe(1)
    blocked.resolve({ ok: false, row: null })
    expect(await undoing).toBe(false)
    expect(stack?.depth('undo')).toBe(1)
    expect(ctl.view().comment).toBe('a')
  })
})
