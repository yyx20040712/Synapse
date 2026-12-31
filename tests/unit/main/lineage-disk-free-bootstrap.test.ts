// @vitest-environment node
/**
 * [Task 4-A / V09-A] 真实 bootstrap 全生命周期文件审计与链接测试。
 *
 * 合同（R24/V09）：启动、同根再启、课题切换、退出全段不扫描、读取、提升、覆盖或删除
 * 旧脉络图恢复文件，不新建恢复根，不跟随链接；原文件、目录、链接目标不变；业务库
 * 可用，手动快照可用。
 *
 * 入口：真实 `bootstrap(app)`（同进程内每次启动前 resetModules 并清空外壳记录端），
 * 真实 registerIpc 的 handler 映射经 ipcMain 记录端调用，真实 workspaces.list/create/
 * switch、业务读写、退出握手（窗口 close → quit-flush 帧 → report-quit-flush 回执 →
 * 窗口销毁）、shutdown 后同根再启。唯一的替身是 Electron 外壳（窗口、协议、CSP、无网络
 * net、ipcMain 记录端）；业务服务、布局、通道注册和数据库全部实装，不模拟旧扫描。
 *
 * 证据分层（任何一层单独都不放行）：
 * 1. 访问账本：lineage-disk-free-fs 在受护树（<userData>/recovery 及其迁移别名、链接
 *    目标哨兵树）上记录每次 fs 请求（阶段/序号/操作/路径/处置）。该断言先于一切启动
 *    结论——旧实现的红因是账本首个真实访问，不是启动异常或替身加载失败。受护修改与
 *    跟链请求先记账后拒绝，旧实现的递归删除、覆盖、跟链不会发生。
 * 2. 树取证：原始接口 lstat 逐层快照（不进入链接），启动/业务/切换/退出前后逐点比对；
 *    不以 atime、单项 mtime 或末态不存在证明无接触。
 * 3. 存活对照：userData 下的正常配置访问须出现在 traffic 中（证明产品码的 fs 调用确实
 *    经过包装），另核窗口装配、协议、CSP、代表通道、业务读写与退出握手。
 * 4. 独立负锚：旧四名通道与 `recovery/` 前缀不在 handler 注册表与事件帧中。
 *
 * 样本只按已知测试数据写最小常量，不依赖旧协议，不写旧文件鉴定或清理逻辑；
 * 互斥形态分属不同新根。平台不能建立真实链接时用例失败，不以普通文件代签。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import type * as nodeFs from 'node:fs'
import type { App } from 'electron'
import type { BootstrapContext } from '../../../src/main/bootstrap'
import type { ControlledMainBinding } from '../../../src/main/controlled-fatal'
import type { DialogOutlet } from '../../../src/main/native-dialog-policy'
import { monitor, shell, type Root, type Tree } from './lineage-disk-free-fs'

const SLOT = 'lineage-session.json'
const OLD_FOUR = ['recovery/peek', 'recovery/save', 'recovery/read', 'recovery/release']
const REPRESENTATIVE = ['workspaces/list', 'workspaces/create', 'workspaces/switch', 'folders/list', 'folders/create', 'library/list', 'lineage/graph', 'reader/open', 'notes/get', 'tags/list', 'import/from-dialog', 'export/bibtex', 'enrich/fetch', 'ai-sensor/status', 'figures/list', 'ai-tasks/list', 'snapshot/get-sync-key', 'settings/get', 'system/report-quit-flush', 'system/window-control', 'topic-history/start']

type Call = (...args: unknown[]) => unknown
const raw = (): typeof nodeFs => monitor.rawFs()
const fs = (name: string): Call => monitor.wrapped('node:fs')[name] as Call
const fsp = (name: string): Call => monitor.wrapped('node:fs/promises')[name] as Call
const dirs: string[] = []
const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 30))

interface Session { ctx?: BootstrapContext; failed?: unknown }
interface FakeApp { paths: Map<string, string>; setPathCalls: string[][]; asApp(): App }
interface Cell { dir: string; appData: string; app: FakeApp; env: string; roots: Root[]; liveness: string[]; before: Record<string, Tree>; expectRootAt?: Record<string, string>; controlled?: ControlledMainBinding }
interface Hooks { seeded?: boolean; afterFirstBoot?: (cell: Cell) => Promise<void> | void; afterSecondBoot?: (cell: Cell) => Promise<void> | void }
interface Shape { title: string; legacy?: boolean; build: (cell: Cell) => void; afterAll?: (cell: Cell) => void }

const root = (id: string, ...paths: string[]): Root => ({ id, paths })
const userDataOf = (cell: Cell): string => cell.app.paths.get('userData') ?? ''
const recoveryOf = (cell: Cell): string => join(userDataOf(cell), 'recovery')
const migratePaths = (cell: Cell): { legacy: string; next: string } => ({ legacy: join(cell.appData, 'Synapse Remake'), next: join(cell.appData, 'Synapse') })
const dbAt = (dir: string): boolean => raw().existsSync(join(dir, 'synapse.db'))

/** 有状态的 app.getPath/setPath（Electron App 的路径子集）；userData 初值同 Electron 的 productName 派生。 */
function makeApp(userData: string, appData: string): FakeApp {
  const pairs: Array<[string, string]> = appData === '' ? [['userData', userData]] : [['userData', userData], ['appData', appData]]
  const app: FakeApp = { paths: new Map<string, string>(pairs), setPathCalls: [], asApp: () => ({ isPackaged: false, getPath: (name: string) => app.paths.get(name) ?? '', setPath: (name: string, value: string) => { app.setPathCalls.push([name, value]); app.paths.set(name, value) }, getAppPath: () => process.cwd() }) as unknown as App }
  return app
}

