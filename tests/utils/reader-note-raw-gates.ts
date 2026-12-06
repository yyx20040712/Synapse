/**
 * [F-NOTESRAW-01] reader-note-raw-gates —— 总评裸预写三套测试共用的事件读数与
 * 异步门闩叶（自 reader-note-raw-world 拆出：Deferred/占路门闩/微任务轮询/事件
 * 过滤读数；入参取结构化形状，不回引 world 本体）。占路门闩未放行时由
 * releaseLiveBlockers 统一放行（用例早退不留挂起链）。
 */
import { act } from 'react'
import { enqueueTabTask } from '../../src/renderer/shared/tab-write-lane'

export interface Deferred { promise: Promise<void>; release(): void }

export function deferred(): Deferred {
  let release!: () => void
  const promise = new Promise<void>((r) => { release = r })
  return { promise, release }
}

export interface RawWorldEvents {
  events: Array<{ phase: string; call: string; text: string }>
}

/** 事件过滤读数（prefix 精确前缀；phase=request/committed/receipt/failed） */
export const evCount = (w: RawWorldEvents, phase: string, call: string, prefix: string): number =>
  w.events.filter((e) => e.phase === phase && e.call === call && e.text.startsWith(prefix)).length

/** 按序 `${call}(${text})` 列表 */
export const evOrder = (w: RawWorldEvents, phase: string): string[] =>
  w.events.filter((e) => e.phase === phase).map((e) => `${e.call}(${e.text})`)

const liveBlockers = new Set<Deferred>()

/** 链头占路门闩：返回放行器（命令任务可起步） */
export async function blockLane(P: string): Promise<() => void> {
  const d = deferred()
  liveBlockers.add(d)
  void enqueueTabTask(P, () => d.promise)
  await act(async () => { await Promise.resolve() })
  return () => { d.release(); liveBlockers.delete(d) }
}

/** 未放行门闩统一放行（world.dispose 消费） */
export function releaseLiveBlockers(): void {
  for (const d of liveBlockers) d.release()
  liveBlockers.clear()
}

/** 微任务内轮询到谓词成立（命令任务入链/回执到达等异步见证） */
export async function until(predicate: () => boolean, maxTicks = 4000): Promise<boolean> {
  let reached = false
  await act(async () => {
    for (let i = 0; i < maxTicks && !(reached = predicate()); i += 1) await Promise.resolve()
  })
  return reached
}
