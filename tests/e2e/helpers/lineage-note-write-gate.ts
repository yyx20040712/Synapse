/**
 * [F-NOTEFOCUS-01] P2 提交② 创建写回执门闩（main 测试侧，独立 app 消费）。
 * 包装既有 `lineage/upsert-floating-note` handler（ipcMain 单例 handler 表取原
 * handler 后包裹——lineage.spec B5 段同型先例）：成功格**先委托真实 handler**、记录
 * 请求身份再扣回执交付，按事件手放（hold-each=每次调用各扣一次，release 逐个放行）；
 * 失败格在写前拒一次（写前拒=不触库，非伪装已入库）。不向 renderer 注入 Node、不替换
 * 生产 IPC/schema、不伪造成功、不把 G0 作为新接缝。
 */
import type { ElectronApplication } from '@playwright/test'

export type NoteGateSpec =
  | { mode: 'hold-each' }
  | { mode: 'fail-first'; message: string }
  /** 扣住首个匹配交付，ms 后自放（quit 取消态下 main 侧 evaluate 往返挂起的环境
   *  级 workaround——hold 窗口仍由 quit 帧+取消消费记录联证，释放时点=测试显式设定） */
  | { mode: 'hold-ms'; ms: number }

export interface HeldNoteRequest {
  id: string
  content: string
}

interface GateMainState {
  held: HeldNoteRequest[]
  failCount: number
  release(): void
}

/** 安装门闩（先于创建调用）。hold-each=首个匹配调用起每次各扣一次；fail-first=首次
 *  调用以 message 拒绝（写前），其后调用透传真实 handler */
export async function installNoteWriteGate(app: ElectronApplication, spec: NoteGateSpec): Promise<void> {
  await app.evaluate(
    ({ ipcMain }, s) => {
      const channel = 'lineage/upsert-floating-note'
      const typed = ipcMain as unknown as {
        _invokeHandlers: Map<string, (event: unknown, req: unknown) => Promise<unknown>>
        removeHandler(channel: string): void
        handle(channel: string, handler: (event: unknown, req: unknown) => Promise<unknown>): void
      }
      const original = typed._invokeHandlers.get(channel)
      if (original === undefined) throw new Error(`未找到 ${channel} handler`)
      typed.removeHandler(channel)
      const g = globalThis as unknown as { __noteWriteGate?: GateMainState }
      const ctl: GateMainState = {
        held: [],
        failCount: 0,
        release: () => undefined
      }
      g.__noteWriteGate = ctl
      typed.handle(channel, async (event, req) => {
        const input = (req ?? {}) as { id?: string; content?: string }
        if (s.mode === 'fail-first' && ctl.failCount === 0) {
          ctl.failCount += 1
          throw new Error(s.message) // 写前拒一次（不触库）
        }
        const result = await original(event, req) // 先委托真实 handler（落库真实发生）
        ctl.held.push({ id: input.id ?? '', content: input.content ?? '' }) // 记录结果/身份再扣交付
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
    const g = globalThis as unknown as { __noteWriteGate?: GateMainState }
    g.__noteWriteGate?.release()
  })
}

/** 读被扣请求身份（顺序=到达序；id/content 来自真实请求载荷） */
export async function readHeldNoteRequests(app: ElectronApplication): Promise<HeldNoteRequest[]> {
  return app.evaluate(() => {
    const g = globalThis as unknown as { __noteWriteGate?: GateMainState }
    return g.__noteWriteGate?.held ?? []
  })
}

/** 读写前拒绝次数（fail-first 格） */
export async function readNoteGateFailCount(app: ElectronApplication): Promise<number> {
  return app.evaluate(() => {
    const g = globalThis as unknown as { __noteWriteGate?: GateMainState }
    return g.__noteWriteGate?.failCount ?? 0
  })
}
