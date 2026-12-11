/**
 * [W11-X] 两域排序旅程的 tests-only 双时点传输门（不增 IPC/preload/renderer global，
 * 不替换 window.api；包装真 handler 先例=w7 installSubmitHold、lineage-note-write-gate）。
 * app.evaluate 在 main 测试世界取原 `_invokeHandlers`，对 topic-history 五通道原样包装：
 * 仅匹配意图的请求可在委托前扣到达（hold-before）或在其 committed 响应交付前扣回执
 * （hold-reply）；其余透传，一次请求只委托一次，原参数/原返回值/原错误不改。释放器只驻
 * main（__xOrderGate）——renderer 不可调用；只读采样走原具名 snapshot。记录序号/通道/
 * 意图/请求号/期望 id/版本/终态/提交版本/交付时点。旅程各用独立 app：finally 放闸＋专属
 * app.close=原 handler 表随进程消亡，无跨例残留。
 */
import { expect, type ElectronApplication } from '@playwright/test'

export interface OrderGateEvent {
  n: number
  where: 'receive' | 'hold-before' | 'delegate' | 'result' | 'hold-reply' | 'return'
  name: string; op: string
  id?: number; unit?: string; expected?: number
  status?: string; reason?: string; cv?: number; v?: number
}

/** 权威栈只读样本（原具名 snapshot——P/F 双侧 [unitId,command]、版本） */
export interface OrderGateBase {
  v: number
  p: Array<[string, string]>; f: Array<[string, string]>
}

/** 扣留计划：beforeUndo=undo 委托前扣到达；replyAnnotation/replySlotReroute=committed 回执交付前扣 */
export interface OrderGatePlan {
  beforeUndo?: boolean
  replyAnnotation?: boolean
  replySlotReroute?: boolean
}

interface MainGate {
  events: OrderGateEvent[]; releases: Record<string, () => void>; observe(): Promise<OrderGateBase>
}

/** 安装双时点门并返回安装时基线快照（只读原具名 start/snapshot）。 */
export async function installOrderGate(app: ElectronApplication, plan: OrderGatePlan): Promise<OrderGateBase> {
  return app.evaluate(async ({ ipcMain }, gatePlan) => {
    const typed = ipcMain as unknown as {
      removeHandler(channel: string): void
      handle(channel: string, handler: (event: unknown, raw: unknown) => Promise<unknown>): void
      _invokeHandlers: Map<string, (event: unknown, raw: unknown) => Promise<unknown>>
    }
    const origs: Record<string, (event: unknown, raw: unknown) => Promise<unknown>> = {}
    for (const name of ['start', 'submit', 'snapshot', 'acknowledge', 'cancel']) {
      const channel = `topic-history/${name}`
      const f = typed._invokeHandlers.get(channel)
      if (f === undefined) throw new Error(`missing ${channel}`)
      origs[name] = f
    }
    type Snap = { generation: string; version: number; past: Array<{ unitId: string; command: string }>; future: Array<{ unitId: string; command: string }> }
    const started = await origs.start!(null, undefined) as { ok: boolean; data?: { snapshot: Snap } }
    if (!started.ok || started.data === undefined) throw new Error('start 失败')
    const base = started.data.snapshot
    const minimal = (s: Snap): OrderGateBase => ({
      v: s.version,
      p: s.past.map((x) => [x.unitId, x.command] as [string, string]),
      f: s.future.map((x) => [x.unitId, x.command] as [string, string])
    })
    const generation = base.generation
    const g = globalThis as unknown as { __xOrderGate?: MainGate }
    const ctl: MainGate = {
      events: [],
      releases: {},
      observe: async () => {
        const snap = await origs.snapshot!(null, { generation }) as { ok: boolean; data?: Snap & { status: string } }
        if (!snap.ok || snap.data === undefined || snap.data.status !== 'active') throw new Error('课题历史会话过期')
        return minimal(snap.data)
      }
    }
    g.__xOrderGate = ctl
    let holdR = gatePlan.beforeUndo === true
    let holdA = gatePlan.replyAnnotation === true
    let holdB = gatePlan.replySlotReroute === true
    const wait = (key: string) => new Promise<void>((resolve) => { ctl.releases[key] = resolve })
    const event = (where: OrderGateEvent['where'], x: Omit<OrderGateEvent, 'n' | 'where'>) => {
      ctl.events.push({ n: ctl.events.length + 1, where, ...x })
    }
    for (const name of Object.keys(origs)) {
      const channel = `topic-history/${name}`
      typed.removeHandler(channel)
      typed.handle(channel, async (e, raw) => {
        const req = (raw as { request?: Record<string, unknown> } | null)?.request ?? (raw as Record<string, unknown>) ?? {}
        const unitObj = req.unit as { unitId?: string; command?: string } | undefined
        const operation = String(unitObj?.command ?? req.direction ?? Object.keys(req)[0] ?? '')
        const id = (req.requestId as number | undefined) ?? (raw as { requestId?: number }).requestId
        const expectedUnit = (req.expectedUnitId as string | undefined) ?? unitObj?.unitId
        const info: Omit<OrderGateEvent, 'n' | 'where'> = {
          name,
          op: operation,
          ...(id !== undefined ? { id } : {}),
          ...(expectedUnit !== undefined ? { unit: expectedUnit } : {}),
          ...((req.expectedHistoryVersion as number | undefined) !== undefined ? { expected: req.expectedHistoryVersion as number } : {})
        }
        event('receive', info)
        if (name === 'submit' && operation === 'undo' && holdR) {
          holdR = false
          event('hold-before', info)
          await wait('R')
        }
        event('delegate', info)
        const out = await origs[name]!(e, raw)
        const d = out as { ok: boolean; data?: Record<string, unknown>; error?: Record<string, unknown> }
        const data = d.ok ? d.data : d.error
        const snapV = (data?.snapshot as { version?: number } | undefined)?.version
        const result = {
          ...info,
          status: data?.status as string | undefined,
          reason: data?.reason as string | undefined,
          cv: data?.committedVersion as number | undefined,
          v: (data?.currentVersion as number | undefined) ?? snapV ?? (data?.version as number | undefined)
        }
        event('result', result)
        const isA = name === 'submit' && operation === 'annotation-create'
        const isB = name === 'submit' && operation === 'slot-reroute'
        if ((isA && holdA) || (isB && holdB)) {
          if (isA) holdA = false
          else holdB = false
          event('hold-reply', result)
          await wait(isA ? 'A' : 'B')
        }
        event('return', result)
        return out
      })
    }
    return minimal(base)
  }, plan)
}

