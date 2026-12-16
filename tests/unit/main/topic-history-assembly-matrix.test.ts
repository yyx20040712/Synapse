// @vitest-environment node
/**
 * W12-E1② main 组合根装配矩阵（唯一装配矩阵——计划 §3 E1②.4）。
 *
 * 装配体=src/main/composition/topic-history-assembly.ts：W12-E1② 起无条件装配
 * （SYNAPSE_USER_DATA 有/无/空、packaged 真/假、构建宏、rollout 档位均不再构成
 * 门）——删除足迹端口每库必建、首装必建首代、异课题成功才换代、窗口前必注册
 * IPC、异常向上抛；W3 专口删除后全格无专口。
 * rollout=main 单次解析（bootstrap 唯一档断言）：缺省/显式 lineage 无诊断；
 * off/reader/非法=普通非法输入→lineage＋统一诊断；library-basic/all=超档→
 * lineage＋诊断（无专用兼容分支）。解析结果不再传窗口：load.undoRollout 恒缺席
 * （E2.1 删业务 isolationHistoryEnabled/undoRollout 链；本格锁 E1② 终态）。
 * dev URL/loadFile 双支在 tests/unit/windows/main-window-undo-rollout.test.ts；
 * preload 确切方法/缺席方法在 tests/contracts/preload-isolation-surface.test.ts。
 * [W12-E1 回炉 F4] 装配维度×rollout 档位=36 格全矩阵（it.each 表驱动）。
 * [W12-E1 回炉 F5] expectFullAssembly 锁协调器输入 domainAdapters 键恰为
 * reader+lineage 且两 adapter 均已创建（删任一域变异取红）。
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { App } from 'electron'
import type { IpcAssemblyProbe } from '../../../src/main/bootstrap'
import type { MainWindowLoad } from '../../../src/main/windows/main-window'
import type { registerTopicHistoryIsolationIpc } from '../../../src/main/ipc/topic-isolation'
import type * as UndoRolloutModule from '../../../src/shared/undo-rollout'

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

// 唯一档断言负格的解析桩（null=走真实解析器；非 null=替身解析结果）。
const rolloutStub = vi.hoisted(() => ({ parse: null as null | { rollout: string; diagnostic: string | null } }))

vi.mock('../../../src/shared/undo-rollout', async (importOriginal) => {
  const actual = await importOriginal<typeof UndoRolloutModule>()
  return {
    ...actual,
    parseUndoRollout: (value: string | undefined, max?: string) =>
      rolloutStub.parse !== null
        ? { rollout: rolloutStub.parse.rollout, diagnostic: rolloutStub.parse.diagnostic }
        : actual.parseUndoRollout(value, max as never)
  }
})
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
  // 父目录=私有临时根（override 未设格走 migrateLegacyUserData——派生路径须留在
  // 私有根内，不污染系统 /tmp）
  root = join(mkdtempSync(join(tmpdir(), 'w12-assembly-')), 'profile')
  captured.handlers = null
  captured.isolation = null
  captured.footprintRepo.mockClear()
  captured.deletePort.mockClear()
  captured.scopeBoundary.mockClear()
  captured.coordinator.mockClear()
  captured.load = null
  rolloutStub.parse = null
  vi.stubEnv('SYNAPSE_USER_DATA', root)
})

afterEach(() => {
  context?.shutdown()
  context = undefined
  vi.unstubAllEnvs()
  rmSync(join(root, '..'), { recursive: true, force: true })
})

/** 全格公共断言：无条件完整装配＋首代＋窗口不收业务字段（enabled/undoRollout 退役）。 */
function expectFullAssembly(): void {
  expect(captured.coordinator).toHaveBeenCalledTimes(1)
  expect(captured.footprintRepo).toHaveBeenCalledTimes(1)
  expect(captured.deletePort).toHaveBeenCalledTimes(1)
  expect(captured.scopeBoundary).toHaveBeenCalledTimes(1)
  expect(captured.isolation).not.toBeNull()
  // 首代=协调器 newSession（首装 workspace——空目录=legacy-fresh，id=default）
  expect(captured.isolation!.generation()).toBe('gen:default:1')
  expect(captured.handlers).not.toBeNull()
  // W12-E2 02a：enabled/undoRollout 两业务字段自 MainWindowLoad 删除——先断实际
  // 捕获 load 非空（防可选链在 load=null 假绿），再对两字段读值缺席并断非自有
  // （删字段后旧码回填也红；以测试局部记录读取，不给产品补可选键）
  expect(captured.load).not.toBeNull()
  const loadRecord = captured.load as unknown as Record<string, unknown>
  expect(loadRecord.isolationHistoryEnabled).toBeUndefined()
  expect(Object.prototype.hasOwnProperty.call(loadRecord, 'isolationHistoryEnabled')).toBe(false)
  expect(loadRecord.undoRollout).toBeUndefined()
  expect(Object.prototype.hasOwnProperty.call(loadRecord, 'undoRollout')).toBe(false)
  // [W12-E1 回炉 F5] 完整装配锁两域 adapter：键恰为 reader+lineage（删任一域=
  // 静默残缺装配——删 lineage adapter 变异在此取红），且两值均为已创建的
  // adapter（admit/execute 分派面在场，非占位空对象）
  const coordinatorInput = captured.coordinator.mock.calls[0]?.[0] as
    | { domainAdapters?: Map<string, unknown> }
    | undefined
  const adapters = coordinatorInput?.domainAdapters
  expect(adapters, '协调器输入缺 domainAdapters').toBeInstanceOf(Map)
  expect([...adapters!.keys()].sort()).toEqual(['lineage', 'reader'])
  for (const adapter of adapters!.values()) {
    expect(typeof (adapter as { admit?: unknown }).admit).toBe('function')
    expect(typeof (adapter as { execute?: unknown }).execute).toBe('function')
  }
}

