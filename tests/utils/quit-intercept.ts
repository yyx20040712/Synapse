/**
 * [F-QUITHAND-01] 退出拦截两态共享 e2e 助手（测试侧观察，零产品面改动）——
 * 2026-12-06 任务面③自 lineage.spec.ts T3 退出拦截闭包段抽出；同型复用面=
 * 其余 spec 退出拦截段（reader-text 现为单态 clean 腿，接线留后续票）。
 *
 * 竞速背景（flake 台账 2026-12-03 立案→F-QUITHAND-01「2026-12-03 根因测量」）：
 * 取消腿 poll(aliveWindows)===1 因取消路径窗口恒存活而瞬时通过，紧随的确认腿
 * close#2 与第一次握手的回执处理亚 10ms 竞速——输则 close#2 落在 WD 态被
 * quit-close-policy 忽略（INV-22：握手中再 close=忽略不重发不新建 id），取消
 * 回 I 后无第三次 close=结构性必超窗（实测输 −2ms／赢 +39ms）。
 *
 * [F-QUITHAND-02] 首帧观察注册竞速（2026-12-15 第二次失败立案）：旧稿 close#1
 * 前仅派发两次 win.evaluate（误以「发出即注册」为前提），renderer 订阅可能
 * 晚于首帧到达；受控实验延迟注册可复现同一报错（真窗未记录注册时刻，不据此
 * 断言唯一根因）。现改为 close#1 前 await win.evaluateHandle，在 renderer 同一
 * 任务同步注册两项订阅并返回非 thenable 句柄，拿到句柄才算就绪；第二项注册
 * 抛错回滚第一项、零关窗。本项与 F-QUITHAND-01 的 close#2 vs receipt#1 竞速
 * 不同，两个观察点均须保留。
 *
 * 同步点（A1 授权口径）：close#1 前经 evaluateHandle 确认 renderer 侧两个既有
 * 产品订阅（apiEvents.onQuitFlush／onQuitFlushAbort——preload buildEvents 既有，
 * 零新增产品面）已注册完成。因果链=src/main/windows/quit-close-policy.ts
 * confirmResolved 拒绝路径：renderer 对首帧真跑 flush→同号真实 dirty 回执
 * （reportQuitFlush true）→enterConfirm→确认框取消→state='I' **先于**
 * unfreezeRenderer（装配层 sendAbortFrame 发同号 abort 帧）——renderer 收到同号
 * abort ⇒ main 已回 I，close#2 恒起握。abortId===flushId 同号配对只排除旧
 * epoch 帧（bridge 仅收 abort≠orphan 已清——废止语义由同号配对排除），不宣称
 * timer 路径下旧回执已结算；常规真实 dirty 回执时序由仓外插桩探针另证
 * （T3-RACE-FIX-PASS×2）。watch 窗 10s：正常回执毫秒级；退化 5000ms timer
 * 路径也完整走完确认→取消→abort（同步点仍成立），只有真挂起才超窗转红。
 *
 * 两态断言语义保持：取消（response 1）=窗口保持 aliveWindows===1；确认
 * （response 0）=归零 aliveWindows<1。前置=本 app 生命周期内首次退出拦截
 * （首帧/首 abort 观察即当次握手——T3 形态）。
 */
import { expect, type ElectronApplication, type JSHandle, type Page } from '@playwright/test'
import { stubDialogsViaEvaluate, scheduleQuitScript } from './controlled-dialog'
import { lastAttemptRecord } from './controlled-attempt'

/** 同步点观察上界：容纳退化 timer 路径（5s 级）完成确认→取消→abort，不容纳真挂起 */
const QUIT_SYNC_WATCH_MS = 10_000

/** renderer 侧退出握手观察面：同任务同步注册两订阅后同步返回的非 thenable 对象；
 * 拿到 evaluateHandle 句柄才算两项订阅已就绪（不依赖帧发送次序，不写 window 属性） */
interface QuitHandshakeObserver {
  /** 首个 quit-flush 帧 requestId（已捕获或待到） */
  flushId: Promise<string>
  /** 首个 quit-flush-abort 帧 requestId（已捕获或待到；同号=main 回 I 因果见证） */
  abortId: Promise<string>
  /** 幂等退订两项剩余监听（不覆盖已捕获的首帧） */
  cleanup: () => void
}

/** F-QUITHAND-02：close#1 前安装观察句柄。evaluateHandle 回调在 renderer 同一任务
 * 同步注册两项监听并返回非 thenable 对象；resolver 先捕获、订阅在 Promise executor
 * 外注册（本地 lib=ES2022 无 Promise.withResolvers），注册异常不被 executor 吞掉；
 * 第二项抛错时回滚第一项并原样上抛，调用方尚未关窗。 */
