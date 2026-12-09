// @vitest-environment node
/**
 * W11 片 A：main 组合根「一份实际能力清单」装配矩阵（计划 §3 片 04 验收锚）。
 *
 * 装配体=src/main/composition/topic-history-assembly.ts（bootstrap 迁出的隔离
 * 装配段）：四条件门（显式 SYNAPSE_USER_DATA＋非打包＋隔离构建＋rollout 非 off）
 * 是删除足迹绑定、两域 adapter、协调器首代、换代与隔离 IPC 注册的唯一决定源；
 * 窗口 preload argv 与 renderer query 由同一清单驱动。
 *
 * 矩阵格（本件）：常规未设/显式 reader/显式 off/非法值/越上限值 × 非空与空
 * SYNAPSE_USER_DATA × 打包/非打包（窗口 load 实参逐格断言——preload 暴露 argv、
 * renderer query 档位）。dev URL/loadFile 双支在
 * tests/unit/windows/main-window-undo-rollout.test.ts 与本件窗口格共同覆盖；
 * preload 确切方法/缺席方法在 tests/contracts/preload-isolation-surface.test.ts。
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { App } from 'electron'
import type { IpcAssemblyProbe } from '../../../src/main/bootstrap'
import type { MainWindowLoad } from '../../../src/main/windows/main-window'
import type { registerTopicHistoryIsolationIpc } from '../../../src/main/ipc/topic-isolation'

type IsolationIpcInput = Parameters<typeof registerTopicHistoryIsolationIpc>[0]

const captured = vi.hoisted(() => ({
  handlers: null as IpcAssemblyProbe | null,
  isolation: null as IsolationIpcInput | null,
  footprintRepo: vi.fn(),
  deletePort: vi.fn(),
  scopeBoundary: vi.fn(),
  coordinator: vi.fn(),
  load: null as MainWindowLoad | null
}))

const isolationBuild = vi.hoisted(() => ({ value: true }))

vi.mock('../../../src/shared/history/isolation-build', () => ({ get HISTORY_ISOLATION_BUILD() { return isolationBuild.value } }))
vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, Menu: { setApplicationMenu: () => {} }, clipboard: {}, dialog: {}, net: { fetch: () => {} }, protocol: {}, screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1024, height: 768 } }) }, session: { defaultSession: {} }, shell: {} }))
vi.mock('../../../src/main/ipc/register', () => ({ registerIpc: (handlers: IpcAssemblyProbe) => { captured.handlers = handlers } }))
vi.mock('../../../src/main/ipc/topic-isolation', () => ({
  registerTopicHistoryIsolationIpc: (input: IsolationIpcInput) => { captured.isolation = input },
  sendTopicHistoryEvicted: () => {}
}))
vi.mock('../../../src/main/db/repos/history-delete-footprint.repo', () => ({
  createHistoryDeleteFootprintRepo: (...args: unknown[]) => { captured.footprintRepo(...args); return {} }
}))
vi.mock('../../../src/main/services/history/history-delete-boundary', () => ({
  createHistoryDeletePort: (...args: unknown[]) => { captured.deletePort(...args); return {} }
}))
vi.mock('../../../src/main/services/history/topic-scope-boundary', () => ({
  createTopicScopeBoundaryService: (...args: unknown[]) => { captured.scopeBoundary(...args); return { apply: () => undefined } }
}))
vi.mock('../../../src/main/services/history/topic-history-coordinator', () => ({
  createTopicHistoryCoordinator: (...args: unknown[]) => {
    captured.coordinator(...args)
    let sessionSeq = 0
    return {
      newSession: (workspaceId: string) => ({ workspaceId, sessionGeneration: `gen:${workspaceId}:${++sessionSeq}` }),
      evict: () => undefined
    }
  }
}))
vi.mock('../../../src/main/protocol/app-file.protocol', () => ({ registerAppFileProtocol: () => {} }))
vi.mock('../../../src/main/security/csp', () => ({ applyCsp: () => {} }))
vi.mock('../../../src/main/windows/main-window', () => ({ createMainWindow: (_ctor: unknown, load: MainWindowLoad) => { captured.load = load; return { on: () => {}, webContents: { on: () => {} } } }, setQuitDirty: () => {}, setLineagePending: () => {}, reportQuitFlushResult: () => {}, controlWindow: () => {}, bindWindowStateEvents: () => {}, installQuitCloseInterception: () => {}, getLineagePending: () => false }))

import { bootstrap } from '../../../src/main/bootstrap'

let root: string
let context: Awaited<ReturnType<typeof bootstrap>> | undefined
function app(packaged = false) {
  return { isPackaged: packaged, getPath: () => root, setPath: () => {}, getAppPath: () => root } as unknown as App
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'w11a-assembly-'))
  captured.handlers = null
  captured.isolation = null
  captured.footprintRepo.mockClear()
  captured.deletePort.mockClear()
  captured.scopeBoundary.mockClear()
  captured.coordinator.mockClear()
  captured.load = null
  isolationBuild.value = true
  vi.stubEnv('SYNAPSE_USER_DATA', root)
})

afterEach(() => {
  context?.shutdown()
  context = undefined
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

/** 负格公共断言：全零装配＋窗口无隔离 argv＋足迹 repo/端口/边界/协调器零触达。 */
function expectZeroAssembly(): void {
  expect(captured.footprintRepo).not.toHaveBeenCalled()
  expect(captured.deletePort).not.toHaveBeenCalled()
  expect(captured.scopeBoundary).not.toHaveBeenCalled()
  expect(captured.coordinator).not.toHaveBeenCalled()
  expect(captured.isolation).toBeNull()
  expect(captured.load?.isolationHistoryEnabled).toBe(false)
}