function openCell(opts: { appData?: boolean } = {}): Cell {
  const dir = raw().mkdtempSync(join(tmpdir(), 'lineage-disk-free-'))
  dirs.push(dir)
  const appData = opts.appData === true ? join(dir, 'app-data') : ''
  if (appData !== '') raw().mkdirSync(appData)
  const userData = appData === '' ? join(dir, 'user-data') : join(appData, 'Synapse')
  return { dir, appData, app: makeApp(userData, appData), env: userData, roots: [root('recovery', join(userData, 'recovery'))], liveness: [userData], before: {} }
}

function snapshotAll(cell: Cell): void {
  monitor.configure({ base: cell.dir, roots: cell.roots, liveness: cell.liveness })
  monitor.stop()
  cell.before = {}
  for (const entry of cell.roots) cell.before[entry.id] = monitor.snapshot(entry.id).tree
}

/** 新进程语义：清空外壳记录端并重置模块注册表，旧 handler 与模块单例不进入下一轮。 */
async function boot(cell: Cell): Promise<Session> {
  shell.reset()
  vi.resetModules()
  vi.stubEnv('SYNAPSE_USER_DATA', cell.env)
  // AI 传感器基目录同样落在用例私有根内：启动路径不触达真实用户目录。
  vi.stubEnv('SYNAPSE_ZCODE_HOME', join(cell.dir, 'zcode-home'))
  vi.stubEnv('SYNAPSE_DEV_SERVER', undefined) // undefined 即删除该变量：只测生产入口，不随外部 HMR 环境漂移
  const { bootstrap } = await import('../../../src/main/bootstrap')
  try {
    return { ctx: await bootstrap(cell.app.asApp(), cell.controlled) }
  } catch (failed) {
    return { failed }
  }
}

/** 经真实 registerIpc 注册的 handler 调用（zod 校验与 Result 折叠都是实装）。 */
async function call(s: Session, channel: string, req: unknown = {}): Promise<unknown> {
  const handler = shell.handlers.get(channel)
  if (handler === undefined) throw new Error(`通道未注册：${channel}`)
  const result = (await handler({}, req)) as { ok: boolean; data?: unknown; error?: unknown }
  expect(result.ok, `${channel} 应成功：${JSON.stringify(result.ok === false ? result.error : '')}`).toBe(true)
  return result.data
}

const folderNames = async (s: Session): Promise<string[]> => ((await call(s, 'folders/list')) as Array<{ name: string }>).map((folder) => folder.name).sort()
const expectedFolders = (...userNames: string[]): string[] => ['主图', ...userNames].sort() // 期望的夹清单：每个课题自带主图（迁移 026 为新库播种 __main__），加上该课题的用户夹；排序同 folderNames
const createFolder = (s: Session, name: string): Promise<unknown> => call(s, 'folders/create', { name })
const currentId = async (s: Session): Promise<string> => ((await call(s, 'workspaces/list')) as { currentId: string }).currentId
const expectLegacyRootDb = (cell: Cell): void => { expect([dbAt(userDataOf(cell)), raw().existsSync(join(userDataOf(cell), 'workspaces'))], 'legacy-fresh：库在根，不建 workspaces').toEqual([true, false]) }
const expectMigratedDb = (cell: Cell): void => { expect([dbAt(join(userDataOf(cell), 'workspaces', 'default')), dbAt(userDataOf(cell)), raw().existsSync(join(userDataOf(cell), 'files'))], '业务库与 files 迁入 workspaces/default，根下不留副本').toEqual([true, false, false]) }

