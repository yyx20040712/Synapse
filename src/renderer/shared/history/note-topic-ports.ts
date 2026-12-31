/**
 * W9① reader/notes 组合端口（组合根经本件注入，两 feature 域互不反向 import
 * ——check-quality 跨域红线不放宽；四口均为可缺席端口，未装配=零行为）。
 *
 * ── tab 实例口（reader→notes 单向提供）──
 * noteTopicTabInstanceId：总评 W1 正向信封 originInstance 的唯一来源（reader 档
 * tab 实例身份；W7d/R3-补编 strict 必填）。reader 侧装配口 installNoteTopicBridge。
 *
 * ── 篇级收口等候口（notes→reader 单向登记）──
 * registerPaperCloseoutWait / waitForPaperCloseoutWaits：高亮派发（W4 失焦因果）
 * 与 W5 全局收口等候的聚合口——notes 侧登记总评收口终态等候，等待面在批注文字
 * 等候之后追加执行；全部登记口 ok 才放行。
 *
 * ── Note 逆写回显口（reader→notes 单向调用）──
 * echoNoteReverseWrite：W8 全局撤销/重做对 Note 的回显（notes 权威基线按方向
 * 重锚；新草稿在场只更新基线不覆盖输入）。reader 侧不塞 tab.annotations。
 *
 * ── 总评卸载残留结算口（notes→reader 单向调用，[L3b-r3]）──
 * settleDetachedNoteResidual：总评面板卸载时登记的「已尝试未落盘」草稿条目驻
 * reader 草稿注册表（键 note:<篇>）。面板不在场后该篇只经 notes 收口面写库，
 * 写成功时由 notes 写宿主经本口结算；reader 侧按注册表「写成功等值清」规则出表。
 */
import type { Note } from '@shared/models/note'

// ── tab 实例口 ──

export interface NoteTopicBridge {
  tabInstanceIdOf(paperId: string): string | undefined
}

let bridge: NoteTopicBridge | null = null

/** reader 侧装配（组合根一次安装；重复安装以最后一次为准）。 */
export function installNoteTopicBridge(input: NoteTopicBridge): void {
  bridge = input
}

/** 总评正向信封的来源实例（未装配或实例缺席=undefined——调用面 fail-closed）。 */
export function noteTopicTabInstanceId(paperId: string): string | undefined {
  return bridge?.tabInstanceIdOf(paperId)
}

// ── 篇级收口等候口 ──

export interface PaperCloseoutWaitInput {
  workspaceId: string
  paperId: string
  tabInstanceId: string | undefined
}

export type PaperCloseoutWait = (input: PaperCloseoutWaitInput) => Promise<'ok' | 'failed'>

const closeoutWaits: PaperCloseoutWait[] = []

/** notes 侧登记总评收口终态等候（幂等登记由调用面自持；返回退订函数）。 */
export function registerPaperCloseoutWait(wait: PaperCloseoutWait): () => void {
  closeoutWaits.push(wait)
  return () => {
    const index = closeoutWaits.indexOf(wait)
    if (index >= 0) closeoutWaits.splice(index, 1)
  }
}

/** 聚合等候：全部登记口 ok 才 ok（任一 failed/异常=failed；零登记=ok）。 */
/** 是否已有登记口（零登记=无总评收口可等——调用面可零开销跳过聚合等候）。 */
export function hasRegisteredPaperCloseoutWaits(): boolean {
  return closeoutWaits.length > 0
}
export async function waitForPaperCloseoutWaits(input: PaperCloseoutWaitInput): Promise<'ok' | 'failed'> {
  if (closeoutWaits.length === 0) return 'ok'
  const verdicts = await Promise.all(
    closeoutWaits.map((wait) => wait(input).catch(() => 'failed' as const))
  )
  return verdicts.every((verdict) => verdict === 'ok') ? 'ok' : 'failed'
}

// ── Note 逆写回显口 ──

export type NoteReverseEchoPort = (note: Note, direction: 'undo' | 'redo') => void

let noteEcho: NoteReverseEchoPort | null = null

/** notes 侧装配（notes 写宿主装配时一次安装）。 */
export function installNoteReverseEchoPort(port: NoteReverseEchoPort): void {
  noteEcho = port
}

/** W8 逆向对 Note 的回显（未装配=零行为；reader 侧不触 tab.annotations）。 */
export function echoNoteReverseWrite(note: Note, direction: 'undo' | 'redo'): void {
  noteEcho?.(note, direction)
}

// ── 总评卸载残留结算口 ──

/** 残留结算：paperId 的总评卸载残留条目在正文等于 content（已确认落库的正文）时出表。 */
export type NoteResidualSettlePort = (paperId: string, content: string) => void

let residualSettle: NoteResidualSettlePort | null = null

/** reader 侧装配（组合根随 tab 实例口一次安装；重复安装以最后一次为准）。 */
export function installNoteResidualSettlePort(port: NoteResidualSettlePort): void {
  residualSettle = port
}

/**
 * [L3b-r3] 总评卸载残留的结算口。调用方保证本次落库的是该篇最新修订（普通写
 * 成功且派发后无新编辑）。条目正文等于已落库正文才过期出表（注册表「写成功
 * 等值清」同规则）；异值条目保留，失败与核实未知不经本口。未装配=零行为。
 */
export function settleDetachedNoteResidual(paperId: string, content: string): void {
  residualSettle?.(paperId, content)
}

/** 测试隔离锚（生产代码不调用）：四口全部复位。 */
export function resetNoteTopicPortsForTests(): void {
  bridge = null
  closeoutWaits.length = 0
  noteEcho = null
  residualSettle = null
}
