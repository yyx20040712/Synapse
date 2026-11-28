// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TextController } from '../../../src/renderer/features/reader/state/reader-text-controller'
import {
  clearAllTextHistory,
  pushTextCommit,
  readerTextHistoryRegistry,
  readerTextHistoryScope,
  type SharedTextUnitChanges
} from '../../../src/renderer/features/reader/state/reader-text-history'
import { textHistoryEchoLedger } from '../../../src/renderer/shared/history/text-history-echo'
import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests, setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import { laneDrain, resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'

const TARGET = { paperId: 'p-r26', kind: 'paper-note' } as const
const WORKSPACE = 'ws-r26'

type Row = { id: string; paperId: string; contentMd: string; createdAt: string; updatedAt: string }
function row(content: string, seq: number): Row {
  return { id: 'n-r26', paperId: TARGET.paperId, contentMd: content, createdAt: 'created', updatedAt: `${content || 'empty'}-${seq}` }
}

function makeController(options: { persist?: (call: number) => boolean; persistRaw?: (call: number) => boolean; rawEcho?: boolean; historyWrite?: (call: number) => Promise<boolean> } = {}) {
  const writes: Array<{ kind: 'persist' | 'raw' | 'history'; value: string; expected: unknown }> = []
  let persist = 0
  let raw = 0
  let history = 0
  let rowSeq = 0
  const ctl = new TextController(TARGET, '', {
    persist: async (value, context) => {
      persist += 1
      writes.push({ kind: 'persist', value, expected: context?.expectedRow })
      const ok = options.persist?.(persist) ?? true
      if (!ok) return false
      const saved = row(value, ++rowSeq)
      if (context?.historyScope !== undefined && context.unitIds !== undefined) {
        textHistoryEchoLedger.echoUnits(context.historyScope, context.unitIds, saved, value)
      }
      return true
    },
    persistRaw: async (value, context) => {
      raw += 1
      const ok = options.persistRaw?.(raw) ?? true
      writes.push({ kind: 'raw', value, expected: context?.expectedRow })
      if (!ok) return { ok: false, row: null, echoUnits: [] }
      const saved = row(value, ++rowSeq)
      const echoUnits = options.rawEcho === false ? [] : context?.unitIds?.map((unit) => ({ unitId: unit.unitId }))
      return { ok: true, row: saved, echoUnits }
    },
    historyWriteRaw: async (value, context) => {
      history += 1
      const ok = options.historyWrite?.(history) ?? true
      writes.push({ kind: 'history', value, expected: context?.expectedRow })
      if (!ok) return { ok: false, row: null }
      const saved = row(value, ++rowSeq)
      if (context?.historyScope !== undefined && context.selectedUnitId !== undefined) {
        textHistoryEchoLedger.echoReverse(context.historyScope, context.selectedUnitId, context.direction, saved)
      }
      return { ok: true, row: saved }
    },
    onChange: () => undefined
  })
  ctl.attach()
  return {
    ctl,
    writes,
    counts: () => ({ persist, raw, history })
  }
}

function deferredHistory(): { promise: Promise<boolean>; resolve(value: boolean): void } {
  let resolve!: (value: boolean) => void
  const promise = new Promise<boolean>((done) => { resolve = done })
  return { promise, resolve }
}

async function turns(count = 20): Promise<void> {
  for (let index = 0; index < count; index += 1) await Promise.resolve()
}

function stack(): NonNullable<ReturnType<typeof readerTextHistoryRegistry.lookup<SharedTextUnitChanges>>> {
  const scope = readerTextHistoryScope(TARGET)
  const stack = readerTextHistoryRegistry.lookup<SharedTextUnitChanges>(scope)
  expect(stack).toBeDefined()
  return stack!
}

beforeEach(() => {
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId(WORKSPACE)
  resetTabLanes()
  clearAllTextHistory()
})

afterEach(() => {
  resetReaderHistoryBackendForTests()
  resetTabLanes()
  clearAllTextHistory()
})

describe('revision 26 总评组合态与台账', () => {
  it('original→first 立即撤销逐步使用真实 expected', async () => {
    const world = makeController()
    world.ctl.edit('A')
    await world.ctl.flush()
    expect(await world.ctl.undo()).toBe(true)
    expect(world.ctl.view().comment).toBe('')
    expect(world.writes.map((write) => [write.kind, write.value, write.expected])).toEqual([
      ['persist', 'A', null],
      ['history', '', expect.objectContaining({ contentMd: 'A', updatedAt: 'A-1' })]
    ])
  })

  it('既有普通写未覆盖起步新闭合单元时先补裸预写再反向写', async () => {
    const world = makeController({ persist: (call) => call !== 2, historyWrite: (call) => call === 1 ? reverse.promise : Promise.resolve(true) })
    world.ctl.edit('A')
    await world.ctl.flush()
    const reverse = deferredHistory()
    const undoing = world.ctl.undo()
    await turns(100)
    world.ctl.edit('B')
    world.ctl.blur()
    reverse.resolve(true)
    expect(await undoing).toBe(true)
    await laneDrain(TARGET.paperId)
    expect(world.ctl.view().comment).toBe('B')
    expect(await world.ctl.undo()).toBe(true)
    expect(world.ctl.view().comment).toBe('')
    expect(world.writes.filter((write) => write.kind !== 'persist').map((write) => [write.kind, write.value])).toEqual([
      ['history', ''],
      ['raw', 'B'],
      ['history', '']
    ])
    const secondExpected = world.writes.at(-1)?.expected as Row
    expect(secondExpected).toMatchObject({ contentMd: 'B', updatedAt: 'B-3' })
  })

  it('补裸预写失败时零反向写、栈身份与深度不变', async () => {
    const seed = makeController({
      persist: (call) => call !== 2,
      rawEcho: false,
      persistRaw: (call) => call === 1,
      historyWrite: (call) => call === 1 ? reverse.promise : Promise.resolve(true)
    })
    seed.ctl.edit('A')
    await seed.ctl.flush()
    const reverse = deferredHistory()
    const undoing = seed.ctl.undo()
    await turns(100)
    seed.ctl.edit('B')
    seed.ctl.blur()
    reverse.resolve(true)
    expect(await undoing).toBe(true)
    await laneDrain(TARGET.paperId)
    expect(await seed.ctl.undo()).toBe(false)
    expect(seed.ctl.view().comment).toBe('B')
    expect(seed.writes.filter((write) => write.kind === 'history')).toHaveLength(1)
    expect(seed.counts().raw).toBe(2)
    expect(stack().depth('undo')).toBe(1)
  })

  it('前驱普通写失败时组合态零裸预写零反向写', async () => {
    const world = makeController()
    world.ctl.syncExternal('C', true)
    pushTextCommit(TARGET, 'A', 'B')
    pushTextCommit(TARGET, 'B', 'C')
    const predecessorId = stack().orderedUnits()[0]!.unitId
    // 模拟前驱普通写失败：U1 的 after 端保持 pending，命令不得擅自补认后逆写。
    textHistoryEchoLedger.setRow(readerTextHistoryScope(TARGET), predecessorId, 'after', { kind: 'pending' })
    expect(await world.ctl.undo()).toBe(false)
    expect(world.ctl.view().comment).toBe('C')
    expect(world.writes.filter((write) => write.kind !== 'persist')).toHaveLength(0)
    expect(world.counts().raw).toBe(0)
    expect(stack().depth('undo')).toBe(2)
  })

  it('撤销后新编辑清 future，不继承旧分支', async () => {
    const world = makeController()
    world.ctl.edit('A')
    await world.ctl.flush()
    expect(await world.ctl.undo()).toBe(true)
    world.ctl.edit('new')
    await world.ctl.flush()
    expect(stack().depth('redo')).toBe(0)
    expect(stack().depth('undo')).toBe(1)
    expect(await world.ctl.undo()).toBe(true)
    expect(world.ctl.view().comment).toBe('')
  })
})
