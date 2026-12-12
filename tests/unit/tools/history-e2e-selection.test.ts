import { describe, expect, it } from 'vitest'
import { historyActiveCell, historyDecision } from '../../utils/history-e2e-case'
import {
  HISTORY_E2E_SPECS,
  historyPhasesForSpec,
  historySpecPaths,
  type HistoryCell
} from '../../utils/history-e2e-manifest'

const W2_SPEC = 'tests/e2e/w2-reader-isolation.spec.ts'
const W5_SPEC = 'tests/e2e/w5-topic-finalize-isolation.spec.ts'
const W6_REG_SPEC = 'tests/e2e/w6-switch-gate-regular.spec.ts'

describe('history-e2e-manifest 单一清单', () => {
  it('清单登记 16 条组档条目、15 个 spec 文件、10 个组档格', () => {
    expect(HISTORY_E2E_SPECS).toHaveLength(16)
    expect(historySpecPaths()).toHaveLength(15)
    const cells = [...new Set(HISTORY_E2E_SPECS.map((e) => `${e.group}:${e.phase}`))]
    expect(cells).toHaveLength(10)
  })

  it('W5 是唯一横跨两档的文件（isolation+regular）；其余文件恰一档', () => {
    const cross = historySpecPaths().filter((p) => historyPhasesForSpec(p).length > 1)
    expect(cross).toEqual([W5_SPEC])
    expect(historyPhasesForSpec(W5_SPEC)).toEqual(['isolation', 'regular'])
  })

  it('未登记的 spec 查询即报错', () => {
    expect(() => historyPhasesForSpec('tests/e2e/w9-not-a-history-spec.spec.ts')).toThrow(/未登记/)
  })
})

describe('historyDecision 纯函数选择', () => {
  it('规划指定例：W5 常规例在 w5:isolation 下 skip', () => {
    expect(historyDecision(W5_SPEC, ['@history-regular'], 'w5:isolation')).toBe('skip')
  })

  it('W5 常规例在 w5:regular 下 run', () => {
    expect(historyDecision(W5_SPEC, ['@history-regular'], 'w5:regular')).toBe('run')
  })

  it('W5 隔离例在 w5:isolation 下 run、在 w5:regular 下反档 skip', () => {
    expect(historyDecision(W5_SPEC, ['@history-isolation'], 'w5:isolation')).toBe('run')
    expect(historyDecision(W5_SPEC, ['@history-isolation'], 'w5:regular')).toBe('skip')
  })

  it('W2 单档正控：w2:isolation 下 run', () => {
    expect(historyDecision(W2_SPEC, [], 'w2:isolation')).toBe('run')
  })

  it('无启用位（null）→ skip', () => {
    expect(historyDecision(W2_SPEC, [], null)).toBe('skip')
  })

  it('反档 skip：W6 常规文件在 w6:isolation 下 skip、在 w6:regular 下 run', () => {
    expect(historyDecision(W6_REG_SPEC, [], 'w6:isolation')).toBe('skip')
    expect(historyDecision(W6_REG_SPEC, [], 'w6:regular')).toBe('run')
  })

  it('异组 activeCell → skip', () => {
    expect(historyDecision(W2_SPEC, [], 'w3:isolation')).toBe('skip')
  })

  it('表驱动：清单中每个组档条目本档 run、他档 skip', () => {
    for (const entry of HISTORY_E2E_SPECS) {
      // 模板表达式无上下文类型时推宽为 string，这里按清单类型收窄
      const cell: HistoryCell = `${entry.group}:${entry.phase}`
      const crossPhase = historyPhasesForSpec(entry.spec).length > 1
      const tags = crossPhase ? [`@history-${entry.phase}`] : []
      expect(historyDecision(entry.spec, tags, cell), `本档 ${cell}`).toBe('run')
      const other = cell === 'w2:isolation' ? 'w3:isolation' : 'w2:isolation'
      expect(historyDecision(entry.spec, tags, other), `他档 ${other}`).toBe('skip')
    }
  })

  it('W5 缺 tag 报错（不能默认为常规/隔离）', () => {
    expect(() => historyDecision(W5_SPEC, [], 'w5:isolation')).toThrow(/必须标注/)
    expect(() => historyDecision(W5_SPEC, [], null)).toThrow(/必须标注/)
  })

  it('W5 冲突 tag（双标）报错', () => {
    expect(() =>
      historyDecision(W5_SPEC, ['@history-isolation', '@history-regular'], 'w5:isolation')
    ).toThrow(/冲突/)
  })

  it('未知 history tag 报错', () => {
    expect(() => historyDecision(W5_SPEC, ['@history-foo'], 'w5:isolation')).toThrow(/未知 history tag/)
  })

  it('单档文件带 history tag 报错', () => {
    expect(() => historyDecision(W2_SPEC, ['@history-regular'], 'w2:isolation')).toThrow(/单档/)
    expect(() => historyDecision(W2_SPEC, ['@history-isolation'], null)).toThrow(/单档/)
  })

  it('未登记 spec 报错', () => {
    expect(() => historyDecision('tests/e2e/w9-not-a-history-spec.spec.ts', [], null)).toThrow(/未登记/)
  })
})

