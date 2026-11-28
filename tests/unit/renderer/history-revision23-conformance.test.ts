import { describe, expect, it, vi } from 'vitest'
import { createHistoryRegistry } from '../../../src/renderer/shared/history/history-registry'
import { makeRunHistory } from '../../../src/renderer/shared/history/run-history'
import { textUnit, type TextPayload } from './history-conformance-fixtures'

const scope = { workspaceId: 'workspace', domain: 'reader-text' as const, scopeId: ['note', 'paper'] as [string, string], sessionGeneration: 1 }

type Payload = TextPayload
const unit = (id: string, before: string, after: string): HistoryUnit<Payload> => ({
  ...textUnit(id, before, after),
  unitId: id,
  scope
})

import type { HistoryUnit } from '../../../src/renderer/shared/history/history-types'

describe('revision 23 共享内核扩展', () => {
  it('beforePrepare 传给 prepare 的对象与 peek 完全相同，execute 取 prepare 后新顶', async () => {
    const registry = createHistoryRegistry()
    const stack = registry.open<Payload>(scope, { redoOrder: 'head' })
    const first = unit('a', '', 'a')
    stack.push(first)
    stack.push(unit('b', 'a', 'b'))
    let prepared: { unitId: string } | null | undefined
    const execute = vi.fn(async (selected: HistoryUnit<Payload>) => ({ status: 'applied' as const, echo: selected.unitId }))
    const outcome = await makeRunHistory(registry)(scope, 'undo', {
      admitCommand: () => true,
      inLane: (task) => task(),
      selectAt: 'beforePrepare',
      prepare: async (selected) => {
        prepared = selected
        return { status: 'applied', echo: undefined }
      },
      execute,
      settlement: (selected) => ({ opposite: selected, pending: [], missingPolicy: 'skipMissing' }),
      apply: () => undefined
    })
    expect(prepared).toBe(stack === undefined ? null : registry.lookup<Payload>(scope)?.peek('redo'))
    expect(prepared).not.toBeUndefined()
    expect(prepared!.unitId).toBe('b')
    expect(execute.mock.calls[0]?.[0]).toBe(prepared)
    expect(outcome).toEqual({ status: 'applied', echo: 'b' })
  })

  it('afterPrepare 尚无选中项时 prepare 收 null，execute 取 prepare 后新顶', async () => {
    const registry = createHistoryRegistry()
    const stack = registry.open<Payload>(scope, { redoOrder: 'head' })
    stack.push(unit('a', '', 'a'))
    let prepared: { unitId: string } | null | undefined
    await makeRunHistory(registry)(scope, 'undo', {
      admitCommand: () => true,
      inLane: (task) => task(),
      selectAt: 'afterPrepare',
      prepare: async (selected) => {
        prepared = selected
        stack.push(unit('b', '', 'b'))
        return { status: 'applied', echo: undefined }
      },
      execute: async (selected) => ({ status: 'applied', echo: selected.unitId }),
      settlement: (selected) => ({ opposite: selected, pending: [], missingPolicy: 'skipMissing' }),
      apply: () => undefined
    })
    expect(prepared).toBeNull()
  })

  it.each(['head', 'tail'] as const)('%s future 在连续两次 undo 后按逻辑时间返回 [A,B,C]', async (redoOrder) => {
    const registry = createHistoryRegistry()
    const stack = registry.open<Payload>(scope, { redoOrder })
    stack.push(unit('a', '', 'a'))
    stack.push(unit('b', 'a', 'b'))
    stack.push(unit('c', 'b', 'c'))
    for (const id of ['c', 'b']) {
      const selected = stack.peek('undo')!
      expect(selected.unitId).toBe(id)
      expect(stack.settle({ ...scope, direction: 'undo', unitId: selected.unitId, unit: selected }, selected, [], 'skipMissing')).toBe(true)
    }
    const ordered = stack.orderedUnits()
    expect(ordered.map((item) => item.unitId)).toEqual(['a', 'b', 'c'])
    expect(Object.isFrozen(ordered)).toBe(true)
    expect(() => {
      const writable = ordered as unknown as HistoryUnit<Payload>[]
      writable[0] = unit('mutated', '', 'x')
    }).toThrow()
  })
})
