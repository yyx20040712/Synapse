// [F-G0RECLAIM-01 G0.4] 停用核验：只用 mkdtemp 短根与本次新建的子进程，不把实际槽根交给核验模块。
import { spawn, spawnSync } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import {
  chmodSync, copyFileSync, linkSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, statSync,
  symlinkSync, unlinkSync, writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const fixture = 'tests/unit/tools/g0-idle-fixture.py'
const own = process.getuid?.() ?? 1000
const notLinux = process.platform !== 'linux'
type Result = { ok: boolean; reason?: string }
type Request = {
  objects: [number, number][]; root: string; pids: number[]; pin?: string[]; open?: string[]
  only?: number[] | null; proc?: string; options?: { baseline: unknown }
}
type Entry = { uid?: number; links?: Record<string, string>; maps?: string }
let root: string
let slot: string
let inner: string
let data: string
let binary: string
let lock: string
let gone: number
const children: ChildProcess[] = []

const ident = (path: string): [number, number] => {
  const found = statSync(path)
  return [found.dev, found.ino]
}
const objects = (): [number, number][] => [slot, inner, data, binary].map(ident)
/** 按 glibc 的 major()/minor() 位布局拆设备号；用 BigInt 位移，因为 JS 的 >> 32 实际是 >> 0 */
function devName(dev: number): string {
  const value = BigInt(dev)
  const major = Number((value >> 8n) & 0xfffn) | Number((value >> 32n) & ~0xfffn)
  const minor = Number(value & 0xffn) | Number((value >> 12n) & ~0xffn)
  return [major, minor].map((part) => part.toString(16).padStart(2, '0')).join(':')
}
const device = (): string => devName(ident(slot)[0])

function run(request: Request): Result {
  const result = spawnSync('python3', ['-I', fixture, 'check'], { input: JSON.stringify(request), encoding: 'utf8' })
  expect(result.status, result.stderr).toBe(0)
  const answer = JSON.parse(result.stdout) as Result
  // 拒绝原因可审，但不带 proc 中的任何路径
  if (!answer.ok) expect(answer.reason).not.toContain('/')
  return answer
}
/** 真实 proc，只把进程集合收窄到本次检查进程 */
function check(known: [number, number][], extra: Partial<Request> = {}): Result {
  return run({ objects: known, root: slot, pids: [gone], only: [], ...extra })
}
async function hold(mode: string, target = ''): Promise<ChildProcess> {
  const child = spawn('python3', ['-I', fixture, 'hold', mode, target], { stdio: ['pipe', 'pipe', 'inherit'] })
  children.push(child)
  const lines = createInterface(child.stdout!)
  await new Promise<void>((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', () => reject(new Error(`占用者 ${mode} 未就绪即退出`)))
    lines.once('line', (line) => (line === 'READY' ? resolve() : reject(new Error(line))))
  })
  lines.close()
  return child
}
/** 由测试直接运行自建的副本；spawn 事件即成功 exec，删除和 exec 都不交给 Python 夹具 */
async function start(command: string): Promise<ChildProcess> {
  const child = spawn(command, ['60'], { stdio: ['pipe', 'ignore', 'inherit'] })
  children.push(child)
  await new Promise<void>((resolve, reject) => {
    child.once('error', reject)
    child.once('spawn', () => resolve())
  })
  return child
}
async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
  child.stdin!.end()
  child.kill('SIGKILL')
  await exited
}
function seed(): void {
  root = realpathSync(mkdtempSync('/tmp/g0id-'))
  slot = join(root, 'slot')
  inner = join(slot, 'inner')
  data = join(inner, 'data')
  // 副本须与 utility 同名：新版 coreutils 会核对自己的文件名，名字不符时立即退出
  binary = join(inner, 'sleep')
  lock = join(inner, 'SingletonSocket')
  mkdirSync(inner, { recursive: true })
  writeFileSync(data, '本轮私有内容')
  copyFileSync('/bin/sleep', binary)
  chmodSync(binary, 0o755)
}
function unlock(path: string): void {
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    chmodSync(join(path, entry.name), 0o700)
    unlock(join(path, entry.name))
  }
}
function socketFile(path: string): string {
  const result = spawnSync('python3', ['-I', fixture, 'bind', path], { encoding: 'utf8' })
  expect(result.status, result.stderr).toBe(0)
  return path
}
/** 模拟 proc：条目是符号链接或文本，设备号取槽实际所在的 /tmp */
function fake(build: (proc: string) => void): string {
  const proc = join(root, 'proc')
  mkdirSync(join(proc, 'net'), { recursive: true })
  mkdirSync(join(proc, 'self'))
  writeFileSync(join(proc, 'net', 'unix'), 'Num RefCount Protocol Flags Type St Inode Path\n')
  writeFileSync(join(proc, 'self', 'mountinfo'), `1 0 0:1 / / rw - ext4 /dev/root rw\n354 32 ${device()} / /tmp rw - tmpfs tmpfs rw\n`)
  build(proc)
  return proc
}
function entry(proc: string, pid: number, spec: Entry = {}): string {
  const dir = join(proc, String(pid))
  const uid = spec.uid ?? own
  mkdirSync(join(dir, 'fd'), { recursive: true })
  writeFileSync(join(dir, 'status'), `Name:\tfake\nState:\tS (sleeping)\nUid:\t${uid}\t${uid}\t${uid}\t${uid}\n`)
  writeFileSync(join(dir, 'maps'), spec.maps ?? '')
  for (const [name, to] of Object.entries({ cwd: '/', root: '/', exe: '/', ...spec.links })) symlinkSync(to, join(dir, name))
  return dir
}
const simulated = (proc: string, extra: Partial<Request> = {}) =>
  run({ objects: objects(), root: slot, pids: [777], proc, ...extra })
