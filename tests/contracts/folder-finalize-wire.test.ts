/**
 * [T6.4 先验证替代入口] 定稿命令换成 finalize-folder 后，submit 与 cancel 两条通道
 * 的线上联合：同一批信封分别经共享解析、真实 preload 暴露方法、真实主端注册的
 * handler 逐层核对。仅含来源的合法新信封须原样到达下一层恰
 * 一次；完整旧无来源定稿、旧命令加来源、新命令缺来源、嵌套错位、额外字段、切夹
 * 序号错形与任何导航目标一律不得触达下一层。保留的合法非定稿信封作对照：同一观察口放
 * 行它，拒绝才归因于定稿成员。被测三层全取真实模块，只把 electron 外界与主端最末
 * 协调器换成观察桩（主端清史另有独立反例）。原件只作独立预期，发出的一律是深拷贝；
 * 每层先采完全部实际值，再对小对象断言。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ZodError } from 'zod'
import type { Result } from '../../src/shared/app-error'
import { folderWorkRequestSchema } from '../../src/shared/history/folder-context'
import {
  topicHistoryCancelReqSchema,
  topicHistorySubmitReqSchema
} from '../../src/shared/history/topic-isolation-surface'
import { registerTopicHistoryIsolationIpc } from '../../src/main/ipc/topic-isolation'
import '../../src/preload/index'
import { fixtureSource } from '../utils/history-folder-fixture'

const electron = vi.hoisted(() => {
  const exposed = new Map<string, unknown>()
  const handlers = new Map<string, unknown>()
  return {
    exposed,
    handlers,
    invoke: vi.fn<(channel: string, req: unknown) => Promise<unknown>>(),
    handle: vi.fn((channel: string, handler: unknown) => {
      handlers.set(channel, handler)
    })
  }
})

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: (key: string, value: unknown): void => {
      electron.exposed.set(key, value)
    }
  },
  ipcRenderer: { invoke: electron.invoke },
  ipcMain: { handle: electron.handle },
  webUtils: { getPathForFile: () => '' }
}))

/** 主端最末协调器观察桩：只记触达与回包，不做定稿结算。 */
const coordinator = {
  submit: vi.fn(async (generation: string, _request: unknown) => ({
    generation, requestId: 1, status: 'committed' as const,
    currentGeneration: generation, currentVersion: 1
  })),
  cancelRequest: vi.fn((generation: string, _request: unknown) => ({
    generation, requestId: 1, status: 'cancelled' as const, reason: 'before-arrival',
    currentGeneration: generation, currentVersion: 0
  })),
  newSession: () => ({ workspaceId: 'ws-1', sessionGeneration: 'gen-2' }),
  getSnapshot: () => ({
    status: 'active' as const, generation: 'gen-2', version: 0, past: [], future: [],
    currentGeneration: 'gen-2', currentVersion: 0
  }),
  getAcknowledgedRequestId: () => 0,
  acknowledgeThrough: () => true
}

const GENERATION = 'gen-2'
/** 来源原件：切夹序号取 3——任何一层把来源改写成缺省值都会在对照处变红。 */
const SOURCE = fixtureSource('ws-1', GENERATION, 'folder-1', 3)

/** 合法目标取共享严格目标定义的解析结果（folderWorkRequestSchema.target），不手写目标形状。 */
const legalTarget = (target: Record<string, unknown>): Record<string, unknown> =>
  folderWorkRequestSchema.parse({ expected: SOURCE, target }).target as Record<string, unknown>

const TARGET_PAPER = legalTarget({ targetFolderId: 'folder-2', paperId: 'paper-1' })
const TARGET_FOLDER = legalTarget({ targetFolderId: 'folder-2' })

const newFinalize = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  kind: 'finalize-folder', expectedHistoryVersion: 4, ...over
})
const carried = (finalize: Record<string, unknown>, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  requestId: 5, source: SOURCE, finalize, ...over
})
const epoch = (folderEpoch: unknown): Record<string, unknown> => ({ ...SOURCE, folderEpoch })