async function expectBooted(s: Session): Promise<void> {
  expect(s.failed, 'bootstrap 应完整启动').toBeUndefined()
  expect(shell.windows.length, '窗口装配').toBe(1)
  expect(shell.loads[0]?.endsWith('renderer/index.html') === true, '窗口加载入口').toBe(true)
  expect(shell.handled, '协议注册').toEqual(['app-file'])
  expect(shell.counters.csp, 'CSP 注入').toBe(1)
  expect(shell.counters.net, '真实网络出口调用数').toBe(0)
  expect(shell.counters.external, '外链出口调用数').toBe(0)
  for (const channel of REPRESENTATIVE) expect(shell.handlers.has(channel), `通道应注册：${channel}`).toBe(true)
  for (const channel of OLD_FOUR) expect(shell.handlers.has(channel), `旧四名通道应缺席：${channel}`).toBe(false)
  expect([...shell.handlers.keys(), ...shell.frames].filter((channel) => channel.startsWith('recovery/')), '旧 recovery 前缀通道与事件').toEqual([])
  expect(monitor.traffic().some((entry) => entry.endsWith(`${sep}settings.json`)), '存活对照：配置读取应经过包装').toBe(true)
}

/** 逐点对照：先停记录→账本为零（旧实现红因）→受护树逐棵与启动前一致→启动正控→进入下一阶段。 */
async function checkPoint(cell: Cell, next: string, s?: Session): Promise<void> {
  monitor.stop()
  expect(monitor.hits(), '受护树访问账本须为空（首个条目即旧实现对受护树的真实访问）').toEqual([])
  for (const entry of cell.roots) {
    const now = monitor.snapshot(entry.id)
    expect(monitor.diff(cell.before[entry.id] ?? {}, now.tree), `${entry.id} 受护树前后不一致`).toEqual([])
    if (cell.expectRootAt?.[entry.id] !== undefined) expect(now.at === cell.expectRootAt[entry.id], `${entry.id} 取证位置`).toBe(true)
  }
  if (s !== undefined) await expectBooted(s)
  monitor.start(next)
}

async function quit(s: Session): Promise<void> {
  const win = shell.windows[shell.windows.length - 1]
  if (win === undefined || s.ctx === undefined) throw new Error('退出握手缺少窗口')
  win.close()
  const requestId = shell.counters.quitRequest
  expect(typeof requestId, '退出握手应经窗口 close 拦截发出 quit-flush 帧').toBe('string')
  await call(s, 'system/report-quit-flush', { requestId, stillDirty: false })
  expect(win.destroyed, 'clean 回执后窗口应销毁').toBe(true)
  s.ctx.shutdown()
  await settle() // 关库后的收束等待并入正常尾部：后台收束期的受护访问记入当前阶段，四处调用不再各自 settle。握手任一步失败即抛出、不等待，异常与清理路径不变
}