export function observeQuitHandshake(win: Page): Promise<JSHandle<QuitHandshakeObserver>> {
  return win.evaluateHandle(() => {
    /** 注册一项监听：返回单条 Promise 与幂等退订；首帧即时退订并一次性结算 */
    const first = (
      subscribe: (on: (requestId: string) => void) => () => void
    ): { promise: Promise<string>; off: () => void } => {
      let resolve!: (requestId: string) => void
      const promise = new Promise<string>((r) => {
        resolve = r
      })
      let off: (() => void) | undefined
      let done = false
      const stop = (): void => {
        if (done) return
        done = true
        const current = off
        off = undefined
        current?.()
      }
      const unsubscribe = subscribe((requestId) => {
        stop()
        resolve(requestId)
      })
      if (done) unsubscribe()
      else off = unsubscribe
      return { promise, off: stop }
    }
    const flush = first((on) => window.apiEvents.onQuitFlush((e) => on(e.requestId)))
    try {
      const abort = first((on) => window.apiEvents.onQuitFlushAbort((e) => on(e.requestId)))
      return {
        flushId: flush.promise,
        abortId: abort.promise,
        cleanup: (): void => {
          try {
            flush.off()
          } finally {
            abort.off()
          }
        }
      }
    } catch (error) {
      try {
        flush.off()
      } catch {
        // 回滚异常不遮蔽注册异常
      }
      throw error
    }
  })
}

/** 清理观察句柄：退订 renderer 剩余监听后 dispose；try/finally 保证两边都尝试 */
export async function cleanupQuitHandshake(handle: JSHandle<QuitHandshakeObserver>): Promise<void> {
  try {
    await handle.evaluate((observer) => observer.cleanup())
  } finally {
    await handle.dispose()
  }
}

/** 有限等待（诊断面：缺事件在 watch 窗内转红并指明缺什么，不吃用例级 timeout） */
async function waitBounded<T>(p: Promise<T>, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`[F-QUITHAND-01] ${what} ${QUIT_SYNC_WATCH_MS}ms 未观察到`)),
      QUIT_SYNC_WATCH_MS
    )
  })
  try {
    return await Promise.race([p, timeout])
  } finally {
    clearTimeout(timer)
  }
}

/** aliveWindows：活窗口计数（-1=主进程已退出——比窗口归零更强的终局信号） */
function aliveWindows(app: ElectronApplication): Promise<number> {
  return app
    .evaluate((electronMod) =>
      (electronMod as unknown as { BrowserWindow: { getAllWindows(): Array<{ isDestroyed(): boolean }> } })
        .BrowserWindow.getAllWindows()
        .filter((w) => !w.isDestroyed()).length
    )
    .catch(() => -1)
}

/** closeMain：main 侧关窗（evaluate 往返可与「握手→确认→销毁→全链退出」竞态
 * ——进程在往返途中退出→transport 断拒「Target closed」，主控 2026-10-18 全量
 * e2e 实录；调用方一律吞拒，窗口生死断言由 aliveWindows 轮询承载） */
function closeMain(app: ElectronApplication): Promise<unknown> {
  return app.evaluate((electronMod) => {
    ;(
      electronMod as unknown as {
        BrowserWindow: { getAllWindows(): Array<{ close(): void }> }
      }
    ).BrowserWindow.getAllWindows()[0]?.close()
  })
}

/** quit 确认两态安排：受控 Linux main 的 quit 确认在 native-dialog-policy 受控
 * 分支消费（evaluate 桩拦不到委托前的策略面）——经 attempt FIFO 严格排队；
 * win legacy 走同款 evaluate 窄桩（迁移前同款） */
async function arrangeQuitResponse(app: ElectronApplication, response: number): Promise<void> {
  if (process.platform === 'win32') await stubDialogsViaEvaluate(app, { messageResponse: response })
  else scheduleQuitScript((lastAttemptRecord() as { attemptDir: string }).attemptDir, [response === 0 ? 0 : 1])
}

/** 退出拦截两态（取消=窗口保持／确认=归零），close#2 前置同号 abort＋flush 帧
 * 联证同步点（机制见文件头）。app=launch() 产物；win=app.firstWindow()。 */
export async function quitInterceptTwoState(app: ElectronApplication, win: Page): Promise<void> {
  // F-QUITHAND-02：close#1 前拿到观察句柄即双订阅已就绪（机制见文件头）
  const observer = await observeQuitHandshake(win)
  try {
    // 取消（response 1）：preventDefault 生效——窗口保持
    await arrangeQuitResponse(app, 1)
    await closeMain(app).catch(() => undefined)
    await expect.poll(() => aliveWindows(app)).toBe(1)
    // 同步点：同号 abort＝main 回 I 的因果见证（confirmResolved 先置 I 再 unfreeze）；
    // flushId=renderer 真跑 flush 的首帧——同号配对联证该次握手的真实 dirty 回执
    // 已结算 →close#2 恒起握（消除 close#2 vs receipt#1 亚 10ms 竞速，F-QUITHAND-01）
    const flushId = await waitBounded(observer.evaluate((o) => o.flushId), 'quit flush 帧')
    const abortId = await waitBounded(observer.evaluate((o) => o.abortId), '同号 quit-flush abort')
    expect(abortId, 'abort 与 renderer 首帧须同号（同号回执联证——同号 abort=回 I 见证）').toBe(flushId)
  } catch (error) {
    // 失败路径清理一次且不得覆盖原异常
    await cleanupQuitHandshake(observer).catch(() => undefined)
    throw error
  }
  // 正常路径在第二次关窗前清理一次剩余监听与句柄
  await cleanupQuitHandshake(observer)
  // 确认（response 0）：destroy 强制关闭——窗口归零
  await arrangeQuitResponse(app, 0)
  await closeMain(app).catch(() => undefined)
  await expect.poll(() => aliveWindows(app)).toBeLessThan(1)
  await app.close().catch(() => undefined)
}
