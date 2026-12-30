/**
 * reader 文本历史 shared run 适配。selectAt=beforePrepare、missingPolicy=
 * skipMissing、redoOrder=head；prepare 仍承载既有裸预 flush，execute 仍承载
 * 反向写。run 内的移栈和 pending 结算都由 shared registry 完成。
 */
import { makeRunHistory } from '../../../shared/history/run-history'
import type { HistoryOutcome, HistoryRunPort, HistoryUnit } from '../../../shared/history/history-types'
import {
  normalizeTextRawWriteResult,
  type TextRawWriteEcho,
  type TextRawWriteResult
} from './reader-text-controller-model'
import type { TextTargetKey } from './reader-text-legacy-stack'
import { enqueueTabTask } from '../../../shared/tab-write-lane'
import { quitWriteBlocked } from '../../../app/quit-closing-gate'
import { tabWriteBlocked } from './tab-closing-gate'
import {
  readerTextHistoryRegistry,
  readerTextHistoryScope,
  type SharedTextUnitChanges
} from './reader-text-shared-history'
import { currentReaderAuthorityEpoch } from '../../../shared/history/reader-history-backend'
import { textHistoryEchoLedger } from '../../../shared/history/text-history-echo'
import type { TextHistoryCommandContext } from './reader-text-controller-model'

export interface SharedTextEcho {
  value: string
  row: unknown | null
}

export interface SharedTextRunArgs {
  target: TextTargetKey
  direction: 'undo' | 'redo'
  generationAtStart: number
  isGenerationCurrent(): boolean
  preflush(selected: HistoryUnit<SharedTextUnitChanges>, context?: TextHistoryCommandContext): Promise<TextRawWriteResult>
  reverseWrite(value: string, context?: TextHistoryCommandContext): Promise<TextRawWriteResult>
  /** undo/redo 起步捕获的宿主命令上下文 */
  commandContext?: TextHistoryCommandContext
  /** 命令在途窗内闭合、等待反向写回执后入栈的 before 值 */
  /** 命令起步时的当前显示值；结算反向单元用它，不用反向写回显值 */
  valueAtStart: string
  /** 命令起步捕获的真实待存快照；null 表示无裸预写证据。 */
  pendingAtStart: string | null
  pendingCommits(): readonly { before: string; after: string; unitId?: string; operationUnitId?: string }[]
  /** 补裸预写新 unit 的 afterText；expected 必须是前驱的真实回显行。 */
  barePrefill(value: string, context: TextHistoryCommandContext): Promise<TextRawWriteResult>
}

