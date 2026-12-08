/**
 * 历史 e2e（W2–W8）的统一启用守卫与选择判定（t4a-replan §A / ③-A；§B
 * / ③-B 协议切换）。用例总数随各片在已登记 spec 内加例而演进，不在头注固定。
 *
 * 每个历史 test 体首条调用 guardHistoryCase()（早于建 userData、选包、launch）：
 * - 选择环境两全无 → skip（平时跑测试不意外启动历史用例）；
 * - 全套（CELL＋RUN_ID 齐且合法）→ 本档 run、反档/异组 skip；
 * - 半套（只有其一）、旧启用位（SYNAPSE_Wn_*_E2E=1，无论是否与全套同置——只有
 *   一套选择协议）、CELL 非清单组档、RUN_ID 非 UUID → throw：明确失败、零启动，
 *   不回落任何默认档（不用 test.fail()——它不中止回调，且会把其后的抛错判为
 *   预期失败呈绿，见 Playwright 1.62.1 TestInfo._modifier）；
 * - tag/清单误用（W5 缺/双 tag、单档文件带 tag、未登记 spec）→ throw。
 *
 * 仅 W5 一个文件横跨两档，用 Playwright 原生 tag 区分（test 第二参数
 * { tag: '@history-isolation' 或 '@history-regular' }）；单档文件按清单判、
 * 不带 tag。
 *
 * 选择协议（③-B 起唯一）：SYNAPSE_HISTORY_E2E_CELL=`组:档`（清单登记的 10 个
 * 组档之一）＋SYNAPSE_HISTORY_E2E_RUN_ID=入口（scripts/run-history-e2e.mjs）自
 * 生成的 UUID。私有包按固定布局
 * `<cwd>/.e2e-history-builds/<RUN_ID>/<档>/` 派生（historyActiveRuntime），不
 * 接受任意 BUILD_DIR；找不到本次包报错、不回落 out/。旧 10 位开关已退役。
 */
import { test } from '@playwright/test'
import { existsSync } from 'node:fs'
import { join, relative } from 'node:path'
import {
  HISTORY_E2E_SPECS,
  historyGroupForSpec,
  historyPhasesForSpec,
  type HistoryCell,
  type HistoryPhase
  // @ts-expect-error Node 24 type-strip requires the explicit .ts specifier (TS5097; bundler+noEmit tree, do not amend tsconfig)
} from './history-e2e-manifest.ts'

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

/** 历史 e2e 选择协议的两个环境变量名（③-B 起唯一协议；入口与 worker 共用）。 */
export const SYNAPSE_HISTORY_E2E_CELL = 'SYNAPSE_HISTORY_E2E_CELL'
export const SYNAPSE_HISTORY_E2E_RUN_ID = 'SYNAPSE_HISTORY_E2E_RUN_ID'

// 旧协议 10 位开关的外形（只用于识别并拒绝退役用法，不再承载选择）。
const HISTORY_ENV_PATTERN = /^SYNAPSE_W\d_(ISOLATION|REGULAR)_E2E$/

// 格式正确的 UUID（入口 randomUUID 的输出形态；大小写均可）。
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// 清单登记的全部组档（10 格；CELL 合法性的唯一来源）。
const MANIFEST_CELLS = new Set<string>(HISTORY_E2E_SPECS.map((entry) => `${entry.group}:${entry.phase}`))

function envSet(value: string | undefined): boolean {
  return value !== undefined && value !== ''
}

/**
 * 由环境变量生成本次 activeCell：两全无→null（默认全 skip）；全套（CELL＋
 * RUN_ID 齐且合法）→其组档；半套、旧位（无论单独或与全套同置）、CELL 非清单
 * 组档、RUN_ID 非 UUID→抛错（生成期即报错，零启动、不默认任何档）。
 */
