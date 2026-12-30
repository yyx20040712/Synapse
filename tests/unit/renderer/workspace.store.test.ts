// @vitest-environment jsdom
/**
 * [R1-WS2] workspace.store 锁定测试（always-active，不经 guardedDescribe）。
 *
 * 锁行为面（票面 P1）：load 驻留 / switchTo 的 dirty 拦截（confirm 文案）
 * +无 dirty 直切 + location.reload 调用（ADR-0018 渲染层切换裁决：全新
 * stores 零 stale 态）/ create 透传+列表刷新 / rename 即时生效 / load
 * 列表型失败不抛（错误契约：写 error 内联展示——App 级受锁测试
 * app-quit-dirty.test.tsx 的 stubApi 无 workspaces 域，靠本契约兜住不抛）。
 * jsdom 环境：confirm/reload 均为 not implemented——统一 stub。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub } from '../../utils/api-client-mock'

const stubApi = makeApiStub({
  workspaces: {
    list: vi.fn(),
    create: vi.fn(),
    rename: vi.fn(),
    switch: vi.fn()
  }
})

import {
  useWorkspaceStore,
  selectCurrentName,
  isGuideState,
  WS_GUIDE_LABEL
} from '../../../src/renderer/features/workspaces/workspace.store'
import { useNotesStore } from '../../../src/renderer/features/notes/notes.store'

const WS_A = { id: 'a', name: '课题甲', createdAt: '2026-01-01T00:00:00.000Z', paperCount: 0 }
const WS_B = { id: 'b', name: '课题乙', createdAt: '2026-01-02T00:00:00.000Z', paperCount: 0 }

let reloadSpy: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.clearAllMocks()
  // jsdom location.reload 是 not implemented：整体替换 location 对象（jsdom
  // 的 window.location 为 configurable own property，可重定义）
  reloadSpy = vi.fn()
  Object.defineProperty(window, 'location', { configurable: true, value: { reload: reloadSpy } })
  vi.spyOn(window, 'confirm').mockImplementation(() => false)
  // 模块级 store 常驻：跨用例复位
  useWorkspaceStore.setState({ items: [], currentId: '', loading: false, error: null })
  stubApi.workspaces.list.mockResolvedValue({ ok: true, data: { items: [WS_A, WS_B], currentId: 'a' } })
  stubApi.workspaces.create.mockResolvedValue({ ok: true, data: { id: 'c' } })
  stubApi.workspaces.rename.mockResolvedValue({ ok: true, data: { ok: true } })
  stubApi.workspaces.switch.mockResolvedValue({ ok: true, data: { ok: true } })
})

describe('workspace.store', () => {
  it('load()：list 成功后 items 与 currentId 驻留，selectCurrentName 推导当前名', async () => {
    await useWorkspaceStore.getState().load()
    const s = useWorkspaceStore.getState()
    expect(s.items).toEqual([WS_A, WS_B])
    expect(s.currentId).toBe('a')
    expect(selectCurrentName(s)).toBe('课题甲')
    expect(s.error).toBeNull()
  })

  it('load() 失败不抛：error 写中文（列表型错误契约——stubApi 缺域的 App 级测试同沿）', async () => {
    stubApi.workspaces.list.mockResolvedValue({
      ok: false,
      error: { code: 'IO', message: '读取课题清单失败' }
    })
    await expect(useWorkspaceStore.getState().load()).resolves.toBeUndefined()
    const s = useWorkspaceStore.getState()
    expect(s.error).toBe('读取课题清单失败')
    expect(s.items).toEqual([])
  })

  it('switchTo 无 dirty：直调 IPC（含 id）且触发 location.reload', async () => {
    useWorkspaceStore.setState({ items: [WS_A, WS_B], currentId: 'a' })
    await useWorkspaceStore.getState().switchTo('b', { dirty: false })
    expect(stubApi.workspaces.switch).toHaveBeenCalledWith({ id: 'b' })
    expect(reloadSpy).toHaveBeenCalledTimes(1)
  })

  it('switchTo dirty 且用户取消：confirm 弹「先保存全部修改」文案，IPC 与 reload 均不被调', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockImplementation(() => false)
    useWorkspaceStore.setState({ items: [WS_A, WS_B], currentId: 'a' })
    await useWorkspaceStore.getState().switchTo('b', { dirty: true })
    expect(confirmSpy).toHaveBeenCalledTimes(1)
    expect(String(confirmSpy.mock.calls[0]?.[0])).toContain('先保存全部修改')
    expect(stubApi.workspaces.switch).not.toHaveBeenCalled()
    expect(reloadSpy).not.toHaveBeenCalled()
  })

  it('switchTo dirty 且用户确认：照常走 IPC+reload', async () => {
    vi.spyOn(window, 'confirm').mockImplementation(() => true)
    useWorkspaceStore.setState({ items: [WS_A, WS_B], currentId: 'a' })
    await useWorkspaceStore.getState().switchTo('b', { dirty: true })
    expect(stubApi.workspaces.switch).toHaveBeenCalledWith({ id: 'b' })
    expect(reloadSpy).toHaveBeenCalledTimes(1)
  })

  it('switchTo 当前课题：幂等直返，不弹确认不调 IPC 不 reload', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    useWorkspaceStore.setState({ items: [WS_A, WS_B], currentId: 'a' })
    await useWorkspaceStore.getState().switchTo('a', { dirty: true })
    expect(confirmSpy).not.toHaveBeenCalled()
    expect(stubApi.workspaces.switch).not.toHaveBeenCalled()
    expect(reloadSpy).not.toHaveBeenCalled()
  })

  it('create(name)：透传 IPC 并刷新列表（dirty 取消切换后清单仍可见新课题），返回新 id', async () => {
    useWorkspaceStore.setState({ items: [WS_A], currentId: 'a' })
    stubApi.workspaces.list.mockResolvedValue({
      ok: true,
      data: { items: [WS_A, { ...WS_A, id: 'c', name: '课题丙' }], currentId: 'a' }
    })
    const id = await useWorkspaceStore.getState().create('课题丙')
    expect(id).toBe('c')
    expect(stubApi.workspaces.create).toHaveBeenCalledWith({ name: '课题丙' })
    expect(useWorkspaceStore.getState().items).toHaveLength(2)
  })

  it('rename(id, name)：成功后 items 内该行即时改名（侧栏与设置面同源生效）', async () => {
    useWorkspaceStore.setState({ items: [WS_A, WS_B], currentId: 'a' })
    await useWorkspaceStore.getState().rename('b', '课题乙新名')
    expect(stubApi.workspaces.rename).toHaveBeenCalledWith({ id: 'b', name: '课题乙新名' })
    expect(useWorkspaceStore.getState().items[1]?.name).toBe('课题乙新名')
  })
})

// ── A3 悬置写修票（2026-09-02→B4-A R2 迁移 2026-11-23）──
// 旧「确认后 discardAll notes 悬置编辑」弃改收口随 R2 退役（§2.5 #38）：
// 确认通过后必须全量 prepare（flush+清史编排）成功才 switch——失败留旧课题
// 零副作用（不 discard 不清史）；U 单独不触发确认。[Task 4 L2/R23] release
// （onConfirmed）步随磁盘恢复副本退役撤出；确认→prepare→switch 的调用序记录在
// workspace.store-switch-gate.test.ts（本格 calls 只记 prepare、switch）。
describe('workspace.store switchTo 全量 prepare 编排（B4-A R2 §2.5 #38）', () => {
  beforeEach(() => {
    useNotesStore.setState({ noteByPaper: {} })
  })

  it('prepare 失败：留旧课题（零 IPC 零 reload 零弃改——草稿/状态全保留）', async () => {
    useWorkspaceStore.setState({ items: [WS_A, WS_B], currentId: 'a' })
    useNotesStore.getState().edit('p-1', { contentMd: '甲草稿' })
    vi.spyOn(window, 'confirm').mockImplementation(() => true)
    const prepare = vi.fn(async () => false)
    await useWorkspaceStore.getState().switchTo('b', { dirty: true, prepare })
    expect(prepare).toHaveBeenCalledTimes(1)
    expect(stubApi.workspaces.switch).not.toHaveBeenCalled()
    expect(reloadSpy).not.toHaveBeenCalled()
    // 零弃改：pending 草稿原样保留（失败可重试——不执行 discard）
    expect(useNotesStore.getState().noteByPaper['p-1']?.pending).toBe(true)
  })

  it('prepare 成功：switch→reload；确认在 prepare 之前', async () => {
    vi.spyOn(window, 'confirm').mockImplementation(() => true)
    useWorkspaceStore.setState({ items: [WS_A, WS_B], currentId: 'a' })
    const calls: string[] = []
    const prepare = vi.fn(async () => {
      calls.push('prepare')
      return true
    })
    stubApi.workspaces.switch.mockImplementation(async () => {
      calls.push('switch')
      return { ok: true, data: { ok: true } }
    })
    await useWorkspaceStore.getState().switchTo('b', { dirty: true, prepare })
    expect(calls).toEqual(['prepare', 'switch'])
    expect(reloadSpy).toHaveBeenCalledTimes(1)
  })

  it('无 dirty（IO 净）不弹确认；prepare 仍在 switch 之前执行（无论是否确认都全量 flush）', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm')
    useWorkspaceStore.setState({ items: [WS_A, WS_B], currentId: 'a' })
    const prepare = vi.fn(async () => true)
    await useWorkspaceStore.getState().switchTo('b', { dirty: false, prepare })
    expect(confirmSpy).not.toHaveBeenCalled()
    expect(prepare).toHaveBeenCalledTimes(1)
    expect(stubApi.workspaces.switch).toHaveBeenCalledWith({ id: 'b' })
    expect(reloadSpy).toHaveBeenCalledTimes(1)
  })
})

// ── [F-WS-02] 默认课题引导态判定与升格（INV-87，always-active——文末追加）──
// 三条件（D2 批后定稿）：id=default ∧ paperCount=0 ∧ name=默认名单源常量
// （DEFAULT_WS_NAME——single source 从 main/fs 提炼 shared/constants）。
// 任一打破即离开引导态；跨格序列=改名在途（清单未变禁用保持）/导入路（计数
// 经清单刷新）/切换路（currentId≠default）。课题名位恒显实名（selectCurrentName
// ——[UI01] 工作区公共条不再按引导态换成「待选择」；该用词只出在目录引导说明）。
describe('workspace.store 引导态判定 isGuideState 与课题名 selectCurrentName（F-WS-02）', () => {
  /** 引导态形状：default+0 篇+默认名 */
  const GUIDE_DEFAULT = {
    id: 'default',
    name: '默认课题',
    createdAt: '2026-01-01T00:00:00.000Z',
    paperCount: 0
  }

  it('三条件全格：default∧0 篇∧默认名=引导态；任一打破（改名/计数>0/非 default/无当前课题）即非引导态', () => {
    const st = (items: typeof WS_A[], currentId: string) => ({ items, currentId })
    expect(isGuideState(st([GUIDE_DEFAULT], 'default')), '三条件全成立=引导态').toBe(true)
    expect(isGuideState(st([{ ...GUIDE_DEFAULT, name: '我的课题' }], 'default')), '改名打破').toBe(false)
    expect(isGuideState(st([{ ...GUIDE_DEFAULT, paperCount: 1 }], 'default')), '导入计数打破').toBe(false)
    expect(isGuideState(st([GUIDE_DEFAULT, WS_B], 'b')), 'currentId≠default 打破').toBe(false)
    expect(isGuideState(st([GUIDE_DEFAULT, WS_B], '')), '无当前课题（兜底态）非引导态').toBe(false)
    expect(isGuideState(st([], 'default')), '空清单非引导态（防御格）').toBe(false)
  })

  it('课题名推导：引导态与升格后同显实名（「待选择」只在目录引导说明）；无当前课题=空串', () => {
    // [UI01] 公共条课题名位=selectCurrentName：引导态不换成待选择（旧 selectDisplayWsName 退役）
    expect(isGuideState({ items: [GUIDE_DEFAULT], currentId: 'default' }), '前提：该清单形状仍是引导态').toBe(true)
    expect(selectCurrentName({ items: [GUIDE_DEFAULT], currentId: 'default' }), '引导态课题名=实名').toBe('默认课题')
    expect(WS_GUIDE_LABEL, '目录引导说明用词单源').toBe('待选择')
    expect(
      selectCurrentName({ items: [{ ...GUIDE_DEFAULT, name: '我的课题' }], currentId: 'default' }),
      '升格后=实名'
    ).toBe('我的课题')
    expect(
      selectCurrentName({ items: [{ ...GUIDE_DEFAULT, paperCount: 2 }], currentId: 'default' }),
      '计数升格（名未改）=实名（默认课题）'
    ).toBe('默认课题')
    expect(selectCurrentName({ items: [GUIDE_DEFAULT], currentId: '' }), '无当前课题=空串').toBe('')
  })

  it('升格迁移序（跨格）：改名在途（清单未变）引导态保持，落定即升格；导入路/切换路同构收口', async () => {
    // 跨格格 1：改名在途——rename IPC 未决期间 items 仍默认名（禁用态保持）
    let resolveRename: (v: { ok: true }) => void = () => undefined
    stubApi.workspaces.rename.mockImplementation(
      () => new Promise((res) => (resolveRename = res))
    )
    useWorkspaceStore.setState({ items: [GUIDE_DEFAULT, WS_B], currentId: 'default' })
    const pending = useWorkspaceStore.getState().rename('default', '我的课题')
    await Promise.resolve()
    expect(isGuideState(useWorkspaceStore.getState()), '改名在途（清单未变）引导态保持').toBe(true)
    resolveRename({ ok: true })
    await pending
    expect(isGuideState(useWorkspaceStore.getState()), '改名落定即升格').toBe(false)
    expect(useWorkspaceStore.getState().items[0]?.name, '清单即时改名（侧栏同源）').toBe('我的课题')
    // 跨格格 2（导入路）：计数经清单刷新——items 换为 paperCount>0 即升格
    useWorkspaceStore.setState({ items: [{ ...GUIDE_DEFAULT, paperCount: 2 }], currentId: 'default' })
    expect(isGuideState(useWorkspaceStore.getState()), '导入落地（计数>0）升格').toBe(false)
    // 跨格格 3（切换路）：currentId 指向非 default 即升格（reload 后清单同构）
    useWorkspaceStore.setState({ items: [GUIDE_DEFAULT, WS_B], currentId: 'b' })
    expect(isGuideState(useWorkspaceStore.getState()), '切非 default 升格').toBe(false)
  })
})