export async function runSharedTextHistory(args: SharedTextRunArgs): Promise<HistoryOutcome<SharedTextEcho>> {
  const scope = readerTextHistoryScope(args.target)
  const epochAtStart = args.commandContext?.authorityEpochAtStart ?? currentReaderAuthorityEpoch()
  let outcomeRows: ReturnType<typeof textHistoryEchoLedger.get> | undefined
  let pendingUnits: HistoryUnit<SharedTextUnitChanges>[] = []
  let preflightEcho: TextRawWriteEcho | null = null
  let neighborIds: { older?: string; newer?: string } = {}
  let boundContext: TextHistoryCommandContext | undefined
  const runHistory = makeRunHistory(readerTextHistoryRegistry)
  return await runHistory<SharedTextUnitChanges, SharedTextEcho>(scope, args.direction, {
    admitCommand: () =>
      args.isGenerationCurrent() &&
      currentReaderAuthorityEpoch() === epochAtStart &&
      !quitWriteBlocked() &&
      !tabWriteBlocked(args.target.paperId),
    inLane: (task) => enqueueTabTask(args.target.paperId, task),
    selectAt: 'beforePrepare',
    prepare: async (selected) => {
      if (selected === null) return { status: 'blocked' as const, reason: 'notReady' as const }
      const ordered = readerTextHistoryRegistry.lookup<SharedTextUnitChanges>(selected.scope)?.orderedUnits() ?? []
      const selectedIndex = ordered.findIndex((item) => item === selected)
      const deferred = args.pendingCommits()
      const stackUnits = selectedIndex === -1
        ? []
        : args.direction === 'undo' ? [selected] : ordered.slice(selectedIndex)
      const pendingTargets = deferred.map((commit, index) => ({
        unitId: commit.unitId ?? `${selected.unitId}:pending:${index}`,
        afterText: commit.after
      }))
      const unitIds = [...stackUnits.map((item) => ({ unitId: item.unitId, afterText: item.changes.afterText })), ...pendingTargets]
      neighborIds = {
        older: selectedIndex > 0 ? ordered[selectedIndex - 1]!.unitId : undefined,
        newer: selectedIndex >= 0 && selectedIndex + 1 < ordered.length && args.direction === 'redo'
          ? ordered[selectedIndex + 1]!.unitId
          : deferred.length > 0 ? pendingTargets[0]!.unitId : undefined
      }
      const context: TextHistoryCommandContext = {
        ...(args.commandContext ?? {
          direction: args.direction,
          authorityEpochAtStart: epochAtStart,
          workspaceId: selected.scope.workspaceId,
          expectedRow: null,
          contentGeneration: 0
        }),
        selectedUnitId: selected.unitId,
        operationUnitId: selected.changes.operationUnitId,
        unitIds,
        historyScope: selected.scope
      }
      boundContext = context
      const flushed = await args.preflush(selected, context)
      preflightEcho = normalizeTextRawWriteResult(flushed)
      return preflightEcho.ok
        ? { status: 'applied' as const, echo: undefined }
        : { status: 'blocked' as const, reason: 'gate' as const }
    },
    async execute(unit, _direction) {
      const expected = args.direction === 'undo' ? unit.changes.beforeText : unit.changes.afterText
      const ledger = textHistoryEchoLedger
      const ordered = readerTextHistoryRegistry.lookup<SharedTextUnitChanges>(unit.scope)?.orderedUnits() ?? []
      const selectedIndex = ordered.findIndex((item) => item === unit)
      const predecessor = selectedIndex > 0 ? ordered[selectedIndex - 1]! : null
      const predecessorAfter = predecessor === null ? undefined : ledger.get(unit.scope, predecessor.unitId)?.afterRow
      const endpointRows = ledger.get(unit.scope, unit.unitId)
      const currentEndpoint = args.direction === 'undo' ? 'after' : 'before'
      let currentRow = args.direction === 'undo' ? endpointRows?.afterRow : endpointRows?.beforeRow
      if (currentRow?.kind !== 'present') {
        const preflightCovered = preflightEcho?.echoUnits?.some((target) => target.unitId === unit.unitId) === true
        if (preflightCovered && preflightEcho?.row != null) {
          ledger.setRow(unit.scope, unit.unitId, currentEndpoint, { kind: 'present', row: preflightEcho.row })
          currentRow = { kind: 'present', row: preflightEcho.row }
        }
      }
      // 只有总评空后值的缺行确认能代替物理行；pending、普通读取和空回执都不是证明。
      const confirmedMissing = args.target.kind === 'paper-note' && args.direction === 'undo' &&
        currentRow?.kind === 'missing' && unit.changes.afterText === '' && args.valueAtStart === '' && expected !== ''
      if (currentRow?.kind !== 'present' && !confirmedMissing) {
        const startSnapshotCovered =
          args.pendingAtStart === unit.changes.afterText
        if (!startSnapshotCovered) {
          return { status: 'blocked', reason: 'gate', message: '补裸预写缺少起步快照' }
        }
        if (predecessor !== null && predecessorAfter?.kind !== 'present') {
          return { status: 'blocked', reason: 'gate', message: '补裸预写缺少前驱回显' }
        }
        const bareContext = {
          ...(boundContext ?? args.commandContext)!,
          expectedRow: predecessor !== null && predecessorAfter?.kind === 'present'
            ? predecessorAfter.row
            : (boundContext ?? args.commandContext)!.expectedRow
        }
        const bare = await args.barePrefill(unit.changes.afterText, bareContext).catch(() => false)
        const bareEcho = normalizeTextRawWriteResult(bare)
        if (!bareEcho.ok) return { status: 'failed', reason: 'write-failed', message: '补裸预写失败' }
        if (bareEcho.row === null) return { status: 'failed', reason: 'write-failed', message: '补裸预写缺少回显' }
        ledger.setRow(unit.scope, unit.unitId, 'after', { kind: 'present', row: bareEcho.row })
        currentRow = { kind: 'present', row: bareEcho.row }
      }
      const reverseContext = {
        ...(boundContext ?? args.commandContext)!,
        expectedRow: currentRow?.kind === 'present' ? currentRow.row : null
      }
      const written = await args.reverseWrite(expected, reverseContext).catch(() => false)
      const reverseEcho = normalizeTextRawWriteResult(written)
      if (!reverseEcho.ok) return { status: 'failed', reason: 'write-failed', message: '文本反向写失败' }
      // 连续撤销时，下一笔物理写不能早于本笔的版本重试和原锚回填。
      if (reverseEcho.reconciliation !== undefined) await reverseEcho.reconciliation
      outcomeRows = textHistoryEchoLedger.get(unit.scope, unit.unitId)
      const endpoint = args.direction === 'undo' ? outcomeRows?.beforeRow : outcomeRows?.afterRow
      if (endpoint?.kind !== 'present' && reverseEcho.row === null) {
        return { status: 'failed', reason: 'write-failed', message: '文本反向写缺少真实回显' }
      }
      return {
        status: 'applied',
        echo: { value: expected, row: endpoint?.kind === 'present' ? endpoint.row : reverseEcho.row }
      }
    },
    settlement(unit, direction, outcome) {
      const opposite: HistoryUnit<SharedTextUnitChanges> = {
        ...unit,
        unitId: `${unit.unitId}:opposite`,
        changes: unit.changes
      }
      const baseline = outcome.echo.value
      pendingUnits = args.pendingCommits().map((commit, index) => ({
        ...unit,
        unitId: commit.unitId ?? `${unit.unitId}:pending:${index}`,
        changes: {
          value: index === 0 ? baseline : commit.before,
          beforeText: index === 0 ? baseline : commit.before,
          afterText: commit.after,
          operationUnitId: commit.operationUnitId
        }
      }))
      return { opposite, pending: pendingUnits, missingPolicy: 'skipMissing' }
    },
    apply(unit, echo) {
      if (echo.row === null) return
      const preflightRows = preflightEcho?.row
      const sourceRows = textHistoryEchoLedger.get(unit.scope, unit.unitId)
      textHistoryEchoLedger.initialize(
        unit.scope,
        `${unit.unitId}:opposite`,
        args.direction === 'undo' ? { kind: 'present', row: echo.row } : sourceRows?.beforeRow ?? { kind: 'pending' },
        args.direction === 'undo'
          ? sourceRows?.afterRow ?? { kind: 'pending' }
          : { kind: 'present', row: echo.row }
      )
      for (const [index, pending] of pendingUnits.entries()) {
        const predecessorAfter = index === 0
          ? { kind: 'present' as const, row: echo.row }
          : textHistoryEchoLedger.get(unit.scope, pendingUnits[index - 1]!.unitId)?.afterRow
        const beforeRow = index === 0
          ? { kind: 'present' as const, row: echo.row }
          : predecessorAfter?.kind === 'present'
            ? { kind: 'present' as const, row: predecessorAfter.row }
            : { kind: 'pending' as const }
        const covered = preflightEcho?.echoUnits?.some((target) => target.unitId === pending.unitId) === true
        const afterRow = covered && preflightRows !== null
          ? { kind: 'present' as const, row: preflightRows }
          : { kind: 'pending' as const }
        textHistoryEchoLedger.initialize(unit.scope, pending.unitId, beforeRow, afterRow)
      }
      textHistoryEchoLedger.echoReverse(unit.scope, unit.unitId, args.direction, echo.row, neighborIds)
    }
  } satisfies HistoryRunPort<SharedTextUnitChanges, SharedTextEcho>)
}
