// @vitest-environment jsdom
/**
 * [F-UNDOHIST-02 W6c] WorkspacesPage/ViewHost 门接线隔离档（复审条件 C3/C4——
 * 既有 workspaces-page.test.tsx 零改；隔离档新用例独立文件，真实 gate
 * （blockTopicSwitchUnlessFinalized）与 afterSwitch（clearAllMemoryHistoryForSwitch）
 * 经真实组合根链注入）。
 *
 * 锁面（计划 §4 验收 #1/#7 + C4 透传）：点异卡被拦强断言（F7——confirm/IPC/
 * reload 全零、toast 恰一次 W6a/W6c 文案、currentId 与卡选中态不变）；新建被
 * 拒不删（裁决 8——清单含新课题、无删除 IPC）；定稿后放行全链（afterSwitch
 * 清史先于 reload）；ViewHost 组合根注入验证（view='workspaces' 真实接线）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../src/shared/history/isolation-build', () => ({ HISTORY_ISOLATION_BUILD: true }))
import { makeApiStub, toastStoreSpy } from '../../utils/api-client-mock'
import { makeTab } from '../../utils/factories'

const stubApi = makeApiStub({
  workspaces: { list: vi.fn(), create: vi.fn(), rename: vi.fn(), switch: vi.fn() }
})

import { WorkspacesPage } from '../../../src/renderer/features/workspaces/WorkspacesPage'
import { ViewHost } from '../../../src/renderer/app/ViewHost'
import { useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { useReaderStore } from '../../../src/renderer/features/reader/state/reader.store'
import { resetTabLanes } from '../../../src/renderer/shared/tab-write-lane'
import {
  configureReaderHistoryBackend,
  setReaderHistoryWorkspaceId
} from '../../../src/renderer/shared/history/reader-history-backend'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { resetTopicFinalizeIntentsForTests } from '../../../src/renderer/shared/history/topic-finalize-intent-registry'
import {
  resetTopicFinalizeCoordinatorForTests,
  runTopicGlobalFinalize
} from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import {
  closeFinalizeIoWorlds,
  installCommentWriteGate,
  setupFinalizeIoWorld,
  startRealCommentWrite,
  waitForCommentWriteHeld
} from '../../utils/w11-t-finalize-io'
import { resetCommentIsolationForTests } from '../../../src/renderer/features/reader/interact/annotation-comment-isolation'
import { blockTopicSwitchUnlessFinalized } from '../../../src/renderer/app/topic-finalize/switch-gate'
import { clearAllMemoryHistoryForSwitch } from '../../../src/renderer/app/workspace-switch'
import { topicHistoryResponseSchema, topicHistorySnapshotSchema } from '../../../src/shared/history/topic-isolation-surface'

;(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const WS_A = { id: 'a', name: '课题甲', createdAt: '2026-01-01T00:00:00.000Z', paperCount: 0 }
const WS_B = { id: 'b', name: '课题乙', createdAt: '2026-01-02T00:00:00.000Z', paperCount: 0 }

const generation = 'w6-ws-page:1'
let bridgeVersion = 0

function installBridge(): void {
  bridgeVersion = 0
  const snapshotOf = (version: number) =>
    topicHistorySnapshotSchema.parse({
      status: 'active', generation, version, past: [], future: [],
      currentGeneration: generation, currentVersion: version
    })
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: 'default', acknowledgedRequestId: 0, snapshot: snapshotOf(bridgeVersion) } }),
    submit: async (req: { request: { requestId: number } }) => {
      bridgeVersion += 1
      return {
        ok: true as const,
        data: topicHistoryResponseSchema.parse({
          generation, requestId: req.request.requestId, status: 'committed', committedVersion: bridgeVersion,
          currentGeneration: generation, currentVersion: bridgeVersion
        })
      }
    },
    snapshot: async () => ({ ok: true as const, data: snapshotOf(bridgeVersion) }),
    acknowledge: async () => ({ ok: true as const, data: { ok: true } }),
    cancel: async () => ({ ok: true as const, data: { generation, requestId: 1, status: 'cancelled' as const, currentGeneration: generation, currentVersion: 0 } })
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
}

/** 真实失败凭据路径：真实批注写一次被拒（真实终态回执→dirty/收口凭据）→定稿 failed 终态（凭证不建档） */
async function finalizeFailed(): Promise<void> {
  // [W11-T 回炉 B1] 真实 coordinator＋SQLite 世界：目标行真库触发器拒一次——
  // 真实写事务中止→协调器真实终态失败回执（失败凭据→dirty/收口凭据）
  const world = setupFinalizeIoWorld()
  const target = world.seedCommentTarget('p-wsp', { instanceId: 'i1', editRevision: 0 })
  const gate = installCommentWriteGate({ rejectOnceFor: { paperId: 'p-wsp', annotationId: target.id } })
  const write = startRealCommentWrite('p-wsp', 'W6c 失败批注正文')
  const result = (await write) as { ok: boolean }
  expect(result.ok, '前提：真实写一次被拒（真实终态失败）').toBe(false)
  expect(gate.requests()).toHaveLength(1)
  // 真实协调器终态（合成回执替代=delegateRaw 缺席即红）
  expect(gate.delegateRaw()?.data).toMatchObject({ status: 'failed' })
  const outcome = await runTopicGlobalFinalize()
  expect(outcome.outcome).toBe('failed')
}

