// @vitest-environment jsdom
/**
 * [T3-P2] App 壳渲染锁——38px 顶栏（wordmark 签名+gsearch 居中+caption 三键）
 * +72px 窄轨（课题/下载+四视图）+课题弹层联动。
 * [B5 wave C 2026-11-25——用户裁决：App 底部状态条整删（设计稿外）] 原「26px 状态条
 * 真文本」describe（课题名/篇数/脉络计数/已选/主题名两例）随状态条删除；壳层网格
 * 同步由三行翻两行（形态锁=theme.test.ts）。
 *
 * 设计真相源=docs/design/2026-09-26_theme-trio-final-design.md §1（应用壳全规格）
 * +视觉基准=docs/design/mockups/2026-09-26_v2_theme-light.html 壳层段。
 * 本用例锁结构面（类名/aria/文案/textContent），视觉值面由 theme.test.ts
 * （CSS 文本锁）+e2e shell-rail.spec.ts（真 Chromium rect/computed）承载。
 * mock 配方沿 app-quit-dirty.test.tsx（App 组合根同型）。
 *
 * e2e 断言面兼容性锚：rail 四视图 aria-label（'文献库' 等=各 e2e getByRole
 * name 断言面）与 wordmark 文本 'Synapse'（smoke.spec .wordmark 断言面）。
 * [W12-E3 批01b 中性拆件] R2-SET1 界面缩放、T3-P1 主题接线逐字迁驻
 * app-shell-theme-scale.test.tsx（标题映射不丢）；本件余量承接 F-WS-02
 * dirty 取消格的 W6 门族增量（[D1=A]——无凭证切换先拦零弹窗、真凭证后
 * 确认取消链原文全保）。
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeApiStub, stubApiEvents, toastStoreSpy } from '../../utils/api-client-mock'

const stubApi = makeApiStub({
  lineage: { graph: vi.fn() },
  library: { list: vi.fn() },
  settings: { get: vi.fn(), set: vi.fn() },
  system: { setQuitDirty: vi.fn(), windowControl: vi.fn() },
  workspaces: { list: vi.fn(), switch: vi.fn() },
  // [F-FOLDER-02·A/B→F-UIRES-01 批 A] FolderNav（文献库页）+图切换器（脉络页）文件夹域面
  folders: { list: vi.fn() },
  papers: { moveFolder: vi.fn() }
})
stubApiEvents({
  onExportCorpus: vi.fn(() => () => undefined),
  onImportProgress: vi.fn(() => () => undefined),
  // [F-FOLDER-02·A/B] folders.changed 订阅面（mock 代理未覆盖键透传 undefined，
  // 订阅直调即抛；生产面 preload 恒在场）
  onFoldersChanged: vi.fn(() => () => undefined)
})

import { App } from '../../../src/renderer/app/App'
import { TOPIC_SWITCH_FINALIZE_REQUIRED } from '../../../src/renderer/app/topic-finalize/switch-gate'
import {
  isCurrentFinalized,
  resetTopicFinalizeCoordinatorForTests,
  runTopicGlobalFinalize
} from '../../../src/renderer/app/topic-finalize/finalize-coordinator'
import { resetTopicHistoryClientForTests } from '../../../src/renderer/shared/history/topic-history-client'
import { configureReaderHistoryBackend, resetReaderHistoryBackendForTests, setReaderHistoryWorkspaceId } from '../../../src/renderer/shared/history/reader-history-backend'
import { lineageRegistry } from '../../../src/renderer/features/lineage/lineage-session-registry'
import { resetLineageSessionsForTests } from './lineage-test-session-reset'

/** [W12-E3 批01b·D1=A 门族] 真桥（committed 随版本推进——lineage-switch-gate-world 同型） */
function installGateBridge(): void {
  const generation = 'app-shell-gate:1'
  let version = 0
  const snapOf = (v: number) =>
    ({ status: 'active', generation, version: v, past: [], future: [], currentGeneration: generation, currentVersion: v })
  window.apiHistoryIsolation = {
    start: async () => ({ ok: true as const, data: { workspaceId: 'default', acknowledgedRequestId: 0, snapshot: snapOf(version) } }),
    submit: async () => {
      version += 1
      return { ok: true as const, data: { generation, requestId: 1, status: 'committed', committedVersion: version, currentGeneration: generation, currentVersion: version } }
    },
    snapshot: async () => ({ ok: true as const, data: snapOf(version) }),
    acknowledge: async () => ({ ok: true as const, data: { ok: true } }),
    cancel: async () => ({ ok: true as const, data: { generation, requestId: 1, status: 'cancelled' as const, currentGeneration: generation, currentVersion: 0 } })
  } as unknown as NonNullable<typeof window.apiHistoryIsolation>
}

