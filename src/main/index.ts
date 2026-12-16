/**
 * 主进程入口（infra，无工单）——只做生命周期装配，不含任何业务。
 * app-file:// 协议 scheme 注册必须在 app ready 之前（Electron 限制）。
 *
 * [F-TESTSYS-01 T3] 受控选择在**首次锁前**组装：平台/打包/显式请求判定先于访问
 * 文件；requested 且有效才绑定 userData（setPath+核对已由资格判定完成）并装配
 * fatal 出口与对话框策略；资格硬拒=仅同步 stderr+非零退出——不再申请锁、不触
 * 框、不注册（plan §4 linux-requested→rejected，未知目录只同步 stderr 不落盘）。
 * 普通用户/打包/裸启零行为变化：不装 handler、不读盘、原锁否→quit、锁是→
 * scheme→ready 时序与原错误框保留。fatal 协议细节见 controlled-fatal.ts 头注。
 */
import { writeSync } from 'node:fs'
import { app, dialog, protocol } from 'electron'
import { registerAppFileScheme } from './protocol/app-file.protocol'
import { bootstrap, type BootstrapContext } from './bootstrap'
import { prepareControlledMain, installControlledFatal, publishPreconditionTerminal, type ControlledMainBinding } from './controlled-fatal'
import { createControlledDialogOutlet } from './native-dialog-policy'

/** 资格硬拒出口：仅同步 fd2 标错 + 非零退出（不申请锁/不触框/不注册/不落盘） */
function rejectControlled(reason: string, detail: string): never {
  try {
    const buf = Buffer.from(JSON.stringify({ stage: 'precondition', reason, detail }) + '\n', 'utf-8')
    let off = 0
    while (off < buf.length) off += writeSync(2, buf, off, buf.length - off)
  } catch { /* fd2 不可写仍走非零退出 */ }
  process.exit(2)
}

// 受控判定先于 requestSingleInstanceLock——异常明确退出不再申请锁（plan §3）；
// 绑定失败（setPath/实际路径不符）在 prepareControlledMain 内即判 rejected。
// 「首次锁前 setPath('userData', verified) 并核对实际路径」的执行点在此（index
// 持有 app；controlled-fatal 保持纯判定）。
const controlledRequest = prepareControlledMain({
  isPackaged: app.isPackaged,
  bindUserData: (dir: string) => {
    try {
      app.setPath('userData', dir)
      const actual = app.getPath('userData')
      return actual === dir ? { ok: true as const, actual } : { ok: false as const, detail: `setPath 后实际路径不符：${actual}` }
    } catch (e) { return { ok: false as const, detail: e instanceof Error ? e.message : String(e) } }
  }
})
if (controlledRequest.kind === 'rejected') rejectControlled(controlledRequest.reason, controlledRequest.detail)
let controlledBinding: ControlledMainBinding | undefined
if (controlledRequest.kind === 'controlled') {
  // 注册先于 armed 出版（装配内部顺序保证）；出版失败=独立 precondition/armed-
  // unpublished 终态（terminal.json 先查旧目标、首次事实保留）+ stderr + code 2
  //（返工 r1 F3：前置终态独立于 stderr 与退出码，父按文件事实验收）
  const armed = installControlledFatal(controlledRequest, controlledRequest.attemptDir)
  if (!armed.ok) {
    publishPreconditionTerminal(controlledRequest.attemptDir, armed.reason, armed.detail)
    rejectControlled(armed.reason, armed.detail)
  }
  controlledBinding = {
    userDataDir: controlledRequest.userDataDir,
    outlet: createControlledDialogOutlet({ attemptDir: controlledRequest.attemptDir, native: dialog }),
    writeBootstrapFailed: (e: unknown) => armed.exit.writeTerminal('bootstrap-failed', e)
  }
}

// 单实例锁：防止两个实例写同一个 SQLite
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  registerAppFileScheme(protocol)

  let ctx: BootstrapContext | null = null

  app.whenReady().then(() => {
    void bootstrap(app, controlledBinding)
      .then((context) => { ctx = context })
      .catch((e: unknown) => {
        // 磁盘满/库损坏/权限等启动失败必须让用户看见，而不是静默无窗退出。
        // [T3] 受控 main：不弹原生框——bootstrap-failed 终态落盘+fd2+非零退出
        //（计划 §5 首格：受控 bootstrap 仅 terminal+ENOTDIR 对本次 workspaces、
        // code1、无 uncaught；P5 绿条件同口径）。
        console.error('[bootstrap-failed]', e)
        if (controlledBinding !== undefined) { controlledBinding.writeBootstrapFailed(e); return }
        dialog.showErrorBox('Synapse 启动失败', `初始化阶段发生错误，应用即将退出。\n\n${e instanceof Error ? e.message : String(e)}`)
        app.exit(1)
      })
  })

  app.on('second-instance', () => {
    for (const win of (ctx ? [ctx.window] : [])) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })

  app.on('window-all-closed', () => {
    ctx?.shutdown()
    app.quit()
  })

  // app.quit() 在关窗握手前发送 before-quit，此时仍需落库，也可能取消退出。
  // 应用级退出不保证发出 window-all-closed；窗口确实关闭后由 will-quit 兜底。
  app.on('will-quit', () => {
    ctx?.shutdown()
  })
}
