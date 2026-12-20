/** 图会话正向命令槽。接纳后只有对应的业务结果能结算这笔修改。
 * 原件留在原图 lane，不进入普通 Q 或另一份全局请求表。
 * [W9④–⑧] 同步接纳→原写链→前置 drain 与和解→身份复核→取号派发→回显。
 * 未派发保留原基线；派发后无回执只许显式重交原件；已回滚的重试才是新动作。 */
import { currentReaderHistoryWorkspaceId } from '../../shared/history/reader-history-backend'
import { peekTopicHistorySession } from '../../shared/history/topic-history-client'
import { showToast } from '../../shared/ui/toast-store'
import type { ForwardWrite } from './lineage-forward-state'
import type { NoteDraftSnapshot } from '@shared/models/lineage-edit'
import { noteDraftSnapshot } from './lineage-note-draft'
import { prepareForward, submitForward, type ForwardIntent } from './lineage-forward-request'
import type { LineageTopicIsolationDeps } from './lineage-topic-isolation-lane'
import { lineageTopicDrainGate } from './lineage-topic-drain-gate'
import { admissionFor } from './lineage-topic-node-echo'
import { applyTopicReverseEcho } from './lineage-topic-reverse-echo'
import { reconcileAtTail } from './lineage-reconcile-tail'
import { writeFailure, writeFailureCleared } from './lineage-write-failure'

export interface ForwardCommand {
  key: string
  intent: ForwardIntent
  action: ForwardWrite['action']
  noteId?: string
  /** 落位与残稿是先前已接纳的内部交接，页面离场不撤销它们。 */
  background?: boolean
  residual?: boolean
  accept?(): void
  /** 正文稿的保留与释放闭包：快照引用与草稿身份在同步接纳时被闭包捕获，不写入会话投影。 */
  draft?: {
    retain(): void
    release(discard: boolean, confirmed?: NoteDraftSnapshot | null): boolean
  }
  receipt?: { dispatch(): void; success(): void; failure(rejected: boolean): void; settled(): void }
}