export function historyActiveCell(env: Record<string, string | undefined>): HistoryCell | null {
  const legacy = Object.keys(env).filter((name) => env[name] === '1' && HISTORY_ENV_PATTERN.test(name))
  if (legacy.length > 0) {
    throw new Error(
      `旧历史 e2e 启用位已退役（只有一套选择协议：SYNAPSE_HISTORY_E2E_CELL＋SYNAPSE_HISTORY_E2E_RUN_ID，入口=scripts/run-history-e2e.mjs）：${legacy.join('、')}`
    )
  }
  const cellRaw = env[SYNAPSE_HISTORY_E2E_CELL]
  const runIdRaw = env[SYNAPSE_HISTORY_E2E_RUN_ID]
  const cellSet = envSet(cellRaw)
  const runIdSet = envSet(runIdRaw)
  if (!cellSet && !runIdSet) return null
  if (cellSet !== runIdSet) {
    throw new Error(
      `历史 e2e 选择环境半套（CELL 与 RUN_ID 必须同时在场或同时缺席，拒绝零启动）：CELL=${cellSet ? '在' : '缺'}、RUN_ID=${runIdSet ? '在' : '缺'}`
    )
  }
  if (!MANIFEST_CELLS.has(cellRaw as string)) {
    throw new Error(
      `${SYNAPSE_HISTORY_E2E_CELL} 非清单登记组档：${String(cellRaw)}（合法=清单登记的 10 个组档，见 tests/utils/history-e2e-manifest.ts）`
    )
  }
  if (!UUID_PATTERN.test(runIdRaw ?? '')) {
    throw new Error(`${SYNAPSE_HISTORY_E2E_RUN_ID} 非格式正确的 UUID：${String(runIdRaw)}（入口 randomUUID 自生成，不收手填值）`)
  }
  return cellRaw as HistoryCell
}

/** 启动点运行时（私有包目录＋组相标识——按固定布局派生，不收任意 BUILD_DIR）。 */
export interface HistoryActiveRuntime {
  /** 本次组档（`组:档`） */
  cell: HistoryCell
  /** 启动账本 groupPhase 标识（`组-档`） */
  groupPhase: string
  /** 本次运行 UUID（=RUN_ID 环境值） */
  runId: string
  /** 私有包目录：`<cwd>/.e2e-history-builds/<RUN_ID>/<档>/` */
  buildDir: string
}

/**
 * 由选择环境派生本档私有包运行时（仅启动点在 guardHistoryCase 通过后调用）：
 * CELL+RUN_ID 全缺=守卫早已 skip、不得到达；半套/非法组合抛错。找不到本次包
 * （package.json 缺失）即报错、不回落 out/。
 */
export function historyActiveRuntime(
  env: Record<string, string | undefined> = process.env,
  cwd: string = process.cwd()
): HistoryActiveRuntime {
  const cell = historyActiveCell(env)
  if (cell === null) {
    throw new Error('历史 e2e 启动点在无选择环境（CELL/RUN_ID 全缺）时到达——守卫失效，拒绝启动')
  }
  const runId = env[SYNAPSE_HISTORY_E2E_RUN_ID] ?? ''
  const phase = cell.split(':')[1] as HistoryPhase
  const buildDir = join(cwd, '.e2e-history-builds', runId, phase)
  if (!existsSync(join(buildDir, 'package.json'))) {
    throw new Error(`历史 e2e 私有包缺失（固定布局 ${buildDir}，找不到本次包，不回落 out/）：package.json 不存在`)
  }
  return { cell, groupPhase: `${cell.split(':')[0]}-${phase}`, runId, buildDir }
}

/** test.info().file（绝对路径）→ 清单使用的仓内相对路径（POSIX 分隔）。 */
function repoRelativeSpec(file: string): string {
  return relative(process.cwd(), file).split('\\').join('/')
}

/** 历史 test 体首条守卫（全部历史用例统一；早于建 userData、选包、launch）。 */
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
      ? `历史 e2e 默认不启用（选择环境两全无），本例合法组档 ${group}:${phases}`
      : `历史 e2e 反档跳过（active=${activeCell}），本例合法组档 ${group}:${phases}`
  )
}