let root: Root | null = null
let host: HTMLDivElement | null = null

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
  stubApi.lineage.graph.mockReset()
  stubApi.library.list.mockReset()
  stubApi.settings.get.mockReset()
  stubApi.settings.set.mockReset()
  stubApi.system.setQuitDirty.mockReset()
  stubApi.system.windowControl.mockReset()
  stubApi.workspaces.list.mockReset()
  stubApi.workspaces.switch.mockReset()
  // App 组合根与 TitleBarControls 直用 window.api/window.apiEvents（非
  // client 门面）——jsdom 下 stub（R2-SH3：windowControl+onWindowState）
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      system: { setQuitDirty: stubApi.system.setQuitDirty, windowControl: stubApi.system.windowControl }
    }
  })
  Object.defineProperty(window, 'apiEvents', {
    configurable: true,
    value: { onWindowState: vi.fn(() => () => undefined) }
  })
  stubApi.lineage.graph.mockResolvedValue({ ok: true, data: { nodes: [], edges: [] } })
  stubApi.library.list.mockResolvedValue({ ok: true, data: { items: [], total: 0 } })
  stubApi.settings.get.mockResolvedValue({
    ok: true,
    data: { contactEmail: 'a@b.c', theme: 'light', uiScale: 'small' }
  })
  stubApi.system.setQuitDirty.mockResolvedValue({ ok: true, data: { ok: true } })
  stubApi.system.windowControl.mockResolvedValue({ ok: true, data: { ok: true, maximized: false } })
  stubApi.workspaces.list.mockResolvedValue({
    ok: true,
    data: {
      items: [
        { id: 'w1', name: '默认课题', createdAt: '2026-08-28T00:00:00Z', paperCount: 3 },
        { id: 'w2', name: '智慧水务水质模型课题', createdAt: '2026-08-29T00:00:00Z', paperCount: 7 }
      ],
      currentId: 'w1'
    }
  })
  stubApi.workspaces.switch.mockResolvedValue({ ok: true, data: { ok: true } })
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = null
  host?.remove()
  host = null
  // 模块级 store 跨 mount 存留：显式复位防跨测污染（lineage dirty 投影会
  // 把 App 的 quitDirty 抬真——弹层 dirty 用例依赖该通道，反过来其他用例
  // 需要复位回 saved）
  delete window.apiHistoryIsolation
  resetLineageSessionsForTests()
  resetTopicHistoryClientForTests()
  resetTopicFinalizeCoordinatorForTests()
  resetReaderHistoryBackendForTests()
})

/** rail 内按 aria-label 取按钮（e2e getByRole name 断言面同源） */
function railButton(label: string): HTMLButtonElement | null {
  const rail = document.querySelector('nav.rail')
  return Array.from(rail?.querySelectorAll('button') ?? []).find(
    (b) => b.getAttribute('aria-label') === label
  ) ?? null
}

