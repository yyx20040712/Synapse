// @vitest-environment jsdom
/**
 * [T6.4 先验证替代入口] 图页真实入口发出的定稿信封。三处入口——图主钮点击、图页
 * Ctrl+S（编辑框外）、悬浮笔记编辑框内 Ctrl+S——经真实 LineagePage、真实定稿协调器、
 * 真实课题历史协调器与 SQLite；本件不直调定稿、不 mock 定稿、不伪造发送内容，只在
 * 窗口桥 submit 外包一层透传，按发出序登记每个实际信封。
 * 每行记录：代、请求号、请求键集、实际 unit.command／direction／实际 finalize.kind
 * （读实际值，不按字段在场替命令命名）、顶层来源、目标、按实际位置分记的预期版本
 * （逆向在请求顶层，定稿在 finalize 内）；发出刻（协调器执行前）的真实版本、双侧
 * 命令与悬浮笔记原行正文；按代和号关联的真实回执。
 * 对照=独立已核的原范围：课题取夹具会话课题、代取真实协调器当前代、夹取经真实
 * resolve 回执核实的夹具夹、序号取桥种子——均不发源于被测定稿请求。历史非空由
 * 真实用户菜单建笔记得到；同一观察口读到正向命令的来源，证明观察口能读到来源。
 * 先核定稿动作与原范围，另核名称、执行中暂停编辑和手动重选。
 */
import { act } from 'react'
import { fireLineageNoteIdleCommit } from '../../../src/renderer/features/lineage/lineage-note-draft'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  api as graphApi, dbNote, dbNoteRows, FOLDER, FOLDER_B, runKeyboard, setupEdgeScope, show, snap,
  holdMain, releaseMain, storeNotes, teardownEdgeScope
} from './w9-edge-scope-fixture'
import { makeApiStub, stubApiEvents } from '../../utils/api-client-mock'
import { bindFolderWorkBridge, bindPickerHostBridge, verifyPickerHostFolder } from './lineage-picker-host'
import { cancelFolderNavigation, requestFolderNavigation } from '../../../src/renderer/app/folder-navigation'
import {
  resetTopicFinalizeCoordinatorForTests, topicFinalizeBusy
} from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import {
  getTopicFinalizeView, resetTopicFinalizeViewForTests
} from '../../../src/renderer/app/topic-finalize/result-store'
import { useLibraryStore } from '../../../src/renderer/features/library/library.store'
import { LineagePage } from '../../../src/renderer/features/lineage/LineagePage'
import { useLineageStore } from '../../../src/renderer/features/lineage/lineage.store'
import { useLineageViewStore } from '../../../src/renderer/features/lineage/lineage-view.store'
import { folderContextSchema, type FolderContext } from '../../../src/shared/history/folder-context'

const folders = [FOLDER, FOLDER_B].map((id, position) => ({ id, name: `图${position}`, position, paperCount: 0 }))
makeApiStub({ folders: { list: vi.fn(async () => ({ ok: true, data: folders })) } })
stubApiEvents({ onFoldersChanged: vi.fn(() => () => undefined) })

/** 发出刻（协调器执行前）的真实状态：版本、双侧命令、悬浮笔记原行正文。 */
type HistoryNow = { version: number; past: string[]; future: string[]; rows: string[] }
/** 窗口桥上实际发出的一份信封及其回执——标量投影，不是跨进程契约类型。预期版本
 *  按实际位置分记：逆向命令在请求顶层（requestVersion），定稿命令在 finalize 内
 *  （finalizeVersion）。 */
type SentRow = {
  generation: unknown
  requestId: unknown
  keys: string[]
  command: string | null
  direction: string | null
  kind: string | null
  source: unknown
  target: unknown
  requestVersion: number | null
  finalizeVersion: number | null
  atSend: HistoryNow
  receipt: { generation: unknown; requestId: unknown; status: string | null }
}

let root: Root | null = null
let host: HTMLDivElement | null = null
let id = ''
let sent: SentRow[] = []
let GEN = ''
let SCOPE: FolderContext

const asRecord = (value: unknown): Record<string, unknown> =>
  (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {})
const asText = (value: unknown): string | null => (typeof value === 'string' ? value : null)
const asNumber = (value: unknown): number | null => (typeof value === 'number' ? value : null)

