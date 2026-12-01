/**
 * [F-UNDOHIST-02 W7 返工 F9] main 侧组合根零装配断言（沿 w2-rework-bootstrap
 * 产物级证据形态——renderer mock 升级为 bootstrap 装配 spy）。常规根（隔离位
 * false）与隔离构建显式 off 两形态下：删除足迹 repo 零实例化零 prepare、
 * historyDelete 端口零创建、隔离协调器/scope-boundary 服务零装配、隔离 IPC
 * 零注册、evicted 单向发送口零接线。
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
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
    throw new Error('常规根不得创建隔离协调器（装配即失败——零实例化硬证据）')
  }
}))
vi.mock('../../../src/main/protocol/app-file.protocol', () => ({ registerAppFileProtocol: () => {} }))
vi.mock('../../../src/main/security/csp', () => ({ applyCsp: () => {} }))
vi.mock('../../../src/main/windows/main-window', () => ({ createMainWindow: () => ({ on: () => {}, webContents: { on: () => {} } }), setQuitDirty: () => {}, setLineagePending: () => {}, reportQuitFlushResult: () => {}, controlWindow: () => {}, bindWindowStateEvents: () => {}, installQuitCloseInterception: () => {}, getLineagePending: () => false }))

import { bootstrap } from '../../../src/main/bootstrap'

let root: string
let context: Awaited<ReturnType<typeof bootstrap>> | undefined
function app() { return { isPackaged: false, getPath: () => root, setPath: () => {}, getAppPath: () => root } as unknown as App }

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'w7-regular-assembly-'))
  captured.handlers = null
  captured.isolation = null
  captured.footprintRepo.mockClear()
  captured.deletePort.mockClear()
  captured.scopeBoundary.mockClear()
  captured.coordinator.mockClear()
  captured.evictedSend.mockClear()
  vi.stubEnv('SYNAPSE_USER_DATA', root)
})

afterEach(() => {
  context?.shutdown()
  context = undefined
  vi.unstubAllEnvs()
  isolationBuild.value = false
  rmSync(root, { recursive: true, force: true })
})

it('常规根（隔离位 false）：足迹 repo/删除端口/边界服务/协调器/隔离 IPC 全零装配', async () => {
  isolationBuild.value = false
  context = await bootstrap(app())
  expect(captured.footprintRepo).not.toHaveBeenCalled()
  expect(captured.deletePort).not.toHaveBeenCalled()
  expect(captured.scopeBoundary).not.toHaveBeenCalled()
  expect(captured.coordinator).not.toHaveBeenCalled()
  expect(captured.isolation).toBeNull()
  // 删除域接线面（services 注入）：隔离档端口缺席=常规根零删除历史接线
  expect(captured.evictedSend).not.toHaveBeenCalled()
})

it('隔离构建显式 off（rollout=off）：装配面同样全零', async () => {
  isolationBuild.value = true
  vi.stubEnv('SYNAPSE_UNDO_ROLLOUT', 'off')
  context = await bootstrap(app())
  expect(captured.footprintRepo).not.toHaveBeenCalled()
  expect(captured.deletePort).not.toHaveBeenCalled()
  expect(captured.scopeBoundary).not.toHaveBeenCalled()
  expect(captured.coordinator).not.toHaveBeenCalled()
  expect(captured.isolation).toBeNull()
})