describe('T3-P2 App 壳——38px 顶栏+72px 窄轨结构锁', () => {
  it('rail 七项：课题/下载/文献库/阅读器/脉络/设置六 button aria-label 齐备，各带内联 SVG 图标', async () => {
    mount(<App />)
    await flush()
    for (const label of ['课题', '下载', '文献库', '阅读器', '脉络', '设置']) {
      const btn = railButton(label)
      expect(btn, `rail 应含 aria-label「${label}」的 button（e2e getByRole name 断言面）`).not.toBeNull()
      expect(
        btn!.querySelector('svg[aria-hidden="true"]'),
        `rail 项「${label}」应含内联 SVG 图标（aria-hidden 不污染 accessible name）`
      ).not.toBeNull()
    }
    // F-LIBUI-01 ①：rail-gap 12px 楔子退役（下载↔文献库归 3px 等距）；
    // rail-foot（设置贴底）结构仍在场
    expect(document.querySelector('nav.rail .rail-gap'), 'rail-gap 分隔段已退役').toBeNull()
    expect(document.querySelector('nav.rail .rail-foot'), 'rail-foot（margin-top:auto 贴底段）在场').not.toBeNull()
  })

  it('默认视图（文献库）带 active 类+aria-current=page；点击设置后随态迁移', async () => {
    mount(<App />)
    await flush()
    expect(railButton('文献库')!.classList.contains('active')).toBe(true)
    expect(railButton('文献库')!.getAttribute('aria-current')).toBe('page')
    expect(railButton('设置')!.classList.contains('active')).toBe(false)
    expect(railButton('设置')!.getAttribute('aria-current')).toBe(null)
    act(() => {
      railButton('设置')!.click()
    })
    expect(railButton('设置')!.classList.contains('active'), '点击后设置项挂 active').toBe(true)
    expect(railButton('设置')!.getAttribute('aria-current'), '当前视图项 aria-current=page').toBe('page')
    expect(railButton('文献库')!.getAttribute('aria-current')).toBe(null)
  })

  it('课题项结构：短名 label（name 前 4 字符；色点已退役 F-LIBUI-01）；未选中课题时兜底「课题」', async () => {
    mount(<App />)
    await flush()
    const btn = railButton('课题')!
    expect(btn.querySelector('span.rail-ws-dot'), '课题项色点 span.rail-ws-dot 已退役（色标身份移入课题管理页=F-WS-02）').toBeNull()
    expect(btn.querySelector('span.lb')!.textContent, '当前课题短名=name 前 4 字符').toBe('默认课题')
    // 长名截断锚：切 currentId=w2 后短名=「智慧水务」
    const { useWorkspaceStore } = await import('../../../src/renderer/features/workspaces/workspace.store')
    act(() => {
      useWorkspaceStore.setState({ currentId: 'w2' })
    })
    expect(railButton('课题')!.querySelector('span.lb')!.textContent, '长课题名截为前 4 字符（CSS ellipsis 兜底）').toBe('智慧水务')
    act(() => {
      useWorkspaceStore.setState({ currentId: '' })
    })
    expect(railButton('课题')!.querySelector('span.lb')!.textContent, '无当前课题兜底「课题」').toBe('课题')
  })

  it('顶栏：wordmark 签名（Syn+a+pse）+gsearch（提示语全局搜索+Ctrl K 键帽）+caption 三键', async () => {
    mount(<App />)
    await flush()
    const header = document.querySelector('header.app-header')
    expect(header, '顶栏 header.app-header 在场（类名保留——smoke/window-control 选择器面）').not.toBeNull()
    expect(header!.querySelector('.wordmark')!.textContent, 'wordmark 文本=Synapse（a 用 accent 色 i 标记）').toBe('Synapse')
    const input = header!.querySelector<HTMLInputElement>('.gsearch input')
    expect(input, 'gsearch 输入框在场（v1 展示性——可聚焦可输入无动作）').not.toBeNull()
    expect(
      header!.querySelector('.gsearch .ph')?.textContent,
      '空值提示语 span.ph=「全局搜索」（mockup .ph 语汇）'
    ).toBe('全局搜索')
    expect(header!.querySelector('.gsearch .k')!.textContent, '右缘键帽提示 Ctrl K').toBe('Ctrl K')
    expect(header!.querySelector('button[aria-label="最小化"]'), 'caption 三键（TitleBarControls）').not.toBeNull()
    expect(header!.textContent, '版本号已退役出壳层（mockup 无位——观察项）').not.toContain('v0.1')
  })

  it('main 挂 .app-main 类（皮肤消费钩——类名被重构丢即红）', async () => {
    mount(<App />)
    await flush()
    expect(document.querySelector('main.app-main')).not.toBeNull()
  })

  it('rail 阅读器 lazy 装配：先挂占位，等待后空态引导真文本在场', async () => { mount(<App />); await flush(); act(() => { railButton('阅读器')!.click() }); expect(document.querySelector('main [data-reader-lazy="true"]'), 'ReaderPage 动态块在途时挂一帧占位').not.toBeNull(); await flush(); const main = document.querySelector('main.app-main')!; await vi.waitFor(() => { expect(main.querySelector('[data-reader-lazy="true"]'), '动态块就绪后撤下占位').toBeNull(); expect(main.textContent).toContain('阅读器'); expect(main.textContent).toContain('从文献库打开一篇文献（双击文献行）') }, { timeout: 20000, interval: 50 }) }, 30000)
})

