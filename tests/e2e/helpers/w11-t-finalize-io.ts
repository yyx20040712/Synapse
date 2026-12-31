/**
 * [W11-T] W5 定稿参与者真实 IO 测试世界（e2e 侧；不增 IPC/preload/renderer global，
 * 不替换 window.api；包装真 handler 先例=w11-x-order-transport／lineage-note-write-gate）。
 *
 * - D（延迟）：installFinalizeIoGate 在 main 测试世界包装既有 topic-history/submit
 *   handler——匹配意图的写请求**委托一次**（真实事务已在 main 提交、DB 已变），
 *   记录实际提交与扣交付时点后扣住 committed 回执交付；release 放回原结果。测试
 *   进程在真实图主钮启动且收口在途（busy）时才作第二次操作；放回后等原句柄/篇
 *   链/DB/界面落定。finally 放闸＋专属 app.close=原 handler 表随进程消亡。
 * - I（拒写·回炉 B2）：armAnnotationWriteRejection 经 liveDbScript 独立子进程在
 *   运行库上建 BEFORE UPDATE 触发器**限定目标批注行键**（WHEN NEW.id＋paper_id）
 *   中止真实写事务——main 协调器按真实写故障 finishRecord 返回真实终态回执
 *   （failed/rolled-back，非传输 throw、无原号重试）。观察（waitAnnotationRejection
 *   Observed）核一笔原号终态＋无同号传输重试；**解除在失败窗断言完成后显式执行**
 *   ——产品写链对挂载编辑器失败写有失败自动重试（空闲重挂；成功替代替换失败凭据），
 *   首笔失败即解除会让重试在定稿前写回、失败窗塌掉（diag 实证）——武装窗内重试
 *   逐笔可归属同目标行。零 migrations/业务行代写（w4 独占实错先例同型）。
 * - 记录方法/外层信封代际/篇/实例/原号/目标行与阶段
 *   （receive/delegate/result/hold-reply/return；generation 在外层提交信封）。
 */
import type { FolderContext } from '../../../src/shared/history/folder-context'
import { expect, type ElectronApplication, type Page } from '@playwright/test'
import { liveDbScript } from '../e2e-env'

export interface FinalizeIoEvent {
  n: number
  where: 'receive' | 'delegate' | 'result' | 'hold-reply' | 'return'
  /** 通道名（恒 submit——本门只包装 submit）。 */
  name: string
  /** 意图：单元命令／undo/redo／finalize-folder。 */
  op: string
  source?: FolderContext
  /** 外层提交信封代际（回炉 W2 项：generation 在信封、不在内层 request）。 */
  gen?: string
  /** 请求号。 */
  id?: number
  /** 单元 ID。 */
  unit?: string
  /** 来源实例（originInstance）。 */
  origin?: string
  /** 目标篇（scopeId[0]）。 */
  paper?: string
  /** 写目标批注行（unit.forward.annotationId——annotation-comment-save 族）。 */
  annotation?: string
  status?: string
  reason?: string
  /** 提交版本（committed）。 */
  cv?: number
}

interface MainGateState {
  events: FinalizeIoEvent[]
  releases: Record<string, () => void>
}

export interface FinalizeIoGatePlan {
  /** 扣住首个匹配 op 的 committed 回执交付（D）。 */
  holdReplyOp?: string
}

