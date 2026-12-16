/**
 * 历史 e2e（W2–W8）的单一选择清单（t4a-replan §A / ③-A）。用例总数随各片
 * 演进（W9 起在已登记 spec 内加例），不在此固定计数——以 manifest 登记的
 * 组档/spec 与 runner 实际执行数为准。
 *
 * 只登记「组 → 构建档 → spec 相对路径」：isolation/regular 两个 phase 是历史
 * 取件槽名（W12-E2/E3 后两 phase 均跑正常业务——撤销历史唯一交付档，缺省
 * launch 不传 rollout、显式对照仅 lineage）。文件选择（historySpecPaths）与各
 * 文件合法档（historyPhasesForSpec）均由本表导出，不按文件名或标题猜分组；
 * 标题只活在各 spec 的 test() 里，本表不建标题映射。
 */

export type HistoryGroup = 'w2' | 'w3' | 'w4' | 'w5' | 'w6' | 'w7' | 'w8'
export type HistoryPhase = 'isolation' | 'regular'
export type HistoryCell = `${HistoryGroup}:${HistoryPhase}`

export interface HistorySpecEntry {
  readonly group: HistoryGroup
  readonly phase: HistoryPhase
  readonly spec: string
}

/**
 * 组档→spec 登记（w7 隔离档含 4 个文件、常规档含 2 个文件；同一 spec 入多档
 * 的只有 W5 一个文件横跨 isolation/regular）。
 */
export const HISTORY_E2E_SPECS: readonly HistorySpecEntry[] = [
  { group: 'w2', phase: 'isolation', spec: 'tests/e2e/w2-reader-isolation.spec.ts' },
  { group: 'w3', phase: 'isolation', spec: 'tests/e2e/w3-lineage-isolation.spec.ts' },
  { group: 'w4', phase: 'isolation', spec: 'tests/e2e/w4-reader-isolation.spec.ts' },
  { group: 'w5', phase: 'isolation', spec: 'tests/e2e/w5-topic-finalize-isolation.spec.ts' },
  { group: 'w5', phase: 'regular', spec: 'tests/e2e/w5-topic-finalize-isolation.spec.ts' },
  { group: 'w6', phase: 'isolation', spec: 'tests/e2e/w6-switch-gate-isolation.spec.ts' },
  { group: 'w6', phase: 'regular', spec: 'tests/e2e/w6-switch-gate-regular.spec.ts' },
  { group: 'w7', phase: 'isolation', spec: 'tests/e2e/w7-close-isolation.spec.ts' },
  { group: 'w7', phase: 'isolation', spec: 'tests/e2e/w7-delete-isolation.spec.ts' },
  { group: 'w7', phase: 'isolation', spec: 'tests/e2e/w7-graph-reader-isolation.spec.ts' },
  { group: 'w7', phase: 'isolation', spec: 'tests/e2e/w7-snapshot-isolation.spec.ts' },
  { group: 'w7', phase: 'regular', spec: 'tests/e2e/w7-lifecycle-regular.spec.ts' },
  { group: 'w7', phase: 'regular', spec: 'tests/e2e/w7-snapshot-regular.spec.ts' },
  { group: 'w8', phase: 'isolation', spec: 'tests/e2e/w8-global-history-isolation.spec.ts' },
  { group: 'w8', phase: 'isolation', spec: 'tests/e2e/w8-graph-scope-isolation.spec.ts' },
  // [W12-E1① 批三拆件申报] 错图注入两格自 w8-graph-scope-isolation.spec 迁出
  // （原件 498/500 行硬上限，错图前置例外必增行）；tests/CI 变更随批申报理由。
  { group: 'w8', phase: 'isolation', spec: 'tests/e2e/w8-wrong-graph-isolation.spec.ts' }
]

interface SpecRegistration {
  readonly group: HistoryGroup
  readonly phases: HistoryPhase[]
}

// 模块加载期自检：同 spec 跨组、同组档重复均为登记错误，导入即失败。
const specIndex = new Map<string, SpecRegistration>()
for (const entry of HISTORY_E2E_SPECS) {
  const existing = specIndex.get(entry.spec)
  if (existing === undefined) {
    specIndex.set(entry.spec, { group: entry.group, phases: [entry.phase] })
    continue
  }
  if (existing.group !== entry.group) {
    throw new Error(`历史 e2e 清单登记错误：同一 spec 跨组登记 ${entry.spec}`)
  }
  if (existing.phases.includes(entry.phase)) {
    throw new Error(`历史 e2e 清单登记错误：同组档重复登记 ${entry.spec} ${entry.phase}`)
  }
  existing.phases.push(entry.phase)
}

function registrationOf(spec: string): SpecRegistration {
  const registration = specIndex.get(spec)
  if (registration === undefined) {
    throw new Error(`未登记的历史 e2e spec：${spec}（清单=tests/utils/history-e2e-manifest.ts）`)
  }
  return registration
}

/** 清单登记的全部 spec 相对路径（历史用例文件选择的唯一来源）。 */
export function historySpecPaths(): string[] {
  return [...specIndex.keys()]
}

/** 某 spec 的合法构建档（仅 W5 横跨两档）；未登记 spec 抛错。 */
export function historyPhasesForSpec(spec: string): readonly HistoryPhase[] {
  return registrationOf(spec).phases
}

/** 某 spec 所属组；未登记 spec 抛错。 */
export function historyGroupForSpec(spec: string): HistoryGroup {
  return registrationOf(spec).group
}
