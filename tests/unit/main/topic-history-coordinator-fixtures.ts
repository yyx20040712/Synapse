/**
 * W1 协调器测试夹具：独立探针库适配器、双领域装配和请求构造。测试体只
 * 消费这些导出；真实 SQLite 连接由测试文件在 beforeEach 注入。
 */
import type { SqliteDb } from '../../../src/main/db/connection'
import { createTopicHistoryCoordinator } from '../../../src/main/services/history/topic-history-coordinator'
import type {
  TopicHistoryDomainAdapter,
  TopicHistoryRequest,
  TopicHistoryUnit
} from '../../../src/shared/history/topic-contract'
import {
  PROBE_ORIGIN_INSTANCE,
  PROBE_WORKSPACE_ID,
  currentProbeFolder,
  installProbeSession,
  probeScopePorts
} from './topic-probe-source'

let db: SqliteDb

export function setTopicHistoryFixtureDb(nextDb: SqliteDb): void {
  db = nextDb
}

export interface Gate {
  resolve: () => void
}

export interface ProbeControl {
  gates: Map<number, Gate>
  executions: string[]
  transactionErrors: string[]
  cancelWhileExecuting?: (requestId: number) => void
  capturedCancelStatus?: string
}

export function createProbeAdapter(control: ProbeControl): TopicHistoryDomainAdapter {
  const readValue = (id: string): string | null => {
    const row = db
      .prepare('SELECT value FROM history_probe WHERE id = ?')
      .get(id) as { value: string | null } | undefined
    return row?.value ?? null
  }

  const write = (value: { id: string; value: string | null }): void => {
    db.prepare(
      `INSERT INTO history_probe(id, value) VALUES (?, ?)
       ON CONFLICT(id) DO UPDATE SET value = excluded.value`
    ).run(value.id, value.value)
  }

  const writeGenerated = (value: { id: string; input: string }): void => {
    db.prepare('INSERT INTO history_probe_generated(id, input_value) VALUES (?, ?)').run(
      value.id,
      value.input
    )
  }

  const readGenerated = (id: string): string => {
    const row = db
      .prepare('SELECT stored_value FROM history_probe_generated WHERE id = ?')
      .get(id) as { stored_value: string } | undefined
    if (!row) throw new Error('SQLite 生成行缺失')
    return row.stored_value
  }

  const checkChange = (
    unitId: string | null,
    scopeId: readonly string[],
    domain: TopicHistoryUnit['domain'],
    change: { id: string; expectedValue: string | null }
  ): string | undefined => {
    const ownedScopeId = domain === 'reader' ? 'paper-1' : 'folder-1'
    if (unitId !== change.id || scopeId[0] !== ownedScopeId) {
      return 'scope-conflict'
    }
    if (readValue(change.id) !== change.expectedValue) return 'state-conflict'
    return undefined
  }

  return {
    // W7 返工 F6：合成测试夹具豁免口——本探针适配器手工造单元不硬迁可信 deps
    // 契约（生产 reader/lineage 适配器恒不设此标记）。
    trustedDepsExempt: true,
    admit: async (request) => {
      const gate = control.gates.get(request.requestId)
      if (!gate) return
      await new Promise<void>((resolve) => {
        gate.resolve = resolve
      })
    },
    execute: (input) => {
      control.executions.push(`${input.direction}:${input.unitId ?? input.requestId}`)
      if (input.direction === 'forward') {
        if (input.command === 'rollback') {
          const forward = input.unit as { id: string; value: string; expectedValue: string | null }
          const conflict = checkChange(input.unitId, input.selectedUnit?.scopeId ?? [], input.selectedUnit?.domain ?? 'reader', forward)
          if (conflict) return { kind: 'rejected', reason: conflict }
          write({ id: forward.id, value: forward.value })
          control.transactionErrors.push('实际写入后事务失败')
          throw new Error('实际写入后事务失败')
        }
        if (input.command === 'noop') return { kind: 'noop', reason: 'unchanged' }
        if (input.command === 'reject') return { kind: 'rejected', reason: 'domain-guard' }
        if (input.command === 'cancel-race') {
          control.cancelWhileExecuting?.(input.requestId)
        }
        const selected = input.selectedUnit as TopicHistoryUnit
        const forward = input.unit as { id: string; value: string; expectedValue: string | null }
        const conflict = checkChange(input.unitId, selected.scopeId, selected.domain, forward)
        if (conflict) return { kind: 'rejected', reason: conflict }
        if (input.command === 'generated') {
          writeGenerated({ id: selected.unitId, input: selected.unitId })
          const sqliteValue = readGenerated(selected.unitId)
          write({ id: selected.unitId, value: sqliteValue })
          const actualChange = {
            id: selected.unitId,
            value: sqliteValue,
            expectedValue: null
          }
          return {
            kind: 'committed',
            committedWrite: {
              actualWrite: { unitId: selected.unitId, domain: selected.domain, change: actualChange },
              settlementUnit: {
                ...selected,
                forward: actualChange,
                inverse: {
                  undo: { id: selected.unitId, value: null, expectedValue: sqliteValue },
                  redo: actualChange
                }
              }
            }
          }
        }
        if (input.command === 'mismatch-echo') {
          write({ id: selected.unitId, value: forward.value })
          return {
            kind: 'committed',
            committedWrite: {
              actualWrite: { unitId: 'wrong-id', domain: selected.domain, change: forward },
              settlementUnit: selected
            }
          }
        }
        write({ id: selected.unitId, value: forward.value })
        return {
          kind: 'committed',
          committedWrite: {
            actualWrite: { unitId: selected.unitId, domain: selected.domain, change: forward },
            settlementUnit: selected
          }
        }
      }
      if (!input.selectedUnit) throw new Error('选中历史缺失')
      const selected = input.selectedUnit
      const change =
        input.direction === 'undo'
          ? (selected.inverse.undo as { id: string; value: string | null; expectedValue: string | null })
          : (selected.inverse.redo as { id: string; value: string; expectedValue: string | null })
      const conflict = checkChange(selected.unitId, selected.scopeId, selected.domain, change)
      if (conflict) return { kind: 'rejected', reason: conflict }
      write({ id: change.id, value: change.value })
      return {
        kind: 'committed',
        committedWrite: {
          actualWrite: { unitId: selected.unitId, domain: selected.domain, change },
          settlementUnit: selected
        }
      }
    }
  }
}

