/**
 * [W12-E3 §3.1 J] 共享真窗写观测门（tests-only；不增 IPC/preload/renderer global，
 * 不替换 window.api——包装真 handler 先例=w11-x-order-transport／w11-t-finalize-io／
 * lineage-note-write-gate）。main 测试世界包装既有 topic-history 五通道原样透传：
 * - 记录序号/通道/意图/外层信封代际/请求号/单元 ID/期望顶与版本/来源实例/提交版本/
 *   终态（receive/hold-before/delegate/result/hold-reply/return）。
 * - reader 正向单元附 forward 载荷摘要（comment 前/后值——B4-A R1 §5.7 提交前后值
 *   断言的观测面），lineage 正向附 forward 原载荷（边/笔记实体字段核账）。
 * - holdBeforeOps＝委托前扣到达（零 DB 写——首撤 §5.2 前闸）；holdReplyOps＝真实
 *   提交后扣 committed 回执交付（busy/busy 定稿观察）；每个武装意图各扣首笔。
 * - legacyChannels＝旧 IPC 通道透传计数（默认 lineage/upsert-edge、lineage/history-unit、
 *   lineage/upsert-floating-note——旧通道零到达断言的观测面；仅记录不扣不住）。
 * - 权威栈只读采样走原具名 snapshot（同代 generation 内；P/F 双侧 [unitId,command]）。
 * 释放器只驻 main（__topicSubmitGate）——renderer 不可调用；finally 全放＋uninstall
 * 恢复原 handler 表；旅程各用独立 app：专属 app.close=原 handler 表随进程消亡。
 */
import type { FolderContext } from '../../../src/shared/history/folder-context'
import { expect, type ElectronApplication } from '@playwright/test'

export interface TopicGateEvent {
  n: number
  /** 通道短名：submit／snapshot／start／acknowledge／cancel，或旧通道全名。 */
  ch: string
  where: 'receive' | 'hold-before' | 'delegate' | 'result' | 'hold-reply' | 'return'
  /** 意图：单元命令／undo/redo／finalize-folder。 */
  op: string
  source?: FolderContext
  /** 外层提交信封代际。 */
  gen?: string
  /** 请求号。 */
  id?: number
  /** 单元 ID。 */
  unit?: string
  /** 期望历史版本（expectedHistoryVersion）。 */
  expected?: number
  /** 期望顶单元（expectedUnitId）。 */
  expectedUnit?: string
  /** 来源实例（originInstance）。 */
  origin?: string
  /** reader 域目标篇（scopeId[0]）。 */
  paper?: string
  /** 目标批注行键（forward.annotationId——annotation-comment-save）。 */
  annotation?: string
  /** reader comment 前/后值（forward.before/after.comment）。 */
  commentBefore?: string
  commentAfter?: string
  /** lineage 正向 forward 原载荷（实体字段核账）。 */
  fwd?: unknown
  status?: string
  reason?: string
  /** 提交版本（committed）。 */
  cv?: number
  /** 回执当前/快照版本。 */
  v?: number
}

/** 权威栈只读样本（原具名 snapshot——P/F 双侧 [unitId,command]＋版本）。 */
export interface TopicGateSides {
  v: number
  p: Array<[string, string]>
  f: Array<[string, string]>
}

export interface TopicGatePlan {
  /** 这些意图的请求在委托前扣到达（每意图扣首笔；写前=零 DB 写）。 */
  holdBeforeOps?: string[]
  /** 这些意图在真实提交后、committed 回执交付前扣（每意图扣首笔）。 */
  holdReplyOps?: string[]
  /** 旧 IPC 透传计数通道（缺省三通道=派工 N/J 的旧通道零到达观测面）。 */
  legacyChannels?: string[]
}

/** 旧通道零到达观测缺省集（§3.1 J「普通旧 IPC/lineage/history-unit 零」）。 */
export const DEFAULT_LEGACY_CHANNELS = [
  'lineage/upsert-edge',
  'lineage/history-unit',
  'lineage/upsert-floating-note'
] as const

interface TopicGateMainState {
  events: TopicGateEvent[]
  releases: Record<string, () => void>
  observe(): Promise<TopicGateSides>
  /** 安装时原 handler 表快照（uninstall 恢复面）。 */
  origs: Array<[string, (event: unknown, raw: unknown) => Promise<unknown>]>
}

type Snap = {
  generation: string
  version: number
  past: Array<{ unitId: string; command: string }>
  future: Array<{ unitId: string; command: string }>
}