describe('F-WS-02 课题管理视图页——rail 路由+页内切换链（弹层退役承接）', () => {
  let reloadSpy: ReturnType<typeof vi.fn>

  beforeEach(() => {
    // jsdom location.reload not implemented：整体替换（workspace.store.test 同型）
    reloadSpy = vi.fn()
    Object.defineProperty(window, 'location', { configurable: true, value: { reload: reloadSpy } })
  })

  it('点击课题项路由 workspaces 视图：main 内 .ws-page 在场+课题钮 active/aria-current；弹层零残留；点文献库切回', async () => {
    mount(<App />)
    await flush()
    expect(document.querySelector('.ws-pop'), '课题弹层已退役（F-WS-02 方案切换=删除旧方案）').toBeNull()
    expect(document.querySelector('main .ws-page'), '初始（文献库视图）无课题管理页').toBeNull()
    act(() => {
      railButton('课题')!.click()
    })
    const page = document.querySelector('main .ws-page')
    expect(page, '点击课题钮=路由 workspaces 视图页（非弹层）').not.toBeNull()
    const cards = page!.querySelectorAll('.ws-card')
    expect(cards, '课题卡片列表渲染（两张卡）').toHaveLength(2)
    expect(cards[1]!.textContent, '卡片=实名+篇数').toContain('智慧水务水质模型课题')
    expect(cards[1]!.textContent).toContain('7 篇')
    expect(railButton('课题')!.classList.contains('active'), '课题钮挂 active（视图路由钮）').toBe(true)
    expect(railButton('课题')!.getAttribute('aria-current'), '课题钮 aria-current=page').toBe('page')
    act(() => {
      railButton('文献库')!.click()
    })
    expect(document.querySelector('main .ws-page'), '点文献库切回（视图切换机制内）').toBeNull()
  })

  it('页内点选其他课题卡：switchTo 走 IPC（含 id）并触发 reload（ADR-0018 联动语义维持）', async () => {
    mount(<App />)
    await flush()
    act(() => {
      railButton('课题')!.click()
    })
    const cards = document.querySelectorAll('main .ws-card')
    await act(async () => {
      cards[1]!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    expect(stubApi.workspaces.switch).toHaveBeenCalledWith({ id: 'w2' })
    expect(reloadSpy, '切换成功即 reload（侧栏短名 reload 后自新）').toHaveBeenCalledTimes(1)
  })

  it('页内点选当前课题卡：幂等零 IPC 零 reload（确认语义不空切）', async () => {
    mount(<App />)
    await flush()
    act(() => {
      railButton('课题')!.click()
    })
    stubApi.workspaces.switch.mockClear()
    const current = document.querySelector('main .ws-card.on')!
    await act(async () => {
      current.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    expect(stubApi.workspaces.switch, '幂等点选=零 IPC（pick 层分流）').not.toHaveBeenCalled()
    expect(reloadSpy).not.toHaveBeenCalled()
  })

  it('dirty 切换链（D1=A 门族）：无凭证先拦（confirm/prepare/switch/reload 全零，提示且留页）；真凭证后门后 dirty 输入锁原确认全文、取消时零 prepare/IPC/reload；清写后验证可切', async () => {
    // dirty 聚合通道=lineage 实际待写（队列∨在途——App 组合根单点，沿 useLineageDirty）。
    // [B5 设计稿 §7 C2=B 断言翻转——与 app-quit-dirty:215 同型] 原只置 saveStatus=error（相位）即算 dirty；
    // 两源语义下 Q0/F0 的 error 不单独计 dirty，改由真实队列 Q1 驱动。Q0/F0 error 两假的判别不在本件补
    // ——由 lineage-io-unsettled-two-source.test.tsx 的 App 聚合探针两假例与 app-quit-dirty.test.tsx:215 的
    // Q0 负断言承载
    const { useLineageStore } = await import('../../../src/renderer/features/lineage/lineage.store')
    act(() => {
      useLineageStore.setState({ saveStatus: 'error', queue: [{ kind: 'remove-edge', id: 'e-pending' }] }) // 真实 Q1（__main__ 会话就此物化）
    })
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    toastStoreSpy.mockClear()
    mount(<App />)
    await flush()
    act(() => {
      railButton('课题')!.click()
    })
    const cards = document.querySelectorAll('main .ws-card')
    await act(async () => {
      cards[1]!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    // ── 无凭证负格：confirm/prepare/switch/reload 全零，提示且留页 ──
    expect(confirmSpy, '门拦先于 confirm（弹窗不出现）').not.toHaveBeenCalled()
    expect(stubApi.workspaces.switch, '门拦=零 IPC').not.toHaveBeenCalled()
    expect(reloadSpy, '门拦=零 reload').not.toHaveBeenCalled()
    expect(toastStoreSpy, '门提示恰一次').toHaveBeenCalledTimes(1)
    expect(toastStoreSpy).toHaveBeenCalledWith(TOPIC_SWITCH_FINALIZE_REQUIRED, 'info')
    expect(document.querySelector('main .ws-page'), '拦后留本页（可换选）').not.toBeNull()
    // ── 真凭证建立（干净世界装真桥）：IO 先清（真实等价=落定），目标会话已在册 ──
    confirmSpy.mockRestore()
    await act(async () => {
      useLineageStore.setState({ saveStatus: 'clean', queue: [] })
    })
    installGateBridge()
    configureReaderHistoryBackend('reader')
    setReaderHistoryWorkspaceId('default')
    resetTopicHistoryClientForTests()
    const outcome = await runTopicGlobalFinalize()
    expect(outcome.outcome, '前提：真实定稿终态成功').toBe('success')
    expect(isCurrentFinalized(), '分层验证：封口回显后凭证谓词为真').toBe(true)
    expect(lineageRegistry.entry('__main__'), '捕获集=__main__（切换前已在册）').not.toBeUndefined()
    // ── 门后 dirty 输入（F6 夹具注入不改修订——非真实用户路径）：原确认全文、取消零 prepare/IPC/reload ──
    act(() => {
      useLineageStore.setState({ saveStatus: 'dirty', queue: [{ kind: 'remove-edge', id: 'e-pending' }] })
    })
    const confirmSpy2 = vi.spyOn(window, 'confirm').mockReturnValue(false)
    await act(async () => {
      document.querySelectorAll('main .ws-card')[1]!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    expect(confirmSpy2).toHaveBeenCalledTimes(1)
    expect(String(confirmSpy2.mock.calls[0]?.[0])).toContain('先保存全部修改')
    expect(stubApi.workspaces.switch, '用户取消=零 IPC 零 reload（拦截即不切）').not.toHaveBeenCalled()
    expect(reloadSpy).not.toHaveBeenCalled()
    expect(document.querySelector('main .ws-page'), 'dirty 取消后留在本页（可换选）').not.toBeNull()
    confirmSpy2.mockRestore()
    // ── 真凭证后验证可切：清写（IO 归零）→直切成功（quitDirty=false 无确认） ──
    await act(async () => {
      useLineageStore.setState({ saveStatus: 'clean', queue: [] })
    })
    await act(async () => {
      document.querySelectorAll('main .ws-card')[1]!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    expect(stubApi.workspaces.switch).toHaveBeenCalledWith({ id: 'w2' })
    expect(reloadSpy, '切换成功即 reload').toHaveBeenCalledTimes(1)
    act(() => {
      useLineageStore.setState({ saveStatus: 'clean', queue: [] }) // [②U1]
    })
  })

  it('失败面：store error 非空时页内渲染错误行+重试，重试走 load（弹层退役后本页=error 契约唯一壳层兑现点）', async () => {
    const { useWorkspaceStore } = await import(
      '../../../src/renderer/features/workspaces/workspace.store'
    )
    mount(<App />)
    await flush()
    act(() => {
      railButton('课题')!.click()
    })
    act(() => {
      useWorkspaceStore.setState({ error: '网络不可达' })
    })
    const errRow = document.querySelector('main .ws-error')
    expect(errRow, 'error 态页内错误行在场').not.toBeNull()
    expect(errRow!.textContent).toContain('课题列表加载失败：网络不可达')
    const retry = errRow!.querySelector<HTMLButtonElement>('button.ws-retry')
    expect(retry, '重试按钮在场').not.toBeNull()
    stubApi.workspaces.list.mockClear()
    await act(async () => {
      retry!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()
    expect(stubApi.workspaces.list, '重试=重跑 list load').toHaveBeenCalled()
    act(() => {
      useWorkspaceStore.setState({ error: null })
    })
  })

  it('码点安全短名（回炉 1 d1-W5）：emoji 课题名前 4 码点截断，无孤立代理对', async () => {
    const { useWorkspaceStore } = await import(
      '../../../src/renderer/features/workspaces/workspace.store'
    )
    mount(<App />)
    await flush()
    act(() => {
      useWorkspaceStore.setState({
        items: [
          { id: 'w9', name: '💧水质孪生课题', createdAt: '2026-09-01T00:00:00Z', paperCount: 1 }
        ],
        currentId: 'w9'
      })
    })
    const label = railButton('课题')!.querySelector('.lb')!.textContent ?? ''
    // Array.from 码点切：前 4 码点=💧+水+质+孪（UTF-16 slice 会截出孤立代理 U+D83D）
    expect(label).toBe('💧水质孪')
    expect(label, '无孤立代理对（渲染替换符防线）').not.toContain('\uFFFD')
  })
})

describe('T3-P2 gsearch——全局 Ctrl K 聚焦（keymap 单例注册，preventDefault）', () => {
  it('Ctrl+K：input 获得焦点且默认行为被拦截', async () => {
    mount(<App />)
    await flush()
    const input = document.querySelector<HTMLInputElement>('.gsearch input')!
    expect(document.activeElement).not.toBe(input)
    const ev = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true })
    const spy = vi.spyOn(ev, 'preventDefault')
    act(() => {
      document.dispatchEvent(ev)
    })
    expect(document.activeElement, '全局 Ctrl K 聚焦 gsearch 输入框').toBe(input)
    expect(spy).toHaveBeenCalled()
  })

  it('editable 焦点内 Ctrl+K 不触发（app-C3/D3=A 裁决——keymap 避让语义，原生编辑优先）', async () => {
    mount(<App />)
    await flush()
    const gsearch = document.querySelector<HTMLInputElement>('.gsearch input')!
    const ta = document.createElement('textarea')
    document.body.append(ta)
    ta.focus()
    expect(document.activeElement).toBe(ta)
    act(() => {
      ta.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true })
      )
    })
    expect(document.activeElement, 'textarea 焦点不被抢（输入框内不跳全局搜索）').toBe(ta)
    expect(document.activeElement).not.toBe(gsearch)
    ta.remove()
  })

  it('修饰精确匹配：Ctrl+Shift+K / Ctrl+Alt+K 不误触发全局聚焦（app-C3）', async () => {
    mount(<App />)
    await flush()
    const input = document.querySelector<HTMLInputElement>('.gsearch input')!
    const evShift = new KeyboardEvent('keydown', {
      key: 'k', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true
    })
    act(() => {
      document.dispatchEvent(evShift)
    })
    expect(document.activeElement, 'Ctrl+Shift+K 不聚焦').not.toBe(input)
    const evAlt = new KeyboardEvent('keydown', {
      key: 'k', ctrlKey: true, altKey: true, bubbles: true, cancelable: true
    })
    act(() => {
      document.dispatchEvent(evAlt)
    })
    expect(document.activeElement, 'Ctrl+Alt+K 不聚焦').not.toBe(input)
  })

  it('提示语动态显隐（回炉 1 d1-N5）：空值显提示 span，输入后隐藏', async () => {
    mount(<App />)
    await flush()
    const input = document.querySelector<HTMLInputElement>('.gsearch input')!
    const ph = () => document.querySelector('.gsearch .ph')
    expect(ph(), '空值时提示语在场').not.toBeNull()
    // 受控输入：React onChange 经 native setter 驱动（jsdom 直接改 value+input 事件）
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    act(() => {
      setter.call(input, '管网')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(ph(), '有输入时提示语隐藏（受控显隐）').toBeNull()
  })
})

describe('T3-P2 旧面负锚——F-UI-03/nav 族零残留（方案切换=删除旧方案）', () => {
  it('.app-nav 全族/收起钮/SplitPane 手柄/切换器容器在壳层零残留', async () => {
    mount(<App />)
    await flush()
    const stale = document.querySelectorAll(
      '.app-nav, .app-nav-item, .app-nav-toggle, .app-nav-label, .app-nav-foot, .app-nav-collapsed, .app-nav-ver, .app-header-switcher, .app-nav-brand'
    )
    expect(Array.from(stale).map((e) => e.className), '旧 nav 族元素零残留').toEqual([])
    expect(document.querySelector('button[aria-label="收起导航栏"]'), '收起钮退役').toBeNull()
    expect(document.querySelector('button[aria-label="展开导航栏"]'), '展开钮退役').toBeNull()
    // [F-VISFB-41 主控接缝裁决] 负锚收窄至 main 外：壳层 SplitPane 复活面=
    // app-content-row 内 main 之外的 separator；main 内页级 role=separator
    // （阅读器侧栏 SplitPane+41 号库栏拖宽把手）不属旧面复活（原意保持——
    // 「唯一 SplitPane=阅读器侧栏，在 main 内」注释随 41 号扩为页内把手族）
    const seps = document.querySelectorAll('.app-content-row [role="separator"]')
    expect(
      Array.from(seps).filter((el) => el.closest('main') === null),
      '壳层不再包 SplitPane（main 外零 separator；页内把手=41 号库栏）'
    ).toEqual([])
    expect(document.querySelector('button[aria-label="切换课题"]'), 'WorkspaceSwitcher 顶栏用法退役').toBeNull()
  })
})
