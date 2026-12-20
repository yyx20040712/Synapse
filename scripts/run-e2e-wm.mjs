#!/usr/bin/env node
/** [F-E2EFLK-01，ADR-0035] Linux 真窗包装的私有会话内层：核对窗口管理器后原样执行命令。
 *
 * 只由 scripts/run-e2e-1024.sh 在已隔离的 Xvfb、D-Bus、XDG/TMP 会话内调用：
 *   node scripts/run-e2e-wm.mjs <私有目录> <进入包装前的 DISPLAY> <Openbox 系统配置> <命令> [参数...]
 * 私有目录内与外层约定的文件：
 *   inner-code   内层命令的真实退出码；命令确实启动并拿到退出事实才写
 *   cancel       外层收到 TERM/INT/HUP/QUIT 时写入的取消标志
 *   openbox.log  窗口管理器的输出，只在它不符、退出或未能停止时回显
 *
 * 顺序与判据：
 * 1. 本轮私有会话：DISPLAY 是 xvfb-run 给出的本地 X11 显示号且不是进入包装前的显示；
 *    没有 Wayland 显示；会话类型 x11；运行目录是本轮私有目录。
 * 2. 显示上没有窗口管理器：不接管、不用 --replace、不启动桌面会话。xprop 对未设置
 *    的属性也退出 0，所以退出码只用来排除读取失败，是否已有窗口管理器按输出文本
 *    判读（未设置时输出「属性名:  no such atom on any window.」）。
 * 3. 以系统配置启动 Openbox，在共用的 5 秒单调截止内反复核对就绪，任一项不成立即
 *    未就绪、不运行命令：进程仍在世；根窗口 _NET_SUPPORTING_WM_CHECK 指向的窗口在
 *    该属性里指向自身；该窗口 _NET_WM_NAME 为 Openbox；根窗口 _NET_SUPPORTED 列出
 *    横向、纵向最大化两个状态原子。
 * 4. 命令经 child_process 直接启动（不经 shell），输入输出继承，没有全局时限。结束
 *    先记真实退出码（被信号终止记 128+信号），再复核第 3 步的身份。内层非零优先
 *    透传；内层为 0 而窗口管理器不可用、未能停止或本轮已被取消时按失败退出；命令
 *    没有运行就不写 inner-code。
 * 5. 停止窗口管理器只对本脚本启动的直接子进程句柄发信号：TERM 等 1 秒，仍在世再
 *    KILL 并有界等待，仍未退出则报错。不按 PID 号发信号，不处理其他进程和目录。
 * 6. 取消：启动前和命令执行期间按固定间隔轮询取消标志，并响应本进程收到的同类
 *    信号；幂等地停止本轮直接启动的命令（只对仍在世的句柄发一次 TERM）和窗口
 *    管理器，不保证结束命令的全部后代。
 * 每次 xprop 都在 C 语言环境下运行并有单次硬时限，超时即 SIGKILL。
 */