const unixHeader = 'Num RefCount Protocol Flags Type St Inode Path\n'
const unixRows = (proc: string, rows: string) => writeFileSync(join(proc, 'net', 'unix'), unixHeader + rows)
const unixRow = (path: string, ino = 1) => `1 00000002 00000000 00010000 0001 01 ${ino} ${path}\n`
const mapped = (id: [number, number], path = '') =>
  [`1000-2000 r--p 00000000 ${devName(id[0])} ${id[1]}`, path].filter(Boolean).join(' ')

beforeEach(seed)
afterEach(async () => {
  for (const child of children.splice(0)) await stop(child)
  unlock(root)
  rmSync(root, { recursive: true, force: true })
})

describe.skipIf(notLinux)('G0 停用核验：真实 proc 与独立占用进程', () => {
  beforeEach(async () => {
    const child = await hold('none')
    gone = child.pid!
    await stop(child)
  })

  const users: [string, () => Promise<ChildProcess>, RegExp][] = [
    ['打开的描述符', () => hold('fd', data), /描述符 \d+ 仍持有/],
    ['目录描述符', () => hold('dir', inner), /描述符 \d+ 仍持有/],
    ['工作目录', () => hold('cwd', inner), /工作目录/],
    ['已关闭描述符后留下的映射', () => hold('mmap', data), /映射/],
    ['路径已删除的映射', async () => {
      const user = await hold('mmap', data)
      unlinkSync(data)
      return user
    }, /映射/],
    ['监听中的 Unix 套接字', () => hold('listen', lock), /套接字/],
    ['路径已删除仍在监听的 Unix 套接字', async () => {
      const user = await hold('listen', lock)
      unlinkSync(lock)
      return user
    }, /套接字/],
    ['槽内的可执行文件', () => start(binary), /可执行文件/],
    ['proc 条目不可读的进程', () => hold('opaque'), /不可读|无法核对/]
  ]
  it.each(users)('%s：登记 PID 已消失仍不放行，占用结束后恢复', async (_, occupy, reason) => {
    const known = objects()
    expect(check(known)).toEqual({ ok: true })
    const user = await occupy()
    const blocked = check(known, { only: [user.pid!] })
    expect(blocked.ok).toBe(false)
    expect(blocked.reason).toMatch(reason)
    await stop(user)
    expect(check(known)).toEqual({ ok: true })
  })

  it('同名换新：旧身份仍被持有即停', async () => {
    const known = objects()
    const user = await hold('fd', data)
    unlinkSync(data)
    writeFileSync(data, '同名的新对象')
    expect(check(known, { only: [user.pid!] })).toMatchObject({ ok: false, reason: expect.stringMatching(/描述符/) })
  })

  it('登记进程仍在运行即停，不要求它持有对象或在检查集合内', async () => {
    const user = await hold('none')
    expect(check(objects(), { pids: [gone, user.pid!] })).toMatchObject({ ok: false, reason: expect.stringMatching(/登记进程/) })
  })

  it('槽内路径的套接字不依赖进程集合：监听者不在集合内仍停', async () => {
    await hold('listen', lock)
    expect(check(objects())).toMatchObject({ ok: false, reason: '槽内路径仍有 Unix 套接字' })
  })

  it('只排除本次检查自己已固定的描述符', () => {
    const known = objects()
    expect(check(known, { open: [data] })).toMatchObject({ ok: false, reason: expect.stringMatching(/描述符/) })
    expect(check(known, { pin: [data] })).toEqual({ ok: true })
  })

  // 本机其他进程先因哪种占用或不可读被拒不由本用例决定；未收窄的真实入口必须拒绝本次检查进程自持的本轮文件
  it('未收窄进程集合时真实入口拒绝本次检查进程自持的本轮文件', () => {
    const blocked = check(objects(), { only: null, open: [data] })
    expect(blocked.ok).toBe(false)
    expect(blocked.reason).toMatch(/\S/)
  }, 20000)
})