/** 安装 submit 门（仅观察；plan.holdReplyOp 时武装首个匹配扣交付）。 */
export async function installFinalizeIoGate(app: ElectronApplication, plan: FinalizeIoGatePlan = {}): Promise<void> {
  await app.evaluate(({ ipcMain }, gatePlan) => {
    const channel = 'topic-history/submit'
    const typed = ipcMain as unknown as {
      _invokeHandlers: Map<string, (event: unknown, raw: unknown) => Promise<unknown>>
      removeHandler(channel: string): void
      handle(channel: string, handler: (event: unknown, raw: unknown) => Promise<unknown>): void
    }
    const original = typed._invokeHandlers.get(channel)
    if (original === undefined) throw new Error(`未找到 ${channel} handler`)
    typed.removeHandler(channel)
    const g = globalThis as unknown as { __w11tFinalizeIoGate?: MainGateState }
    const ctl: MainGateState = { events: [], releases: {} }
    g.__w11tFinalizeIoGate = ctl
    let armed = gatePlan.holdReplyOp !== undefined
    const wait = (key: string) => new Promise<void>((resolve) => {
      ctl.releases[key] = resolve
    })
    const event = (where: FinalizeIoEvent['where'], x: Omit<FinalizeIoEvent, 'n' | 'where'>): void => {
      ctl.events.push({ n: ctl.events.length + 1, where, ...x })
    }
    typed.handle(channel, async (e, raw) => {
      const envelope = (raw ?? {}) as { generation?: unknown; request?: Record<string, unknown> }
      const req = envelope.request ?? (raw as Record<string, unknown>) ?? {}
      const unitObj = req.unit as { unitId?: string; command?: string; scopeId?: string[]; forward?: { annotationId?: unknown } } | undefined
      const op = String(unitObj?.command ?? req.direction ?? (req.finalize !== undefined ? (req.finalize as { kind?: string } | null)?.kind ?? 'finalize-invalid' : Object.keys(req)[0] ?? ''))
      const annotationId = typeof unitObj?.forward?.annotationId === 'string' ? unitObj.forward.annotationId : undefined
      const info: Omit<FinalizeIoEvent, 'n' | 'where'> = {
        name: 'submit',
        op,
        ...(typeof envelope.generation === 'string' ? { gen: envelope.generation } : {}),
        ...(req.source ? { source: req.source as FolderContext } : {}),
        ...(typeof req.requestId === 'number' ? { id: req.requestId } : {}),
        ...(typeof req.originInstance === 'string' ? { origin: req.originInstance } : {}),
        ...(unitObj?.unitId !== undefined ? { unit: unitObj.unitId } : {}),
        ...(Array.isArray(unitObj?.scopeId) && typeof unitObj.scopeId[0] === 'string' ? { paper: unitObj.scopeId[0] } : {}),
        ...(annotationId !== undefined ? { annotation: annotationId } : {})
      }
      event('receive', info)
      event('delegate', info)
      const out = await original(e, raw) // 委托一次（真实写已在 main 提交）
      const d = (out as { ok: boolean; data?: Record<string, unknown> }).ok
        ? (out as { data?: Record<string, unknown> }).data
        : (out as { error?: Record<string, unknown> }).error
      const result = {
        ...info,
        status: d?.status as string | undefined,
        reason: d?.reason as string | undefined,
        ...(d?.committedVersion !== undefined ? { cv: d.committedVersion as number } : {})
      }
      event('result', result)
      if (armed && op === gatePlan.holdReplyOp) {
        armed = false
        event('hold-reply', result) // 实际提交已记录，交付被扣
        await wait('hold')
      }
      event('return', result)
      return out
    })
  }, plan)
}

/** 事件迹线（main 本地读——evaluate 回调在 main 世界执行，句柄读取自包含）。 */
export async function finalizeGateTrace(app: ElectronApplication): Promise<FinalizeIoEvent[]> {
  return app.evaluate(() => {
    const g = (globalThis as unknown as { __w11tFinalizeIoGate?: { events: FinalizeIoEvent[] } }).__w11tFinalizeIoGate
    if (g === undefined) throw new Error('定稿 IO 门未安装')
    return g.events
  })
}

/** 放行被扣的一次回执交付（D）。 */
export async function releaseFinalizeGate(app: ElectronApplication): Promise<void> {
  await app.evaluate(() => {
    const g = (globalThis as unknown as { __w11tFinalizeIoGate?: MainGateState }).__w11tFinalizeIoGate
    const f = g?.releases.hold
    if (f === undefined) throw new Error('扣交付未武装或已放行')
    delete g!.releases.hold
    f()
  })
}

