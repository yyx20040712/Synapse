import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { App } from 'electron'
import type { IpcAssemblyProbe } from '../../../src/main/bootstrap'
import type { MainWindowLoad } from '../../../src/main/windows/main-window'
import type { registerTopicHistoryIsolationIpc } from '../../../src/main/ipc/topic-isolation'
const captured = vi.hoisted(() => ({ handlers: null as IpcAssemblyProbe | null, isolation: null as Parameters<typeof registerTopicHistoryIsolationIpc>[0] | null, load: null as MainWindowLoad | null }))
vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] }, Menu: { setApplicationMenu: () => {} }, clipboard: {}, dialog: {}, net: { fetch: () => {} }, protocol: {}, screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1024, height: 768 } }) }, session: { defaultSession: {} }, shell: {} }))
vi.mock('../../../src/main/ipc/register', () => ({ registerIpc: (handlers: IpcAssemblyProbe) => { captured.handlers = handlers } }))
vi.mock('../../../src/main/ipc/topic-isolation', () => ({ registerTopicHistoryIsolationIpc: (input: Parameters<typeof registerTopicHistoryIsolationIpc>[0]) => { captured.isolation = input }, sendTopicHistoryEvicted: () => {} }))
vi.mock('../../../src/main/protocol/app-file.protocol', () => ({ registerAppFileProtocol: () => {} }))
vi.mock('../../../src/main/security/csp', () => ({ applyCsp: () => {} }))
vi.mock('../../../src/main/windows/main-window', () => ({ createMainWindow: (_ctor: unknown, load: MainWindowLoad) => { captured.load = load; return { on: () => {}, webContents: { on: () => {} } } }, setQuitDirty: () => {}, setLineagePending: () => {}, reportQuitFlushResult: () => {}, controlWindow: () => {}, bindWindowStateEvents: () => {}, installQuitCloseInterception: () => {}, getLineagePending: () => false }))
import { bootstrap } from '../../../src/main/bootstrap'
let root: string
let context: Awaited<ReturnType<typeof bootstrap>> | undefined
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'w2-bootstrap-')); captured.isolation = null; vi.stubEnv('SYNAPSE_USER_DATA', root) })
afterEach(() => { context?.shutdown(); context = undefined; vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true }) })
function app() { return { isPackaged: false, getPath: () => root, setPath: () => {}, getAppPath: () => root } as unknown as App }
it('空目录覆盖不注册隔离通道', async () => {
  vi.stubEnv('SYNAPSE_USER_DATA', '')
  context = await bootstrap(app())
  expect(captured.isolation).toBeNull()
})
it('同课题 default 改名目录迁移保留会话代次', async () => {
  context = await bootstrap(app())
  const before = captured.isolation!.generation()
  await captured.handlers!.workspaces.rename({ id: 'default', name: 'Renamed' })
  expect(captured.isolation!.generation()).toBe(before)
})
