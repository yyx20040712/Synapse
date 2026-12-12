/**
 * 统一撤销历史的启动灰度档。档位只能沿下列顺序前进；解析结果由 main 固定，
 * renderer 不再读环境变量。
 *
 * W12 §2 终态：off/reader 已随统一课题历史唯一化移出阶梯；二者与其余不在
 * 阶梯的输入一律按普通非法值解析（回退交付档＋统一诊断），无专用兼容分支，
 * 任何输入不能关闭撤销。类型面仍保留 'off' | 'reader' 过渡期字面量：仅供
 * 旧档负测与未迁移比较面编译（生产解析不可达），E2/E3 消除比较面后随类型收窄。
 */
export type UndoRollout =
  | 'off'
  | 'reader'
  | 'lineage'
  | 'library-basic'
  | 'library-composite'
  | 'all'

export const UNDO_ROLLOUT_ORDER: readonly UndoRollout[] = [
  'lineage',
  'library-basic',
  'library-composite',
  'all'
]

/** 本版唯一交付档；缺省与一切可解析输入都落在它上。 */
export const DELIVERED_UNDO_ROLLOUT: UndoRollout = 'lineage'

export interface UndoRolloutResolution {
  rollout: UndoRollout
  diagnostic: string | null
}

function rankOf(value: UndoRollout): number {
  return UNDO_ROLLOUT_ORDER.indexOf(value)
}

/**
 * 缺省返回交付档。不在阶梯的输入（含 off/reader）与超过上限的合法值一律回退
 * 上限档，两者均携带统一诊断；无任何专用兼容分支。启动装配点决定是否打印诊断。
 */
export function parseUndoRollout(
  value: string | undefined,
  max: UndoRollout = DELIVERED_UNDO_ROLLOUT
): UndoRolloutResolution {
  if (value === undefined) return { rollout: max, diagnostic: null }
  const requested = UNDO_ROLLOUT_ORDER.find((rollout) => rollout === value)
  if (requested === undefined) {
    return { rollout: max, diagnostic: `SYNAPSE_UNDO_ROLLOUT 非法，回退 ${max}` }
  }
  if (rankOf(requested) > rankOf(max)) {
    return { rollout: max, diagnostic: `SYNAPSE_UNDO_ROLLOUT=${requested} 超出本版上限 ${max}，回退 ${max}` }
  }
  return { rollout: requested, diagnostic: null }
}

/** renderer 单次读取 query；字段名与 main 侧 MainWindowLoad 装配一致（E2 删消费）。 */
export function resolveStartupUndoRollout(search: string): UndoRolloutResolution {
  return parseUndoRollout(new URLSearchParams(search).get('undoRollout') ?? undefined)
}