export interface Harness {
  control: ProbeControl
  coordinator: ReturnType<typeof createTopicHistoryCoordinator>
}

export function makeUnit(
  id: string,
  value: string,
  domain: TopicHistoryUnit['domain'] = 'reader'
): TopicHistoryUnit {
  return {
    unitId: id,
    domain,
    scopeId: [domain === 'reader' ? 'paper-1' : 'folder-1'],
    command: `write-${id}`,
    forward: { id, value, expectedValue: null },
    inverse: {
      undo: { id, value: null, expectedValue: value },
      redo: { id, value, expectedValue: null }
    }
  }
}

export function makeHarness(processEpoch = 'epoch-1'): Harness {
  const control: ProbeControl = { gates: new Map(), executions: [], transactionErrors: [] }
  const adapters = new Map<TopicHistoryUnit['domain'], TopicHistoryDomainAdapter>([
    ['reader', createProbeAdapter(control)],
    ['lineage', createProbeAdapter(control)]
  ])
  // [T6.3-B] 严格来源门接线：来源核按本 harness 协调器独立取其安装（互不可见）
  const coordinator = createTopicHistoryCoordinator({
    processEpoch,
    domainAdapters: adapters,
    withTransaction: <T>(fn: () => T): T => db.transaction(fn)(),
    ...probeScopePorts(() => coordinator)
  })
  return { control, coordinator }
}

/** 新会话并安装本代活动夹（来源构造按夹具实际课题与该代精确映射——换代即重装）。 */
export function newSession(harness: Harness, workspaceId: string = PROBE_WORKSPACE_ID): string {
  return installProbeSession(harness.coordinator, workspaceId)
}

/** [T6.3-B] 正向请求构造：顶层来源=当前已安装夹；信封实例沿用单元声明实例
 * （冻结/截止/双身份负例不改签），未声明单元用标准实例（正向盖章与逆向信封
 * 同值——实例等值通过）。 */
export function requestOf(requestId: number, unit: TopicHistoryUnit): TopicHistoryRequest {
  return {
    requestId,
    originInstance: unit.sourceInstance ?? PROBE_ORIGIN_INSTANCE,
    source: currentProbeFolder(),
    unit
  }
}

/** [T6.3-B] 逆向请求构造：来源同上；信封实例默认标准实例，撤销声明了其他来
 * 源实例的单元时显式传入该实例（与实顶登记身份等值）。 */
export function undoRequest(
  requestId: number,
  unitId: string,
  expectedHistoryVersion: number,
  originInstance: string = PROBE_ORIGIN_INSTANCE
): TopicHistoryRequest {
  return {
    requestId,
    direction: 'undo',
    expectedUnitId: unitId,
    expectedHistoryVersion,
    originInstance,
    source: currentProbeFolder()
  }
}

/** [T6.3-B] 逆向（redo）请求构造：与 undoRequest 同一信封规则。 */
export function redoRequest(
  requestId: number,
  expectedUnitId: string,
  expectedHistoryVersion: number,
  originInstance: string = PROBE_ORIGIN_INSTANCE
): TopicHistoryRequest {
  return {
    requestId,
    direction: 'redo',
    expectedUnitId,
    expectedHistoryVersion,
    originInstance,
    source: currentProbeFolder()
  }
}