describe.skipIf(notLinux)('G0 跑前进程可见性：只统计访问缺口，不判断目录已停用', () => {
  function visibility(proc: string) {
    const result = spawnSync('python3', ['-I', fixture, 'visibility', proc], { encoding: 'utf8' })
    expect(result.status, result.stderr).toBe(0)
    return JSON.parse(result.stdout)
  }

  it('既有同用户进程仍计入，其他用户和僵尸不计；不输出进程身份或路径', () => {
    const proc = fake((path) => {
      entry(path, 4242, { maps: 'private-map-name' })
      entry(path, 4243, { uid: own + 1 })
      const dead = entry(path, 4244)
      writeFileSync(join(dead, 'status'), `State:\tZ\nUid:\t${own}\t${own}\t${own}\t${own}\n`)
    })
    expect(visibility(proc)).toEqual({ examined: 1, unavailable: { status: 0, fd: 0, locations: 0, maps: 0, tables: 0 } })
  })

  it('同一进程多个缺口分别计数，属主无法确认或系统表受限也不漏报', () => {
    const proc = fake((path) => {
      const current = entry(path, 4242)
      // 用错误对象类型模拟读失败，不依赖运行账号能否越过文件权限。
      rmSync(join(current, 'fd'), { recursive: true })
      writeFileSync(join(current, 'fd'), 'private-fd')
      for (const target of [join(current, 'maps'), join(path, 'net/unix')]) {
        rmSync(target)
        mkdirSync(target)
      }
      rmSync(join(current, 'cwd'))
      symlinkSync('cwd', join(current, 'cwd'))
      writeFileSync(join(entry(path, 4243), 'status'), 'private-status')
    })
    expect(visibility(proc)).toEqual({ examined: 1, unavailable: { status: 1, fd: 1, locations: 1, maps: 1, tables: 1 } })
  })
})

describe.skipIf(notLinux || own === 0)('G0 签发前已受限的外部进程', () => {
  const statLine = (start: number) => `4242 (external) S ${'0 '.repeat(18)}${start} 0\n`
  const group = (name: string) => `0::/user.slice/${name}\n`
  function prepare(groupName = 'other.service') {
    const proc = fake(p => {
      mkdirSync(join(p, 'sys/kernel/random'), { recursive: true })
      writeFileSync(join(p, 'sys/kernel/random/boot_id'), 'boot-one')
      writeFileSync(join(p, 'self/cgroup'), group('test.scope'))
      const dir = entry(p, 4242)
      writeFileSync(join(dir, 'stat'), statLine(10))
      writeFileSync(join(dir, 'cgroup'), group(groupName))
      chmodSync(join(dir, 'maps'), 0)
    })
    const baseline = spawnSync('python3', ['-I', fixture, 'baseline', proc], { encoding: 'utf8' })
    expect(baseline.status, baseline.stderr).toBe(0)
    expect(baseline.stdout).not.toContain('other.service')
    return { proc, dir: join(proc, '4242'), options: { baseline: JSON.parse(baseline.stdout) } }
  }

  it('仅原外部进程原类别不可读可继续；无基线时仍须拒绝', () => {
    const { proc, options } = prepare()
    expect(simulated(proc).ok).toBe(false)
    expect(simulated(proc, { options })).toEqual({ ok: true })
  })

  it.each(['同组', '测试子组', '换代', '外部换组', '检查器换组', '重启', '新受限项', '新增进程', '身份丢失', '登记未退', '可见占用'])(
    '%s 不能凭原记录放行', mode => {
      const { proc, dir, options } = prepare(mode === '同组' ? 'test.scope' : mode === '测试子组' ? 'test.scope/sub' : undefined)
      if (mode === '换代') writeFileSync(join(dir, 'stat'), statLine(11))
      if (mode === '外部换组') writeFileSync(join(dir, 'cgroup'), group('new.service'))
      if (mode === '检查器换组') writeFileSync(join(proc, 'self/cgroup'), group('moved.scope'))
      if (mode === '重启') writeFileSync(join(proc, 'sys/kernel/random/boot_id'), 'boot-two')
      if (mode === '新受限项') chmodSync(join(dir, 'fd'), 0)
      if (mode === '新增进程') chmodSync(join(entry(proc, 4243), 'maps'), 0)
      if (mode === '身份丢失') rmSync(join(dir, 'stat'))
      if (mode === '可见占用') symlinkSync(data, join(dir, 'fd/5'))
      const result = simulated(proc, { options, pids: [mode === '登记未退' ? 4242 : 777] })
      expect(result.ok).toBe(false)
      if (mode === '可见占用') expect(result.reason).toContain('仍持有')
    }
  )
})