function historyNow(): HistoryNow {
  const current = snap()
  return {
    version: current.version,
    past: current.past.map((unit) => unit.command),
    future: current.future.map((unit) => unit.command),
    rows: dbNoteRows().map((row) => row.content)
  }
}

function sentRow(raw: unknown): SentRow {
  const envelope = asRecord(raw)
  const request = asRecord(envelope.request)
  const finalize = asRecord(request.finalize)
  const unit = asRecord(request.unit)
  return {
    generation: envelope.generation,
    requestId: request.requestId,
    keys: Object.keys(request).sort(),
    command: asText(unit.command),
    direction: asText(request.direction),
    kind: asText(finalize.kind),
    source: request.source ?? null,
    target: finalize.target ?? null,
    requestVersion: asNumber(request.expectedHistoryVersion),
    finalizeVersion: asNumber(finalize.expectedHistoryVersion),
    atSend: historyNow(),
    receipt: { generation: null, requestId: null, status: null }
  }
}

function receiptOf(response: unknown): SentRow['receipt'] {
  const data = asRecord(asRecord(response).data)
  return { generation: data.generation, requestId: data.requestId, status: asText(data.status) }
}

/** 透传包装：记录实际发出的信封与回执，原样交给夹具桥（真实协调器）。 */
function recordSubmits(): SentRow[] {
  const rows: SentRow[] = []
  const bridge = window.apiHistoryIsolation
  if (bridge === undefined) throw new Error('课题历史隔离桥未装配')
  const send = bridge.submit.bind(bridge)
  bridge.submit = async (raw: unknown) => {
    const row = sentRow(raw)
    rows.push(row)
    const response = await send(raw as Parameters<typeof send>[0])
    row.receipt = receiptOf(response)
    return response
  }
  return rows
}

/** 有界轮转等待（每轮一次宏任务边界）；到期未落定=带说明的断言失败，不留悬空等待。 */
async function settleUntil(done: () => boolean, label: string): Promise<void> {
  for (let turn = 0; turn < 200 && !done(); turn += 1) {
    await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 0)) })
  }
  expect(done(), label).toBe(true)
}

async function settleFinalize(): Promise<void> {
  await settleUntil(() => !topicFinalizeBusy(), '定稿单飞在有界轮转内结束')
  await act(async () => { await Promise.resolve() })
}

const editor = (): HTMLTextAreaElement | null => host?.querySelector<HTMLTextAreaElement>('.tl-note-input') ?? null
const saveButton = (): HTMLButtonElement => host!.querySelector<HTMLButtonElement>('[data-testid="lineage-save-btn"]')!

function input(value: string): void {
  const ta = editor()
  if (ta === null) throw new Error('悬浮笔记编辑框未在场')
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, value)
    ta.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

/** 输入后真实失焦：正文成编辑单元经课题链落库（空正文回收不在此用）。 */
async function commitByBlur(value: string): Promise<void> {
  input(value)
  const ta = editor()
  if (ta === null) throw new Error('悬浮笔记编辑框未在场')
  await act(async () => { ta.focus() })
  await act(async () => { ta.blur() })
}

function ctrlS(target: HTMLElement): void {
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true }))
  })
}

/** 活动图的 IO 判据与定稿收口复核同口径：待写队列为空且无在途写。 */
const ioSettled = (): boolean => {
  const state = useLineageStore.getState()
  return state.queue.length === 0 && state.inflight === null
}

const committed = (requestId: number): SentRow['receipt'] => ({ generation: GEN, requestId, status: 'committed' })

/** 对照行：保留的非定稿命令（同一观察口读到顶层来源）。 */
const forwardRow = (requestId: number, command: string, atSend: HistoryNow): SentRow => ({
  generation: GEN, requestId, keys: ['originInstance', 'requestId', 'source', 'unit'],
  command, direction: null, kind: null, source: SCOPE, target: null, requestVersion: null, finalizeVersion: null,
  atSend, receipt: committed(requestId)
})

/** 对照行：逆向命令的预期版本在请求顶层。 */
const undoRow = (requestId: number, atSend: HistoryNow): SentRow => ({
  generation: GEN, requestId, keys: ['direction', 'expectedHistoryVersion', 'expectedUnitId', 'originInstance', 'requestId', 'source'],
  command: null, direction: 'undo', kind: null, source: SCOPE, target: null, requestVersion: atSend.version, finalizeVersion: null,
  atSend, receipt: committed(requestId)
})