import { execFile, spawn } from 'node:child_process'
import { closeSync, existsSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { constants } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'

const TAG = '[run-e2e-1024]'
/** 窗口管理器不符、未就绪、已退出或未能停止时的退出码。内层退出码按值透传，不占用此码。 */
const EXIT_WM_FAILURE = 93
/** 时限（毫秒）：xprop 是单次硬时限；ready、final 分别是就绪核对与结束复核共用的单调截止。 */
const LIMITS = { xprop: 500, ready: 5000, final: 2000, retry: 50, poll: 100, wmTerm: 1000, wmKill: 2000 }
const CANCEL_SIGNALS = ['SIGTERM', 'SIGINT', 'SIGHUP', 'SIGQUIT']
const MAXIMIZE_ATOMS = ['_NET_WM_STATE_MAXIMIZED_HORZ', '_NET_WM_STATE_MAXIMIZED_VERT']

const [privateDir, hostDisplay, wmConfig, commandName, ...commandArgs] = process.argv.slice(2)
if (privateDir === undefined || wmConfig === undefined || commandName === undefined) {
  console.error(`${TAG} 用法: node run-e2e-wm.mjs <私有目录> <进入包装前的 DISPLAY> <Openbox 系统配置> <命令> [参数...]`)
  process.exit(64)
}
const innerCodeFile = join(privateDir, 'inner-code')
const cancelFile = join(privateDir, 'cancel')
const wmLogFile = join(privateDir, 'openbox.log')

const say = (message) => console.error(`${TAG} ${message}`)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
/** 子进程句柄仍在世：还没有观察到它的退出事件。 */
const alive = (child) => child !== null && child.exitCode === null && child.signalCode === null

let wm = null // 本轮窗口管理器的子进程句柄
let command = null // 内层命令的子进程句柄
let cancelled = false
const cancelRequested = () => cancelled || existsSync(cancelFile)

/** 取消（幂等）：只停止本轮直接启动的命令，窗口管理器由收尾统一停止；不处理它们的后代。 */
function cancel() {
  if (cancelled) return
  cancelled = true
  say('已取消：停止本轮命令和窗口管理器')
  if (alive(command)) command.kill('SIGTERM')
}
for (const signal of CANCEL_SIGNALS) process.on(signal, cancel)

/** 跑一次 xprop：C 语言环境，单次硬时限（超时即 SIGKILL），不越过截止时间。返回 { ok, text }。
 *  timeout 必须是无符号整数且 0 表示不限时，所以剩余时间先判正再向上取整。 */
function xprop(args, deadline) {
  const remaining = deadline - performance.now()
  if (remaining <= 0) return Promise.resolve({ ok: false, text: '' })
  return new Promise((resolve) => {
    execFile(
      'xprop',
      args,
      {
        encoding: 'utf8',
        timeout: Math.ceil(Math.min(LIMITS.xprop, remaining)),
        killSignal: 'SIGKILL',
        env: { ...process.env, LC_ALL: 'C' }
      },
      (error, stdout) => resolve({ ok: error === null, text: stdout })
    )
  })
}

/** 本轮私有会话的判据，见头注第 1 步。 */
function isPrivateSession() {
  const { DISPLAY, WAYLAND_DISPLAY, XDG_SESSION_TYPE, XDG_RUNTIME_DIR } = process.env
  return (
    DISPLAY !== undefined &&
    /^:[0-9]+(\.[0-9]+)?$/.test(DISPLAY) &&
    DISPLAY !== hostDisplay &&
    !WAYLAND_DISPLAY &&
    XDG_SESSION_TYPE === 'x11' &&
    XDG_RUNTIME_DIR === join(privateDir, 'xdg-runtime')
  )
}

function describeSession() {
  const { DISPLAY, WAYLAND_DISPLAY, XDG_SESSION_TYPE, XDG_RUNTIME_DIR } = process.env
  return `DISPLAY=${DISPLAY ?? ''} WAYLAND_DISPLAY=${WAYLAND_DISPLAY ?? ''} XDG_SESSION_TYPE=${XDG_SESSION_TYPE ?? ''} XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR ?? ''}`
}

/** 从 xprop 的 `_NET_SUPPORTING_WM_CHECK(WINDOW): window id # 0x…` 取窗口号（数值）；取不到为 null。 */
function windowId(text) {
  const match = /window id # (0x[0-9a-fA-F]+)/.exec(text)
  return match === null ? null : Number.parseInt(match[1], 16)
}

/** 窗口管理器身份核对（头注第 3 步的四项）。四项都按 xprop 的输出文本判读。 */
async function wmIdentity(deadline) {
  const root = await xprop(['-root', '_NET_SUPPORTING_WM_CHECK'], deadline)
  const rootId = root.ok ? windowId(root.text) : null
  if (rootId === null) return false
  const id = `0x${rootId.toString(16)}`
  const self = await xprop(['-id', id, '_NET_SUPPORTING_WM_CHECK'], deadline)
  if (!self.ok || windowId(self.text) !== rootId) return false
  const name = await xprop(['-id', id, '_NET_WM_NAME'], deadline)
  if (!name.ok || name.text.split(' ').pop().trim() !== '"Openbox"') return false
  const supported = await xprop(['-root', '_NET_SUPPORTED'], deadline)
  if (!supported.ok) return false
  const atoms = new Set(supported.text.split(/[^A-Za-z0-9_]+/))
  return MAXIMIZE_ATOMS.every((atom) => atoms.has(atom))
}

/** 共用的截止内反复核对；取消或窗口管理器退出即提前结束。就绪返回 null，否则返回原因。 */
async function waitReady() {
  const deadline = performance.now() + LIMITS.ready
  while (performance.now() < deadline) {
    if (cancelRequested()) return '已取消，不运行命令'
    if (!alive(wm)) return '窗口管理器启动后退出，不运行命令'
    if (await wmIdentity(deadline)) return null
    await sleep(LIMITS.retry)
  }
  return `窗口管理器 ${LIMITS.ready / 1000} 秒内未就绪，不运行命令`
}

/** 头注第 1–3 步：全部成立返回 null，否则返回失败原因。 */
async function prepare() {
  if (cancelRequested()) return '已取消，不启动窗口管理器'
  if (!isPrivateSession()) return `当前环境不是本轮私有会话，不启动窗口管理器（${describeSession()}）`
  const root = await xprop(['-root', '_NET_SUPPORTING_WM_CHECK'], performance.now() + LIMITS.xprop)
  if (!root.ok) return `读不到根窗口属性（${root.text.trim()}）`
  if (!root.text.includes('no such atom on any window')) {
    return `显示 ${process.env.DISPLAY} 上可能已有窗口管理器，不接管（${root.text.trim()}）`
  }
  const logFd = openSync(wmLogFile, 'w')
  wm = spawn('openbox', ['--sm-disable', '--config-file', wmConfig], { stdio: ['ignore', logFd, logFd] })
  closeSync(logFd)
  wm.once('error', (error) => say(`窗口管理器无法启动：${error.message}`))
  return waitReady()
}

/** 头注第 4 步：exit 与 error 只取先到的一个作为退出事实。返回真实退出码。 */
function runCommand() {
  return new Promise((resolve) => {
    const child = spawn(commandName, commandArgs, { stdio: 'inherit' })
    command = child
    let recorded = false
    const record = (code) => {
      if (recorded) return
      recorded = true
      resolve(code)
    }
    child.once('error', (error) => {
      say(`命令无法启动：${error.message}`)
      record(error.code === 'ENOENT' ? 127 : 126) // 与 shell 的「找不到」「不可执行」同码
    })
    child.once('exit', (code, signal) => {
      if (signal !== null) {
        try {
          writeFileSync(join(privateDir, 'inner-signal'), `${signal}\n`, { flag: 'wx', mode: 0o600 })
        } catch (error) {
          say(`内层退出信号留证失败：${error.message}`)
        }
      }
      record(signal === null ? code : 128 + constants.signals[signal])
    })
  })
}

/** 最多等 ms 毫秒让子进程退出；已退出立即返回 true，到时仍在世返回 false。计时器随退出清除。 */
function exited(child, ms) {
  return new Promise((resolve) => {
    if (!alive(child)) {
      resolve(true)
      return
    }
    const timer = setTimeout(() => {
      child.removeListener('exit', onExit)
      resolve(false)
    }, ms)
    const onExit = () => {
      clearTimeout(timer)
      resolve(true)
    }
    child.once('exit', onExit)
  })
}

/** 头注第 5 步：只对仍在世的直接子进程句柄发信号。返回窗口管理器是否已退出。 */
async function stopWm() {
  if (!alive(wm)) return true
  wm.kill('SIGTERM')
  if (await exited(wm, LIMITS.wmTerm)) return true
  wm.kill('SIGKILL')
  if (await exited(wm, LIMITS.wmKill)) return true
  say('失败: 窗口管理器收到 KILL 后仍未退出')
  wm.unref() // 它在世时不拖住本进程退出
  return false
}

/** 窗口管理器不符、退出或未能停止时回显它的输出。 */
function printWmLog() {
  say(`窗口管理器输出（${wmLogFile}）:`)
  try {
    console.error(readFileSync(wmLogFile, 'utf8'))
  } catch {
    // 输出文件还不存在：窗口管理器没有启动成功
  }
}

async function main() {
  let innerCode = null // 内层命令的真实退出码；没有运行或拿不到为 null
  let failure = null // 窗口管理器不符时的原因
  let wmOk = false // 命令结束时窗口管理器仍在世且通过身份核对
  let wmStopped = true
  try {
    failure = await prepare()
    if (failure !== null) {
      say(`失败: ${failure}`)
    } else {
      const poll = setInterval(() => {
        if (cancelRequested()) cancel()
      }, LIMITS.poll)
      innerCode = await runCommand()
      clearInterval(poll)
      writeFileSync(innerCodeFile, `${innerCode}\n`) // 先记真实内码，再复核窗口管理器
      wmOk = alive(wm) && (await wmIdentity(performance.now() + LIMITS.final))
      if (!wmOk) say(`命令结束后窗口管理器不可用（内层退出码=${innerCode}）`)
    }
  } finally {
    wmStopped = await stopWm()
  }
  if (wm !== null && (failure !== null || !wmOk || !wmStopped)) printWmLog()
  if (innerCode !== null && innerCode !== 0) return innerCode // 内层非零优先透传
  // 命令以 0 结束但本轮已被取消：不算成功。
  if (innerCode === 0 && cancelRequested()) say('已取消：命令已结束，本轮不按成功退出')
  if (failure !== null || !wmOk || !wmStopped || cancelRequested()) return EXIT_WM_FAILURE
  return 0
}

try {
  process.exitCode = await main()
} catch (error) {
  say(`失败: ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