/** 信封格：原件只作逐字段对照的独立预期，发给被测端的是深拷贝。 */
const CELLS: readonly (readonly [string, Record<string, unknown>])[] = [
  // 只允许显式定稿，导航目标即使合法也不属于定稿。
  ['newExplicit', carried(newFinalize())],
  ['newTargetPaper', carried(newFinalize({ target: TARGET_PAPER }))],
  ['newTargetFolder', carried(newFinalize({ target: TARGET_FOLDER }))],
  ['retained', {
    requestId: 9, originInstance: 'graph-gen-1', source: SOURCE,
    unit: {
      unitId: 'unit-note-1', domain: 'lineage', scopeId: ['folder-1'], command: 'floating-note-add',
      forward: {
        kind: 'floating-note-add', workspaceId: 'ws-1', folderId: 'folder-1',
        noteId: 'fn-1', x: 0.2, y: 0.3, content: 'n'
      },
      inverse: { undo: { kind: 'pending' }, redo: { kind: 'pending' } }
    }
  }],
  // 完整旧无来源定稿：本身须在每层被拒
  ['oldNoSource', { requestId: 5, finalize: { kind: 'finalize-topic', expectedHistoryVersion: 4 } }],
  // 旧命令加来源／新命令缺来源
  ['oldKindWithSource', carried({ kind: 'finalize-topic', expectedHistoryVersion: 4 })],
  ['newKindNoSource', { requestId: 5, finalize: newFinalize() }],
  // 嵌套错位
  ['sourceInFinalize', { requestId: 5, finalize: newFinalize({ source: SOURCE }) }],
  ['targetAtTop', carried(newFinalize(), { target: TARGET_PAPER })],
  ['kindAtTop', { requestId: 5, source: SOURCE, kind: 'finalize-folder', expectedHistoryVersion: 4 }],
  ['requestIdInFinalize', { source: SOURCE, finalize: newFinalize({ requestId: 5 }) }],
  ['sourceInTarget', carried(newFinalize({ target: { ...TARGET_PAPER, source: SOURCE } }))],
  // 额外字段（含以某一篇的 originInstance 冒充来源）
  ['extraAtTop', carried(newFinalize(), { extra: 'x' })],
  ['extraInFinalize', carried(newFinalize({ extra: 'x' }))],
  ['extraInSource', carried(newFinalize(), { source: { ...SOURCE, extra: 'x' } })],
  ['originInstanceInstead', carried(newFinalize(), { originInstance: 'tab-1' })],
  // 切夹序号错形（负／小数／不安全／非数／缺省）
  ['epochNegative', carried(newFinalize(), { source: epoch(-1) })],
  ['epochFraction', carried(newFinalize(), { source: epoch(1.5) })],
  ['epochUnsafe', carried(newFinalize(), { source: epoch(2 ** 53) })],
  ['epochString', carried(newFinalize(), { source: epoch('3') })],
  ['epochMissing', carried(newFinalize(), {
    source: { workspaceId: 'ws-1', generation: GENERATION, folderId: 'folder-1' }
  })],
  ['sourceNull', carried(newFinalize(), { source: null })],
  ['workspaceEmpty', carried(newFinalize(), { source: { ...SOURCE, workspaceId: '' } })],
  // 请求号与预期版本错形（既有拒绝，随同批核对）
  ['requestIdZero', carried(newFinalize(), { requestId: 0 })],
  ['versionNegative', carried(newFinalize({ expectedHistoryVersion: -1 }))],
  ['versionFraction', carried(newFinalize({ expectedHistoryVersion: 1.5 }))]
]

const LEGAL = ['newExplicit', 'retained']
const EXPECTED_VERDICTS: Record<string, string> = Object.fromEntries(
  CELLS.map(([name]) => [name, LEGAL.includes(name) ? 'passed-once' : 'rejected'])
)

type Channel = 'submit' | 'cancel'
/** 各层按自己的校验结果判定 outcome；零触达本身不能证明拒绝。 */
type Reach = { items: unknown[]; outcome: 'accepted' | 'rejected' | 'unexpected'; code?: string }
type Observed = { verdicts: Record<string, string>; arrivals: Record<string, unknown[]> }
type Probe = (payload: unknown) => Promise<Reach>

function verdictOf({ items, outcome, code }: Reach): string {
  if (items.length === 1 && outcome === 'accepted') return 'passed-once'
  if (items.length === 0 && outcome === 'rejected') return 'rejected'
  return `非预期：${outcome}，触达 ${items.length} 次，回码 ${code ?? '无'}`
}

async function observe(probe: Probe): Promise<Observed> {
  const observed: Observed = { verdicts: {}, arrivals: {} }
  for (const [name, original] of CELLS) {
    const reach = await probe(structuredClone({ generation: GENERATION, request: original }))
    observed.verdicts[name] = verdictOf(reach)
    observed.arrivals[name] = reach.items
  }
  return observed
}

/** 共享解析层：真实 submit／cancel 入站 schema 的解析结果。 */
const schemaProbe = (channel: Channel): Probe => (payload) => {
  const parsed = channel === 'submit'
    ? topicHistorySubmitReqSchema.safeParse(payload)
    : topicHistoryCancelReqSchema.safeParse(payload)
  return Promise.resolve<Reach>(parsed.success
    ? { items: [parsed.data], outcome: 'accepted' }
    : { items: [], outcome: 'rejected' })
}