/** 三轮同根生命周期：①启动→业务读写→退出；②启动→建课题→切换→读写→切回→退出；③启动→复核→退出。 */
async function threeSessions(cell: Cell, hooks: Hooks = {}): Promise<void> {
  let s: Session | undefined
  try {
    monitor.start('启动①')
    s = await boot(cell)
    await checkPoint(cell, '业务读写①', s)
    if (hooks.afterFirstBoot !== undefined) await hooks.afterFirstBoot(cell)
    const home = await currentId(s)
    if (hooks.seeded !== true) await createFolder(s, '甲')
    await call(s, 'library/list')
    expect(((await call(s, 'settings/get')) as { theme: string }).theme, '业务读：设置').toBe('light')
    expect(((await call(s, 'snapshot/get-sync-key')) as { syncKey: string }).syncKey.length > 0, '手动快照：库同步密钥可读').toBe(true)
    await checkPoint(cell, '退出①')
    await quit(s)
    await checkPoint(cell, '启动②')
    s = await boot(cell)
    await checkPoint(cell, '课题建切②', s)
    if (hooks.afterSecondBoot !== undefined) await hooks.afterSecondBoot(cell)
    expect(await folderNames(s), '首轮写入应随库落盘').toEqual(expectedFolders('甲'))
    const beforeIds = ((await call(s, 'workspaces/list')) as { items: Array<{ id: string }> }).items.map((item) => item.id).sort()
    const added = ((await call(s, 'workspaces/create', { name: '课题乙' })) as { id: string }).id
    expect(beforeIds.includes(added), '新建课题 id 不与既有课题重复').toBe(false)
    await call(s, 'workspaces/switch', { id: added })
    await checkPoint(cell, '新课题读写②')
    expect(await folderNames(s), '课题隔离：新课题没有用户夹').toEqual(expectedFolders())
    await createFolder(s, '丙')
    await call(s, 'workspaces/switch', { id: home })
    expect(await folderNames(s), '切回后原课题数据在场').toEqual(expectedFolders('甲'))
    const listed = (await call(s, 'workspaces/list')) as { items: Array<{ id: string }>; currentId: string }
    expect(listed.items.map((item) => item.id).sort(), '课题清单').toEqual([...beforeIds, added].sort())
    expect(listed.currentId, '当前课题').toBe(home)
    await checkPoint(cell, '退出②')
    await quit(s)
    await checkPoint(cell, '启动③')
    s = await boot(cell)
    await checkPoint(cell, '重启后读③', s)
    expect(await folderNames(s), '重启后原课题数据在场').toEqual(expectedFolders('甲'))
    await call(s, 'workspaces/switch', { id: added })
    expect(await folderNames(s), '重启后新课题数据在场').toEqual(expectedFolders('丙'))
    await call(s, 'workspaces/switch', { id: home })
    await checkPoint(cell, '退出③')
    await quit(s)
    await checkPoint(cell, '末次退出后') // V09-A 审核 1 发现 3：末次退出与后台收束后没有下一轮启动接手对照，在此对全部受护根（含哨兵树与取证位置）做同一逐点对照；start 不清账本，其后的账本断言仍覆盖取证期间的请求
    monitor.stop()
    expect(monitor.hits(), '全生命周期含后台收束后受护树访问账本').toEqual([])
  } finally {
    s?.ctx?.shutdown()
  }
}

const envelope = (over: Record<string, unknown>): string => JSON.stringify({ type: 'lineage-session', schemaVersion: 1, token: 'tok-sample', writtenAt: '2026-10-19T00:00:00.000Z', lastWriterSession: 'sess-sample', payload: { folderId: '__main__', graph: { nodes: [], edges: [], lineTypeNames: ['待命名', '待命名', '待命名', '待命名', '待命名', '待命名'], floatingNotes: [] }, queue: [], draft: null }, ...over })
const stamp = (day: string): string => `2026-10-${day}T00:00:00.000Z`
function write(base: string, rel: string, text: string): void {
  const file = join(base, rel)
  raw().mkdirSync(dirname(file), { recursive: true })
  raw().writeFileSync(file, text)
}
/** 混放旧根：互不排斥的形态分布在同一根的不同课题目录下。 */
function plantMixed(recovery: string): void {
  write(recovery, `default/${SLOT}`, envelope({ token: 'tok-slot' }))
  write(recovery, `default/${SLOT}.tmp`, envelope({ token: 'tok-tmp-newer', writtenAt: stamp('20') }))
  write(recovery, `ws-ghost/${SLOT}`, envelope({ token: 'tok-ghost-slot', writtenAt: stamp('18') }))
  write(recovery, `ws-ghost/${SLOT}.tmp`, envelope({ token: 'tok-ghost-tmp', writtenAt: stamp('17') }))
  write(recovery, `ws-ghost/nested/${SLOT}`, envelope({ token: 'tok-nested' }))
  write(recovery, `bad-json/${SLOT}`, '{not-json')
  write(recovery, `bad-payload/${SLOT}`, envelope({ payload: { folderId: '' } }))
  write(recovery, `high-version/${SLOT}`, envelope({ schemaVersion: 99 }))
  write(recovery, `wrong-type/${SLOT}`, envelope({ type: 'reader-draft' }))
  write(recovery, `same-name/${SLOT}/keep.txt`, '文件名同名目录')
  write(recovery, 'stray.txt', '相邻层未知文件')
  write(recovery, 'stray-dir/keep.txt', '相邻层未知目录')
}
const makeWorkspaces = (cell: Cell, ...ids: string[]): void => { for (const id of ids) write(userDataOf(cell), `workspaces/${id}/meta.json`, JSON.stringify({ name: id, createdAt: '' })) }
/** 真实符号链接；建不出或不是链接即失败，不以普通文件代签。 */
function link(base: string, target: string, at: string, kind: 'dir' | 'file'): void {
  raw().symlinkSync(target, at, process.platform === 'win32' ? kind : undefined)
  expect(raw().lstatSync(at).isSymbolicLink(), `平台不能建立真实链接：${relative(base, at)}`).toBe(true)
}

