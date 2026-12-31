import type { ChildProcess } from 'node:child_process'
import { channel } from 'node:diagnostics_channel'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { launchInWriterScope, withWindowsWriter } from '../../utils/windows-writer-launch'

const local = createRequire(import.meta.url)
const electron = local('electron/index.js') as string
const loader = join(dirname(local.resolve('playwright-core/package.json')), 'lib/server/electron/loader.js')
const profile = 'D:\\临时 资料\\本例'
const cmd = 'C:\\Windows\\System32\\cmd.exe'
const main = { pid: 421, profileMatches: true }

// Node 交给实例的是已补 argv[0] 的参数。只替代最后的系统调用，不实际启动任何程序。
function shell(dir = profile) {
  return {
    file: cmd, args: [cmd, '/d', '/s', '/c', `""${electron}" "-r" "${loader}" "--inspect=0" "--remote-debugging-port=0" "out/main/index.js""`],
    shell: true, windowsVerbatimArguments: true, envPairs: ['OTHER=1', `SYNAPSE_USER_DATA=${dir}`],
    cwd: 'D:\\app', detached: false, stdio: ['pipe', 'pipe', 'pipe']
  }
}

class BoundChild {
  pid = main.pid
  constructor() { channel('child_process').publish({ process: this }) }
  spawn(options: ReturnType<typeof shell>): ReturnType<typeof shell> { return options }
  handle(): ChildProcess { return this as unknown as ChildProcess }
}

describe('F-WINEXIT-01 只直启本例强退写者', () => {
  it('保留 Electron 默认加载器、参数边界、环境和管道，句柄对应同一首窗', async () => {
    await withWindowsWriter(profile, async verify => {
      const input = shell()
      const child = await launchInWriterScope(async () => {
        await new Promise<void>(resolve => setImmediate(resolve))
        const child = new BoundChild()
        const actual = child.spawn(input)
        expect(actual).toEqual({
          ...input, file: electron, args: [electron, '-r', loader, '--inspect=0', '--remote-debugging-port=0', 'out/main/index.js'],
          shell: false, windowsVerbatimArguments: false
        })
        expect(child.spawn === BoundChild.prototype.spawn).toBe(true)
        return child
      })
      verify(child.handle(), main)
    })
  })

  it('同目录的命令形状漂移时拒绝启动；失败后不改下次普通启动', async () => {
    await withWindowsWriter(profile, async () => {
      const input = shell()
      input.args[4] += ' extra'
      await expect(launchInWriterScope(async () => new BoundChild().spawn(input))).rejects.toThrow(/启动参数/)
      expect(new BoundChild().spawn(input).file).toBe(cmd)
    })
  })

  it('旁例原样启动，不能借用相同 PID；写者也必须与实际主进程和目录相符', async () => {
    await withWindowsWriter(profile, async verify => {
      const child = await launchInWriterScope(async () => {
        const other = new BoundChild()
        expect(other.spawn(shell(profile + '-other')).file).toBe(cmd)
        expect(() => verify(other.handle(), main)).toThrow(/写者/)
        const child = new BoundChild()
        child.spawn(shell())
        return child
      })
      expect(() => verify(child.handle(), { ...main, pid: 422 })).toThrow(/写者/)
      expect(() => verify(child.handle(), { ...main, profileMatches: false })).toThrow(/写者/)
      expect(() => verify(new BoundChild().handle(), main)).toThrow(/写者/)
    })
  })
})
