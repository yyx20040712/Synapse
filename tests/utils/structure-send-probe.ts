/**
 * [F-XIMPE2E-01 P3 提交C] main 发送计数探针（只在 e2e 测侧——不改生产面）：
 * 经 app.browserWindow(win) 句柄在 webContents.send 边界窄记
 * EVENT_CHANNELS.foldersChanged/lineageChanged 两通道，原 this、参数与发送行为
 * 原样委托（**首参补回**——rest 形参已吃掉 channel，漏补=帧收到裸载荷，
 * Electron 报 Missing required channel argument），disarm 恢复原方法
 * （send 为原型方法、own 属性常态不在场——delete 即还原）。
 * 由「同一路首轮真实发送非零」校验探针确实装到目标窗口；noop 服务回执后查
 * main 增量零（两个发送点在同步服务返回前）再核 renderer 累计——不把 invoke
 * 回执当作所有 renderer 回调已交付的保证。
 * 探针先行证据（仓外档案区）：scripts-audits/20261208-p3-planning/
 * p3c-send-probe.log（PASS：接缝透传记录/恢复＋真双播 main=[F,L] renderer=[F,L]
 * ＋noop 零发送；定位件 p3c-seam*.log 记录漏补首参的红证）。
 */
import type { ElectronApplication, JSHandle, Page } from '@playwright/test'
// 通道常量只引用不改（单一真相源=src/shared/ipc/api-surface.ts）
import { EVENT_CHANNELS } from '../../src/shared/ipc/api-surface.js'

export interface StructureSendProbe {
  /** 已记录的窄记通道序列（append-only；增量由调用方按区间起点求差） */
  read(): Promise<string[]>
  /** 恢复 wc.send 原方法并清除 main 侧记录（finally 成对调用） */
  disarm(): Promise<void>
}

export async function armStructureSendProbe(app: ElectronApplication, win: Page): Promise<StructureSendProbe> {
  const handle: JSHandle = await app.browserWindow(win)
  const channels = [EVENT_CHANNELS.foldersChanged, EVENT_CHANNELS.lineageChanged]
  await handle.evaluate((bw, chans) => {
    const g = globalThis as { __structureSendRec?: string[]; __structureSendOrig?: unknown; __structureSendHadOwn?: boolean }
    if (g.__structureSendRec !== undefined) throw new Error('结构发送探针已在位（不重复安装）')
    const rec: string[] = []
    g.__structureSendRec = rec
    const wc = (bw as { webContents: { send?: unknown } }).webContents
    const hadOwn = Object.prototype.hasOwnProperty.call(wc, 'send')
    g.__structureSendHadOwn = hadOwn
    const orig = wc.send as (this: unknown, channel: string, ...args: unknown[]) => unknown
    if (typeof orig !== 'function') throw new Error('webContents.send 缺席——接缝不存在')
    g.__structureSendOrig = orig
    wc.send = function (this: unknown, channel: string, ...args: unknown[]) {
      if ((chans as string[]).includes(channel)) rec.push(channel)
      return orig.apply(this, [channel, ...args])
    }
  }, channels)
  return {
    read: async () =>
      await app.evaluate(() => {
        const rec = (globalThis as { __structureSendRec?: string[] }).__structureSendRec
        if (rec === undefined) throw new Error('结构发送探针未在位（不能以空数组冒充读数）')
        return [...rec]
      }),
    disarm: async () => {
      await handle.evaluate((bw) => {
        const g = globalThis as { __structureSendRec?: string[]; __structureSendOrig?: unknown; __structureSendHadOwn?: boolean }
        const wc = (bw as { webContents: Record<string, unknown> }).webContents
        if (g.__structureSendHadOwn === true) wc.send = g.__structureSendOrig
        else delete wc.send
        delete g.__structureSendRec
        delete g.__structureSendOrig
        delete g.__structureSendHadOwn
      })
    }
  }
}
