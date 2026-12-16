/**
 * [F-NOTEFOCUS-01→W12-E3 §3.1 N] 创建写回执门闩（main 测试侧，独立 app 消费）。
 * [W12-E3 迁移] 用户笔记写已随唯一课题历史改走 topic-history/submit；旧通道
 * lineage/upsert-floating-note 普通用户路径零到达，承接普通队列的非用户来源写（如进程内
 * 残稿在原笔记缺席时按新 ID 重挂——来源语境名 recovery-replay，不是恢复副本磁盘通道）：
 * 包装既有 submit handler，精确匹配 op 指定的 floating-note-add/edit（缺省 add；
 * 非目标请求原样透传、不扣不住），按 forward.noteId/content 记录请求实体。
 * 三态语义（区分委托前失败与提交后扣返回）：
 * - hold-each＝委托真实 handler（真实事务已提交）后记录身份再扣 committed 回执
 *   交付，按事件手放（release 逐个放行）——同号真实终态在 result 行、交付时点在
 *   hold-reply/return 行；
 * - hold-ms＝同上扣交付，ms 后自放（quit 取消态下 main 侧 evaluate 往返挂起的
 *   环境级 workaround——hold 窗口仍由 quit 帧+取消消费记录联证）；
 * - fail-first＝首次匹配请求在**委托前**以 message 拒绝（写前拒=不触库，非伪装
 *   已入库），其后匹配调用透传真实 handler。
 * - fail-each＝每次匹配请求都在**委托前**以 message 拒绝（failCount=到达尝试数
 *   ——持久脏源判别面：离场 flush-first/草稿残稿结算等自动重试路径每次尝试都
 *   计数且持续失败，脏态跨页面导航稳定存活；[W12-E3 批02b #70/#71] 消费）
 * 不向 renderer 注入 Node、不替换生产 IPC/schema、不伪造成功、不把 G0 作为新接缝。
 * 旧通道 lineage/upsert-floating-note 同步透传计数（legacyEvents——「普通用户路径旧 IPC
 * 零到达」断言的观测面）；finally 全放＋uninstall 恢复原 handler 表。
 */
import type { ElectronApplication } from '@playwright/test'

export type NoteGateSpec = (
  | { mode: 'hold-each' }
  | { mode: 'fail-first'; message: string }
  /** 扣住首个匹配交付，ms 后自放（见件头注——hold 窗口仍由测试显式设定） */
  | { mode: 'hold-ms'; ms: number }
  /** 每次匹配都写前拒绝（failCount=到达尝试数——持久脏源判别面，见件头注） */
  | { mode: 'fail-each'; message: string }
) & {
  /** PF2 #70/#71 在 add 已成功后只拦原 edit；其它消费者缺省仍只拦 add。 */
  op?: 'floating-note-add' | 'floating-note-edit'
}

export interface HeldNoteRequest {
  id: string
  content: string
}

interface GateMainState {
  held: HeldNoteRequest[]
  failCount: number
  release(): void
  legacyEvents: number
  origs: Array<[string, (event: unknown, req: unknown) => Promise<unknown>]>
}

interface MainGlobal {
  __noteWriteGate?: GateMainState
}

// [漂移修复 02a] 通道/意图常量已内联进 evaluate 回调（main 世界无模块标识符——
// 01a r1 教训；compile-only 校验拦不住该类漂移，运行态漂移由 02a 实测处置）

/** 安装门闩（先于创建调用）。hold-each=首个匹配调用起每次各扣一次交付；fail-first=
 *  首次匹配调用以 message 拒绝（写前），其后透传真实 handler；hold-ms=首个匹配
 *  交付扣 ms 后自放（此后透传）。 */