/** 事件迹线（main 本地读——不经 renderer）；权威只读采样（原具名 snapshot）。
 *  evaluate 回调在 main 世界执行——模块级标识符不可见，句柄读取必须自包含。 */
export async function orderTrace(app: ElectronApplication): Promise<OrderGateEvent[]> {
  return app.evaluate(() => {
    const g = (globalThis as unknown as { __xOrderGate?: { events: OrderGateEvent[] } }).__xOrderGate
    if (g === undefined) throw new Error('传输门未安装')
    return g.events
  })
}

export async function orderSnapshot(app: ElectronApplication): Promise<OrderGateBase> {
  return app.evaluate(async () => {
    const g = (globalThis as unknown as { __xOrderGate?: MainGate }).__xOrderGate
    if (g === undefined) throw new Error('传输门未安装')
    return g.observe()
  })
}

/** 放行被扣的一闸（R=undo 到达前闸；A/B=committed 回执交付闸）。 */
export async function releaseGate(app: ElectronApplication, key: 'R' | 'A' | 'B'): Promise<void> {
  await app.evaluate((_, k) => {
    const g = (globalThis as unknown as { __xOrderGate?: { releases: Record<string, (() => void) | undefined> } }).__xOrderGate
    if (g === undefined) throw new Error('传输门未安装')
    const f = g.releases[k]
    if (f === undefined) throw new Error(`gate not armed ${k}`)
    delete g.releases[k]
    f()
  }, key)
}

/** finally 放闸（幂等——未安装/已放/未武装的键静默忽略，不掩盖旅程原始失败）。 */
export async function releaseAllGate(app: ElectronApplication): Promise<void> {
  await app.evaluate(() => {
    const g = (globalThis as unknown as { __xOrderGate?: { releases: Record<string, (() => void) | undefined> } }).__xOrderGate
    if (g === undefined) return
    for (const f of Object.values(g.releases)) f?.()
    g.releases = {}
  })
}

/** 等待指定时点×意图的事件出现并返回末条（不靠固定 sleep）。 */
export async function waitForOrderEvent(app: ElectronApplication, where: OrderGateEvent['where'], op: string): Promise<OrderGateEvent> {
  const hit = async (): Promise<OrderGateEvent[]> =>
    (await orderTrace(app)).filter((e) => e.where === where && e.op === op)
  await expect.poll(async () => (await hit()).length, { timeout: 9_000 }).toBeGreaterThan(0)
  return (await hit()).at(-1)!
}