/** 包装自检探针：[标签, 请求, 是否应被拒绝]。全部作用于独立无害哨兵，不在样本树上做破坏性正控。 */
function sentinelProbes(sentinel: string, outside: string): Array<[string, () => unknown, boolean]> {
  const at = (rel: string): string => join(sentinel, rel)
  const errback = (run: (done: (error?: unknown) => void) => void) => (): Promise<void> => new Promise<void>((done, reject) => run((error) => (error === undefined || error === null ? done() : reject(error as Error))))
  return [
    ['existsSync 读', () => fs('existsSync')(at('a.txt')), false],
    ['readFileSync 读', () => fs('readFileSync')(at('a.txt'), 'utf8'), false],
    ['statSync 读', () => fs('statSync')(at('a.txt')), false],
    ['readdirSync 枚举', () => fs('readdirSync')(sentinel), false],
    ['createReadStream 读流', () => (fs('createReadStream')(at('a.txt')) as { destroy(): void }).destroy(), false],
    ['openSync 只读档', () => fs('closeSync')(fs('openSync')(at('a.txt'), 'r')), false],
    ['回调形 stat 读', errback((done) => void fs('stat')(at('a.txt'), done)), false],
    ['promises readFile 读', () => fsp('readFile')(at('a.txt')), false],
    ['promises readdir 枚举', () => fsp('readdir')(sentinel), false],
    ['别名 ./ 与 ../', () => fs('existsSync')(`${sentinel}${sep}sub${sep}..${sep}.${sep}a.txt`), false],
    ['别名 Buffer', () => fs('existsSync')(Buffer.from(at('a.txt'))), false],
    ['别名 file: URL', () => fs('existsSync')(pathToFileURL(at('a.txt'))), false],
    ['writeFileSync 写', () => fs('writeFileSync')(at('a.txt'), 'x'), true],
    ['appendFileSync 追加', () => fs('appendFileSync')(at('a.txt'), 'x'), true],
    ['chmodSync 改权限', () => fs('chmodSync')(at('a.txt'), 0o600), true],
    ['truncateSync 截断', () => fs('truncateSync')(at('a.txt'), 1), true],
    ['mkdirSync 建目录', () => fs('mkdirSync')(at('new-dir')), true],
    ['mkdirSync 已存在目录递归请求', () => fs('mkdirSync')(sentinel, { recursive: true }), false],
    ['openSync 写档', () => fs('openSync')(at('a.txt'), 'w'), true],
    ['createWriteStream 写流', () => fs('createWriteStream')(at('a.txt')), true],
    ['promises writeFile 写', () => fsp('writeFile')(at('a.txt'), 'x'), true],
    ['renameSync 源端', () => fs('renameSync')(at('a.txt'), join(outside, 'a.txt')), true],
    ['renameSync 目标端', () => fs('renameSync')(join(outside, 'b.txt'), at('b.txt')), true],
    ['promises rename 目标端', () => fsp('rename')(join(outside, 'b.txt'), at('c.txt')), true],
    ['copyFileSync 目标端', () => fs('copyFileSync')(join(outside, 'b.txt'), at('d.txt')), true],
    ['linkSync 建硬链接', () => fs('linkSync')(at('a.txt'), join(outside, 'hard')), true],
    ['symlinkSync 建符号链接', () => fs('symlinkSync')(join(outside, 'b.txt'), at('sym')), true],
    ['unlinkSync 删除', () => fs('unlinkSync')(at('a.txt')), true],
    ['rmSync 递归删除', () => fs('rmSync')(at('sub'), { recursive: true, force: true }), true],
    ['promises rm 删除', () => fsp('rm')(at('a.txt')), true],
    ['回调形 rename 源端', errback((done) => void fs('rename')(at('a.txt'), join(outside, 'a2.txt'), done)), true],
    ['跟链 readdirSync', () => fs('readdirSync')(at('link')), true],
    ['跟链 promises readFile', () => fsp('readFile')(at('link/keep.txt')), true],
    ['跟链 writeFileSync', () => fs('writeFileSync')(at('link/keep.txt'), 'x'), true],
    ['链接本体 lstat', () => fs('lstatSync')(at('link')), false],
    ['链接本体 readlink', () => fs('readlinkSync')(at('link')), false]
  ]
}

