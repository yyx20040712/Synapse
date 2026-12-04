/**
 * 历史 e2e（W2–W8，42 例）的统一启用守卫与选择判定（t4a-replan §A / ③-A）。
 *
 * 每个历史 test 体首条调用 guardHistoryCase()（早于建 userData、选包、launch）：
 * - 无启用位 → skip（平时跑测试不意外启动历史用例）；
 * - 恰一合法组档 → 本档 run、反档/异组 skip；
 * - 启用位组合非法（多置/未声明）→ throw：明确失败、零启动，不回落任何默认档
 *   （不用 test.fail()——它不中止回调，且会把其后的抛错判为预期失败呈绿，
 *   见 Playwright 1.62.1 TestInfo._modifier）；
 * - tag/清单误用（W5 缺/双 tag、单档文件带 tag、未登记 spec）→ throw。
 *
 * 仅 W5 一个文件横跨两档，用 Playwright 原生 tag 区分（test 第二参数
 * { tag: '@history-isolation' 或 '@history-regular' }）；单档文件按清单判、
 * 不带 tag。环境开关沿用原命名：SYNAPSE_W{2..8}_ISOLATION_E2E 与
 * SYNAPSE_W{5,6,7}_REGULAR_E2E。
 */
import { test } from '@playwright/test'
import { relative } from 'node:path'
import {
  HISTORY_E2E_SPECS,
  historyGroupForSpec,
  historyPhasesForSpec,
  type HistoryCell,
  type HistoryGroup,
  type HistoryPhase
} from './history-e2e-manifest'

const HISTORY_TAG_PREFIX = '@history-'

/** history tag → 构建档（仅两个合法 tag；其余按未知 tag 报错）。 */
function historyPhaseOfTag(tag: string): HistoryPhase | null {
  if (tag === '@history-isolation') return 'isolation'
  if (tag === '@history-regular') return 'regular'
  return null
}

/**
 * 纯函数选择判定：'run'=本例在 activeCell 组档执行；'skip'=守卫跳过。
 * 误用（未登记 spec、tag 缺失/冲突/多余/未知）抛错。
 */
export function historyDecision(
  spec: string,
  tags: readonly string[],
  activeCell: HistoryCell | null
): 'run' | 'skip' {
  const group = historyGroupForSpec(spec)
  const phases = historyPhasesForSpec(spec)
  const [firstPhase] = phases
  if (firstPhase === undefined) {
    throw new Error(`历史 e2e 清单登记错误：${spec} 无合法档`)
  }
  const historyTags = tags.filter((tag) => tag.startsWith(HISTORY_TAG_PREFIX))
  let casePhase: HistoryPhase
  if (phases.length === 1) {
    if (historyTags.length > 0) {
      throw new Error(
        `单档 spec 不接受 history tag：${spec}（合法档 ${group}:${firstPhase}）收到 ${historyTags.join('、')}`
      )
    }
    casePhase = firstPhase
  } else {
    if (historyTags.length === 0) {
      throw new Error(`横跨两档的 spec 每例必须标注 @history-isolation 或 @history-regular：${spec}`)
    }
    if (historyTags.length > 1) {
      throw new Error(`history tag 冲突（每例恰一）：${spec} 收到 ${historyTags.join('、')}`)
    }
    const phase = historyPhaseOfTag(historyTags[0] ?? '')
    if (phase === null) {
      throw new Error(`未知 history tag：${String(historyTags[0])}（仅允许 @history-isolation / @history-regular）`)
    }
    casePhase = phase
  }
  return activeCell === `${group}:${casePhase}` ? 'run' : 'skip'
}

/** 历史组档的环境开关名（沿用既有命名）。 */
export function historyEnvName(group: HistoryGroup, phase: HistoryPhase): string {
  return `SYNAPSE_${group.toUpperCase()}_${phase.toUpperCase()}_E2E`
}

// 历史 e2e 环境开关的外形（用于识别「未声明启用位」误配）。
const HISTORY_ENV_PATTERN = /^SYNAPSE_W\d_(ISOLATION|REGULAR)_E2E$/

// 清单登记的去重组档开关：开关名 → 组档（w7 等一格多文件按格去重）。
const CELL_BY_ENV_NAME = new Map<string, HistoryCell>()
for (const entry of HISTORY_E2E_SPECS) {
  CELL_BY_ENV_NAME.set(historyEnvName(entry.group, entry.phase), `${entry.group}:${entry.phase}`)
}

/**
 * 由环境变量生成本次 activeCell：无启用位→null（默认全 skip）；恰一启用位→
 * 其组档；同组/跨组多置或未声明组合→抛错（生成期即报错，不默认任何档）。
 */
export function historyActiveCell(env: Record<string, string | undefined>): HistoryCell | null {
  const stray = Object.keys(env).filter(
    (name) => env[name] === '1' && HISTORY_ENV_PATTERN.test(name) && !CELL_BY_ENV_NAME.has(name)
  )
  if (stray.length > 0) {
    throw new Error(`未声明的历史 e2e 启用位：${stray.join('、')}（合法位=清单登记的 10 个组档开关）`)
  }
  const enabled = [...CELL_BY_ENV_NAME.entries()].filter(([name]) => env[name] === '1')
  if (enabled.length === 0) return null
  if (enabled.length > 1) {
    throw new Error(`历史 e2e 启用位必须恰置一个，当前置 1 的有：${enabled.map(([name]) => name).join('、')}`)
  }
  const [only] = enabled
  if (only === undefined) {
    // 上一行已拦空数组；此处为 noUncheckedIndexedAccess 的穷尽性守卫
    throw new Error('内部错误：恰一启用位但取值为空')
  }
  return only[1]
}

/** test.info().file（绝对路径）→ 清单使用的仓内相对路径（POSIX 分隔）。 */
function repoRelativeSpec(file: string): string {
  return relative(process.cwd(), file).split('\\').join('/')
}

/** 历史 test 体首条守卫（42 例统一；早于建 userData、选包、launch）。 */
export function guardHistoryCase(): void {
  const info = test.info()
  let activeCell: HistoryCell | null
  try {
    activeCell = historyActiveCell(process.env)
  } catch (err) {
    throw new Error(`历史 e2e 启用位组合非法，拒绝执行（零启动）：${err instanceof Error ? err.message : String(err)}`)
  }
  const spec = repoRelativeSpec(info.file)
  const decision = historyDecision(spec, info.tags, activeCell)
  if (decision === 'run') return
  const group = historyGroupForSpec(spec)
  const phases = historyPhasesForSpec(spec).join('/')
  test.skip(
    true,
    activeCell === null
      ? `历史 e2e 默认不启用（无启用位），本例合法组档 ${group}:${phases}`
      : `历史 e2e 反档跳过（active=${activeCell}），本例合法组档 ${group}:${phases}`
  )
}