/** 安装写观测门并返回安装时基线快照（只读原具名 start/snapshot）。 */
export async function installTopicGate(app: ElectronApplication, plan: TopicGatePlan = {}): Promise<TopicGateSides> {
  return app.evaluate(async ({ ipcMain }, gatePlan) => {
    // evaluate 回调在 main 世界执行——模块级标识符（常量/函数）不可见，全部内联
    //（order-transport 同款约束）
    const defaultLegacy = ['lineage/upsert-edge', 'lineage/history-unit', 'lineage/upsert-floating-note']
    const minimize = (s: Snap): TopicGateSides => ({
      v: s.version,
      p: s.past.map((x) => [x.unitId, x.command] as [string, string]),
      f: s.future.map((x) => [x.unitId, x.command] as [string, string])
    })
    const typed = ipcMain as unknown as {
      removeHandler(channel: string): void
      handle(channel: string, handler: (event: unknown, raw: unknown) => Promise<unknown>): void
      _invokeHandlers: Map<string, (event: unknown, raw: unknown) => Promise<unknown>>
    }
    const g = globalThis as unknown as { __topicSubmitGate?: TopicGateMainState }
    const state: TopicGateMainState = {
      events: [],
      releases: {},
      observe: async () => undefined as unknown as TopicGateSides,
      origs: []
    }
    g.__topicSubmitGate = state
    const holdBefore = new Set(gatePlan.holdBeforeOps ?? [])
    const holdReply = new Set(gatePlan.holdReplyOps ?? [])
    const wait = (key: string) => new Promise<void>((resolve) => { state.releases[key] = resolve })
    const event = (where: TopicGateEvent['where'], x: Omit<TopicGateEvent, 'n' | 'where'>): void => {
      state.events.push({ n: state.events.length + 1, where, ...x })
    }
    // ── 旧通道透传计数（仅记录 receive/return——不扣不住不改参数） ──
    for (const channel of gatePlan.legacyChannels ?? defaultLegacy) {
      const orig = typed._invokeHandlers.get(channel)
      if (orig === undefined) throw new Error(`未找到旧通道 ${channel} handler`)
      state.origs.push([channel, orig])
      typed.removeHandler(channel)
      typed.handle(channel, async (e, raw) => {
        event('receive', { ch: channel, op: channel })
        const out = await orig(e, raw)
        event('return', { ch: channel, op: channel })
        return out
      })
    }
    // ── topic-history 五通道＋scope-boundary 观测包装（关页边界观测面；scope-boundary 只记不扣，闸只作用于 submit） ──
    const names = ['start', 'submit', 'snapshot', 'acknowledge', 'cancel'] as const
    const origs: Record<string, (event: unknown, raw: unknown) => Promise<unknown>> = {}
    for (const name of names) {
      const f = typed._invokeHandlers.get(`topic-history/${name}`)
      if (f === undefined) throw new Error(`missing topic-history/${name}`)
      origs[name] = f
      state.origs.push([`topic-history/${name}`, f])
    }
    const sbOrig = typed._invokeHandlers.get('topic-history/scope-boundary')
    if (sbOrig === undefined) throw new Error('missing topic-history/scope-boundary')
    origs['scope-boundary'] = sbOrig
    state.origs.push(['topic-history/scope-boundary', sbOrig])
    const started = await origs.start!(null, undefined) as { ok: boolean; data?: { snapshot: Snap } }
    if (!started.ok || started.data === undefined) throw new Error('start 失败')
    const generation = started.data.snapshot.generation
    state.observe = async () => {
      const snap = await origs.snapshot!(null, { generation }) as { ok: boolean; data?: Snap & { status: string } }
      if (!snap.ok || snap.data === undefined || snap.data.status !== 'active') throw new Error('课题历史会话过期')
      return minimize(snap.data)
    }
    for (const name of Object.keys(origs)) {
      const channel = `topic-history/${name}`
      typed.removeHandler(channel)
      typed.handle(channel, async (e, raw) => {
        const envelope = (raw ?? {}) as { generation?: unknown; request?: Record<string, unknown> }
        const req = envelope.request ?? (raw as Record<string, unknown>) ?? {}
        const unitObj = req.unit as {
          unitId?: string; command?: string; scopeId?: string[]
          forward?: { annotationId?: unknown; before?: { comment?: unknown }; after?: { comment?: unknown } }
        } | undefined
        const finalize = req.finalize as { kind?: string; expectedHistoryVersion?: number } | null | undefined
        const expected = finalize?.expectedHistoryVersion ?? req.expectedHistoryVersion
        const op = name === 'scope-boundary'
          ? `scope-boundary:${String(req.domain ?? '?')}`
          : String(unitObj?.command ?? req.direction ?? (finalize !== undefined ? finalize?.kind ?? 'finalize-invalid' : Object.keys(req)[0] ?? ''))
        const commentBefore = typeof unitObj?.forward?.before?.comment === 'string' ? unitObj.forward.before.comment : undefined
        const commentAfter = typeof unitObj?.forward?.after?.comment === 'string' ? unitObj.forward.after.comment : undefined
        const info: Omit<TopicGateEvent, 'n' | 'where'> = {
          ch: name,
          op,
          ...(typeof envelope.generation === 'string' ? { gen: envelope.generation } : {}),
          ...(req.source ? { source: req.source as FolderContext } : {}),
          ...(typeof req.requestId === 'number' ? { id: req.requestId } : {}),
          ...(typeof req.originInstance === 'string' ? { origin: req.originInstance } : {}),
          ...(unitObj?.unitId !== undefined ? { unit: unitObj.unitId } : {}),
          ...((req.expectedUnitId as string | undefined) !== undefined ? { expectedUnit: req.expectedUnitId as string } : {}),
          ...(typeof expected === 'number' ? { expected } : {}),
          ...(Array.isArray(unitObj?.scopeId) && typeof unitObj.scopeId[0] === 'string' ? { paper: unitObj.scopeId[0] } : {}),
          ...(typeof unitObj?.forward?.annotationId === 'string' ? { annotation: unitObj.forward.annotationId } : {}),
          ...(commentBefore !== undefined ? { commentBefore } : {}),
          ...(commentAfter !== undefined ? { commentAfter } : {}),
          ...(name === 'submit' && unitObj?.command !== undefined && unitObj.command !== 'annotation-comment-save' && unitObj.forward !== undefined ? { fwd: unitObj.forward } : {})
        }
        event('receive', info)
        if (name === 'submit' && holdBefore.has(op)) {
          holdBefore.delete(op)
          event('hold-before', info)
          await wait(`before:${op}`)
        }
        event('delegate', info)
        const out = await origs[name]!(e, raw)
        const d = (out as { ok: boolean; data?: Record<string, unknown> }).ok
          ? (out as { data?: Record<string, unknown> }).data
          : (out as { error?: Record<string, unknown> }).error
        const result = {
          ...info,
          status: d?.status as string | undefined,
          reason: d?.reason as string | undefined,
          ...(d?.committedVersion !== undefined ? { cv: d.committedVersion as number } : {}),
          v: ((d?.currentVersion as number | undefined) ?? (d?.snapshot as { version?: number } | undefined)?.version ?? (d?.version as number | undefined))
        }
        event('result', result)
        if (name === 'submit' && holdReply.has(op)) {
          holdReply.delete(op)
          event('hold-reply', result)
          await wait(`reply:${op}`)
        }
        event('return', result)
        return out
      })
    }
    return minimize(started.data.snapshot)
  }, plan)
}