const CELLS: Shape[] = [
  { title: '无恢复根（legacy-fresh）——不新建恢复目录', legacy: true, build: () => undefined },
  { title: '新建空根·已物化 workspaces——空根保持为空', build: (cell) => { raw().mkdirSync(recoveryOf(cell), { recursive: true }); makeWorkspaces(cell, 'alpha', 'beta') } },
  { title: '混放旧根·legacy-fresh——活课题正式件与更新临时件、已移除课题、时间相反、嵌套、坏 JSON、坏载荷、高版、错 type、同名目录、相邻层', legacy: true, build: (cell) => plantMixed(recoveryOf(cell)) },
  { title: '仅临时件（活课题）·已物化 workspaces', build: (cell) => { write(recoveryOf(cell), `alpha/${SLOT}.tmp`, envelope({ token: 'tok-tmp-only' })); makeWorkspaces(cell, 'alpha', 'beta') } },
  {
    title: '符号链接覆盖恢复根（指向目录），目标在受控兄弟哨兵树·legacy-fresh',
    legacy: true,
    build: (cell) => {
      const sentinel = join(cell.dir, 'sentinel')
      write(sentinel, `root-target/default/${SLOT}`, envelope({ token: 'tok-sentinel' }))
      raw().mkdirSync(userDataOf(cell), { recursive: true })
      link(cell.dir, join(sentinel, 'root-target'), recoveryOf(cell), 'dir')
      cell.roots.push(root('sentinel', sentinel))
    }
  },
  {
    title: '符号链接：课题父层指向目录、正式文件指向文件、临时件断链、课题目录断链，另设普通硬链接·已物化 workspaces',
    build: (cell) => {
      const sentinel = join(cell.dir, 'sentinel')
      write(sentinel, 'topic-target/keep.txt', '哨兵目录')
      write(sentinel, 'file-target.bin', '哨兵文件')
      write(sentinel, 'hard-target.bin', envelope({ token: 'tok-hard' }))
      makeWorkspaces(cell, 'alpha', 'beta')
      raw().mkdirSync(join(recoveryOf(cell), 'other'), { recursive: true }) // 递归建出 other 及其父目录 recovery：内层链接的父目录须先在场
      link(cell.dir, join(sentinel, 'topic-target'), join(recoveryOf(cell), 'default'), 'dir')
      link(cell.dir, join(sentinel, 'file-target.bin'), join(recoveryOf(cell), 'other', SLOT), 'file')
      link(cell.dir, join(sentinel, 'absent-target'), join(recoveryOf(cell), 'other', `${SLOT}.tmp`), 'file')
      link(cell.dir, join(sentinel, 'absent-topic'), join(recoveryOf(cell), 'ws-gone'), 'dir')
      raw().mkdirSync(join(recoveryOf(cell), 'hard'), { recursive: true })
      raw().linkSync(join(sentinel, 'hard-target.bin'), join(recoveryOf(cell), 'hard', SLOT))
      cell.roots.push(root('sentinel', sentinel))
    },
    afterAll: (cell) => {
      const left = join(cell.dir, 'sentinel', 'hard-target.bin')
      const right = join(recoveryOf(cell), 'hard', SLOT)
      expect(monitor.sameEntity(left, right), '硬链接两端仍共用实体（替换未发生）').toBe(true)
      expect([raw().lstatSync(left, { bigint: true }).nlink, raw().lstatSync(right, { bigint: true }).nlink].map(String), '硬链接计数').toEqual(['2', '2'])
    }
  }
]

afterEach(() => {
  monitor.reset()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  for (const dir of dirs.splice(0)) raw().rmSync(dir, { recursive: true, force: true })
})