export async function installNoteWriteGate(app: ElectronApplication, spec: NoteGateSpec): Promise<void> {
  await app.evaluate(
    ({ ipcMain }, s) => {
      const typed = ipcMain as unknown as {
        _invokeHandlers: Map<string, (event: unknown, req: unknown) => Promise<unknown>>
        removeHandler(channel: string): void
        handle(channel: string, handler: (event: unknown, req: unknown) => Promise<unknown>): void
      }
      const g = globalThis as unknown as MainGlobal
      const ctl: GateMainState = {
        held: [],
        failCount: 0,
        release: () => undefined,
        legacyEvents: 0,
        origs: []
      }
      // [漂移修复 02a] evaluate 回调在 main 世界执行——模块级标识符（CHANNEL/
      // LEGACY_CHANNEL/OP）不可见，全部内联（01a r1 教训同款约束）
      const channel = 'topic-history/submit'
      const legacyChannel = 'lineage/upsert-floating-note'
      const opName = s.op ?? 'floating-note-add'
      // 旧通道透传计数（真实 handler 原样——恢复面随 uninstall 回挂）
      const legacyOrig = typed._invokeHandlers.get(legacyChannel)
      if (legacyOrig !== undefined) {
        ctl.origs.push([legacyChannel, legacyOrig])
        typed.removeHandler(legacyChannel)
        typed.handle(legacyChannel, async (event, req) => {
          ctl.legacyEvents += 1
          return legacyOrig(event, req)
        })
      }
      const original = typed._invokeHandlers.get(channel)
      if (original === undefined) throw new Error(`未找到 ${channel} handler`)
      ctl.origs.push([channel, original])
      typed.removeHandler(channel)
      g.__noteWriteGate = ctl
      typed.handle(channel, async (event, req) => {
        const envelope = (req ?? {}) as { request?: Record<string, unknown> }
        const inner = (envelope.request ?? (req as Record<string, unknown>)) ?? {}
        const unit = inner.unit as { command?: unknown; forward?: { noteId?: unknown; content?: unknown } } | undefined
        if (unit?.command !== opName) return original(event, req) // 非目标原样委托
        const noteId = typeof unit.forward?.noteId === 'string' ? unit.forward.noteId : ''
        const content = typeof unit.forward?.content === 'string' ? unit.forward.content : ''
        if (s.mode === 'fail-first' && ctl.failCount === 0) {
          ctl.failCount += 1
          throw new Error(s.message) // 委托前拒一次（不触库）
        }
        if (s.mode === 'fail-each') {
          ctl.failCount += 1 // 每次到达都计（判别面=尝试数不增）
          throw new Error(s.message) // 委托前拒（不触库）
        }
        const result = await original(event, req) // 委托真实 handler（落库真实发生）
        ctl.held.push({ id: noteId, content }) // 记录请求身份再扣 committed 回执交付
        if (s.mode === 'hold-ms') {
          await new Promise<void>((resolve) => setTimeout(resolve, s.ms)) // 定时自放（见类型注）
          return result
        }
        await new Promise<void>((resolve) => {
          ctl.release = resolve
        })
        return result
      })
    },
    spec
  )
}

/** 放行当前被扣的一次回执（hold-each：每次调用放行一次，后续调用重新扣住） */
export async function releaseNoteWrite(app: ElectronApplication): Promise<void> {
  await app.evaluate(() => {
    const g = globalThis as unknown as MainGlobal
    g.__noteWriteGate?.release()
  })
}

/** 读被扣请求身份（顺序=到达序；id/content 来自真实请求载荷 forward） */
export async function readHeldNoteRequests(app: ElectronApplication): Promise<HeldNoteRequest[]> {
  return app.evaluate(() => {
    const g = globalThis as unknown as MainGlobal
    return g.__noteWriteGate?.held ?? []
  })
}

/** 读写前拒绝次数（fail-first 格） */
export async function readNoteGateFailCount(app: ElectronApplication): Promise<number> {
  return app.evaluate(() => {
    const g = globalThis as unknown as MainGlobal
    return g.__noteWriteGate?.failCount ?? 0
  })
}

/** 旧通道到达计数（普通用户路径=0；进程内残稿按新 ID 重挂等非用户来源可达时由调用方区分） */
export async function readNoteGateLegacyCount(app: ElectronApplication): Promise<number> {
  return app.evaluate(() => {
    const g = globalThis as unknown as MainGlobal
    return g.__noteWriteGate?.legacyEvents ?? 0
  })
}

/** finally 全放并恢复原 handler 表（幂等——未安装时静默；卸载后同 app 可重装）。 */
export async function uninstallNoteWriteGate(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ ipcMain }) => {
    const typed = ipcMain as unknown as {
      _invokeHandlers: Map<string, (event: unknown, req: unknown) => Promise<unknown>>
      removeHandler(channel: string): void
      handle(channel: string, handler: (event: unknown, req: unknown) => Promise<unknown>): void
    }
    const g = globalThis as unknown as MainGlobal
    const ctl = g.__noteWriteGate
    if (ctl === undefined) return
    ctl.release()
    for (const [channel, orig] of ctl.origs) {
      typed.removeHandler(channel)
      typed.handle(channel, orig)
    }
    delete g.__noteWriteGate
  })
}
