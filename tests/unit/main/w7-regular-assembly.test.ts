/**
 * [W12-E1② 重写] main 侧组合根常规构建（隔离构建宏 false）装配断言——原
 * 「常规根零装配」随四条件门删除翻转为默认完整装配（沿 w2-rework-bootstrap
 * 产物级证据形态）。锁面：无条件装配不读构建宏（本件 HISTORY_ISOLATION_BUILD
 * 恒 false 仍全量装配）；每库必建删除足迹端口（首装＋课题切换各建一次——
 * footprintRepo/deletePort 按装库次数调用）；协调器单例（换代不重建）；
 * 异课题 switch 成功才换代。旧 off 格迁出至 assembly-matrix 普通非法输入格，
 * 不留 off/reader 字面量。
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { App } from 'electron'
import type { IpcAssemblyProbe } from '../../../src/main/bootstrap'
import type { registerTopicHistoryIsolationIpc } from '../../../src/main/ipc/topic-isolation'

type IsolationIpcInput = Parameters<typeof registerTopicHistoryIsolationIpc>[0]

const captured = vi.hoisted(() => ({
  handlers: null as IpcAssemblyProbe | null,
  isolation: null as IsolationIpcInput | null,
  footprintRepo: vi.fn(),
  deletePort: vi.fn(),
  scopeBoundary: vi.fn(),
  coordinator: vi.fn(),
  evictedSend: vi.fn()
}))

const isolationBuild = vi.hoisted(() => ({ value: false }))

vi.mock('../../../src/shared/history/isolation-build', () => ({ get HISTORY_ISOLATION_BUILD() { return isolationBuild.value } }))
vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, Menu: { setApplicationMenu: () => {} }, clipboard: {}, dialog: {}, net: { fetch: () => {} }, protocol: {}, screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1024, height: 768 } }) }, session: { defaultSession: {} }, shell: {} }))
vi.mock('../../../src/main/ipc/register', () => ({ registerIpc: (handlers: IpcAssemblyProbe) => { captured.handlers = handlers } }))
vi.mock('../../../src/main/ipc/topic-isolation', () => ({
  registerTopicHistoryIsolationIpc: (input: IsolationIpcInput) => { captured.isolation = input },
  sendTopicHistoryEvicted: () => { captured.evictedSend() }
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
vi.mock('../../../src/main/windows/main-window', () => ({ createMainWindow: () => ({ on: () => {}, webContents: { on: () => {} } }), setQuitDirty: () => {}, setLineagePending: () => {}, reportQuitFlushResult: () => {}, controlWindow: () => {}, bindWindowStateEvents: () => {}, installQuitCloseInterception: () => {}, getLineagePending: () => false }))

import { bootstrap } from '../../../src/main/bootstrap'

let root: string
let context: Awaited<ReturnType<typeof bootstrap>> | undefined
function app() { return { isPackaged: false, getPath: () => root, setPath: () => {}, getAppPath: () => root } as unknown as App }

/** 合法课题目录（workspaces/<id>/＋meta.json——listWorkspaceIds 目录序单源）。 */
function makeWorkspace(id: string): void {
  mkdirSync(join(root, 'workspaces', id), { recursive: true })
  writeFileSync(join(root, 'workspaces', id, 'meta.json'), JSON.stringify({ name: id, createdAt: '' }))
}

beforeEach(() => {
  root = join(mkdtempSync(join(tmpdir(), 'w7-regular-assembly-')), 'profile')
  captured.handlers = null
  captured.isolation = null
  captured.footprintRepo.mockClear()
  captured.deletePort.mockClear()
  captured.scopeBoundary.mockClear()
  captured.coordinator.mockClear()
  captured.evictedSend.mockClear()
  isolationBuild.value = false
  vi.stubEnv('SYNAPSE_USER_DATA', root)
})

afterEach(() => {
  context?.shutdown()
  context = undefined
  vi.unstubAllEnvs()
  isolationBuild.value = false
  rmSync(join(root, '..'), { recursive: true, force: true })
})

it('常规构建（隔离宏 false）：默认完整装配——宏不再构成门', async () => {
  context = await bootstrap(app())
  expect(captured.coordinator).toHaveBeenCalledTimes(1)
  expect(captured.footprintRepo).toHaveBeenCalledTimes(1)
  expect(captured.deletePort).toHaveBeenCalledTimes(1)
  expect(captured.scopeBoundary).toHaveBeenCalledTimes(1)
  expect(captured.isolation).not.toBeNull()
  expect(captured.isolation!.generation()).toBe('gen:default:1')
  // 装配只接线 evicted 出口；不触发真实发送（零 eviction 事件）
  expect(captured.evictedSend).not.toHaveBeenCalled()
})

it('每库必建删除端口：课题 switch 后足迹 repo/端口各建第二次；协调器单例不重建', async () => {
  makeWorkspace('alpha')
  makeWorkspace('beta')
  context = await bootstrap(app())
  // 目录序首课题=alpha（首代绑定 alpha 库——首装已建第一次端口）
  expect(captured.isolation!.generation()).toBe('gen:alpha:1')
  expect(captured.footprintRepo).toHaveBeenCalledTimes(1)
  expect(captured.deletePort).toHaveBeenCalledTimes(1)
  const isolation = captured.isolation!
  await captured.handlers!.workspaces.switch({ id: 'beta' })
  // 每库必建：switch 装新库=足迹 repo/端口第二次创建；换代不重建协调器
  expect(captured.footprintRepo).toHaveBeenCalledTimes(2)
  expect(captured.deletePort).toHaveBeenCalledTimes(2)
  expect(captured.coordinator).toHaveBeenCalledTimes(1)
  expect(isolation.generation()).toBe('gen:beta:2')
})