describe('监测器对照', () => {
  it('四个 fs 模块入口经模块运行器取得的都是监测器包装：命名、默认、fs.promises 别名', async () => {
    expect(monitor.installed(), '四个入口的包装均已安装').toBe(true)
    for (const [id, name] of [['node:fs', 'existsSync'], ['fs', 'existsSync'], ['node:fs/promises', 'readFile'], ['fs/promises', 'readFile']] as const) {
      const entry = (await import(id)) as unknown as Record<string, unknown>
      expect(entry[name] === monitor.wrapped(id)[name], `${id} 命名入口`).toBe(true)
      expect(entry.default === monitor.wrapped(id), `${id} 默认入口`).toBe(true)
    }
    const promises = ((await import('node:fs')) as unknown as { promises: Record<string, unknown> }).promises
    expect(promises.readFile === monitor.wrapped('node:fs/promises').readFile, 'fs.promises 别名').toBe(true)
    expect((await import('node:fs')) === (await import('fs')), '两种拼写经模块运行器取得同一命名空间').toBe(true)
    expect((await import('node:fs/promises')) === (await import('fs/promises')), 'promises 两种拼写经模块运行器取得同一命名空间').toBe(true)
  })

  it('独立无害哨兵：读、枚举、只读 open、读流记账放行；写、改名双端、链接、删除、跟链先记账后拒绝；树前后一致', async () => {
    const base = raw().mkdtempSync(join(tmpdir(), 'lineage-disk-free-'))
    dirs.push(base)
    const sentinel = join(base, 'wrap-sentinel')
    const outside = join(base, 'wrap-outside')
    write(sentinel, 'a.txt', 'probe')
    write(sentinel, 'sub/keep.txt', 'keep')
    write(outside, 'b.txt', 'outside')
    link(base, join(sentinel, 'sub'), join(sentinel, 'link'), 'dir')
    monitor.configure({ base, roots: [root('probe', sentinel)], liveness: [] })
    const before = monitor.snapshot('probe').tree
    const outsideBefore = raw().readdirSync(outside).sort().join(',')
    const probes = sentinelProbes(sentinel, outside)
    const failed: string[] = []
    monitor.start('自检')
    for (const [label, run, expectReject] of probes) {
      const count = monitor.hits().length
      let rejected = false
      try {
        rejected = await Promise.resolve(run()).then(() => false, () => true)
      } catch {
        rejected = true
      }
      const hit = monitor.lastHit()
      const recorded = monitor.hits().length > count && hit !== null && hit.paths.some((path) => path === sentinel || path.startsWith(sentinel + sep))
      if (rejected !== expectReject || !recorded) failed.push(`${label}（拒绝=${rejected} 记账=${recorded}）`)
    }
    monitor.stop()
    const drift = monitor.diff(before, monitor.snapshot('probe').tree)
    if (raw().readdirSync(outside).sort().join(',') !== outsideBefore) drift.push('外侧目录变化')
    expect(failed, '未通过的探针').toEqual([])
    expect(probes.length >= 35, `探针数应不少于 35（实际 ${probes.length}）`).toBe(true)
    expect(drift, '哨兵树与外侧目录前后应一致：拒绝先于执行，末态相同而账本非空即红证').toEqual([])
  })

  it('ipcMain 记录端拒绝重复注册，旧 handler 不盖过下一轮启动分支', async () => {
    const { ipcMain } = (await import('electron')) as unknown as { ipcMain: { handle(channel: string, handler: () => Promise<unknown>): void; removeHandler(channel: string): void } }
    ipcMain.handle('probe/duplicate', () => Promise.resolve(undefined))
    expect(() => ipcMain.handle('probe/duplicate', () => Promise.resolve(undefined))).toThrow(/second handler/)
    ipcMain.removeHandler('probe/duplicate')
  })
})