describe.skipIf(notLinux)('G0 停用核验：模拟 proc 中的确定性条目', () => {
  it('核所有同用户进程的描述符，不按名单跳过', () => {
    const proc = fake((proc) => entry(proc, 4242, { links: { 'fd/3': data } }))
    expect(simulated(proc)).toMatchObject({ ok: false, reason: '进程 4242 的描述符 3 仍持有已核对象' })
  })
  it('其他用户的进程不在本合约内', () => {
    const proc = fake((proc) => entry(proc, 4242, { uid: (own + 1) % 65534, links: { 'fd/3': data } }))
    expect(simulated(proc)).toEqual({ ok: true })
  })
  it.each([['根', 'root', () => slot], ['可执行文件', 'exe', () => binary]] as const)('%s 仍是已核对象即停', (_, what, target) => {
    const proc = fake((proc) => entry(proc, 4242, { links: { [what]: target() } }))
    expect(simulated(proc)).toMatchObject({ ok: false, reason: expect.stringMatching(new RegExp(what === 'root' ? '根' : '可执行文件')) })
  })
  it.each([
    ['身份已核、路径在槽外', () => mapped(ident(data), '/elsewhere (deleted)'), /映射/],
    ['路径在槽内、身份不符', () => mapped([80, 999], `${data} (deleted)`), /映射/]
  ] as const)('映射%s即停', (_, maps, reason) => {
    const proc = fake((proc) => entry(proc, 4242, { maps: `${maps()}\n` }))
    expect(simulated(proc)).toMatchObject({ ok: false, reason: expect.stringMatching(reason) })
  })
  it('映射既无已核身份也不在槽内则放行', () => {
    const proc = fake((proc) => entry(proc, 4242, { maps: `${mapped([80, 999], '/usr/lib/libc.so.6')}\n7000-8000 ---p 00000000 00:00 0\n` }))
    expect(simulated(proc)).toEqual({ ok: true })
  })
  it.each([
    ['映射', (proc: string) => entry(proc, 4242, { maps: 'private-secret-row\n' })],
    ['套接字表', (proc: string) => { entry(proc, 4242); unixRows(proc, '1 0 0 0 1 01 private-secret-row /tmp/other.sock\n') }],
    ['挂载表', (proc: string) => { entry(proc, 4242); writeFileSync(join(proc, 'self', 'mountinfo'), 'private-secret-row\n') }]
  ] as const)('%s格式无法核对即停，原因不带 proc 原文', (_, build) => {
    expect(simulated(fake(build))).toMatchObject({ ok: false, reason: expect.stringMatching(/无法核对/) })
  })
  it('僵尸进程已释放全部资源，不按不可读拦下；登记的僵尸 PID 仍未释放', () => {
    const proc = fake((proc) => {
      mkdirSync(join(proc, '4242', 'fd'), { recursive: true })
      chmodSync(join(proc, '4242', 'fd'), 0o000)
      writeFileSync(join(proc, '4242', 'status'), `Name:\tfake\nState:\tZ (zombie)\nUid:\t${own}\t${own}\t${own}\t${own}\n`)
    })
    expect(simulated(proc)).toEqual({ ok: true })
    expect(simulated(proc, { pids: [4242] })).toMatchObject({ ok: false, reason: '登记进程 4242 仍在运行或无法核对' })
  })
  it('登记 PID 已被新进程复用即停，不存在才放行', () => {
    const proc = fake((proc) => entry(proc, 777))
    expect(simulated(proc)).toMatchObject({ ok: false, reason: '登记进程 777 仍在运行或无法核对' })
    rmSync(join(proc, '777'), { recursive: true })
    expect(simulated(proc)).toEqual({ ok: true })
  })
  it('固定的描述符号只排除本次检查进程自己', () => {
    const proc = fake((proc) => entry(proc, 4242, { links: { 'fd/3': data } }))
    expect(simulated(proc, { pin: [data] })).toMatchObject({ ok: false, reason: '进程 4242 的描述符 3 仍持有已核对象' })
  })
  const holder = (sock: string, rows: string) => fake((proc) => {
    entry(proc, 4242, { links: { 'fd/5': sock } })
    unixRows(proc, rows)
  })
  it('同用户进程持有的套接字路径仍指向已核对象即停', () => {
    const sock = socketFile(join(root, 'sample.sock'))
    linkSync(data, join(root, 'alias.sock'))
    const proc = holder(sock, unixRow(join(root, 'alias.sock'), ident(sock)[1]))
    expect(simulated(proc)).toMatchObject({ ok: false, reason: '套接字路径仍指向已核对象' })
  })
  it('持有的套接字与槽无关则放行：身份无关，或路径已删除且不在槽内', () => {
    const sock = socketFile(join(root, 'sample.sock'))
    const gone = unixRow(join(root, 'gone.sock'), ident(sock)[1] + 1)
    expect(simulated(holder(sock, unixRow(sock, ident(sock)[1]) + gone))).toEqual({ ok: true })
  })
  it('套接字表中的槽内路径即停，槽外和抽象路径放行', () => {
    const proc = fake((proc) => entry(proc, 4242))
    unixRows(proc, unixRow('@abstract') + unixRow('/tmp/other.sock'))
    expect(simulated(proc)).toEqual({ ok: true })
    unixRows(proc, unixRow('/tmp/other.sock') + unixRow(lock))
    expect(simulated(proc)).toMatchObject({ ok: false, reason: '槽内路径仍有 Unix 套接字' })
  })
  it('挂载点在槽内、或槽内目录被挂到别处即停；祖先挂载放行', () => {
    const proc = fake((proc) => entry(proc, 4242))
    expect(simulated(proc)).toEqual({ ok: true })
    const base = `354 32 ${device()} / /tmp rw - tmpfs tmpfs rw\n`
    const mountinfo = (rows: string) => writeFileSync(join(proc, 'self', 'mountinfo'), rows)
    mountinfo(base + `400 354 ${device()} / ${join(inner, 'mnt')} rw - tmpfs tmpfs rw\n`)
    expect(simulated(proc)).toMatchObject({ ok: false, reason: '槽内仍有挂载点' })
    mountinfo(base + `400 354 ${device()} ${slot.slice('/tmp'.length)} /mnt/alias rw - tmpfs tmpfs rw\n`)
    expect(simulated(proc)).toMatchObject({ ok: false, reason: '槽内目录仍被挂载' })
  })
  it('槽直接在根文件系统下：按根挂载行核对，本轮子目录挂到别处即停', () => {
    const proc = fake((proc) => entry(proc, 4242))
    const mountinfo = (rows: string) => writeFileSync(join(proc, 'self', 'mountinfo'), rows)
    const table = `18 1 0:5 / /dev rw,nosuid - devtmpfs devtmpfs rw\n1 0 ${device()} / / rw - ext4 /dev/root rw\n`
    mountinfo(table)
    expect(simulated(proc)).toEqual({ ok: true })
    mountinfo(table + `400 1 ${device()} ${slot} /mnt/alias rw - ext4 /dev/root rw\n`)
    expect(simulated(proc)).toMatchObject({ ok: false, reason: '槽内目录仍被挂载' })
  })
  describe.skipIf(own === 0)('proc 条目不可读', () => {
    it.each(['proc/4242/status', 'proc/4242/fd', 'proc/4242/maps', 'proc/net/unix', 'proc/self/mountinfo'] as const)('%s 不可读即停', (path) => {
      const proc = fake((proc) => entry(proc, 4242))
      chmodSync(join(root, path), 0o000)
      expect(simulated(proc)).toMatchObject({ ok: false, reason: expect.stringMatching(/不可读/) })
    })
  })
})

describe.skipIf(notLinux)('G0 停用核验：调用输入不合约即停', () => {
  it('未给出登记进程', () => {
    expect(run({ objects: [], root: slot, pids: [] })).toMatchObject({ ok: false, reason: '未给出登记进程' })
  })
  it.each([['带尾斜杠', () => `${slot}/`], ['含相对段', () => `${root}/./slot`], ['经符号链接', () => {
    symlinkSync(slot, join(root, 'alias'))
    return join(root, 'alias')
  }]] as const)('槽根%s时不是规范路径', (_, path) => {
    expect(run({ objects: objects(), root: path(), pids: [777] })).toMatchObject({ ok: false, reason: '槽根不是规范路径' })
  })
  it('槽根身份不在已核对象内', () => {
    expect(run({ objects: [ident(data)], root: slot, pids: [777] })).toMatchObject({ ok: false, reason: '槽根身份不在已核对象内' })
  })
})