// ③-B 协议切换（主控授权）：旧 10 个 SYNAPSE_Wn_{ISOLATION,REGULAR}_E2E 开关
// 由「SYNAPSE_HISTORY_E2E_CELL 单值＋SYNAPSE_HISTORY_E2E_RUN_ID（入口自生成
// UUID）」代替——historyDecision 纯函数与其用例不动，仅本 describe 改写。
describe('historyActiveCell 选择协议（③-B：CELL＋RUN_ID）', () => {
  const UUID_A = '3f2504e0-4f89-11d3-9a0c-0305e82c3301'
  const UUID_UPPER = '3F2504E0-4F89-11D3-9A0C-0305E82C3301'

  it('两全无 → null（默认全 skip）；旧位非字面 1、新位空串均不启用', () => {
    expect(historyActiveCell({})).toBeNull()
    expect(historyActiveCell({ SYNAPSE_W2_ISOLATION_E2E: '0', SYNAPSE_W5_REGULAR_E2E: '' })).toBeNull()
    expect(historyActiveCell({ SYNAPSE_HISTORY_E2E_CELL: '', SYNAPSE_HISTORY_E2E_RUN_ID: '' })).toBeNull()
  })

  it('全套合法 → 对应组档（UUID 大小写均可）', () => {
    expect(historyActiveCell({ SYNAPSE_HISTORY_E2E_CELL: 'w2:isolation', SYNAPSE_HISTORY_E2E_RUN_ID: UUID_A })).toBe('w2:isolation')
    expect(historyActiveCell({ SYNAPSE_HISTORY_E2E_CELL: 'w5:regular', SYNAPSE_HISTORY_E2E_RUN_ID: UUID_UPPER })).toBe('w5:regular')
    expect(historyActiveCell({ SYNAPSE_HISTORY_E2E_CELL: 'w7:isolation', SYNAPSE_HISTORY_E2E_RUN_ID: UUID_A })).toBe('w7:isolation')
  })

  it('半套（只有其一）→ 抛错零启动', () => {
    expect(() => historyActiveCell({ SYNAPSE_HISTORY_E2E_CELL: 'w5:regular' })).toThrow(/半套/)
    expect(() => historyActiveCell({ SYNAPSE_HISTORY_E2E_RUN_ID: UUID_A })).toThrow(/半套/)
    expect(() => historyActiveCell({ SYNAPSE_HISTORY_E2E_CELL: 'w5:regular', SYNAPSE_HISTORY_E2E_RUN_ID: '' })).toThrow(/半套/)
    expect(() => historyActiveCell({ SYNAPSE_HISTORY_E2E_CELL: '', SYNAPSE_HISTORY_E2E_RUN_ID: UUID_A })).toThrow(/半套/)
  })

  it('CELL 非清单登记组档 → 抛错（不默认回落任何档）', () => {
    for (const cell of ['w4:regular', 'w9:isolation', 'w5:foo', 'W5:REGULAR', 'w5']) {
      expect(() =>
        historyActiveCell({ SYNAPSE_HISTORY_E2E_CELL: cell, SYNAPSE_HISTORY_E2E_RUN_ID: UUID_A })
      ).toThrow(/非清单/)
    }
  })

  it('RUN_ID 非格式正确 UUID → 抛错', () => {
    for (const runId of ['not-a-uuid', '3f2504e04f8911d39a0c0305e82c3301', '3f2504e0-4f89-11d3-9a0c-0305e82c330Z']) {
      expect(() =>
        historyActiveCell({ SYNAPSE_HISTORY_E2E_CELL: 'w5:regular', SYNAPSE_HISTORY_E2E_RUN_ID: runId })
      ).toThrow(/UUID/)
    }
  })

  it('旧位单独启用（CELL/RUN_ID 缺）→ 抛错：旧协议已退役', () => {
    expect(() => historyActiveCell({ SYNAPSE_W2_ISOLATION_E2E: '1' })).toThrow(/退役/)
    expect(() => historyActiveCell({ SYNAPSE_W5_REGULAR_E2E: '1' })).toThrow(/退役/)
    expect(() => historyActiveCell({ SYNAPSE_W4_REGULAR_E2E: '1' })).toThrow(/退役/)
  })

  it('旧位置 1 与全套同置 → 同样抛错（只有一套选择协议）', () => {
    expect(() =>
      historyActiveCell({ SYNAPSE_HISTORY_E2E_CELL: 'w5:regular', SYNAPSE_HISTORY_E2E_RUN_ID: UUID_A, SYNAPSE_W5_ISOLATION_E2E: '1' })
    ).toThrow(/退役/)
    expect(historyActiveCell({ SYNAPSE_HISTORY_E2E_CELL: 'w5:regular', SYNAPSE_HISTORY_E2E_RUN_ID: UUID_A, SYNAPSE_W2_ISOLATION_E2E: '0', SYNAPSE_W3_ISOLATION_E2E: '0' })).toBe('w5:regular')
  })
})