/** finally 放闸（幂等——未武装静默，不掩盖旅程原始失败）。 */
export async function releaseAllFinalizeGate(app: ElectronApplication): Promise<void> {
  await app.evaluate(() => {
    const g = (globalThis as unknown as { __w11tFinalizeIoGate?: MainGateState }).__w11tFinalizeIoGate
    if (g === undefined) return
    for (const f of Object.values(g.releases)) f?.()
    g.releases = {}
  })
}

/** 等指定时点×意图的事件出现并返回末条（轮询事件迹线，不靠固定睡眠）。 */
export async function waitForFinalizeEvent(
  app: ElectronApplication,
  where: FinalizeIoEvent['where'],
  op: string
): Promise<FinalizeIoEvent> {
  const hit = async (): Promise<FinalizeIoEvent[]> =>
    (await finalizeGateTrace(app)).filter((e) => e.where === where && e.op === op)
  await expect.poll(async () => (await hit()).length, { timeout: 9_000 }).toBeGreaterThan(0)
  return (await hit()).at(-1)!
}

/** 封口（finalize-folder）提交事件（一次封口/零封口断言）。 */
export async function finalizeSealEvents(app: ElectronApplication): Promise<FinalizeIoEvent[]> {
  return (await finalizeGateTrace(app)).filter((e) => e.op.startsWith('finalize-') && e.where === 'receive')
}

const REJECT_TRIGGER = 'w11t_reject_annotation_update'

/** 隔离会话代际（回炉 W2 项：「代际属于目标会话」判别的比对基准）。 */
export async function sessionGenerationOf(win: Page): Promise<string> {
  return win.evaluate(async () => {
    const api = window.apiHistoryIsolation
    if (api === undefined) throw new Error('隔离桥缺失')
    const started = await api.start()
    if (!started.ok) throw new Error(started.error.message)
    return started.data.snapshot.generation
  })
}

function sqlLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

/** 活库实读指定篇的批注行键（I 门目标限定——目标行键来自库行，不硬编码）。 */
export async function annotationIdOf(userData: string, paperId: string): Promise<string> {
  const row = (await liveDbScript(
    userData, 'get',
    'SELECT id FROM annotations WHERE paper_id = ? ORDER BY created_at LIMIT 1',
    [paperId]
  )) as { id: string } | null
  if (row === null || typeof row.id !== 'string') throw new Error(`目标篇无批注行：${paperId}`)
  return row.id
}

/**
 * [W11-T 回炉 B2] I：武装真实写事务拒收——BEFORE UPDATE 触发器**限定目标批注
 * 行键**（WHEN NEW.id＋NEW.paper_id；运行库独立子进程）。解除时序按主控裁决：
 * 首笔真实失败终态断言「恰一笔首发匹配＋同号传输重试为零」后**暂不解除**，
 * 定稿 failed 终态断言完成后才解除；武装窗内产品级新号自动重试由
 * assertRejectionsAttributed 逐笔归属断言（见 waitAnnotationRejectionObserved）。
 */
export async function armAnnotationWriteRejection(
  userData: string,
  target: { paperId: string; annotationId: string }
): Promise<void> {
  await liveDbScript(
    userData,
    'run',
    `CREATE TRIGGER ${REJECT_TRIGGER} BEFORE UPDATE ON annotations ` +
    `WHEN NEW.id = ${sqlLiteral(target.annotationId)} AND NEW.paper_id = ${sqlLiteral(target.paperId)} ` +
    `BEGIN SELECT RAISE(ABORT, 'w11-t 真实写事务拒收'); END`,
    []
  )
}

/** I：解除拒收（幂等——恢复路径真实落库；finally 兜底复调无害）。 */
export async function disarmAnnotationWriteRejection(userData: string): Promise<void> {
  await liveDbScript(userData, 'run', `DROP TRIGGER IF EXISTS ${REJECT_TRIGGER}`, [])
}

export interface RejectionObservation {
  /** 首发匹配请求（receive——同号 receive 恰一笔）。 */
  receive: FinalizeIoEvent
  /** 首发请求的真实失败终态（result status=failed，恰一笔）。 */
  failedResult: FinalizeIoEvent
}