async function finalizeSuccessfully(): Promise<void> {
  useReaderStore.setState((s) => ({
    tabs: { ...s.tabs, 'p-wsp': makeTab('p-wsp', { instanceId: 'i1', editRevision: 0, unfinalized: true } as never) },
    order: [...s.order, 'p-wsp'],
    activeId: 'p-wsp'
  }))
  const outcome = await runTopicGlobalFinalize()
  expect(outcome.outcome).toBe('success')
}

let root: Root | null = null
let host: HTMLDivElement | null = null
let reloadSpy: ReturnType<typeof vi.fn>
/** reload 触发时刻的 reader order 快照（afterSwitch 先于 reload 的时序证明面） */
let readerOrderAtReload: string[] | null = null

function mount(element: JSX.Element): void {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => {
    root?.render(element)
  })
}

const flush = async (turns = 6): Promise<void> => {
  for (let i = 0; i < turns; i++) {
    await act(async () => {
      await Promise.resolve()
    })
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  stubApi.workspaces.list.mockReset()
  stubApi.workspaces.create.mockReset()
  stubApi.workspaces.rename.mockReset()
  stubApi.workspaces.switch.mockReset()
  reloadSpy = vi.fn(() => {
    readerOrderAtReload = [...useReaderStore.getState().order]
  })
  Object.defineProperty(window, 'location', { configurable: true, value: { reload: reloadSpy } })
  vi.spyOn(window, 'confirm').mockImplementation(() => true)
  resetTabLanes()
  useReaderStore.setState({ tabs: {}, order: [], activeId: null })
  // [W11-T] 真实失败回执的失败凭据按篇键持久（R3 语义）——用例间清真实写链状态
  resetCommentIsolationForTests()
  // 裁决 13：blocked 判定前提=课题有可定稿对象——seed 一个 reader tab
  useReaderStore.setState((s) => ({
    tabs: { ...s.tabs, 'p-wsp-blk': makeTab('p-wsp-blk', { instanceId: 'i1', editRevision: 0 } as never) },
    order: [...s.order, 'p-wsp-blk'],
    activeId: 'p-wsp-blk'
  }))
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  configureReaderHistoryBackend('reader')
  setReaderHistoryWorkspaceId('default')
  installBridge()
  useWorkspaceStore.setState({ items: [WS_A, WS_B], currentId: 'b', loading: false, error: null })
  stubApi.workspaces.list.mockResolvedValue({
    ok: true,
    data: { items: [WS_A, WS_B], currentId: 'b' }
  })
  stubApi.workspaces.create.mockResolvedValue({ ok: true, data: { id: 'ws-new' } })
  stubApi.workspaces.switch.mockResolvedValue({ ok: true, data: { ok: true } })
  readerOrderAtReload = null
  toastStoreSpy.mockClear()
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  closeFinalizeIoWorlds()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeIntentsForTests()
  resetTopicFinalizeCoordinatorForTests()
  configureReaderHistoryBackend('off')
  delete window.apiHistoryIsolation
})

