// @vitest-environment jsdom
/**
 * [F-UNDOHIST-03 W11-X] B8 首撤同 ID 重读合约件（兄弟件——既有 570 行锁件
 * lineage-history-unit.test.ts 零改动）。合约（INV-153 flush-then-unit 细化）：run 起步只冻结
 * 方向与原顶身份（unitId）；预 drain／必要和解落定后同 ID 重读该方向当前顶对象——执行载荷=
 * 当前对象的 changes（预 drain 的写回显已经 reanchorHistory 以同 ID 新对象再锚 createdAt，旧
 * 对象 changes 携乐观时戳会被 main 指纹拒）；换顶/空顶/换代/drain 失败/和解未应用零
 * history-unit 派发、不弹栈、U 不变；undo/redo 对称。main 侧「真正不同 label/锚/身份仍拒、
 * 整 unit 零写」负证在 tests/unit/services/lineage-history-unit.service.test.ts（本件不重复）。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../../utils/api-client-mock'
import { echoHistoryUnit } from '../../../utils/lineage-history-stub'

const stubApi = makeApiStub({ lineage: { upsertEdge: vi.fn(), historyUnit: vi.fn() } })

import { useLineageStore } from '../../../../src/renderer/features/lineage/lineage.store'
import {
  createHistoryUnit,
  type HistoryUnitDeps,
  type HistoryUnitHost
} from '../../../../src/renderer/features/lineage/lineage-history-unit'
import type { LineageHistoryEntry } from '../../../../src/renderer/features/lineage/lineage-session-model'
import { LINE_TYPE_DEFAULT_NAME, type LineageEdge, type LineageNode } from '../../../../src/shared/models/lineage'
import type { LineageEntityDelta, LineageHistoryUnitReq } from '../../../../src/shared/ipc/lineage-history.schemas'

const SIX = Array.from({ length: 6 }, () => LINE_TYPE_DEFAULT_NAME)
const nodeRow = (id: string, x = 0): LineageNode =>
  ({ id, paperId: `paper-${id}`, title: `节点${id}`, year: 2020, x, y: 0, month: null, slot: null, folderId: '__main__', createdAt: 't0', updatedAt: 't0' })
const edgeRow = (id: string, from: string, to: string): LineageEdge =>
  ({ id, fromNode: from, toNode: to, label: '', dashed: false, color: '#111827', via: undefined, createdAt: 't0', updatedAt: 't0' }) as LineageEdge
const state = () => useLineageStore.getState()
const unitCalls = (): LineageHistoryUnitReq[] => stubApi.lineage.historyUnit.mock.calls.map((c) => c[0] as LineageHistoryUnitReq)

beforeEach(() => {
  stubApi.lineage.upsertEdge.mockReset()
  stubApi.lineage.historyUnit.mockReset()
  stubApi.lineage.upsertEdge.mockImplementation(async (req: { id?: string; from: string; to: string }) =>
    ({ ok: true, data: { ...edgeRow(req.id ?? 'x', req.from, req.to), createdAt: 'server-created', updatedAt: 'server' } })
  )
  stubApi.lineage.historyUnit.mockImplementation(echoHistoryUnit)
  useLineageStore.setState({
    nodes: [], edges: [], floatingNotes: [], lineTypeNames: [...SIX], status: 'ready', error: null,
    folderId: '__main__', saveStatus: 'clean', lastWriteError: null, lastWriteErrorSource: null,
    queue: [], flushing: false, inflight: null, needsReload: false, invalidationEpoch: 0,
    undoStack: [], redoStack: [], unfinalized: false, editRevision: 0, staleHistory: null
  })
})

describe('W11-X B8 首撤同 ID 重读（真实 store 链）', () => {
  it('画线未落库即首撤：预 drain 回显再锚后，请求携服务器 createdAt（非乐观时戳）；一次点击落定', async () => {
    useLineageStore.setState({ nodes: [nodeRow('A'), nodeRow('B')] })
    const drawn = state().drawEdge('A', 'B', { label: '', dashed: false, color: '#111827', fromAnchor: { side: 'right', slot: 0 }, toAnchor: { side: 'left', slot: 0 } })
    if (!drawn.ok) throw new Error(`画线被拒：${drawn.reason}`) // narrow 后取 id（先验前提守卫）
    const optimisticAt = state().edges[0]!.createdAt
    expect(await state().undo()).toBe(true)
    expect(unitCalls()).toHaveLength(1) // 一次用户点击=恰一次逆请求
    const delta = unitCalls()[0]!.changes[0] as { kind: string; id: string; after: { createdAt: string } }
    expect(delta).toMatchObject({ kind: 'edge', id: drawn.id })
    expect(delta.after.createdAt).toBe('server-created') // 同 ID 重读后的再锚载荷（旧实现发乐观时戳=HISTORY_STALE 红）
    expect(delta.after.createdAt).not.toBe(optimisticAt)
    expect(state().undoStack).toHaveLength(0) // 无 stale 告警/丢弃出口——首撤即移栈
    expect(state().redoStack.map((e) => e.id)).toEqual([unitCalls()[0]!.unitId])
    expect(state().edges).toHaveLength(0) // 建边被撤销
    expect(await state().redo()).toBe(true)
    expect(state().edges[0]).toMatchObject({ id: drawn.id, createdAt: 'server-created' }) // redo 恢复原 id/创建时间
  })
})

// ── 直构合约面（createHistoryUnit 纯编排——drain/和解/historyUnit 受控注入）──

interface Harness {
  deps: HistoryUnitDeps
  unit: { run(direction: 'undo' | 'redo'): Promise<boolean> }
  calls: LineageHistoryUnitReq[]
  host(): HistoryUnitHost
  replaceTop(direction: 'undo' | 'redo', entry: LineageHistoryEntry): void
  bumpGeneration(): void
}

function makeHarness(init: Partial<HistoryUnitHost> = {}): Harness {
  let gen = 0
  let host: HistoryUnitHost = {
    nodes: [], edges: [], floatingNotes: [], lineTypeNames: [...SIX], folderId: 'f-x',
    queue: [], needsReload: false, saveStatus: 'clean', lastWriteError: null, lastWriteErrorSource: null,
    inflight: null, undoStack: [], redoStack: [], staleHistory: null, unfinalized: false, editRevision: 0,
    ...init
  }
  const calls: LineageHistoryUnitReq[] = []
  const deps: HistoryUnitDeps = {
    get: () => host,
    set: (patch) => {
      host = { ...host, ...(typeof patch === 'function' ? patch(host) : patch) }
    },
    sessionGeneration: () => gen,
    drain: async () => ({ ok: true, conflictTouched: false, conflictMessage: null }),
    reconcile: async () => 'applied',
    historyUnit: async (req) => {
      calls.push(req)
      // 端口契约=已解包的 LineageHistoryUnitRes（Result 信封在 store 装配位 unwrap）
      return { folderId: req.folderId, unitId: req.unitId, nodes: [], edges: [], floatingNotes: [], lineTypeNames: [...SIX] }
    }
  }
  return {
    deps,
    unit: createHistoryUnit(deps),
    calls,
    host: () => host,
    replaceTop(direction, entry) {
      const stack = direction === 'undo' ? [...host.undoStack] : [...host.redoStack]
      stack[stack.length - 1] = entry
      host = direction === 'undo' ? { ...host, undoStack: stack } : { ...host, redoStack: stack }
    },
    bumpGeneration() {
      gen += 1
    }
  }
}

const deltaOf = (createdAt: string): LineageEntityDelta =>
  ({ kind: 'node', id: 'A', before: nodeRow('A'), after: { ...nodeRow('A', 30), createdAt } })
const entryOf = (id: string, changes: LineageEntityDelta[]): LineageHistoryEntry =>
  ({ id, folderId: 'f-x', command: 'moveNode', changes })

describe('W11-X B8 同 ID 重读（直构合约面）', () => {
  const drainEcho = (h: Harness, direction: 'undo' | 'redo', next: LineageHistoryEntry, ok = true) => {
    h.deps.drain = async () => {
      if (ok) h.replaceTop(direction, next) // 预 drain 写回显=同 ID 再锚新对象（reanchorHistory 语义）
      return { ok, conflictTouched: false, conflictMessage: null }
    }
  }

  it.each(['undo', 'redo'] as const)('%s 对称面：发起后同 ID 换对象——派发携新对象 changes、仍用原 unitId、恰一次移栈', async (direction) => {
    const fresh = [deltaOf('srv-ts')]
    const top = entryOf('u1', [deltaOf('t0')])
    const h = makeHarness(direction === 'undo' ? { undoStack: [top] } : { redoStack: [top] })
    drainEcho(h, direction, { ...top, changes: fresh })
    expect(await h.unit.run(direction)).toBe(true)
    expect(h.calls).toHaveLength(1)
    expect(h.calls[0]).toMatchObject({ folderId: 'f-x', direction, unitId: 'u1' })
    expect(h.calls[0]!.changes).toBe(fresh) // 旧实现发发起时旧对象 changes（乐观时戳）——本断言红
    expect(direction === 'undo' ? h.host().undoStack : h.host().redoStack).toHaveLength(0)
    expect((direction === 'undo' ? h.host().redoStack : h.host().undoStack).map((e) => e.id)).toEqual(['u1'])
  })

  it('零派发分支（两方向）：换顶/空顶/换代/drain 失败/和解未应用——零派发、不弹栈、U 不变', async () => {
    // 期望栈长按「drain 回显的合法变化已入账」声明；逆向命令自身零副作用=零派发＋栈长不再变＋U 不变
    const setDrain = (h: Harness, body: (h: Harness) => boolean): void => {
      h.deps.drain = async () => ({ ok: body(h), conflictTouched: false, conflictMessage: null })
    }
    const swapTop = (h: Harness, d: 'undo' | 'redo'): void =>
      setDrain(h, (hh) => { hh.replaceTop(d, entryOf('u-other', [deltaOf('t0')])); return true })
    const clearTop = (h: Harness, d: 'undo' | 'redo'): void =>
      setDrain(h, (hh) => { hh.deps.set(d === 'undo' ? { undoStack: [] } : { redoStack: [] }); return true })
    const bumpGen = (h: Harness): void => setDrain(h, (hh) => { hh.bumpGeneration(); return true })
    const settleNot = (h: Harness, o: 'dropped' | 'failed'): void => {
      h.deps.set({ needsReload: true })
      h.deps.reconcile = async () => o
    }
    const cases: Array<[string, 'undo' | 'redo', (h: Harness) => void, number, number]> = [
      ['换顶（drain 期顶换他项 id）', 'undo', (h) => swapTop(h, 'undo'), 1, 0],
      ['换顶（redo 方向）', 'redo', (h) => swapTop(h, 'redo'), 0, 1],
      ['空顶（drain 期顶被清）', 'undo', (h) => clearTop(h, 'undo'), 0, 0],
      ['空顶（redo 方向）', 'redo', (h) => clearTop(h, 'redo'), 0, 0],
      ['换代（drain 期会话代际递增）', 'undo', bumpGen, 1, 0],
      ['换代（redo 方向）', 'redo', bumpGen, 0, 1],
      ['drain 失败（redo 方向）', 'redo', (h) => setDrain(h, () => false), 0, 1],
      ['和解未应用（dropped）', 'undo', (h) => settleNot(h, 'dropped'), 1, 0],
      ['和解未应用（redo 方向 failed）', 'redo', (h) => settleNot(h, 'failed'), 0, 1]
    ]
    for (const [label, direction, mutate, wantUndo, wantRedo] of cases) {
      const top = entryOf('u1', [deltaOf('t0')])
      const h = makeHarness(direction === 'undo' ? { undoStack: [top] } : { redoStack: [top] })
      mutate(h)
      const uBefore = h.host().unfinalized
      expect(await h.unit.run(direction), label).toBe(false)
      expect(h.calls, label).toHaveLength(0) // 零 history-unit 派发
      expect(h.host().undoStack, label).toHaveLength(wantUndo) // 不弹栈（栈长=drain 合法变化后的期望值）
      expect(h.host().redoStack, label).toHaveLength(wantRedo)
      expect(h.host().unfinalized, label).toBe(uBefore) // U 不因逆向命令变化
      expect(h.host().lastWriteError, label).toBeNull()
    }
  })
})
