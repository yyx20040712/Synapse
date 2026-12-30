// @vitest-environment jsdom
/**
 * [UI01 / F-WS-02] 文献库目录课题操作：实名、色标、篇数、引导、行内改名与错误重试。
 * 当前项单击只收展；切换或创建即切遵循 ADR-0018，取消不切库，成功才重载。
 *
 * 挂载口径：目录挂载零 workspaces.list（清单由 beforeEach 的真实 load 初始化；创建
 * 后的清单重拉与重试照旧）。常规态仿库页注入夹子树与新建文件夹入口——当前课题
 * 为可展开分支（.ws-tree-topic[aria-current="location"]）；引导态无夹子树、无新建
 * 文件夹入口。mock 配方沿 app-shell.test.tsx（makeApiStub+mount/flush）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, toastSpy } from '../../utils/api-client-mock'
import { ApiClientError } from '../../../src/renderer/api/client'

const stubApi = makeApiStub({
  workspaces: { list: vi.fn(), create: vi.fn(), rename: vi.fn(), switch: vi.fn() }
})

import { WorkspaceDirectory } from '../../../src/renderer/features/workspaces/WorkspaceDirectory'
import { DirectoryWithFolder, topicRow } from './workspace-directory-fixture'
import type { WorkspaceActionProps } from '../../../src/renderer/features/workspaces/useWorkspaceActions'
import { WS_DOT_PALETTE } from '../../../src/renderer/features/workspaces/workspace-colors'
import { useWorkspaceStore } from '../../../src/renderer/features/workspaces/workspace.store'
import { openTopicCreate, openTopicRename } from './workspace-directory-commands'

/** 引导态形状的 default 课题（三条件全成立——id=default∧0 篇∧默认名） */
const WS_DEFAULT_FRESH = {
  id: 'default',
  name: '默认课题',
  createdAt: '2026-01-01T00:00:00.000Z',
  paperCount: 0
}
const WS_B = {
  id: 'ws-b',
  name: '智慧水务水质模型课题',
  createdAt: '2026-01-02T00:00:00.000Z',
  paperCount: 7
}

let root: Root | null = null
let host: HTMLDivElement | null = null
let reloadSpy: ReturnType<typeof vi.fn>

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