/** 目标行：新定稿命令带已核原范围、不带目标，预期版本=发出刻的真实版本。 */
const finalizeRow = (requestId: number, atSend: HistoryNow): SentRow => ({
  generation: GEN, requestId, keys: ['finalize', 'requestId', 'source'],
  command: null, direction: null, kind: 'finalize-folder', source: SCOPE, target: null,
  requestVersion: null, finalizeVersion: atSend.version, atSend, receipt: committed(requestId)
})

const observed = (entered: boolean) => ({ entered, sends: sent, after: historyNow(), result: getTopicFinalizeView().kind })

const ADDED = { version: 1, past: ['floating-note-add'], future: [], rows: [''] }
const EDITED = (text: string): HistoryNow => ({ version: 2, past: ['floating-note-add', 'floating-note-edit'], future: [], rows: [text] })

beforeEach(async () => {
  await setupEdgeScope()
  GEN = snap().currentGeneration
  SCOPE = folderContextSchema.parse({ workspaceId: 'default', generation: GEN, folderId: FOLDER, folderEpoch: 0 })
  sent = recordSubmits()
  show()
  graphApi.lineage.graph.mockResolvedValue({ ok: true, data: {
    nodes: [], edges: [], floatingNotes: [], paperMetrics: {}, pubNos: {}, tagNames: {}, lineTypeNames: []
  } })
  bindPickerHostBridge({ folders: [FOLDER, FOLDER_B], folderId: FOLDER, generation: GEN })
  await verifyPickerHostFolder(FOLDER)
  resetTopicFinalizeCoordinatorForTests()
  resetTopicFinalizeViewForTests()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    useLineageViewStore.setState({ mode: 'edit', tool: 'select', navCollapsed: false })
    root?.render(<LineagePage />)
  })
  await act(async () => {
    host!.querySelector<HTMLElement>('.tl-content')!.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 700, clientY: 600 })
    )
  })
  await act(async () => {
    document.querySelector<HTMLButtonElement>('[data-testid="note-anchor-menu"] [role="menuitem"]')!.click()
  })
  id = storeNotes().at(-1)!.id
  await settleUntil(() => sent.length === 1 && sent[0]?.receipt.status !== null && snap().past.length === 1, '建笔记命令落库并入栈')
  // 已核原范围只经真实 resolve 回执安装，且与独立对照一致
  expect(useLibraryStore.getState().ctx).toEqual(SCOPE)
  // 历史非空的前提＋对照行：同一观察口读到正向命令的来源
  expect(sent).toEqual([forwardRow(1, 'floating-note-add', { version: 0, past: [], future: [], rows: [] })])
  expect(historyNow()).toEqual(ADDED)
  expect(editor()?.value).toBe('')
})

afterEach(async () => {
  cancelFolderNavigation()
  await act(async () => { root?.unmount() })
  host?.remove()
  root = null
  host = null
  resetTopicFinalizeCoordinatorForTests()
  resetTopicFinalizeViewForTests()
  teardownEdgeScope()
})

