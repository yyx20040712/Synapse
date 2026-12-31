// @vitest-environment jsdom
/**
 * [Task 4 T6 拆件自 lineage/lineage-history-unit.test.ts]
 * [B4 L1 / 设计稿 §2.6 10/34a-34d] 和解链任务（lineage-write-conflicts 纯编排）：
 * 单飞复用/epoch 推进/会话切离/应用判据失败/读失败；原 describe 与夹具注释随迁。
 * main 侧事务语义见 tests/unit/services/lineage-history-unit.service.test.ts。
 * always-active。
 */
import { describe, expect, it, vi } from 'vitest'
import {
  createReconcileTask,
  resetInflightRead
} from '../../../../src/renderer/features/lineage/lineage-write-conflicts'
import { defaultLineTypeNames, type LineageEdge, type LineageNode } from '../../../../src/shared/models/lineage'
import type { LineageGraphRes } from '../../../../src/shared/ipc/schemas'

function node(id: string, patch: Partial<LineageNode> = {}): LineageNode {
  return {
    id,
    paperId: `paper-${id}`,
    title: `节点${id}`,
    year: 2020,
    x: 0,
    y: 0,
    month: null,
    slot: null,
    folderId: '__main__',
    createdAt: 't0',
    updatedAt: 't0',
    ...patch
  }
}
/** 库态图（graph 单读形） */
const rawGraph = (nodes: LineageNode[], edges: LineageEdge[] = []): LineageGraphRes =>
  ({ nodes, edges, paperMetrics: {}, pubNos: {}, tagNames: {}, lineTypeNames: defaultLineTypeNames(), floatingNotes: [] })

const settle = async (turns = 10): Promise<void> => {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}

describe('和解链任务（lineage-write-conflicts 纯编排——§2.6 10/34a-34d）', () => {
  interface FakeSession {
    folderId: string
    invalidationEpoch: number
  }
  const setup = (initial: FakeSession) => {
    const session: FakeSession = { ...initial }
    const read = vi.fn(async () => rawGraph([node('A')]))
    const apply = vi.fn((_g: LineageGraphRes, identity: { folderId: string; epoch: number }) => identity.epoch === session.invalidationEpoch && identity.folderId === session.folderId)
    const task = createReconcileTask({ get: () => session, read, apply })
    return { session, read, apply, task }
  }

  it('成功应用（10b）：read 一次、apply 携读捕获身份→applied', async () => {
    const { task, read, apply } = setup({ folderId: 'f-a', invalidationEpoch: 3 })
    expect(await task.run()).toBe('applied')
    expect(read).toHaveBeenCalledTimes(1)
    expect(apply).toHaveBeenCalledWith(expect.anything(), { folderId: 'f-a', epoch: 3 })
  })

  it('在途单飞读复用（34a）：同身份并发两次 run→read 一次；epoch 已推进的旧读不可复用→按当前 epoch 重新单飞（#43：旧读不得应用）', async () => {
    resetInflightRead()
    // 复用面：同身份并发两次 run 共用在途单飞句柄
    let release!: (v: LineageGraphRes) => void
    const session = { folderId: 'f-a', invalidationEpoch: 0 }
    const read = vi.fn(() => new Promise<LineageGraphRes>((r) => { release = r }))
    const apply = vi.fn(() => true)
    const task = createReconcileTask({ get: () => session, read, apply })
    const p1 = task.run()
    const p2 = task.run()
    expect(read).toHaveBeenCalledTimes(1) // 不并发第二读
    release(rawGraph([node('A')]))
    expect(await Promise.all([p1, p2])).toEqual(['applied', 'applied'])
    // epoch 推进面：事件前发起的旧读（epoch 0）不可复用、不得应用
    resetInflightRead()
    const gates: Array<(v: LineageGraphRes) => void> = []
    const read2 = vi.fn(() => new Promise<LineageGraphRes>((r) => { gates.push(r) }))
    const applied: Array<{ epoch: number; firstId: string | undefined }> = []
    const apply2 = vi.fn((g: LineageGraphRes, id: { epoch: number }) => {
      if (id.epoch !== session.invalidationEpoch) return false
      applied.push({ epoch: id.epoch, firstId: g.nodes[0]?.id })
      return true
    })
    const task2 = createReconcileTask({ get: () => session, read: read2, apply: apply2 })
    const old = task2.run() // 捕获 epoch 0
    session.invalidationEpoch = 1 // 事件推进
    const fresh = task2.run() // 旧读不可复用→按当前 epoch 重新单飞
    expect(read2).toHaveBeenCalledTimes(2) // 在途恰两读（各自 epoch）
    gates[1]!(rawGraph([node('B')])) // 新读（epoch 1）先到：应用
    expect(await fresh).toBe('applied')
    gates[0]!(rawGraph([node('A')])) // 旧读（epoch 0）后到：不得应用
    await settle()
    expect(read2).toHaveBeenCalledTimes(3) // 旧读被丢→按当前 epoch 显式续拉一次（#10d/#34a，有界）
    gates[2]!(rawGraph([node('C')]))
    expect(await old).toBe('applied')
    expect(applied.map((a) => a.firstId)).toEqual(['B', 'C']) // 旧 epoch 载荷（A）从未应用
    expect(applied.every((a) => a.epoch === 1)).toBe(true)
  })

  it('会话切离（34c）→dropped 不应用；应用判据失败（34d：Q>0 等）→位保留 dropped；读失败（10c）→抛错', async () => {
    resetInflightRead()
    const session = { folderId: 'f-a', invalidationEpoch: 0 }
    const read = vi.fn(async () => rawGraph([node('A')]))
    const apply = vi.fn((_g: LineageGraphRes, identity: { folderId: string }) => identity.folderId === session.folderId)
    const task = createReconcileTask({ get: () => session, read, apply })
    const p = task.run()
    session.folderId = 'f-b' // 读在途时会话切离
    expect(await p).toBe('dropped')
    expect(apply).toHaveBeenCalledTimes(1) // 读到达时身份不符：apply 判否→任务判会话切离→dropped（不写图态由 apply 守恒）
    // 34d：身份相符但应用判据失败
    resetInflightRead()
    const applyNo = vi.fn(() => false)
    const task2 = createReconcileTask({ get: () => session, read, apply: applyNo })
    expect(await task2.run()).toBe('dropped')
    expect(applyNo).toHaveBeenCalledTimes(1)
    // 10c：读失败原样上抛
    const task3 = createReconcileTask({ get: () => session, read: vi.fn(async () => { throw new Error('图读失败') }), apply })
    await expect(task3.run()).rejects.toThrow('图读失败')
  })
})