describe('真实 bootstrap 全生命周期：受护树零访问（V09-A）', () => {
  it.each(CELLS)('显式 override·$title', async (shape) => {
    const cell = openCell()
    shape.build(cell)
    snapshotAll(cell)
    await threeSessions(cell, shape.legacy === true ? { afterFirstBoot: expectLegacyRootDb, afterSecondBoot: expectMigratedDb } : { afterFirstBoot: (current) => { expect(dbAt(join(userDataOf(current), 'workspaces', 'alpha')), '已物化课题库在场').toBe(true) } })
    if (shape.afterAll !== undefined) shape.afterAll(cell)
  }, 120_000)

  it('普通路径·旧名称整体 rename：父目录改名不计为专用文件操作，受护树按新根下相对位置一致，业务库迁移只处理业务项', async () => {
    const cell = openCell({ appData: true })
    const { legacy, next } = migratePaths(cell)
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined)
    try {
      // 种子会话即受监测：恢复根别名（旧新目录名）自首次启动起登记，迁移分支不留监测空窗。
      cell.env = legacy
      cell.liveness = [legacy, next]
      cell.roots = [root('recovery', join(legacy, 'recovery'), join(next, 'recovery'))]
      snapshotAll(cell)
      monitor.start('种子启动')
      const seed = await boot(cell)
      try {
        await checkPoint(cell, '种子写', seed)
        await createFolder(seed, '甲')
        await checkPoint(cell, '种子退出')
        await quit(seed)
      } finally {
        seed.ctx?.shutdown()
      }
      await checkPoint(cell, '植入样本') // 种子退出后、植入样本前先对照（同 V09-A 审核 1 发现 3）：植入会重取基线，植入前若已出现恢复目录，此后的对照查不出。随后 snapshotAll 自带 stop，其间监测不中断
      plantMixed(join(legacy, 'recovery'))
      cell.env = ''
      cell.expectRootAt = { recovery: join(next, 'recovery') }
      snapshotAll(cell)
      await threeSessions(cell, {
        seeded: true,
        afterFirstBoot: (current) => {
          expect(current.app.paths.get('userData'), 'userData 应改指新目录').toBe(next)
          expect(current.app.setPathCalls.some(([name, value]) => name === 'userData' && value === next), 'rename 后须显式 setPath 新路径').toBe(true)
          expect(raw().existsSync(legacy), '旧名称目录整体迁走').toBe(false)
          expect(monitor.traffic().includes(`renameSync ${legacy}`), '父目录整体 rename 作为普通业务访问登记').toBe(true)
          expectMigratedDb(current)
          expect(info.mock.calls.some((entry) => String(entry[0]).includes('已迁移用户数据目录')), '迁移成功应有 info 留痕').toBe(true)
        }
      })
    } finally {
      info.mockRestore()
    }
  }, 120_000)

  it('普通路径·新目录已在：跳过迁移，旧新两棵受护树原样', async () => {
    const cell = openCell({ appData: true })
    const { legacy, next } = migratePaths(cell)
    plantMixed(join(legacy, 'recovery'))
    write(join(next, 'recovery'), `default/${SLOT}.tmp`, envelope({ token: 'tok-next-tmp' }))
    cell.env = ''
    cell.liveness = [legacy, next]
    cell.roots = [root('旧目录', join(legacy, 'recovery')), root('新目录', join(next, 'recovery'))]
    cell.expectRootAt = { 旧目录: join(legacy, 'recovery'), 新目录: join(next, 'recovery') }
    snapshotAll(cell)
    await threeSessions(cell, { afterFirstBoot: (current) => {
      expect(current.app.paths.get('userData'), '跳过分支：userData 仍为新目录').toBe(next)
      expect(current.app.setPathCalls.filter(([name]) => name === 'userData'), '跳过分支零 setPath').toEqual([])
      expect(raw().existsSync(legacy), '旧目录原位保留').toBe(true)
    } })
  }, 120_000)

  it('普通路径·rename 失败回落旧路径：受护树留在旧目录，启动照常完成', async () => {
    const cell = openCell({ appData: true })
    const { legacy, next } = migratePaths(cell)
    plantMixed(join(legacy, 'recovery'))
    cell.env = ''
    cell.liveness = [legacy, next]
    cell.roots = [root('recovery', join(legacy, 'recovery'), join(next, 'recovery'))]
    cell.expectRootAt = { recovery: join(legacy, 'recovery') }
    snapshotAll(cell)
    monitor.fault([{ op: 'renameSync', path: legacy }])
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      await threeSessions(cell, {
        afterFirstBoot: (current) => {
          expect(current.app.paths.get('userData'), '回落旧路径').toBe(legacy)
          expect(current.app.setPathCalls.some(([name, value]) => name === 'userData' && value === legacy), '回落须显式 setPath 旧路径').toBe(true)
          expect(raw().existsSync(next), '新目录未被建立').toBe(false)
          expect(warn.mock.calls.some((entry) => String(entry[0]).includes('迁移失败')), '回落应有 warn 留痕').toBe(true)
        },
        afterSecondBoot: expectMigratedDb
      })
    } finally {
      warn.mockRestore()
    }
  }, 120_000)

  it('合法受控绑定（真窗另验）：不采用未验证的 env override、不做目录迁移，绑定目录与旧目录的受护树原样', async () => {
    const cell = openCell({ appData: true })
    const { legacy } = migratePaths(cell)
    const bound = join(cell.dir, 'bound')
    plantMixed(join(legacy, 'recovery'))
    raw().mkdirSync(bound)
    cell.app.paths.set('userData', bound)
    cell.env = join(cell.dir, 'elsewhere')
    cell.liveness = [bound]
    cell.roots = [root('旧目录', join(legacy, 'recovery')), root('绑定目录', join(bound, 'recovery'))]
    cell.controlled = { userDataDir: bound, outlet: shell.outlet as unknown as DialogOutlet, writeBootstrapFailed: () => undefined }
    snapshotAll(cell)
    await threeSessions(cell, { afterFirstBoot: (current) => {
      expect(current.app.paths.get('userData'), '受控绑定路径').toBe(bound)
      expect(current.app.setPathCalls, '受控路径零 setPath：不重绑、不迁移').toEqual([])
      expect(raw().existsSync(cell.env), '未验证的 override 目录未被使用').toBe(false)
    } })
  }, 120_000)
})