/** 受控输入经 native setter 驱动（jsdom 直接改 value 不触发 React onChange） */
function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  act(() => {
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

/** 常规态挂载（库页同形：当前课题挂夹子树、提供新建文件夹入口→标题行分体「新建」） */
function mountDirectory(props: Partial<WorkspaceActionProps> = {}): void {
  mount(<DirectoryWithFolder {...props} dirty={props.dirty ?? false} />)
}

/** 引导态挂载（库页 guideHidden 同形：无夹子树、无新建文件夹入口→只出「新建课题」） */
function mountGuide(): void {
  mount(<WorkspaceDirectory dirty={false} />)
}

/** 课题目录根（.ws-tree）；缺席即红 */
function tree(): Element {
  const node = document.querySelector('.ws-tree')
  if (node === null) throw new Error('课题目录 .ws-tree 不在场')
  return node
}

async function clickRow(index: number): Promise<void> {
  await act(async () => {
    topicRow(index).dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}

beforeEach(async () => {
  vi.clearAllMocks()
  stubApi.workspaces.list.mockReset()
  stubApi.workspaces.create.mockReset()
  stubApi.workspaces.rename.mockReset()
  stubApi.workspaces.switch.mockReset()
  // jsdom location.reload not implemented：整体替换（workspace.store.test 同型）
  reloadSpy = vi.fn()
  Object.defineProperty(window, 'location', { configurable: true, value: { reload: reloadSpy } })
  vi.spyOn(window, 'confirm').mockImplementation(() => false)
  // 模块级 store 跨 mount 存留：显式复位防跨测污染
  useWorkspaceStore.setState({ items: [], currentId: '', loading: false, error: null })
  stubApi.workspaces.list.mockResolvedValue({
    ok: true,
    data: { items: [WS_DEFAULT_FRESH, WS_B], currentId: 'ws-b' }
  })
  stubApi.workspaces.create.mockResolvedValue({ ok: true, data: { id: 'ws-c' } })
  stubApi.workspaces.rename.mockResolvedValue({ ok: true, data: { ok: true } })
  stubApi.workspaces.switch.mockResolvedValue({ ok: true, data: { ok: true } })
  // 目录测试直挂目录组件（store 装载在 App 组合根——真实链由 app-shell.test 锁）：
  // 目录挂载不重拉清单，故本文件先跑一次真实 load 填充清单（stale-guard 序号随复位后首发）
  await useWorkspaceStore.getState().load()
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
})

describe('F-WS-02 课题目录——课题行与引导提示', () => {
  it('每课题一行：色标（调色板索引轮转）+实名+N 篇；当前项挂 .on', async () => {
    mountDirectory()
    await flush()
    const rows = tree().querySelectorAll('.ws-tree-topic')
    expect(rows, '课题目录在场：两课题两行').toHaveLength(2)
    expect(rows[0]!.querySelector('.ws-tree-name')!.textContent, '行实名（全名非短名）').toBe('默认课题')
    expect(rows[0]!.querySelector('.ws-tree-count')!.textContent, '文献计数=main 侧 COUNT').toContain('0 篇')
    expect(rows[1]!.querySelector('.ws-tree-count')!.textContent).toContain('7 篇')
    // 组件值先取标量再断言（失败不展开 DOM 对象）
    const firstColor = rows[0]!.querySelector<HTMLElement>('.ws-tree-icon')?.style.color ?? ''
    const secondColor = rows[1]!.querySelector<HTMLElement>('.ws-tree-icon')?.style.color ?? ''
    expect(firstColor, '色标=调色板索引 0 轮转（WS_DOT_PALETTE 单源 workspace-colors.ts）').toBe(
      WS_DOT_PALETTE[0]
    )
    expect(secondColor).toBe(WS_DOT_PALETTE[1 % WS_DOT_PALETTE.length])
    expect(rows[1]!.classList.contains('on'), '当前课题行挂 .on').toBe(true)
    expect(rows[0]!.classList.contains('on')).toBe(false)
    expect(rows[1]!.getAttribute('aria-current'), '常规态当前课题=夹子树分支').toBe('location')
  })

  it('引导态目录（当前=default 三条件成立）：引导说明在场；课题行仍显实名（管理面不受「待选择」显示影响），无夹子树', async () => {
    useWorkspaceStore.setState({ items: [WS_DEFAULT_FRESH], currentId: 'default' })
    mountGuide()
    await flush()
    const guide = tree().querySelector('.ws-tree-guide')
    expect(guide === null, '引导说明在场（库页框架内引导选择、新建或重命名）').toBe(false)
    expect(tree().querySelector('.ws-tree-name')?.textContent, '课题行=实体实名（默认课题）').toBe('默认课题')
    expect(tree().querySelector('.ws-tree-folders') === null, '引导态无夹子树').toBe(true)
  })

  it('非引导态：引导说明不渲染（升格后不再打扰）', async () => {
    mountDirectory()
    await flush()
    expect(document.querySelector('.ws-tree .ws-tree-guide') === null, '升格态无引导说明').toBe(true)
  })
})

describe('F-WS-02 课题目录——点选切换（switchTo 既有链路零动）', () => {
  it('点选其他课题行：switchTo 走 IPC（含 id）并触发 reload（ADR-0018 维持）', async () => {
    mountDirectory()
    await flush()
    await clickRow(0)
    await flush()
    expect(stubApi.workspaces.switch).toHaveBeenCalledWith({ id: 'default' })
    expect(reloadSpy, '切换成功即 reload（全新 stores 零 stale 态）').toHaveBeenCalledTimes(1)
  })

  it('点选当前课题行：幂等零 IPC 零 reload（确认语义不空切；点击只收起分支，工作范围不变）', async () => {
    mountDirectory()
    await flush()
    const current = topicRow(1)
    expect(current.getAttribute('aria-current'), '前提：当前课题行=夹子树分支').toBe('location')
    await clickRow(1)
    await flush()
    expect(stubApi.workspaces.switch, '幂等点选=零 IPC').not.toHaveBeenCalled()
    expect(reloadSpy).not.toHaveBeenCalled()
    expect(current.getAttribute('aria-expanded'), '点击落在当前行：分支收起').toBe('false')
  })

  it('dirty=true 且确认取消：confirm 弹切换文案，IPC 与 reload 均不被调', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockImplementation(() => false)
    mountDirectory({ dirty: true })
    await flush()
    await clickRow(0)
    await flush()
    expect(confirmSpy).toHaveBeenCalledTimes(1)
    expect(String(confirmSpy.mock.calls[0]?.[0])).toContain('先保存全部修改')
    expect(stubApi.workspaces.switch, '用户取消=零 IPC 零 reload').not.toHaveBeenCalled()
    expect(reloadSpy).not.toHaveBeenCalled()
  })

  it('动作失败 toast：switchTo 抛 ApiClientError→toast 中文 error；目录仍在场可重试', async () => {
    stubApi.workspaces.switch.mockRejectedValue(new ApiClientError('CONFLICT', '课题切换进行中，请稍后再试'))
    mountDirectory()
    await flush()
    await clickRow(0)
    await flush()
    expect(reloadSpy, '失败不 reload').not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledWith('课题切换进行中，请稍后再试', 'error')
    expect(document.querySelector('.ws-tree') === null, '失败后目录仍在场（可重试）').toBe(false)
  })
})

describe('F-WS-02 课题目录——新建与改名', () => {
  it('新建：输入名→「创建并切换」（create→switchTo 链）；空名/纯空白=no-op 提示零 IPC', async () => {
    stubApi.workspaces.list.mockResolvedValue({
      ok: true,
      data: { items: [WS_DEFAULT_FRESH, { ...WS_B, id: 'ws-c', name: '课题丙' }], currentId: 'default' }
    })
    useWorkspaceStore.setState({ items: [WS_DEFAULT_FRESH], currentId: 'default' })
    // 该清单=引导态（当前=default∧0 篇∧默认名）：标题行只出「新建课题」单钮，输入按需出现
    mountGuide()
    await flush()
    openTopicCreate()
    const input = document.querySelector<HTMLInputElement>('input[aria-label="新课题名称"]')
    expect(input === null, '新建名称输入框在场').toBe(false)
    setInputValue(input!, '课题丙')
    await act(async () => {
      document.querySelector('button.ws-create')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    expect(stubApi.workspaces.create).toHaveBeenCalledWith({ name: '课题丙' })
    expect(stubApi.workspaces.switch, '创建即切（创建后由 renderer 显式 switch）').toHaveBeenCalledWith({
      id: 'ws-c'
    })
    expect(reloadSpy).toHaveBeenCalledTimes(1)
    // 空名守卫：纯空白 no-op（提示 toast+零 IPC）
    toastSpy.mockClear()
    stubApi.workspaces.create.mockClear()
    const input2 = document.querySelector<HTMLInputElement>('input[aria-label="新课题名称"]')!
    setInputValue(input2, '   ')
    await act(async () => {
      document.querySelector('button.ws-create')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    expect(stubApi.workspaces.create, '纯空白名=no-op 零 IPC').not.toHaveBeenCalled()
    expect(toastSpy).toHaveBeenCalledWith('请输入课题名称', 'info')
  })

  it('改名：行内编辑确定→rename IPC+清单即时改名（目录同源生效）；取消还原不 IPC', async () => {
    mountDirectory()
    await flush()
    // 重命名入口=行右键菜单「重命名」（旧铅笔钮随独立管理页退役）
    openTopicRename(topicRow(0))
    const edit = document.querySelector<HTMLInputElement>('input[aria-label="课题名称"]')
    expect(edit === null, '行内改名编辑器展开').toBe(false)
    expect(edit!.value, '草稿预填当前名').toBe('默认课题')
    setInputValue(edit!, '课题甲改名')
    await act(async () => {
      document.querySelector('button.ws-rename-ok')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    expect(stubApi.workspaces.rename).toHaveBeenCalledWith({ id: 'default', name: '课题甲改名' })
    expect(
      useWorkspaceStore.getState().items.find((w) => w.id === 'default')?.name,
      'store items 即时改名（目录同源）'
    ).toBe('课题甲改名')
    expect(reloadSpy, '改名不 reload（就地生效）').not.toHaveBeenCalled()
    // 取消路径：展开→取消→还原展示态，零 IPC
    stubApi.workspaces.rename.mockClear()
    openTopicRename(topicRow(0))
    act(() => {
      document.querySelector('button.ws-rename-cancel')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(stubApi.workspaces.rename, '取消=零 IPC').not.toHaveBeenCalled()
    expect(document.querySelector('input[aria-label="课题名称"]') === null, '编辑器收起').toBe(true)
  })
})

describe('F-WS-02 课题目录——失败面（store error 契约壳层兑现点）', () => {
  it('创建被拒保留新名称，不尝试切换；改名失败保留所点课题和草稿，重试只改该课题', async () => {
    mountDirectory()
    const conflict = new ApiClientError('CONFLICT', '课题名称重复')
    stubApi.workspaces.create.mockRejectedValueOnce(conflict)
    openTopicCreate()
    const create = document.querySelector<HTMLInputElement>('[aria-label="新课题名称"]')!
    setInputValue(create, '河流')
    await act(async () => { document.querySelector<HTMLButtonElement>('.ws-create')!.click() })
    expect(stubApi.workspaces.create.mock.calls).toEqual([[{ name: '河流' }]])
    expect(toastSpy).toHaveBeenCalledWith('课题名称重复', 'error')
    expect(create.isConnected).toBe(true)
    expect(create.value).toBe('河流')
    expect(stubApi.workspaces.switch).not.toHaveBeenCalled()

    toastSpy.mockClear()
    stubApi.workspaces.rename.mockRejectedValueOnce(conflict)
    openTopicRename(topicRow(0))
    const edit = document.querySelector<HTMLInputElement>('[aria-label="课题名称"]')!
    setInputValue(edit, '河流')
    const submit = document.querySelector<HTMLButtonElement>('.ws-rename-ok')!
    await act(async () => { submit.click() })
    expect(toastSpy).toHaveBeenCalledWith('课题名称重复', 'error')
    expect(edit.isConnected).toBe(true)
    expect(edit.value).toBe('河流')
    setInputValue(edit, '支流')
    await act(async () => { submit.click() })
    expect(stubApi.workspaces.rename.mock.calls).toEqual([
      [{ id: 'default', name: '河流' }], [{ id: 'default', name: '支流' }]
    ])
    expect(topicRow(0).querySelector('.ws-tree-name')?.textContent).toBe('支流')
    expect(useWorkspaceStore.getState().currentId).toBe('ws-b')
    expect(stubApi.workspaces.switch).not.toHaveBeenCalled()
    expect(reloadSpy).not.toHaveBeenCalled()
  })

  it('store error 非空：错误行+重试按钮，重试走 list load（目录=唯一兑现点）', async () => {
    mountDirectory()
    await flush()
    expect(
      stubApi.workspaces.list,
      '目录挂载零清单请求（仅 beforeEach 的真实 load 一次——清单由组合根装载）'
    ).toHaveBeenCalledTimes(1)
    act(() => {
      useWorkspaceStore.setState({ error: '网络不可达' })
    })
    const errRow = document.querySelector('.ws-tree-note[role="alert"]')
    expect(errRow === null, '错误行在场').toBe(false)
    expect(errRow!.textContent).toContain('课题列表加载失败：网络不可达')
    const retry = errRow!.querySelector<HTMLButtonElement>('button.ws-retry')
    expect(retry === null, '重试按钮在场').toBe(false)
    stubApi.workspaces.list.mockClear()
    await act(async () => {
      retry!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    expect(stubApi.workspaces.list, '重试=重跑 list load').toHaveBeenCalled()
  })
})