describe('W6c 点卡被拦强断言（验收 #1——F7，真实 gate 注入）', () => {
  it('无凭证点异卡：confirm/prepare/switch/reload 全零、toast 恰一次 W6a/W6c 文案、currentId 与卡选中态不变', async () => {
    mount(<WorkspacesPage dirty={false} gate={blockTopicSwitchUnlessFinalized} />)
    await flush()
    const confirmSpy = vi.spyOn(window, 'confirm')
    const cards = document.querySelectorAll('.ws-card')
    expect(cards[0]?.classList.contains('on'), '前提：当前卡=b').toBe(false)
    await act(async () => {
      cards[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    expect(confirmSpy, '门拦=confirm 弹窗不出现').not.toHaveBeenCalled()
    expect(stubApi.workspaces.switch).not.toHaveBeenCalled()
    expect(reloadSpy).not.toHaveBeenCalled()
    expect(toastStoreSpy).toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith('请先到脉络图定稿课题，再切换', 'info')
    expect(useWorkspaceStore.getState().currentId, '留旧课题').toBe('b')
    const cardsAfter = document.querySelectorAll('.ws-card')
    expect(cardsAfter[1]?.classList.contains('on'), '卡选中态不变').toBe(true)
    expect(document.querySelector('.ws-page'), '当前课题数据可见（页面仍在场）').not.toBeNull()
  })
})

describe('W6c 新建被拒不删（验收 #7——Q2/裁决 8 口径）', () => {
  it('create 成功→switchTo 被拦：items 含新课题、零删除 IPC、toast 文案', async () => {
    stubApi.workspaces.list.mockResolvedValue({
      ok: true,
      data: { items: [WS_A, WS_B, { ...WS_A, id: 'ws-new', name: '课题丙' }], currentId: 'b' }
    })
    mount(<WorkspacesPage dirty={false} gate={blockTopicSwitchUnlessFinalized} />)
    await flush()
    const input = document.querySelector<HTMLInputElement>('input[aria-label="新课题名称"]')!
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    await act(async () => {
      setter.call(input, '课题丙')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      document.querySelector('button.ws-create')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    expect(stubApi.workspaces.create, 'create 已成功（本来无删除路径）').toHaveBeenCalledWith({ name: '课题丙' })
    expect(stubApi.workspaces.switch, '切换被门拦').not.toHaveBeenCalled()
    expect(reloadSpy).not.toHaveBeenCalled()
    const names = [...document.querySelectorAll('.ws-card .nm')].map((n) => n.textContent)
    expect(names, '新课题卡仍在清单（不删除）').toContain('课题丙')
    expect(toastStoreSpy).toHaveBeenCalledWith('请先到脉络图定稿课题，再切换', 'info')
  })
})

describe('W6c 定稿后放行全链（验收 #5——真实 gate+afterSwitch 透传）', () => {
  it('真实凭证→点卡放行：afterSwitch 清史先于 reload（reload 时刻 reader order 已清）、reload 达成', async () => {
    await finalizeSuccessfully()
    stubApi.workspaces.switch.mockImplementation(async () => {
      // switch 成功时刻 reader order 仍在（清史尚未执行——release 现位、清史后移）
      expect(useReaderStore.getState().order, 'switch 前 afterSwitch 未跑（清史后移形态 A）').toEqual(['p-wsp-blk', 'p-wsp'])
      return { ok: true as const, data: { ok: true } }
    })
    mount(<WorkspacesPage dirty={false} gate={blockTopicSwitchUnlessFinalized} afterSwitch={clearAllMemoryHistoryForSwitch} />)
    await flush()
    const cards = document.querySelectorAll('.ws-card')
    await act(async () => {
      cards[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    expect(toastStoreSpy, '凭证有效零拦截 toast').not.toHaveBeenCalled()
    expect(reloadSpy, '成功切换 reload 必达').toHaveBeenCalledTimes(1)
    expect(readerOrderAtReload, 'afterSwitch 清史先于 reload（close 已清 reader order）').toEqual([])
  })
})

describe('W6c/F4 课题页真实用户路径（审核 F4——failed 终态与真实 flight 在途的点击证据）', () => {
  it('W5 failed 终态后点异卡仍拦：真实写一次被拒（真实终态回执）→失败→点击→W6a/W6c 文案+零 IPC+留旧课题', async () => {
    // 真实失败路径：读者 tab 在场→失败注入→定稿 failed 终态（凭证不建档）
    await finalizeFailed()
    stubApi.workspaces.switch.mockClear()
    mount(<WorkspacesPage dirty={false} gate={blockTopicSwitchUnlessFinalized} />)
    await flush()
    const cards = document.querySelectorAll('.ws-card')
    await act(async () => {
      cards[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    expect(stubApi.workspaces.switch, 'failed 后仍拦——零 switch IPC').not.toHaveBeenCalled()
    expect(reloadSpy).not.toHaveBeenCalled()
    expect(toastStoreSpy).toHaveBeenCalledWith('请先到脉络图定稿课题，再切换', 'info')
    expect(useWorkspaceStore.getState().currentId).toBe('b')
  })

  it('真实 flight 在途（真实写 IO 扣交付）点异卡→busy 文案；释放定稿后放行（真实 switch+reload）', async () => {
    // [W11-T 回炉 B1] 真实 coordinator＋SQLite 世界：写目标=真实库行种子，
    // 门扣在委托之前（release 后真实提交）
    const world = setupFinalizeIoWorld()
    world.seedCommentTarget('p-wsp-flight', { instanceId: 'i9', editRevision: 0, unfinalized: true })
    const gate = installCommentWriteGate({ holdReply: true })
    startRealCommentWrite('p-wsp-flight', 'W6c 在途批注正文')
    await waitForCommentWriteHeld(gate)
    const flight = runTopicGlobalFinalize()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    mount(<WorkspacesPage dirty={false} gate={blockTopicSwitchUnlessFinalized} />)
    await flush()
    let cards = document.querySelectorAll('.ws-card')
    await act(async () => {
      cards[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    expect(toastStoreSpy, '在途点击=busy 文案').toHaveBeenCalledWith('定稿进行中，请稍候', 'info')
    expect(stubApi.workspaces.switch).not.toHaveBeenCalled()
    // 释放→定稿成功（凭证建立）
    gate.release()
    expect((await flight).outcome).toBe('success')
    // 原样放回（委托/返回字节对比——无任何字段补写）
    expect(gate.returnedAsDelegated(), 'D 原样放回（字节对比）').toBe(true)
    // 成功后再点：凭证+向量匹配→放行（真实成功路径——reload 达成）
    stubApi.workspaces.switch.mockResolvedValue({ ok: true, data: { ok: true } })
    toastStoreSpy.mockClear()
    cards = document.querySelectorAll('.ws-card')
    await act(async () => {
      cards[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    expect(stubApi.workspaces.switch, '定稿后放行——真实 switch IPC').toHaveBeenCalledWith({ id: 'a' })
    expect(reloadSpy, '放行 reload 达成').toHaveBeenCalledTimes(1)
    expect(toastStoreSpy, '放行零拦截 toast（kind=info 双实参匹配——可检出误用）').not.toHaveBeenCalledWith(
      '请先到脉络图定稿课题，再切换',
      'info'
    )
  })
})

describe('W6c ViewHost 组合根注入验证（C4——view=workspaces 真实接线）', () => {
  it('ViewHost 注入的 gate 生效：无凭证点卡被拦+W6a/W6c 文案（组合根到 store 全链）', async () => {
    mount(<ViewHost view="workspaces" changeView={() => undefined} quitDirty={false} guideHidden={false} />)
    await flush()
    const cards = document.querySelectorAll('.ws-card')
    expect(cards.length).toBeGreaterThan(0)
    await act(async () => {
      cards[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    expect(stubApi.workspaces.switch).not.toHaveBeenCalled()
    expect(toastStoreSpy).toHaveBeenCalledWith('请先到脉络图定稿课题，再切换', 'info')
  })
})
