/**
 * [W12-E1② 重写] bootstrap 课题换代负例集（原 W2 返工件——空目录格随无条件
 * 装配翻转为默认完整装配正例；off 格迁出至 assembly-matrix 的普通非法输入格，
 * 不留 off/reader 字面量）。换代语义不变：改名（目录不变）零换代、异课题
 * switch 成功才换代；装配矩阵全格集中在 topic-history-assembly-matrix.test.ts。
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { App } from 'electron'
import type { IpcAssemblyProbe } from '../../../src/main/bootstrap'
import type { MainWindowLoad } from '../../../src/main/windows/main-window'
import type { registerTopicHistoryIsolationIpc } from '../../../src/main/ipc/topic-isolation'
const captured = vi.hoisted(() => ({ handlers: null as IpcAssemblyProbe | null, isolation: null as Parameters<typeof registerTopicHistoryIsolationIpc>[0] | null, load: null as MainWindowLoad | null, coordinator: vi.fn() }))
vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, Menu: { setApplicationMenu: () => {} }, clipboard: {}, dialog: {}, net: { fetch: () => {} }, protocol: {}, screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1024, height: 768 } }) }, session: { defaultSession: {} }, shell: {} }))
vi.mock('../../../src/main/ipc/register', () => ({ registerIpc: (handlers: IpcAssemblyProbe) => { captured.handlers = handlers } }))
vi.mock('../../../src/main/ipc/topic-isolation', () => ({ registerTopicHistoryIsolationIpc: (input: Parameters<typeof registerTopicHistoryIsolationIpc>[0]) => { captured.isolation = input }, sendTopicHistoryEvicted: () => {} }))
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
beforeEach(() => { root = join(mkdtempSync(join(tmpdir(), 'w2-bootstrap-')), 'profile'); captured.isolation = null; captured.coordinator.mockClear(); vi.stubEnv('SYNAPSE_USER_DATA', root) })
afterEach(() => { context?.shutdown(); context = undefined; vi.unstubAllEnvs(); rmSync(join(root, '..'), { recursive: true, force: true }) })
function app() { return { isPackaged: false, getPath: () => root, setPath: () => {}, getAppPath: () => root } as unknown as App }

/** 合法课题目录（workspaces/<id>/＋meta.json——listWorkspaceIds 目录序单源）。 */
function makeWorkspace(id: string): void {
  mkdirSync(join(root, 'workspaces', id), { recursive: true })
  writeFileSync(join(root, 'workspaces', id, 'meta.json'), JSON.stringify({ name: id, createdAt: '' }))
}

it('空目录 override 空：默认完整装配（无条件装配——协调器/首代/IPC/窗口链全接线）', async () => {
  vi.stubEnv('SYNAPSE_USER_DATA', '')
  context = await bootstrap(app())
  expect(captured.coordinator).toHaveBeenCalledTimes(1)
  expect(captured.isolation).not.toBeNull()
  expect(captured.isolation!.generation()).toBe('gen:default:1')
  // W12-E2 02a：enabled/undoRollout 两业务字段自 MainWindowLoad 删除——先断
  // 实际捕获 load 非空（不以可选链在 load=null 假绿），再断两字段读值缺席且非自有
  expect(captured.load).not.toBeNull()
  const loadRecord = captured.load as unknown as Record<string, unknown>
  expect(loadRecord.isolationHistoryEnabled).toBeUndefined()
  expect(Object.prototype.hasOwnProperty.call(loadRecord, 'isolationHistoryEnabled')).toBe(false)
  expect(loadRecord.undoRollout).toBeUndefined()
  expect(Object.prototype.hasOwnProperty.call(loadRecord, 'undoRollout')).toBe(false)
})

it('同课题 default 改名目录迁移保留会话代次（改名不换代）', async () => {
  context = await bootstrap(app())
  const before = captured.isolation!.generation()
  await captured.handlers!.workspaces.rename({ id: 'default', name: 'Renamed' })
  expect(captured.isolation!.generation()).toBe(before)
})

it('异课题 switch 成功才换代；再改名零换代', async () => {
  makeWorkspace('alpha')
  makeWorkspace('beta')
  context = await bootstrap(app())
  const isolation = captured.isolation!
  expect(isolation.generation()).toBe('gen:alpha:1')
  await captured.handlers!.workspaces.switch({ id: 'beta' })
  expect(isolation.generation()).toBe('gen:beta:2')
  await captured.handlers!.workspaces.rename({ id: 'beta', name: 'Renamed' })
  expect(isolation.generation()).toBe('gen:beta:2')
})