/** 事件迹线（main 本地读——evaluate 回调在 main 世界执行，句柄读取自包含）。 */
export async function topicGateTrace(app: ElectronApplication): Promise<TopicGateEvent[]> {
  return app.evaluate(() => {
    const g = (globalThis as unknown as { __topicSubmitGate?: TopicGateMainState }).__topicSubmitGate
    if (g === undefined) throw new Error('写观测门未安装')
    return g.events
  })
}

/** 权威栈只读采样（原具名 snapshot——安装时同代）。 */
export async function topicGateSnapshot(app: ElectronApplication): Promise<TopicGateSides> {
  return app.evaluate(async () => {
    const g = (globalThis as unknown as { __topicSubmitGate?: TopicGateMainState }).__topicSubmitGate
    if (g === undefined) throw new Error('写观测门未安装')
    return g.observe()
  })
}

/** 放行被扣的一闸（key=before:<op>／reply:<op>）。 */
export async function releaseTopicGate(app: ElectronApplication, key: string): Promise<void> {
  await app.evaluate((_, k) => {
    const g = (globalThis as unknown as { __topicSubmitGate?: TopicGateMainState }).__topicSubmitGate
    if (g === undefined) throw new Error('写观测门未安装')
    const f = g.releases[k]
    if (f === undefined) throw new Error(`gate not armed ${k}`)
    delete g.releases[k]
    f()
  }, key)
}

/** finally 全放（幂等——未武装键静默，不掩盖旅程原始失败）。 */
export async function releaseAllTopicGate(app: ElectronApplication): Promise<void> {
  await app.evaluate(() => {
    const g = (globalThis as unknown as { __topicSubmitGate?: TopicGateMainState }).__topicSubmitGate
    if (g === undefined) return
    for (const f of Object.values(g.releases)) f?.()
    g.releases = {}
  })
}

/** 卸载并恢复原 handler 表（finally 恢复——按安装快照重挂原函数引用，清全局态）。 */
export async function uninstallTopicGate(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ ipcMain }) => {
    const typed = ipcMain as unknown as {
      removeHandler(channel: string): void
      handle(channel: string, handler: (event: unknown, raw: unknown) => Promise<unknown>): void
      _invokeHandlers: Map<string, (event: unknown, raw: unknown) => Promise<unknown>>
    }
    const g = (globalThis as unknown as { __topicSubmitGate?: TopicGateMainState }).__topicSubmitGate
    if (g === undefined) return
    for (const [channel, orig] of g.origs) {
      typed.removeHandler(channel)
      typed.handle(channel, orig)
    }
    delete (globalThis as unknown as { __topicSubmitGate?: unknown }).__topicSubmitGate
  })
}

/** 等待指定时点×意图的事件出现并返回末条（轮询迹线，不靠固定睡眠）。 */
export async function waitForTopicGateEvent(
  app: ElectronApplication,
  where: TopicGateEvent['where'],
  op: string
): Promise<TopicGateEvent> {
  const hit = async (): Promise<TopicGateEvent[]> =>
    (await topicGateTrace(app)).filter((e) => e.where === where && e.op === op)
  await expect.poll(async () => (await hit()).length, { timeout: 12_000 }).toBeGreaterThan(0)
  return (await hit()).at(-1)!
}