/** preload 层：只认出站解析同步抛出的校验错误，不把静默返回或通信失败当成拒绝。 */
const preloadProbe = (channel: Channel): Probe => async (payload) => {
  const bridge = electron.exposed.get('apiHistoryIsolation') as Record<string, (req: unknown) => Promise<unknown>>
  const send = bridge[channel]
  if (send === undefined) throw new Error(`preload 未暴露 ${channel}`)
  const before = electron.invoke.mock.calls.length
  let pending: Promise<unknown>
  try {
    pending = send(payload)
  } catch (error) {
    if (!(error instanceof ZodError)) throw error
    return { items: electron.invoke.mock.calls.slice(before), outcome: 'rejected' }
  }
  await pending
  return { items: electron.invoke.mock.calls.slice(before), outcome: 'accepted' }
}

/** 主端层：真实注册的 handler；观察协调器方法的触达与 INVALID_REQUEST。 */
const mainProbe = (channel: Channel): Probe => async (payload) => {
  const spy = channel === 'submit' ? coordinator.submit : coordinator.cancelRequest
  const handler = electron.handlers.get(`topic-history/${channel}`) as (event: unknown, raw: unknown) => Promise<unknown>
  const before = spy.mock.calls.length
  const result = (await handler(undefined, payload)) as Result<unknown>
  const items = spy.mock.calls.slice(before)
  if (result.ok === true) return { items, outcome: 'accepted' }
  const code = result.error.code
  const rejected = result.ok === false && code === 'INVALID_REQUEST'
  return { items, outcome: rejected ? 'rejected' : 'unexpected', code }
}

/** 下一层应收到的完整信封：预期取自独立原件，与传入件无关。 */
const expectedArrivals = (wrap: (original: Record<string, unknown>) => unknown): Record<string, unknown[]> =>
  Object.fromEntries(CELLS.map(([name, original]) => [name, LEGAL.includes(name) ? [wrap(original)] : []]))

const envelope = (original: Record<string, unknown>): unknown => ({ generation: GENERATION, request: original })

beforeEach(() => {
  electron.handlers.clear()
  electron.invoke.mockClear()
  coordinator.submit.mockClear()
  coordinator.cancelRequest.mockClear()
  registerTopicHistoryIsolationIpc({
    coordinator,
    workspaceId: () => 'ws-1',
    generation: () => GENERATION,
    scopeBoundary: () => {
      throw new Error('本件不触达 scope-boundary 通道')
    }
  })
})

describe('T6.4 替代入口：定稿信封线上联合（共享解析／真实 preload／真实主端 handler）', () => {
  it('submit·共享解析：新信封原样通过一次，完整旧无来源定稿与其余错形一律拒绝', async () => {
    const observed = await observe(schemaProbe('submit'))
    expect(observed.verdicts).toEqual(EXPECTED_VERDICTS)
    expect(observed.arrivals).toEqual(expectedArrivals(envelope))
  })

  it('cancel·共享解析：新信封原样通过一次，完整旧无来源定稿与其余错形一律拒绝', async () => {
    const observed = await observe(schemaProbe('cancel'))
    expect(observed.verdicts).toEqual(EXPECTED_VERDICTS)
    expect(observed.arrivals).toEqual(expectedArrivals(envelope))
  })

  it('submit·真实 preload 出站：合法恰一次 invoke 且原样，旧无来源与其余错形零 invoke', async () => {
    const observed = await observe(preloadProbe('submit'))
    expect(observed.verdicts).toEqual(EXPECTED_VERDICTS)
    expect(observed.arrivals).toEqual(expectedArrivals((original) => ['topic-history/submit', envelope(original)]))
  })

  it('cancel·真实 preload 出站：合法恰一次 invoke 且原样，旧无来源与其余错形零 invoke', async () => {
    const observed = await observe(preloadProbe('cancel'))
    expect(observed.verdicts).toEqual(EXPECTED_VERDICTS)
    expect(observed.arrivals).toEqual(expectedArrivals((original) => ['topic-history/cancel', envelope(original)]))
  })

  it('submit·真实主端 handler：合法恰一次到协调器且原样，旧无来源与其余错形 INVALID_REQUEST 零触达', async () => {
    const observed = await observe(mainProbe('submit'))
    expect(observed.verdicts).toEqual(EXPECTED_VERDICTS)
    expect(observed.arrivals).toEqual(expectedArrivals((original) => [GENERATION, original]))
  })

  it('cancel·真实主端 handler：合法恰一次到协调器且原样，旧无来源与其余错形 INVALID_REQUEST 零触达', async () => {
    const observed = await observe(mainProbe('cancel'))
    expect(observed.verdicts).toEqual(EXPECTED_VERDICTS)
    expect(observed.arrivals).toEqual(expectedArrivals((original) => [GENERATION, original]))
  })
})