export function createTopicForward(
  deps: LineageTopicIsolationDeps,
  reverseUnknown: () => boolean,
  reverseFlight: () => Promise<boolean> | null
) {
  let current: ForwardCommand | null = null
  let flight: Promise<boolean> | null = null
  // 已接收的正文及清空仍要在原图可见时派发。离场只等这一刻，不等写入结果。
  let handoff: Promise<boolean> | null = null
  let release: ((sent: boolean) => void) | null = null
  function finishHandoff(sent: boolean): void {
    release?.(sent)
    release = null
    handoff = null
  }
  // [W9⑦] dragId 是手势身份。同一落位重复 finish 不再派发。
  let settledDragKey: string | null = null

  const live = ({ intent }: ForwardCommand): boolean =>
    admissionFor(deps, intent.folderId, intent.generation, false) &&
    currentReaderHistoryWorkspaceId() === intent.payload.workspaceId

  const project = (cmd: ForwardCommand, kind: ForwardWrite['kind'], message = ''): ForwardWrite => ({
    kind, action: cmd.action, noteId: cmd.noteId ?? null, message
  })

  const hold = (cmd: ForwardCommand, kind: ForwardWrite['kind'], message: string): false => {
    if (live(cmd)) {
      deps.write({ forwardWrite: project(cmd, kind, message), ...writeFailure(message, 'save') })
      cmd.draft?.retain()
      showToast(message, 'error')
    }
    return false
  }

  function finish(cmd: ForwardCommand, discard = false, confirmed?: NoteDraftSnapshot | null): boolean {
    if (!live(cmd)) return false
    if (cmd.draft && !cmd.draft.release(discard, confirmed)) {
      return hold(cmd, 'conflict', '正文已变化，请重新确认要放弃的内容')
    }
    current = null
    deps.write({ forwardWrite: null, ...writeFailureCleared() })
    return true
  }

  /** 只沿原图 keyed 读恢复；不能用逆命令覆盖期间发生的真实外部修改。 */
  async function reload(cmd: ForwardCommand, discard: boolean, confirmed?: NoteDraftSnapshot | null): Promise<boolean> {
    deps.write({ needsReload: true })
    const result = await reconcileAtTail(deps)
    if (!live(cmd)) return false
    if (result.outcome !== 'applied' || deps.get().needsReload) {
      return hold(cmd, discard ? 'conflict' : 'reload', deps.get().lastWriteError ?? '图数据尚未重新读取')
    }
    return finish(cmd, discard, confirmed)
  }

  async function failed(cmd: ForwardCommand, kind: 'unsent' | 'unknown' | 'rollback' | 'conflict', message: string): Promise<false> {
    if (!live(cmd)) return false
    if (kind === 'unknown' || cmd.action === 'text' || (cmd.action === 'create' && kind !== 'conflict')) {
      return hold(cmd, kind, message)
    }
    // 结构写未发生：明确恢复权威态后可以继续。当前操作仍为失败，不替它签成功。
    showToast(`操作未生效：${message}`, 'error')
    if (deps.get().queue.length > 0 || deps.get().needsReload) {
      deps.write({ needsReload: true })
      return hold(cmd, 'reload', message)
    }
    await reload(cmd, false)
    return false
  }

  async function execute(cmd: ForwardCommand, prior: ForwardWrite | null, discard: boolean, confirmed: NoteDraftSnapshot | null): Promise<boolean> {
    const replay = prior?.kind === 'unknown'
    const original = cmd.intent
    const { epochAtFreeze, generation, folderId } = original
    const stop = (reason: string) => failed(cmd, replay ? 'unknown' : 'unsent', reason)
    if (!live(cmd)) return false
    const drained = await deps.drain()
    if (!drained.ok) return stop(deps.get().lastWriteError ?? '前序修改尚未保存')
    if (discard || prior?.kind === 'reload') return reload(cmd, discard, confirmed)
    let blocked = ''
    if (!(await lineageTopicDrainGate(deps, drained, (message) => { blocked = message }))) return stop(blocked)
    if (!live(cmd)) return false
    if (!replay) {
      // 新动作不带旧 request。只取第一次冻结的 expected，不用界面值补写。
      if (epochAtFreeze !== undefined && epochAtFreeze !== deps.get().invalidationEpoch) {
        return failed(cmd, 'conflict', '原图数据已变化')
      }
      const prepared = await prepareForward(original)
      if (!prepared.done || !live(cmd)) return failed(cmd, 'conflict', '课题历史会话已变化')
      if (original.session !== null && original.session !== prepared.prepared.session) {
        return failed(cmd, 'conflict', '课题历史会话已变化')
      }
      cmd.intent = prepared.prepared
      delete cmd.intent.request
      if (epochAtFreeze !== undefined && epochAtFreeze !== deps.get().invalidationEpoch) {
        return failed(cmd, 'conflict', '原图数据已变化')
      }
    } else if (original.session !== peekTopicHistorySession() || original.request === undefined) {
      return hold(cmd, 'unknown', '原操作的课题会话已变化')
    }
    if (!cmd.background && !deps.pageVisible()) return stop('请回到原图继续保存')
    deps.write({ saveStatus: 'saving' })
    if (prior === null) cmd.receipt?.dispatch()
    let outcome
    try {
      const pending = submitForward(cmd.intent)
      finishHandoff(cmd.intent.request !== undefined)
      outcome = await pending
    } catch (error) {
      return failed(cmd, cmd.intent.request === undefined ? 'unsent' : 'unknown', String(error))
    }
    if (cmd.intent.payload.kind === 'slot-reroute') settledDragKey = cmd.key
    if (!outcome.done) {
      const rollback = outcome.reason === 'failed' && outcome.detail === 'rolled-back'
      return failed(cmd, rollback ? 'rollback' : 'conflict', outcome.detail ?? outcome.reason)
    }
    if (!live(cmd)) return false
    const { response } = outcome
    if (response.status === 'committed') {
      // 跨结构代时，原号可能本次才执行。不能回放旧回显，也不能把提交前的重读
      // 当作最终图态。失败只留重新读取入口，不再执行已提交的命令。
      if (epochAtFreeze !== undefined && epochAtFreeze !== deps.get().invalidationEpoch) return reload(cmd, false)
      applyTopicReverseEcho(deps, response.settledUnit, folderId, generation, response.committedVersion, epochAtFreeze, false)
    }
    if (prior === null) cmd.receipt?.success()
    return finish(cmd)
  }

  function start(cmd: ForwardCommand, prior: ForwardWrite | null, discard = false): Promise<boolean> {
    const confirmed = discard ? noteDraftSnapshot() : null
    current = cmd
    if (prior === null && !cmd.background && (cmd.action === 'text' || cmd.intent.payload.kind === 'floating-note-remove')) {
      handoff = new Promise((resolve) => { release = resolve })
    }
    deps.write({ forwardWrite: project(cmd, 'pending') })
    if (prior === null) cmd.accept?.()
    const settle = (applied: boolean): boolean => {
      finishHandoff(false)
      // [INV-201] 直接订阅本链结果：finally 已撤 F，后续排队的退出 flush 尚未接管。
      // 若先串一个 catch 再 then，成功分支也会多等一轮，错过本次交付窗口。
      deps.settleIoPhase()
      if (prior === null) {
        if (cmd.residual) deps.setResidualNoteReceipt?.(applied)
        if (applied) cmd.receipt?.settled()
        else cmd.receipt?.failure(deps.get().forwardWrite?.kind === 'conflict')
      }
      if (flight === run) flight = null
      return applied
    }
    const run: Promise<boolean> = deps.chainTask(() => execute(cmd, prior, discard, confirmed)).then(
      settle,
      async (error: unknown) => settle(await failed(cmd, prior?.kind === 'unknown' ? 'unknown' : 'unsent', String(error)))
    )
    flight = run
    return run
  }

  function accept(cmd: ForwardCommand): boolean {
    if (!live(cmd)) return false
    if (cmd.key === settledDragKey) return true
    const previous = flight ?? reverseFlight()
    if (previous !== null) {
      if (cmd.key === current?.key) return true
      // [§9.3] 拖放结束可能撞到已经派发的撤销。只在前驱成功后派发，
      // 不把被拒绝或结果未知的前驱当作一次已完成的编辑。
      if (cmd.intent.payload.kind !== 'slot-reroute') return false
      const next = previous.then((ok) => {
        if (ok && live(cmd) && cmd.key !== settledDragKey) return start(cmd, null)
        if (flight === next) flight = null
        return ok && cmd.key === settledDragKey
      })
      flight = next
      return true
    }
    if (current !== null || reverseUnknown()) return false
    void start(cmd, null)
    return true
  }

  function resolve(issue: ForwardWrite, discard: boolean): Promise<boolean> {
    const cmd = current
    if (cmd === null || deps.get().forwardWrite !== issue || !deps.isActive() || !live(cmd)) return Promise.resolve(false)
    if (flight !== null) return flight
    if (issue.kind === 'pending' || (discard && issue.kind === 'unknown') || (!discard && issue.kind === 'conflict')) {
      return Promise.resolve(false)
    }
    return start(cmd, issue, discard)
  }

  return {
    accept, resolve,
    noteHandoff: () => handoff,
    busy: () => current !== null || flight !== null,
    wait: () => flight ?? Promise.resolve(current === null)
  }
}