describe('T6.4 替代入口：图页真实入口发出的定稿信封（真实主钮／图页 Ctrl+S）', () => {
  it('图主钮点击：发出的定稿信封=新命令+已核原范围，恰一次触达，清双侧不清原行', async () => {
    await commitByBlur('甲')
    act(() => { saveButton().click() })
    const entered = topicFinalizeBusy()
    await settleFinalize()
    expect(observed(entered)).toEqual({
      entered: true,
      sends: [
        forwardRow(1, 'floating-note-add', { version: 0, past: [], future: [], rows: [] }),
        forwardRow(2, 'floating-note-edit', ADDED),
        finalizeRow(3, EDITED('甲'))
      ],
      after: { version: 3, past: [], future: [], rows: ['甲'] },
      result: 'success'
    })
  })

  it('图页 Ctrl+S（编辑框外）：past 与 future 均非空时发出的定稿信封=新命令+已核原范围，清双侧不清原行', async () => {
    await commitByBlur('甲')
    await settleUntil(() => dbNote(id)?.content === '甲' && sent.length === 2 && sent[1]?.receipt.status !== null && ioSettled(), '编辑单元落库并收口')
    await act(async () => { expect(await runKeyboard('undo')).toBe(true) })
    await settleUntil(() => sent.find((row) => row.direction === 'undo')?.receipt.status !== null, '逆向回执落定')
    ctrlS(host!.querySelector<HTMLElement>('.tl-content')!)
    const entered = topicFinalizeBusy()
    await settleFinalize()
    expect(observed(entered)).toEqual({
      entered: true,
      sends: [
        forwardRow(1, 'floating-note-add', { version: 0, past: [], future: [], rows: [] }),
        forwardRow(2, 'floating-note-edit', ADDED),
        undoRow(3, EDITED('甲')),
        finalizeRow(4, { version: 3, past: ['floating-note-add'], future: ['floating-note-edit'], rows: [''] })
      ],
      after: { version: 4, past: [], future: [], rows: [''] },
      result: 'success'
    })
  })

  it('悬浮笔记编辑框内 Ctrl+S：草稿先收口，发出的定稿信封=新命令+已核原范围，正文原样保留', async () => {
    input('续写')
    const ta = editor()
    if (ta === null) throw new Error('悬浮笔记编辑框未在场')
    await act(async () => { ta.focus() })
    expect(document.activeElement === ta).toBe(true)
    ctrlS(ta)
    const entered = topicFinalizeBusy()
    await settleFinalize()
    expect(observed(entered)).toEqual({
      entered: true,
      sends: [
        forwardRow(1, 'floating-note-add', { version: 0, past: [], future: [], rows: [] }),
        forwardRow(2, 'floating-note-edit', ADDED),
        finalizeRow(3, EDITED('续写'))
      ],
      after: { version: 3, past: [], future: [], rows: ['续写'] },
      result: 'success'
    })
  })
})

it('主钮说明只结束当前夹，成功后不续切，用户手动重选才进入', async () => {
  await commitByBlur('手动重选')
  await settleUntil(() => sent[1]?.receipt.status === 'committed', '失焦提交已落库')
  bindFolderWorkBridge({ hasHistory: true })
  const select = () => requestFolderNavigation({ kind: 'row', targetFolderId: FOLDER_B })
  await act(async () => { expect(await select()).toBe('blocked') })
  expect(sent.length).toBe(2)
  const button = saveButton()
  const name = button.getAttribute('title')
  const label = button.querySelector('.sr-only')?.textContent
  const description = document.getElementById(button.getAttribute('aria-describedby')!)?.textContent
  act(() => button.click())
  await settleFinalize()
  expect([name, label, description, host?.querySelector('[data-testid="lineage-finalize-result"]')?.textContent,
    useLibraryStore.getState().ctx?.folderId, sent.length, dbNote(id)?.content]).toEqual([
    '定稿当前文件夹', '定稿当前文件夹', '定稿成功后清空当前文件夹的撤销和重做',
    '当前文件夹已定稿（撤销和重做已清空）', FOLDER, 3, '手动重选'
  ])
  bindFolderWorkBridge()
  await act(async () => { expect(await select()).toBe('entered') })
  expect([useLibraryStore.getState().ctx?.folderId, sent.length]).toEqual([FOLDER_B, 3])
})

it('自动保存已接收时可发起定稿，执行中拒绝新输入，放行后原写只提交一次', async () => {
  input('已接收')
  const ta = editor()!
  const canEdit = () => editor() === ta && !ta.readOnly && !ta.disabled && !ta.closest('[inert]') &&
    ta.dispatchEvent(new InputEvent('beforeinput', { data: '新', inputType: 'insertText', bubbles: true, cancelable: true }))
  expect(canEdit()).toBe(true)
  holdMain()
  let during
  try {
    await act(async () => { expect(fireLineageNoteIdleCommit()).toBe(true) })
    await settleUntil(() => sent.length === 2, '原写已提交到桥')
    ctrlS(ta)
    await act(async () => { await Promise.resolve() })
    during = { busy: topicFinalizeBusy(), editable: canEdit(), count: sent.length, text: dbNote(id)?.content }
  } finally {
    await act(async () => { releaseMain() })
    await settleFinalize()
  }
  expect(during).toEqual({ busy: true, editable: false, count: 2, text: '' })
  expect(sent.slice(1)).toEqual([forwardRow(2, 'floating-note-edit', ADDED), finalizeRow(3, EDITED('已接收'))])
  expect([dbNote(id)?.content, snap().version, snap().past.length, snap().future.length]).toEqual(['已接收', 3, 0, 0])
})