it('常规未设 override：四条件门关闭=全零装配；query 携带缺省 reader', async () => {
  vi.stubEnv('SYNAPSE_USER_DATA', '')
  context = await bootstrap(app())
  expectZeroAssembly()
  expect(captured.load?.undoRollout).toBe('reader')
})

it('显式 reader＋非空 override＋隔离构建：装配全量（协调器/首代/删除绑定/IPC/窗口 argv）', async () => {
  vi.stubEnv('SYNAPSE_UNDO_ROLLOUT', 'reader')
  context = await bootstrap(app())
  expect(captured.coordinator).toHaveBeenCalledTimes(1)
  expect(captured.footprintRepo).toHaveBeenCalledTimes(1)
  expect(captured.deletePort).toHaveBeenCalledTimes(1)
  expect(captured.scopeBoundary).toHaveBeenCalledTimes(1)
  expect(captured.isolation).not.toBeNull()
  expect(captured.load?.isolationHistoryEnabled).toBe(true)
  expect(captured.load?.undoRollout).toBe('reader')
  // 首代=协调器 newSession（首装 workspace——空目录=legacy-fresh，id=default）
  expect(captured.isolation!.generation()).toBe('gen:default:1')
})

it('显式 off：rollout 非 off 条件关闭=全零装配；query off（负锚：reader/off 实际负证）', async () => {
  vi.stubEnv('SYNAPSE_UNDO_ROLLOUT', 'off')
  context = await bootstrap(app())
  expectZeroAssembly()
  expect(captured.load?.undoRollout).toBe('off')
})

it('非法值回退 off：全零装配；query off', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.stubEnv('SYNAPSE_UNDO_ROLLOUT', 'sometimes')
  context = await bootstrap(app())
  expectZeroAssembly()
  expect(captured.load?.undoRollout).toBe('off')
  expect(warn).toHaveBeenCalledTimes(1)
  warn.mockRestore()
})

it('越上限值（lineage/all）回退 reader：装配保持 reader 档；query 只给已授权 reader', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  vi.stubEnv('SYNAPSE_UNDO_ROLLOUT', 'all')
  context = await bootstrap(app())
  expect(captured.coordinator).toHaveBeenCalledTimes(1)
  expect(captured.isolation).not.toBeNull()
  expect(captured.load?.isolationHistoryEnabled).toBe(true)
  expect(captured.load?.undoRollout).toBe('reader')
  expect(warn).toHaveBeenCalledTimes(1)
  warn.mockRestore()
})

it('空 SYNAPSE_USER_DATA（显式空串）：override 条件关闭=全零装配', async () => {
  vi.stubEnv('SYNAPSE_USER_DATA', '')
  context = await bootstrap(app())
  expectZeroAssembly()
})

it('真 packaged：隔离标记残留亦不可有驱动（非打包条件关闭=全零装配＋无 argv）', async () => {
  // 打包形态 process.resourcesPath 由 Electron 提供——node 环境桩为测试根内目录
  ;(process as unknown as { resourcesPath: string }).resourcesPath = join(root, 'resources')
  context = await bootstrap(app(true))
  expectZeroAssembly()
  expect(captured.load?.undoRollout).toBe('reader')
})

/** 合法课题目录（workspaces/<id>/＋meta.json——listWorkspaceIds 目录序单源）。 */
function makeWorkspace(id: string): void {
  mkdirSync(join(root, 'workspaces', id), { recursive: true })
  writeFileSync(join(root, 'workspaces', id, 'meta.json'), JSON.stringify({ name: id, createdAt: '' }))
}

it('换代：workspace 切换成功才换首代；改名（目录不变）零换代', async () => {
  makeWorkspace('alpha')
  makeWorkspace('beta')
  context = await bootstrap(app())
  const isolation = captured.isolation!
  // 首代=目录序首个课题（alpha）
  const first = isolation.generation()
  expect(first).toBe('gen:alpha:1')
  // 切到另一课题目录：换代
  await captured.handlers!.workspaces.switch({ id: 'beta' })
  expect(isolation.generation()).toBe('gen:beta:2')
  // 改名（目录不变）：代次保留
  await captured.handlers!.workspaces.rename({ id: 'beta', name: 'Renamed' })
  expect(isolation.generation()).toBe('gen:beta:2')
})

it('off 档无协调器：切课题零换代零隔离通道（负格行为不伪造 stale 返回面）', async () => {
  makeWorkspace('alpha')
  vi.stubEnv('SYNAPSE_UNDO_ROLLOUT', 'off')
  context = await bootstrap(app())
  await captured.handlers!.workspaces.switch({ id: 'alpha' })
  expect(captured.isolation).toBeNull()
})