/**
 * [W11-T 回炉 B2·主控裁决] 武装窗收口归属断言：op 全部失败终态逐笔归属目标行键
 * （annotation＋paper 逐笔核对——非目标行零误伤），每请求号恰一笔 receive（同号
 * 传输重试为零）、恰一笔失败终态。返回武装窗内被拒请求笔数（首发＋产品级自动
 * 重试——「未落库值不丢写」合法行为，逐笔计数非放任）。解除触发器后调用（失败
 * 终态集已封口）。
 */
export async function assertRejectionsAttributed(
  app: ElectronApplication,
  target: { paperId: string; annotationId: string },
  op = 'annotation-comment-save'
): Promise<number> {
  const events = await finalizeGateTrace(app)
  const failedResults = events.filter((ev) => ev.op === op && ev.where === 'result' && ev.status === 'failed')
  if (failedResults.length === 0) throw new Error('归属断言前提缺失：武装窗内零失败终态')
  for (const failed of failedResults) {
    if (failed.annotation !== target.annotationId || failed.paper !== target.paperId) {
      throw new Error(`拒写误伤非目标行：请求号 ${String(failed.id)} annotation=${String(failed.annotation)}`)
    }
    const receives = events.filter((ev) => ev.op === op && ev.where === 'receive' && ev.id === failed.id)
    if (receives.length !== 1) {
      throw new Error(`传输重试破约：请求号 ${String(failed.id)} receive ${receives.length} 笔（期望恰一笔）`)
    }
    const sameIdFailed = failedResults.filter((ev) => ev.id === failed.id)
    if (sameIdFailed.length !== 1) throw new Error(`原号终态破约：请求号 ${String(failed.id)} 失败终态 ${sameIdFailed.length} 笔`)
  }
  return failedResults.length
}

/**
 * [W11-T 回炉 B2] 等待目标批注的第一笔真实失败终态并核「拒写」判据：该请求恰一
 * 笔 receive（无同号传输重试）、恰一笔同号真实失败终态、终态归属目标行键。
 * **不在此解除触发器**——产品写链对挂载编辑器的失败写有失败自动重试（空闲计时
 * 在途重挂；失败凭据随「成功替代修订」替换），若观察到首笔失败终态立即解除，
 * 重试将在定稿收口前写回并塌掉失败窗（diag 实证）；武装窗内的重试逐笔可归属同
 * 目标行、各自单次终态。解除由调用方在失败窗断言完成后显式执行
 * （disarmAnnotationWriteRejection）。
 */
export async function waitAnnotationRejectionObserved(
  app: ElectronApplication,
  target: { paperId: string; annotationId: string },
  op = 'annotation-comment-save'
): Promise<RejectionObservation> {
  const matched = async (): Promise<FinalizeIoEvent[]> => {
    const events = await finalizeGateTrace(app)
    return events.filter((ev) => ev.op === op && ev.annotation === target.annotationId && ev.paper === target.paperId)
  }
  await expect.poll(async () => (await matched()).filter((ev) => ev.where === 'result' && ev.status === 'failed').length, {
    timeout: 15_000
  }).toBeGreaterThan(0)
  const events = await matched()
  const failedResults = events.filter((ev) => ev.where === 'result' && ev.status === 'failed')
  const first = failedResults[0]!
  const firstReceives = events.filter((ev) => ev.where === 'receive' && ev.id === first.id)
  if (firstReceives.length !== 1) {
    throw new Error(`传输重试破约：请求号 ${String(first.id)} 的 receive ${firstReceives.length} 笔（期望恰一笔——无同号重试）`)
  }
  const sameIdFailed = failedResults.filter((ev) => ev.id === first.id)
  if (sameIdFailed.length !== 1) throw new Error(`原号终态破约：请求号 ${String(first.id)} 失败终态 ${sameIdFailed.length} 笔`)
  return { receive: firstReceives[0]!, failedResult: first }
}