/**
 * [W12-E1 回炉 F4] 三维全矩阵 3×2×6=36 格（计划 E1②.4——override 有/无/空 ×
 * packaged 真/假 × rollout 缺省/lineage/off/reader/非法/超档；原 9 格升级为
 * 表驱动全覆盖）。每格=完整装配断言（expectFullAssembly，含 F5 两域 adapter
 * 断言与 undoRollout 不传窗）＋诊断行为（次数＋统一诊断内容）。装配维度不再
 * 构成门（W12-E1② 删四条件门），故全部 36 格都须完整装配。
 */
interface AssemblyMatrixCell {
  title: string
  override: 'set' | 'unset' | 'empty'
  packaged: boolean
  rollout: string | undefined
  diagnostic: number
}

const ROLLOUT_COLUMNS: Array<{ rollout: string | undefined; diagnostic: number; label: string }> = [
  { rollout: undefined, diagnostic: 0, label: '缺省' },
  { rollout: 'lineage', diagnostic: 0, label: '显式lineage' },
  { rollout: 'off', diagnostic: 1, label: 'off非法' },
  { rollout: 'reader', diagnostic: 1, label: 'reader非法' },
  { rollout: 'sometimes', diagnostic: 1, label: '非法值' },
  { rollout: 'all', diagnostic: 1, label: '超档' }
]
const OVERRIDE_COLUMNS: Array<{ override: AssemblyMatrixCell['override']; label: string }> = [
  { override: 'set', label: 'override非空' },
  { override: 'unset', label: 'override未设' },
  { override: 'empty', label: 'override空串' }
]

const ASSEMBLY_MATRIX: AssemblyMatrixCell[] = OVERRIDE_COLUMNS.flatMap(({ override, label: overrideLabel }) =>
  [false, true].flatMap((packaged) =>
    ROLLOUT_COLUMNS.map(({ rollout, diagnostic, label: rolloutLabel }) => ({
      title: `${overrideLabel}×packaged=${packaged}×rollout=${rolloutLabel}：完整装配＋${diagnostic}诊断`,
      override,
      packaged,
      rollout,
      diagnostic
    }))
  )
)

it.each(ASSEMBLY_MATRIX)('$title', async (cell) => {
  if (cell.override === 'empty') vi.stubEnv('SYNAPSE_USER_DATA', '')
  if (cell.override === 'unset') vi.unstubAllEnvs()
  if (cell.rollout !== undefined) vi.stubEnv('SYNAPSE_UNDO_ROLLOUT', cell.rollout)
  // 打包形态 process.resourcesPath 由 Electron 提供——node 环境桩为测试根内目录
  const processView = process as unknown as { resourcesPath?: string }
  if (cell.packaged) processView.resourcesPath = join(root, 'resources')
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  let diagnosticLines: string[] = []
  try {
    context = await bootstrap(app(cell.packaged))
    expectFullAssembly()
    diagnosticLines = warn.mock.calls.map((call) => String(call[0])) // mockRestore 会清调用史——先取
  } finally {
    warn.mockRestore()
    if (cell.packaged) delete processView.resourcesPath
  }
  expect(diagnosticLines).toHaveLength(cell.diagnostic)
  if (cell.diagnostic > 0) expect(diagnosticLines.join('\n')).toContain('回退 lineage')
})

/** 合法课题目录（workspaces/<id>/＋meta.json——listWorkspaceIds 目录序单源）。 */
function makeWorkspace(id: string): void {
  mkdirSync(join(root, 'workspaces', id), { recursive: true })
  writeFileSync(join(root, 'workspaces', id, 'meta.json'), JSON.stringify({ name: id, createdAt: '' }))
}

it('异课题 switch 成功才换代（窗口前 IPC 已注册——换代经同一名单可见）', async () => {
  makeWorkspace('alpha')
  makeWorkspace('beta')
  context = await bootstrap(app())
  const isolation = captured.isolation!
  expect(isolation.generation()).toBe('gen:alpha:1')
  await captured.handlers!.workspaces.switch({ id: 'beta' })
  expect(isolation.generation()).toBe('gen:beta:2')
})

it('唯一档断言：解析档≠唯一交付档=启动失败向上抛（不带病运行）', async () => {
  rolloutStub.parse = { rollout: 'library-basic', diagnostic: null }
  await expect(bootstrap(app())).rejects.toThrow(/唯一交付档/)
  rolloutStub.parse = null
})
