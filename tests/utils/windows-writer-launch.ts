/** F-WINEXIT-01：Windows 的 Playwright 启动句柄默认是 cmd，不是持库的 Electron。
 *  只在指定强退会话的裸启动中直启本地 Electron，保留 T2 的等待、重试与迟到清理。
 *  不根据观察到的进程号补杀，也不改变其他会话的启动方式。 */
import { AsyncLocalStorage } from 'node:async_hooks'
import type { ChildProcess } from 'node:child_process'
import { channel } from 'node:diagnostics_channel'
import { createRequire } from 'node:module'
import { dirname, join, win32 } from 'node:path'

export type CheckWriter = (proc: ChildProcess, main: { pid: number; profileMatches: boolean }) => void
const scope = new AsyncLocalStorage<{ profile: string; writers: WeakSet<ChildProcess> }>()

export function withWindowsWriter<T>(profile: string, open: (verify: CheckWriter) => Promise<T>): Promise<T> {
  const writers = new WeakSet<ChildProcess>()
  return scope.run({ profile, writers }, () => open((proc, main) => {
    if (!writers.has(proc) || proc.pid !== main.pid || !main.profileMatches) {
      throw new Error('强退前无法确认启动句柄就是本例主进程写者')
    }
  }))
}

// Node 24 在构造 ChildProcess 时发布实例，随后才把已补 argv[0] 的参数交给实例 spawn。
// 这是 Node 与 Playwright 版本相关的接缝。只接受已知完整命令，不从外壳字符串解析任意参数。
interface SpawnOptions {
  file: string
  args: string[]
  envPairs: string[]
  shell: boolean
  windowsVerbatimArguments: boolean
}
type LaunchChild = ChildProcess & { spawn?(options: SpawnOptions): number }

export async function launchInWriterScope<T>(launch: () => Promise<T>): Promise<T> {
  const owner = scope.getStore()
  if (!owner) return launch()
  const local = createRequire(import.meta.url)
  const electron = local('electron/index.js') as string
  const loader = join(dirname(local.resolve('playwright-core/package.json')), 'lib/server/electron/loader.js')
  const argv = [electron, '-r', loader, '--inspect=0', '--remote-debugging-port=0', 'out/main/index.js']
  const command = `"${argv.map(arg => `"${arg}"`).join(' ')}"`
  const children = channel('child_process')
  const bind = (message: unknown): void => {
    if (scope.getStore() !== owner) return
    const child = (message as { process: LaunchChild }).process
    const spawn = child.spawn
    if (!spawn || Object.hasOwn(child, 'spawn')) return
    child.spawn = options => {
      delete child.spawn
      if (!options.envPairs.includes(`SYNAPSE_USER_DATA=${owner.profile}`)) return spawn.call(child, options)
      const { file, args } = options
      if (win32.basename(file).toLowerCase() !== 'cmd.exe' || !options.shell || !options.windowsVerbatimArguments ||
          args.length !== 5 || args[0] !== file || args[1] !== '/d' || args[2] !== '/s' || args[3] !== '/c' || args[4] !== command) {
        throw new Error('Windows 强退会话的启动参数与约定不符，拒绝启动')
      }
      owner.writers.add(child)
      return spawn.call(child, { ...options, file: electron, args: argv, shell: false, windowsVerbatimArguments: false })
    }
  }
  children.subscribe(bind)
  try {
    return await launch()
  } finally {
    children.unsubscribe(bind)
  }
}
